"use client"

import * as React from "react"
import * as THREE from "three"
import { createRiggedCharacterController, type CharacterStatus } from "./character-rig"

/* Krish Kumar — portfolio.
   Built on the "Point Bust" template by Kedhareswer Naidu (MIT): a bust made of ~45,000 points that is
   sampled from one image (head.png: depth in red, shading in green, mask in alpha). Here that image is
   generated from Krish's own photo. One sticky stage is driven by scroll:
     hero -> About me -> What I do -> (head bursts to the other side) -> Career & experience -> Education
   and the footer is the Contact section. */

const BASE: string = import.meta.env.BASE_URL || "./"

export type PortfolioProps = {
  /** Height of the sticky stage. A definite length, never a percentage. */
  height?: string
  /** The pixel headline. A "\n" picks where it parts around the head. */
  headline?: string
  name?: string
  email?: string
  phone?: string
  phoneLabel?: string
  linkedin?: string
  github?: string
  /** Put the CV pdf in /public and point this at it. */
  cvHref?: string
  /** Grow long hair on the bust (it is added to the points at load time). */
  longHair?: boolean
  /** Points in the bust on a 900 px tall stage. */
  points?: number
  /** Optional URL to a rigged GLB/GLTF character asset (defaults to `${assetBase}character.glb`). */
  modelUrl?: string
  assetBase?: string
  className?: string
  style?: React.CSSProperties
}

const useIso = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect

// #region scenes
/* Pure scroll choreography. u is the scroll position in stage heights; the track is TRACK stage heights tall. */

export const TRACK = 9

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/** Progress of u through [a, b], eased in and out. */
export function seg(u: number, a: number, b: number): number {
  const t = clamp01((u - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** The four text panes. `side` is the side the text sits on (the head takes the other one). */
export const PANES = [
  { id: "about", side: "right", a: 1.0, b: 3.1, rest: false },
  { id: "what", side: "right", a: 2.85, b: 4.85, rest: false },
  { id: "career", side: "left", a: 4.45, b: 6.55, rest: false },
  { id: "education", side: "left", a: 6.2, b: 8.0, rest: true },
] as const

export type SceneState = { heroOut: number; dolly: number; burst: number; panes: number[] }

/** Everything the stage needs at scroll position u. */
export function scene(u: number): SceneState {
  return {
    heroOut: seg(u, 0.12, 0.62),
    dolly: seg(u, 0.5, 1.3),
    burst: clamp01((u - 4.15) / (5.15 - 4.15)),
    panes: PANES.map((p) => clamp01((u - p.a) / (p.b - p.a))),
  }
}

/** Where a nav link sends the scroll, in stage heights (each is where its pane is settled). */
export const ANCHORS = { about: 2.0, what: 3.75, career: 5.55, education: 7.6 } as const

/** A 4x4 ordered-dither threshold in [0, 1). */
export function bayer(x: number, y: number): number {
  const m = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
  return (m[(y & 3) * 4 + (x & 3)] + 0.5) / 16
}

/** Split a headline into balanced lines: an explicit "\n" wins, else break at the space nearest the middle. */
export function headLines(text: string, narrow: boolean): string[] {
  if (!narrow) return [text.replace(/\n/g, " ")]
  if (text.includes("\n")) return text.split("\n")
  const mid = text.length / 2
  let best = -1
  for (let i = 0; i < text.length; i++) if (text[i] === " " && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i
  return best < 0 ? [text] : [text.slice(0, best), text.slice(best + 1)]
}

/** Grid stride that leaves about `target` points out of `masked` lit pixels. */
export function stride(masked: number, target: number): number {
  return Math.max(1, Math.sqrt(masked / Math.max(1, target)))
}

/** Translate for a scrolling text pane. It enters from below and settles with its top in view, then reads
    through any overflow. The last pane rests there; the others then leave at the top. */
export function paneY(t: number, paneH: number, contentH: number, rest: boolean): number {
  const from = paneH * 0.92
  const fits = contentH <= paneH
  const settle = fits ? (paneH - contentH) / 2 + 18 : 0
  const end = fits ? (paneH - contentH) / 2 - 22 : paneH - contentH
  const gone = -contentH - 24
  const ease = (x: number) => x * x * (3 - 2 * x)
  const inEnd = rest ? 0.45 : 0.30
  const readEnd = rest ? 1 : 0.72
  if (t <= inEnd) return from + (settle - from) * (1 - Math.pow(1 - t / inEnd, 3))
  if (t <= readEnd) return settle + (end - settle) * ease((t - inEnd) / (readEnd - inEnd))
  return end + (gone - end) * Math.pow((t - readEnd) / (1 - readEnd), 2)
}
// #endregion

type HeadPose = { x: number; y: number; z: number; yaw: number; far: number }

function poses(size: string): { hero: HeadPose; left: HeadPose; right: HeadPose } {
  if (size === "s")
    return {
      hero: { x: 0, y: -0.32, z: 6.4, yaw: 0, far: 1 },
      left: { x: 0.10, y: 0.28, z: 5.8, yaw: 0.3, far: 0.6 },
      right: { x: -0.10, y: 0.28, z: 5.8, yaw: -0.3, far: 0.6 },
    }
  return {
    hero: { x: 0, y: -0.26, z: 5.0, yaw: 0, far: 1 },
    left: { x: -0.82, y: -0.20, z: 4.4, yaw: 0.34, far: 0.4 },
    right: { x: 0.82, y: -0.20, z: 4.4, yaw: -0.34, far: 0.4 },
  }
}


type Cells = { cols: number; rows: number; on: Uint8Array }

// #region glyphs
/* A hand-drawn bitmap face for the headline: condensed capitals, one cell per stroke, ten rows tall
   (the comma drops one row below). An unknown character becomes a narrow gap. */
const GLYPHS: Record<string, string> = { "A": "..##../.#..#./.#..#./#....#/#....#/######/#....#/#....#/#....#/#....#", "B": "#####./#....#/#....#/#....#/#####./#....#/#....#/#....#/#....#/#####.", "C": ".####./#....#/#...../#...../#...../#...../#...../#...../#....#/.####.", "D": "####../#...#./#....#/#....#/#....#/#....#/#....#/#....#/#...#./####..", "E": "######/#...../#...../#...../#####./#...../#...../#...../#...../######", "F": "######/#...../#...../#...../#####./#...../#...../#...../#...../#.....", "G": ".####./#....#/#...../#...../#..###/#....#/#....#/#....#/#....#/.####.", "H": "#....#/#....#/#....#/#....#/######/#....#/#....#/#....#/#....#/#....#", "I": "#/#/#/#/#/#/#/#/#/#", "J": ".....#/.....#/.....#/.....#/.....#/.....#/.....#/#....#/#....#/.####.", "K": "#....#/#...#./#..#../#.#.../##..../##..../#.#.../#..#../#...#./#....#", "L": "#...../#...../#...../#...../#...../#...../#...../#...../#...../######", "M": "#....#/##..##/#.##.#/#.##.#/#....#/#....#/#....#/#....#/#....#/#....#", "N": "#....#/##...#/##...#/#.#..#/#.#..#/#..#.#/#..#.#/#...##/#...##/#....#", "O": ".####./#....#/#....#/#....#/#....#/#....#/#....#/#....#/#....#/.####.", "P": "#####./#....#/#....#/#....#/#####./#...../#...../#...../#...../#.....", "Q": ".####./#....#/#....#/#....#/#....#/#....#/#....#/#..#.#/#...#./.###.#", "R": "#####./#....#/#....#/#....#/#####./#.#.../#..#../#...#./#....#/#....#", "S": ".####./#....#/#...../#...../.####./.....#/.....#/.....#/#....#/.####.", "T": "#####/..#../..#../..#../..#../..#../..#../..#../..#../..#..", "U": "#....#/#....#/#....#/#....#/#....#/#....#/#....#/#....#/#....#/.####.", "V": "#....#/#....#/#....#/#....#/#....#/.#..#./.#..#./.#..#./..##../..##..", "W": "#....#/#....#/#....#/#....#/#....#/#.##.#/#.##.#/##..##/##..##/#....#", "X": "#....#/#....#/.#..#./.#..#./..##../..##../.#..#./.#..#./#....#/#....#", "Y": "#...#/#...#/.#.#./.#.#./..#../..#../..#../..#../..#../..#..", "Z": "######/.....#/....#./....#./...#../..#.../.#..../.#..../#...../######", "0": ".####./#....#/#...##/#..#.#/#..#.#/#.#..#/#.#..#/##...#/#....#/.####.", "1": ".#./##./.#./.#./.#./.#./.#./.#./.#./###", "2": ".####./#....#/.....#/.....#/....#./...#../..#.../.#..../#...../######", "3": ".####./#....#/.....#/.....#/..###./.....#/.....#/.....#/#....#/.####.", "4": "....#./...##./..#.#./.#..#./#...#./######/....#./....#./....#./....#.", "5": "######/#...../#...../#####./.....#/.....#/.....#/.....#/#....#/.####.", "6": ".####./#...../#...../#####./#....#/#....#/#....#/#....#/#....#/.####.", "7": "######/.....#/....#./....#./...#../...#../..#.../..#.../..#.../..#...", "8": ".####./#....#/#....#/#....#/.####./#....#/#....#/#....#/#....#/.####.", "9": ".####./#....#/#....#/#....#/#....#/.#####/.....#/.....#/.....#/.####.", ",": "../../../../../../../../.#/.#/#.", ".": "./././././././././#", "'": "#/#/#", "!": "#/#/#/#/#/#/#/./#/#", "?": ".####./#....#/.....#/....#./...#../..#.../..#.../....../..#.../..#...", "-": "..../..../..../..../..../####", "&": ".##.../#..#../#..#../.##.../.##..#/#..#.#/#...#./#...#./#..#.#/.##..#" }

/** Lays a line of text out as cells: two cells between glyphs, three for a space. */
function layoutLine(text: string): Cells {
  const rows = 11
  const parts: string[][] = []
  for (const ch of text.toUpperCase()) parts.push(ch === " " ? ["..."] : (GLYPHS[ch] || "..").split("/"))
  const cols = Math.max(1, parts.reduce((n, g, i) => n + g[0].length + (i ? 2 : 0), 0))
  const on = new Uint8Array(cols * rows)
  let x0 = 0
  parts.forEach((g, i) => {
    if (i) x0 += 2
    g.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === "#") on[y * cols + x0 + x] = 1
    })
    x0 += g[0].length
  })
  return { cols, rows, on }
}
// #endregion

const HEAD_COLORS = (() => {
  const stops = [[231, 236, 60], [199, 170, 243], [255, 122, 217], [92, 225, 230], [231, 236, 60]]
  const out: string[] = []
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * (stops.length - 1)
    const a = stops[Math.floor(t)]
    const b = stops[Math.floor(t) + 1]
    const f = t - Math.floor(t)
    out.push("rgb(" + a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",") + ")")
  }
  out.push("#ffffff")
  return out
})()

function cell(i: number): number {
  const s = Math.sin(i * 12.9898) * 43758.5453
  return s - Math.floor(s)
}

const SECTIONS = [
  { id: "about", label: "About", note: "Who I am" },
  { id: "what", label: "What I do", note: "AI, automations, video" },
  { id: "career", label: "Career", note: "Founder, MuttuSwami" },
  { id: "education", label: "Education", note: "BTech CSE (AI & ML)" },
  { id: "contact", label: "Contact", note: "LinkedIn and Gmail" },
] as const

const LINKEDIN_PATH =
  "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"
const GMAIL_PATH =
  "M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z"
const GITHUB_PATH =
  "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"

function Brand({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

function Stroke({ children, size = 20 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

type LoadFlags = { loaded: boolean; go: boolean }

/** The 1.5 s opening: the name is built out of the same pixel cells as the headline, then the curtain lifts. */
function Loader({ name, flags, onDone }: { name: string; flags: React.MutableRefObject<LoadFlags>; onDone: () => void }) {
  const wrapRef = React.useRef(null as HTMLDivElement | null)
  const canvasRef = React.useRef(null as HTMLCanvasElement | null)
  const numRef = React.useRef(null as HTMLSpanElement | null)
  const barRef = React.useRef(null as HTMLElement | null)

  useIso(() => {
    const wrap = wrapRef.current!
    const canvas = canvasRef.current!
    const g = canvas.getContext("2d")!
    const html = document.documentElement
    const prevOverflow = html.style.overflow
    html.style.overflow = "hidden"
    if ("scrollRestoration" in history) history.scrollRestoration = "manual"
    window.scrollTo(0, 0)
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const line = layoutLine(name)
    const MIN = reduce ? 300 : 1250
    const MAX = 3600
    const t0 = performance.now()
    let raf = 0
    let exiting = false
    let done = false
    let W = 1
    let H = 1
    const size = () => {
      W = window.innerWidth
      H = window.innerHeight
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    size()
    window.addEventListener("resize", size)
    const easeIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const el = now - t0
      const p = easeIO(clamp01(el / MIN))
      if (!exiting && el >= MIN && (flags.current.loaded || el >= MAX)) {
        exiting = true
        wrap.classList.add("pb-out")
        flags.current.go = true
        window.setTimeout(() => {
          if (done) return
          done = true
          html.style.overflow = prevOverflow
          onDone()
        }, 900)
      }
      if (numRef.current) numRef.current.textContent = String(Math.round((exiting ? 1 : p) * 100)).padStart(2, "0")
      if (barRef.current) barRef.current.style.transform = "scaleX(" + (exiting ? 1 : p).toFixed(3) + ")"
      g.clearRect(0, 0, W, H)
      const cw = Math.min((W * (W < 700 ? 0.86 : 0.62)) / line.cols, 16)
      const gap = Math.max(0.6, cw * 0.18)
      const left = (W - line.cols * cw) / 2
      const top = H / 2 - (line.rows * cw) / 2 - cw * 1.5
      let idx = 0
      for (let y = 0; y < line.rows; y++)
        for (let x = 0; x < line.cols; x++) {
          if (!line.on[y * line.cols + x]) continue
          idx++
          const r = cell(idx * 7 + 3) * 0.9
          const q = (exiting ? 1.2 : p * 1.2) - r
          if (q <= 0) continue
          const fresh = clamp01(1 - q / 0.22)
          g.fillStyle = fresh > 0.01 ? "rgba(231,236," + Math.round(60 + 160 * (1 - fresh)) + "," + (0.55 + 0.45 * fresh).toFixed(2) + ")" : "rgba(214,214,222,0.92)"
          g.fillRect(left + x * cw, top + y * cw, cw - gap, cw - gap)
        }
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener("resize", size)
      html.style.overflow = prevOverflow
    }
  }, [name, flags, onDone])

  return (
    <div ref={wrapRef} className="pb-loader" role="status" aria-label="Loading">
      <canvas ref={canvasRef} className="pb-loader-cv" aria-hidden="true" />
      <div className="pb-loader-foot" aria-hidden="true">
        <span>
          <span ref={numRef}>00</span>
          <small>%</small>
        </span>
        <i className="pb-loader-line">
          <i ref={barRef} />
        </i>
      </div>
    </div>
  )
}

export default function Portfolio({
  height = "100svh",
  headline = "KRISH\nKUMAR",
  name = "Krish Kumar",
  email = "krishkumar182007@gmail.com",
  phone = "+917428862993",
  phoneLabel = "+91 74288 62993",
  linkedin = "https://www.linkedin.com/in/krish-kumar-77693a407/",
  github = "https://github.com/krishkumar-ai",
  cvHref = "Krish-Kumar-CV.pdf",
  longHair = true,
  points = 45000,
  modelUrl,
  assetBase = BASE,
  className,
  style,
}: PortfolioProps) {
  const rootRef = React.useRef(null as HTMLDivElement | null)
  const trackRef = React.useRef(null as HTMLDivElement | null)
  const stageRef = React.useRef(null as HTMLDivElement | null)
  const glRef = React.useRef(null as HTMLCanvasElement | null)
  const headRef = React.useRef(null as HTMLCanvasElement | null)
  const heroRef = React.useRef(null as HTMLDivElement | null)
  const progRef = React.useRef(null as HTMLDivElement | null)
  const footerRef = React.useRef(null as HTMLElement | null)
  const flags = React.useRef({ loaded: false, go: false } as LoadFlags)
  const [menu, setMenu] = React.useState(false)
  const [booting, setBooting] = React.useState(true)
  const [shot, setShot] = React.useState(false)
  const [charStatus, setCharStatus] = React.useState<CharacterStatus>("loading")
  const [charProgress, setCharProgress] = React.useState(0)
  const menuRef = React.useRef(null as HTMLDivElement | null)
  const menuBtnRef = React.useRef(null as HTMLButtonElement | null)
  const menuId = "pb-menu-" + React.useId().replace(/:/g, "")
  const gmail = "https://mail.google.com/mail/?view=cm&fs=1&to=" + encodeURIComponent(email)
  const first = name.split(" ")[0]
  const onDone = React.useCallback(() => setBooting(false), [])

  // a real screenshot of MuttuSwami (public/muttuswami.png) replaces the drawn interface when it exists
  React.useEffect(() => {
    const i = new Image()
    i.onload = () => setShot(true)
    i.src = assetBase + "muttuswami.png"
  }, [assetBase])

  useIso(() => {
    const root = rootRef.current!
    const track = trackRef.current!
    const stage = stageRef.current!
    const canvas = glRef.current!
    const hcan = headRef.current!
    const hero = heroRef.current!
    const prog = progRef.current!
    const footer = footerRef.current!
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    let W = 1
    let H = 1
    let sz = "l"
    let k = 1
    let disposed = false

    // ---- WebGL Rigged GLTF/GLB Character Controller -----------------------------------------------
    let renderer: THREE.WebGLRenderer | null = null
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" })
      renderer.setClearColor(0x000000, 0)
    } catch {
      renderer = null
    }
    const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60)
    const rig = createRiggedCharacterController(renderer)
    let loaded = false
    const resolvedModelUrl = modelUrl || assetBase + "character.glb"
    rig.load(resolvedModelUrl, (status, progVal) => {
      if (disposed) return
      setCharStatus(status)
      setCharProgress(progVal)
      if (status !== "loading") {
        loaded = status === "ready"
        flags.current.loaded = true
      }
    })

    // ---- symmetric display headline ------------------------------------------------------------------
    const hg = hcan.getContext("2d")!
    let words: string[] = []
    let narrow = false
    let split = false
    const buildLines = () => {
      narrow = sz === "s"
      words = headLines(headline, true).map((w) => w.trim().toUpperCase()).filter(Boolean)
      split = !narrow && words.length === 2
    }

    // ---- text panes: sizes & scroll offsets are measured here, never inside the frame loop -----------------
    const panes = Array.from(root.querySelectorAll<HTMLElement>("[data-pane]")).map((el, i) => {
      el.dataset.hidden = ""
      el.style.visibility = "hidden"
      el.style.opacity = "0"
      return {
        el,
        inner: el.firstElementChild as HTMLElement,
        rest: PANES[i].rest as boolean,
        h: 0,
        ch: 0,
        vis: false,
      }
    })
    let maxScroll = 1
    let trackTop = 0
    let footerTop = 0
    let stageLeft = 0
    let stageTop = 0
    const measure = () => {
      const sy = window.scrollY
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
      trackTop = track.getBoundingClientRect().top + sy
      footerTop = footer.getBoundingClientRect().top + sy
      const sr = stage.getBoundingClientRect()
      stageLeft = sr.left
      stageTop = sr.top
      panes.forEach((p) => {
        p.h = p.el.clientHeight
        p.ch = p.inner.offsetHeight
      })
    }

    // ---- layout ------------------------------------------------------------------------------------------
    let headDirty = true
    let lastW = 0
    let lastH = 0
    const resize = () => {
      const nextW = Math.max(1, stage.clientWidth || window.innerWidth)
      const nextSz = nextW < 768 ? "s" : nextW < 1100 ? "m" : "l"
      const rawH = nextSz === "s" ? Math.max(1, window.innerHeight) : Math.max(1, stage.getBoundingClientRect().height)
      // On mobile, ignore small height-only jitter from the browser address bar collapsing/expanding during scroll
      if (nextSz === "s" && lastW === nextW && Math.abs(rawH - lastH) < 130 && lastH > 0) {
        measure()
        return
      }
      W = nextW
      H = rawH
      lastW = W
      lastH = H
      sz = nextSz
      k = Math.max(0.6, Math.min(1.15, Math.min(W / 1440, H / 900)))
      root.style.setProperty("--pb-k", k.toFixed(3))
      root.dataset.size = sz
      if (H < 560 && sz !== "s") root.dataset.short = ""
      else delete root.dataset.short
      const dpr = sz === "s" ? 1 : Math.min(1.25, window.devicePixelRatio || 1)
      renderer?.setPixelRatio(dpr)
      renderer?.setSize(W, H, false)
      camera.aspect = W / H
      camera.updateProjectionMatrix()
      const headDpr = Math.min(2, window.devicePixelRatio || 1)
      hcan.width = Math.round(W * headDpr)
      hcan.height = Math.round(H * headDpr)
      headDirty = true
      buildLines()
      if (sz === "s") {
        // Mobile uses native vertical scrolling for all panes: reset any desktop inline transforms/visibility
        panes.forEach((p) => {
          p.vis = true
          p.el.style.visibility = ""
          p.el.style.opacity = ""
          delete p.el.dataset.hidden
          p.inner.style.transform = ""
        })
        hero.style.visibility = "visible"
        hero.style.opacity = "1"
        hero.style.transform = ""
      }
      measure()
    }

    // ---- pointer & touch ---------------------------------------------------------------------------
    const ptr = { x: 0, y: 0, inside: false, energy: 0, lx: 0, ly: 0 }
    const look = { yaw: 0, pitch: 0 }
    const updatePtr = (clientX: number, clientY: number) => {
      const x = clientX - stageLeft
      const y = clientY - stageTop
      ptr.energy = Math.min(1.6, ptr.energy + Math.hypot(x - ptr.lx, y - ptr.ly) / 260)
      ptr.lx = x
      ptr.ly = y
      ptr.x = x
      ptr.y = y
      ptr.inside = true
    }
    const onMove = (e: PointerEvent) => updatePtr(e.clientX, e.clientY)
    const onDown = (e: PointerEvent) => {
      updatePtr(e.clientX, e.clientY)
      const target = e.target as HTMLElement | null
      if (target?.closest("header, a, button, [data-pane]")) return
      rig.triggerClick()
    }
    const onTouch = (e: TouchEvent) => {
      const t = e.touches[0]
      if (t) updatePtr(t.clientX, t.clientY)
    }
    const onLeave = () => {
      ptr.inside = false
    }
    stage.addEventListener("pointermove", onMove)
    stage.addEventListener("pointerdown", onDown)
    stage.addEventListener("pointerleave", onLeave)
    stage.addEventListener("touchstart", onTouch, { passive: true })
    stage.addEventListener("touchmove", onTouch, { passive: true })

    // ---- silky inertia wheel scroll (Lenis-style smooth glide on desktop wheel; native touch/scrollbar intact) ---
    let smoothY = window.scrollY
    let targetY = window.scrollY
    let wheelActive = false
    const onWheel = (e: WheelEvent) => {
      if (reduce || e.ctrlKey) return
      e.preventDefault()
      if (!wheelActive) {
        smoothY = window.scrollY
        targetY = window.scrollY
        wheelActive = true
      }
      const mul = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? H : 1
      targetY = Math.max(0, Math.min(maxScroll, targetY + e.deltaY * mul * 0.92))
    }
    const onNativeScroll = () => {
      if (!wheelActive || Math.abs(window.scrollY - smoothY) > 48) {
        wheelActive = false
        smoothY = window.scrollY
        targetY = window.scrollY
      }
    }
    window.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("scroll", onNativeScroll, { passive: true })

    // ---- frame loop ----------------------------------------------------------------------------------
    let uS = -1
    let last = performance.now()
    let raf = 0
    let visible = true
    let goAt = 0
    let introAt = 0
    let readySet = false
    let progS = 0
    const INTRO_MS = 3000
    const tmp = {
      m: new THREE.Matrix4(),
      r: new THREE.Matrix4(),
      e: new THREE.Euler(),
      v: new THREE.Vector3(),
    }
    const restA = new THREE.Matrix4()
    const headMatrix = (p: HeadPose, out: THREE.Matrix4, rise: number, tilt: number) => {
      const pivot = 0.25
      tmp.e.set(look.pitch * (0.35 + 0.65 * p.far) + tilt, p.yaw + look.yaw * (0.35 + 0.65 * p.far), 0, "YXZ")
      tmp.r.makeRotationFromEuler(tmp.e)
      out.makeTranslation(p.x, p.y + pivot + rise, 0).multiply(tmp.r).multiply(tmp.m.makeTranslation(0, -pivot, 0))
    }
    const mix = (a: HeadPose, b: HeadPose, t: number): HeadPose => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, yaw: a.yaw + (b.yaw - a.yaw) * t, far: a.far + (b.far - a.far) * t })
    const easeIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

    let lastHeadKey = ""
    const drawHeadline = (fade: number, intro: number, modelGapPx: number, modelMidY: number) => {
      const easeIn = easeIO(clamp01(intro))
      const vis = fade > 0.002 && easeIn > 0.002 && words.length > 0
      hcan.style.opacity = vis ? (fade * easeIn).toFixed(3) : "0"
      hcan.style.visibility = vis ? "visible" : "hidden"
      if (!vis) return

      // Only re-rasterize the 2D canvas (and its expensive shadowBlur) when dimensions, gap, or intro spread change
      const spreadKey = easeIn < 0.999 ? easeIn.toFixed(3) : "1"
      const key = `${W}|${H}|${Math.round(modelGapPx)}|${Math.round(modelMidY)}|${spreadKey}`
      if (!headDirty && key === lastHeadKey) return
      headDirty = false
      lastHeadKey = key

      hg.setTransform(1, 0, 0, 1, 0, 0)
      hg.clearRect(0, 0, hcan.width, hcan.height)
      const dpr = hcan.width / W
      hg.setTransform(dpr, 0, 0, dpr, 0, 0)
      const alpha = 1

      const cx = W * 0.5
      const driftY = (1 - easeIn) * 14

      // Helper to measure & draw a word with exact horizontal tracking so left & right blocks have identical width
      const measureTracked = (text: string, track: number) => {
        if (text.length <= 1 || track === 0) return hg.measureText(text).width
        let total = 0
        for (let i = 0; i < text.length; i++) {
          total += hg.measureText(text[i]).width + (i < text.length - 1 ? track : 0)
        }
        return total
      }
      const drawTracked = (text: string, startX: number, y: number, track: number, stroke: boolean) => {
        if (text.length <= 1 || track === 0) {
          hg.fillText(text, startX, y)
          if (stroke) hg.strokeText(text, startX, y)
          return
        }
        let x = startX
        for (let i = 0; i < text.length; i++) {
          const ch = text[i]
          hg.fillText(ch, x, y)
          if (stroke) hg.strokeText(ch, x, y)
          x += hg.measureText(ch).width + track
        }
      }

      // Larger, bold symmetric "HI, I'M" eyebrow centered cleanly above the 3D model
      const eyY = (narrow ? H * 0.12 : Math.max(96, H * 0.145)) + driftY * 0.6
      const eySize = Math.max(18, Math.min(28, W * 0.022))
      hg.save()
      hg.globalAlpha = alpha * 0.94
      hg.font = `700 ${eySize.toFixed(1)}px 'Bricolage Grotesque', Inter, ui-sans-serif, system-ui, sans-serif`
      hg.textAlign = "left"
      hg.textBaseline = "middle"
      const eyText = "HI, I'M"
      const eyTrack = eySize * 0.24
      const eyW = measureTracked(eyText, eyTrack)
      const lineGap = Math.max(16, eySize * 0.85)
      const lineLen = narrow ? 36 : Math.min(84, W * 0.065)

      const lgL = hg.createLinearGradient(cx - eyW / 2 - lineGap - lineLen, 0, cx - eyW / 2 - lineGap, 0)
      lgL.addColorStop(0, "rgba(199,170,243,0)")
      lgL.addColorStop(1, "rgba(199,170,243,0.75)")
      hg.strokeStyle = lgL
      hg.lineWidth = 1.5
      hg.beginPath()
      hg.moveTo(cx - eyW / 2 - lineGap - lineLen, eyY)
      hg.lineTo(cx - eyW / 2 - lineGap, eyY)
      hg.stroke()

      const lgR = hg.createLinearGradient(cx + eyW / 2 + lineGap, 0, cx + eyW / 2 + lineGap + lineLen, 0)
      lgR.addColorStop(0, "rgba(199,170,243,0.75)")
      lgR.addColorStop(1, "rgba(199,170,243,0)")
      hg.strokeStyle = lgR
      hg.beginPath()
      hg.moveTo(cx + eyW / 2 + lineGap, eyY)
      hg.lineTo(cx + eyW / 2 + lineGap + lineLen, eyY)
      hg.stroke()

      const eyGrad = hg.createLinearGradient(0, eyY - eySize * 0.5, 0, eyY + eySize * 0.5)
      eyGrad.addColorStop(0, "#ffffff")
      eyGrad.addColorStop(1, "#c7aaf3")
      hg.fillStyle = eyGrad
      hg.shadowColor = "rgba(168,85,247,0.38)"
      hg.shadowBlur = 16
      drawTracked(eyText, cx - eyW / 2, eyY, eyTrack, false)
      hg.restore()

      // Main symmetric display headline ("KRISH" | 3D Model | "KUMAR") matched to the model's exact screen gap
      const margin = W * (narrow ? 0.06 : 0.04)
      const gapHalf = split ? Math.max(150, Math.min(W * 0.25, modelGapPx)) : 0
      const availSide = split ? Math.max(80, cx - gapHalf - margin) : W - 2 * margin
      let fs = Math.min(W * (narrow ? 0.125 : 0.105), H * (narrow ? 0.095 : 0.175))
      hg.font = `800 ${fs.toFixed(1)}px 'Bricolage Grotesque', Inter, ui-sans-serif, system-ui, sans-serif`

      let w0 = 0
      let w1 = 0
      if (split) {
        w0 = hg.measureText(words[0]).width
        w1 = hg.measureText(words[1]).width
        const widest = Math.max(w0, w1, 1)
        if (widest > availSide) {
          fs *= availSide / widest
          hg.font = `800 ${fs.toFixed(1)}px 'Bricolage Grotesque', Inter, ui-sans-serif, system-ui, sans-serif`
          w0 = hg.measureText(words[0]).width
          w1 = hg.measureText(words[1]).width
        }
      } else {
        const full = words.join(" ")
        const wf = hg.measureText(full).width
        if (wf > availSide) {
          fs *= availSide / wf
          hg.font = `800 ${fs.toFixed(1)}px 'Bricolage Grotesque', Inter, ui-sans-serif, system-ui, sans-serif`
        }
      }

      const cy = (split ? modelMidY : H * 0.215) + driftY
      const grad = hg.createLinearGradient(0, cy - fs * 0.55, 0, cy + fs * 0.55)
      grad.addColorStop(0.0, "#ffffff")
      grad.addColorStop(0.48, "#e6dfff")
      grad.addColorStop(1.0, "#8f7cc9")

      hg.save()
      hg.globalAlpha = alpha * 0.96
      hg.textAlign = "left"
      hg.textBaseline = "middle"
      hg.fillStyle = grad
      hg.strokeStyle = "rgba(255,255,255,0.22)"
      hg.lineWidth = Math.max(0.8, fs * 0.012)
      hg.shadowColor = "rgba(168,85,247,0.34)"
      hg.shadowBlur = Math.max(16, fs * 0.28)
      hg.shadowOffsetY = 6

      if (split) {
        const spread = (1 - easeIn) * 18
        // Natural crisp kerning on both words, mirrored at the exact same distance from the center 3D model
        hg.textAlign = "right"
        hg.fillText(words[0], cx - gapHalf - spread, cy)
        hg.strokeText(words[0], cx - gapHalf - spread, cy)
        hg.textAlign = "left"
        hg.fillText(words[1], cx + gapHalf + spread, cy)
        hg.strokeText(words[1], cx + gapHalf + spread, cy)
      } else {
        const full = words.join(" ")
        hg.textAlign = "center"
        hg.fillText(full, cx, cy)
        hg.strokeText(full, cx, cy)
      }
      hg.restore()
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (!visible) return
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now

      // Advance smooth inertia wheel scroll inside rAF so page + 3D stage glide in lockstep
      if (wheelActive) {
        const diff = targetY - smoothY
        if (Math.abs(diff) < 0.35) {
          smoothY = targetY
          window.scrollTo(0, smoothY)
          wheelActive = false
        } else {
          smoothY += diff * (1 - Math.exp(-dt * 8.5))
          window.scrollTo(0, smoothY)
        }
      }

      // Zero layout thrashing: compute track & footer offsets directly from cached offsets + smoothY/scrollY
      const sy = wheelActive ? smoothY : window.scrollY
      const trTop = trackTop - sy
      const footTop = footerTop - sy
      const u = narrow ? 0 : Math.max(0, Math.min(TRACK - 1, -trTop / H))
      uS = narrow || uS < 0 || reduce ? u : uS + (u - uS) * (1 - Math.exp(-dt * 14))
      const s = scene(uS)
      const P = poses(sz)
      if (sz !== "s") {
        // balanced upper-chest + full-head framing in its half of the screen
        const half = Math.tan((camera.fov * Math.PI) / 360) * (W / H)
        P.left.z = P.right.z = 4.4
        P.left.y = P.right.y = -0.20
        P.left.x = -0.5 * half * (P.left.z - 0.3)
        P.right.x = 0.5 * half * (P.right.z - 0.3)
      }

      // the opening: the loader lifts (go), then the head rises from below the frame
      if (flags.current.go && !goAt) goAt = now
      if (goAt && loaded && !introAt) introAt = now
      const it = reduce ? 1 : introAt ? clamp01((now - introAt) / INTRO_MS) : 0
      if (!readySet && goAt && (reduce || now - goAt > 700)) {
        readySet = true
        root.dataset.ready = ""
      }
      const e = reduce ? 1 : easeIO(it)
      const rise = -(1 - e) * 2.5
      const tilt = (1 - e) * 0.42

      progS += (Math.min(1, sy / maxScroll) - progS) * (1 - Math.exp(-dt * 12))
      prog.style.transform = "scaleX(" + progS.toFixed(4) + ")"

      // On mobile (narrow), sections flow natively below the 100svh 3D hero — skip desktop pane transforms
      if (!narrow) {
        // hero copy
        const heroVis = s.heroOut < 0.995
        hero.style.visibility = heroVis ? "visible" : "hidden"
        if (heroVis) {
          hero.style.opacity = (1 - s.heroOut).toFixed(3)
          hero.style.transform = "translate3d(0," + (-s.heroOut * 26).toFixed(1) + "px,0)"
        }

        // text panes (skip style writes for already-hidden panes)
        for (let i = 0; i < panes.length; i++) {
          const p = panes[i]
          const t = s.panes[i]
          const show = t > 0 && (p.rest || t < 1)
          if (show) {
            if (!p.vis) {
              p.vis = true
              p.el.style.visibility = "visible"
              delete p.el.dataset.hidden
            }
            p.inner.style.transform = "translate3d(0," + paneY(t, p.h, p.ch, p.rest).toFixed(2) + "px,0)"
            p.el.style.opacity = Math.min(1, t * 7, p.rest ? 1 : (1 - t) * 7).toFixed(3)
          } else if (p.vis) {
            p.vis = false
            p.el.style.visibility = "hidden"
            p.el.style.opacity = "0"
            p.el.dataset.hidden = ""
          }
        }
      }

      // On mobile, pause 3D WebGL updates once scrolled past the hero for 120fps native scrolling & battery life
      const heroInView = !narrow || sy < H * 1.1
      if (heroInView) {
        // pointer + rigged 3D GLTF character
        const time = now / 1000
        ptr.energy *= Math.exp(-dt * 2.2)
        const tx = ptr.inside ? (ptr.x / W) * 2 - 1 : 0
        const ty = ptr.inside ? -((ptr.y / H) * 2 - 1) : 0

        const ly = ptr.inside ? Math.max(-1, Math.min(1, (ptr.x / W) * 2 - 1)) : 0
        const lp = ptr.inside ? Math.max(-1, Math.min(1, (ptr.y / H) * 2 - 1)) : 0
        const headEase = reduce ? 1 : 1 - Math.exp(-dt * 5.2)
        look.yaw += (ly * 0.44 - look.yaw) * headEase
        look.pitch += (lp * 0.20 - look.pitch) * headEase

        const A = mix(P.hero, P.left, s.dolly)
        const burstT = reduce ? (s.burst > 0.5 ? 1 : 0) : easeIO(s.burst)
        const curPose = mix(A, P.right, burstT)
        const arcZ = Math.sin(Math.PI * burstT) * 0.55
        const z = curPose.z + arcZ
        camera.position.set(0, 0, z)

        rig.update({
          dt,
          time,
          reduce,
          ptrInside: ptr.inside,
          ndcX: tx,
          ndcY: ty,
          camera,
          poseX: curPose.x,
          poseY: curPose.y,
          poseYaw: curPose.yaw,
          poseFar: curPose.far,
          rise,
          tilt,
        })

        // Project the 3D hero model's exact screen width & eye-to-neck midline so KRISH / KUMAR stay locked symmetrically around it
        const heroFocal = H / (2 * Math.tan((camera.fov * Math.PI) / 360))
        const modelGapPx = (0.62 * heroFocal) / Math.max(1, P.hero.z)
        const modelMidWorldY = P.hero.y + 0.25 + rig.eyeFocusY - 0.14
        const modelMidY = H * 0.5 - (modelMidWorldY * heroFocal) / Math.max(1, P.hero.z)
        drawHeadline((1 - s.heroOut) * (goAt ? 1 : 0), reduce ? 1 : clamp01((it - 0.35) / 0.45), modelGapPx, modelMidY)

        if (renderer && loaded) {
          renderer.render(rig.scene, camera)
        }
      }
      let sec = footTop < H * 0.6 ? "contact" : uS < 0.9 ? "" : uS < 2.8 ? "about" : uS < 4.6 ? "what" : uS < 6.35 ? "career" : "education"
      if (narrow) {
        if (footTop < H * 0.65) sec = "contact"
        else if (sy < H * 0.55) sec = ""
        else {
          sec = "about"
          for (let i = 0; i < panes.length; i++) {
            const top = panes[i].el.offsetTop - sy
            if (top <= H * 0.45) sec = PANES[i].id
          }
        }
      }
      if (root.dataset.sec !== sec) {
        root.dataset.sec = sec
        root.querySelectorAll<HTMLElement>("a[data-sec]").forEach((a) => {
          if (a.dataset.sec === sec) a.setAttribute("aria-current", "location")
          else a.removeAttribute("aria-current")
        })
      }
    }

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(stage)
    const ro2 = new ResizeObserver(measure)
    panes.forEach((p) => ro2.observe(p.inner))
    document.fonts?.ready.then(measure)
    const io = new IntersectionObserver((es) => {
      visible = es[0]?.isIntersecting ?? true
      last = performance.now()
    })
    io.observe(track)
    raf = requestAnimationFrame(loop)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      ro2.disconnect()
      io.disconnect()
      window.removeEventListener("wheel", onWheel)
      window.removeEventListener("scroll", onNativeScroll)
      stage.removeEventListener("pointermove", onMove)
      stage.removeEventListener("pointerdown", onDown)
      stage.removeEventListener("pointerleave", onLeave)
      stage.removeEventListener("touchstart", onTouch)
      stage.removeEventListener("touchmove", onTouch)
      rig.dispose()
      renderer?.dispose()
    }
  }, [headline, points, modelUrl, assetBase])

  React.useEffect(() => {
    // closed, the menu is out of the tab order and the accessibility tree (React 18 has no inert prop)
    menuRef.current?.toggleAttribute("inert", !menu)
    if (!menu) return
    const firstLink = menuRef.current?.querySelector("a")
    const t = window.setTimeout(() => firstLink?.focus({ preventScroll: true }), 60)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      setMenu(false)
      menuBtnRef.current?.focus({ preventScroll: true })
    }
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node
      if (menuRef.current?.contains(n) || menuBtnRef.current?.contains(n)) return
      setMenu(false)
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onDown)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onDown)
    }
  }, [menu])

  const goto = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    if (id === "top") {
      window.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
    if (id === "contact") {
      footerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      return
    }
    if (rootRef.current?.dataset.size === "s") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
      return
    }
    const t = trackRef.current
    if (!t) return
    const top = t.getBoundingClientRect().top + window.scrollY
    const u = ANCHORS[id as keyof typeof ANCHORS]
    window.scrollTo({ top: top + (u * t.clientHeight) / TRACK, behavior: "smooth" })
  }

  const onGlow = (e: React.PointerEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-glow]")
    if (!t) return
    const r = t.getBoundingClientRect()
    t.style.setProperty("--mx", e.clientX - r.left + "px")
    t.style.setProperty("--my", e.clientY - r.top + "px")
  }

  const external = { target: "_blank", rel: "noopener noreferrer" } as const

  return (
    <div ref={rootRef} className={"pb-root" + (className ? " " + className : "")} style={style} onPointerMove={onGlow}>
      <style>{CSS}</style>
      <div ref={progRef} className="pb-prog" aria-hidden="true" />
      {booting && <Loader name={name} flags={flags} onDone={onDone} />}
      <div ref={trackRef} className="pb-track" style={{ height: "calc(" + TRACK + " * " + height + ")" }}>
        <div ref={stageRef} className="pb-stage" style={{ height }}>
          <div className="pb-ink" />
          <div className="pb-blob pb-b1" aria-hidden="true" />
          <div className="pb-blob pb-b2" aria-hidden="true" />
          <div className="pb-blob pb-b3" aria-hidden="true" />
          <canvas ref={headRef} className="pb-headline" aria-hidden="true" />
          <canvas ref={glRef} className="pb-gl" aria-hidden="true" />
          {!booting && charStatus === "loading" && (
            <div className="pb-char-state" role="status">
              <span className="pb-char-spin" aria-hidden="true" />
              <span>Loading 3D model{charProgress > 0 ? ` · ${Math.round(charProgress * 100)}%` : "…"}</span>
            </div>
          )}
          {!booting && (charStatus === "missing_model" || charStatus === "no_webgl") && (
            <div className="pb-char-state pb-char-miss" role="status">
              <b>{charStatus === "no_webgl" ? "WebGL unavailable" : "Rigged GLB model required"}</b>
              <span>
                {charStatus === "no_webgl"
                  ? "Interactive 3D view requires WebGL support."
                  : "Place a rigged Pixar-style .glb character at public/character.glb (with Head/Neck/Eye bones & blink morphs)."}
              </span>
            </div>
          )}

          <header className="pb-nav">
            <nav className="pb-pill" aria-label="Main">
              <button ref={menuBtnRef} type="button" className="pb-grid" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} aria-controls={menuId} onClick={() => setMenu((m) => !m)}>
                <span className="pb-dots" aria-hidden="true">
                  {Array.from({ length: 9 }, (_, i) => <i key={i} />)}
                </span>
              </button>
              <span className="pb-status">
                <i />
                {first} is building
              </span>
              <span className="pb-sep pb-wide" />
              {SECTIONS.map((x) => (
                <a key={x.id} className="pb-link pb-wide" data-sec={x.id} href={"#" + x.id} onClick={goto(x.id)}>{x.label}</a>
              ))}
              <span className="pb-sep pb-wide" />
              <a className="pb-ico" href={github} {...external} aria-label="GitHub profile" title="GitHub">
                <Brand d={GITHUB_PATH} size={16} />
              </a>
              <a className="pb-ico pb-cv" href={cvHref} download aria-label="Download CV" title="Download CV">
                <Stroke size={16}>
                  <path d="M7 3h7l5 5v13H7zM14 3v5h5M12 11.5v5.5m0 0l-2.4-2.4M12 17l2.4-2.4" />
                </Stroke>
              </a>
            </nav>
            <div id={menuId} ref={menuRef} className="pb-menu" role="dialog" aria-modal="false" aria-label="Menu" data-open={menu ? "" : undefined}>
              <ol>
                {SECTIONS.map((x, i) => (
                  <li key={x.id} style={{ transitionDelay: menu ? 60 + i * 45 + "ms" : "0ms" }}>
                    <a data-sec={x.id} href={"#" + x.id} onClick={(e) => { setMenu(false); goto(x.id)(e) }}>
                      <small>{"0" + (i + 1)}</small>
                      {x.label}
                      <span>{x.note}</span>
                    </a>
                  </li>
                ))}
              </ol>
              <div className="pb-menu-foot" style={{ transitionDelay: menu ? "300ms" : "0ms" }}>
                <a href={cvHref} download>Download CV</a>
                <span>New Delhi, IN</span>
              </div>
            </div>
          </header>

          <div ref={heroRef} className="pb-herowrap">
            <h1 className="pb-sr">{name}, AI founder and architect</h1>
            <div className="pb-hero">
              <div className="pb-badges">
                <span className="pb-chip pb-chipc"><i />AI Founder &amp; Architect</span>
                <span className="pb-meta">New Delhi, IN</span>
              </div>
              <p className="pb-tag">
                Building AI products
                <br />
                <span className="pb-grad">and automations that run themselves.</span>
              </p>
            </div>
            <div className="pb-scroll" aria-hidden="true">
              <span>Scroll</span>
              <i />
            </div>
          </div>

          <section data-pane data-acc="lilac" className="pb-pane pb-right" id="about" aria-label="About me">
            <div className="pb-flow">
              <div className="pb-pills"><span className="pb-chip pb-chipc"><i />About me</span><span className="pb-meta">New Delhi, IN</span></div>
              <h2 className="pb-h2 pb-xl">
                AI founder.
                <br />
                Architect. <span className="pb-grad">Builder.</span>
              </h2>
              <p className="pb-p">
                Hey, I&rsquo;m <b>{name}</b>. I dream up AI products, then build the systems that make them real. I founded <b>MuttuSwami</b>, I automate boring work with AI, and I cut videos whenever the creative itch hits.
              </p>
              <p className="pb-p">Right now it&rsquo;s BTech CSE (AI &amp; ML) at GTB4CEC, learning the theory so everything I ship gets sharper.</p>
              <div className="pb-tiles">
                <div className="pb-tile" data-glow style={{ "--t1": "#c7aaf3" } as React.CSSProperties}><small>Role</small><b>Founder &amp; Architect</b></div>
                <div className="pb-tile" data-glow style={{ "--t1": "#ff8a3d" } as React.CSSProperties}><small>Building</small><b>MuttuSwami</b></div>
                <div className="pb-tile" data-glow style={{ "--t1": "#5ce1e6" } as React.CSSProperties}><small>Studying</small><b>BTech CSE (AI &amp; ML)</b></div>
                <div className="pb-tile" data-glow style={{ "--t1": "#e7ec3c" } as React.CSSProperties}><small>Based in</small><b>New Delhi, India</b></div>
              </div>
              <a className="pb-gh" href={github} {...external}>
                <Brand d={GITHUB_PATH} size={18} />
                <span>github.com/krishkumar-ai</span>
              </a>
            </div>
          </section>

          <section data-pane data-acc="lime" className="pb-pane pb-right" id="what" aria-label="What I do">
            <div className="pb-flow">
              <div className="pb-pills"><span className="pb-chip pb-chipc"><i />What I do</span><span className="pb-meta">AI · automations · video</span></div>
              <h2 className="pb-h2 pb-xl">
                Ideas go in.
                <br />
                <span className="pb-grad">Products come out.</span>
              </h2>
              <div className="pb-do">
                <div className="pb-item" data-glow style={{ "--a1": "#c7aaf3", "--a2": "#ff7ad9" } as React.CSSProperties}>
                  <span className="pb-itile"><Stroke size={26}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18 16l.8 2.2L21 19l-2.2.8L18 22l-.8-2.2L15 19l2.2-.8z" /></Stroke></span>
                  <div>
                    <h3>AI products &amp; architecture</h3>
                    <p>From a rough idea to a working AI product: how the model behaves, the system underneath and the interface people see.</p>
                    <div className="pb-mini"><span>Product thinking</span><span>System design</span><span>Chatbots</span></div>
                  </div>
                </div>
                <div className="pb-item" data-glow style={{ "--a1": "#e7ec3c", "--a2": "#5ce1e6" } as React.CSSProperties}>
                  <span className="pb-itile"><Stroke size={26}><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="12" r="2.5" /><circle cx="6" cy="18" r="2.5" /><path d="M8.2 7.2l7.6 3.6M8.2 16.8l7.6-3.6" /></Stroke></span>
                  <div>
                    <h3>AI automations</h3>
                    <p>Workflows that take repetitive work off your plate, wired between the tools you already use so they keep running without you.</p>
                    <div className="pb-mini"><span>Workflows</span><span>Integrations</span><span>Less manual work</span></div>
                  </div>
                </div>
                <div className="pb-item" data-glow style={{ "--a1": "#ff8a3d", "--a2": "#ff4d8d" } as React.CSSProperties}>
                  <span className="pb-itile"><Stroke size={26}><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M17 10l4-2.5v9L17 14" /></Stroke></span>
                  <div>
                    <h3>Video editing</h3>
                    <p>Cuts, pacing and finishing for short and long videos, so the story lands exactly the way it was meant to.</p>
                    <div className="pb-mini"><span>Cuts</span><span>Pacing</span><span>Finishing</span></div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section data-pane data-acc="orange" className="pb-pane pb-left" id="career" aria-label="Career and experience">
            <div className="pb-flow">
              <div className="pb-pills"><span className="pb-chip pb-chipc"><i className="pb-live" />Career &amp; experience</span></div>
              <div className="pb-role">
                <span className="pb-logo" aria-hidden="true">M</span>
                <div>
                  <h2 className="pb-h2 pb-xl pb-founder"><span className="pb-grad">Founder</span></h2>
                  <p className="pb-sub">MuttuSwami <span className="pb-now"><i />Present</span></p>
                </div>
              </div>
              <p className="pb-p">
                MuttuSwami is a Hinglish AI roast chatbot, built purely for entertainment (18+). I founded it and lead the product direction, how the AI behaves and how the whole experience feels.
              </p>
              <div className="pb-win" aria-label="MuttuSwami interface">
                <div className="pb-wbar"><i /><i /><i /><span>muttuswami.com</span></div>
                {shot ? (
                  <img className="pb-shot" src={assetBase + "muttuswami.png"} alt="MuttuSwami chat interface" />
                ) : (
                  <div className="pb-wbody">
                    <div className="pb-whead">
                      <span className="pb-wlogo" aria-hidden="true">M</span>
                      <div><b>MuttuSwami</b><small><i />online · roast mode</small></div>
                      <em>18+</em>
                    </div>
                    <div className="pb-chat">
                      <div className="pb-msg pb-me pb-m1">Roast me, bhai</div>
                      <div className="pb-typing pb-t1" aria-hidden="true"><i /><i /><i /></div>
                      <div className="pb-msg pb-bot pb-m2">Tere phone mein paanch AI apps hain aur dimaag mein ek bhi plan nahi. Balance sahi hai 💀</div>
                      <div className="pb-msg pb-me pb-m3">Aur meri neend ka schedule?</div>
                      <div className="pb-typing pb-t2" aria-hidden="true"><i /><i /><i /></div>
                      <div className="pb-msg pb-bot pb-m4">Wo schedule nahi, missing person report hai 🔥</div>
                    </div>
                    <div className="pb-wins"><span>Type something to get roasted</span><b aria-hidden="true">↑</b></div>
                  </div>
                )}
              </div>
              <div className="pb-keys">
                <a className="pb-visit" href="https://www.muttuswami.com/" {...external}>Visit muttuswami.com <b aria-hidden="true">↗</b></a>
              </div>
            </div>
          </section>

          <section data-pane data-acc="cyan" className="pb-pane pb-left" id="education" aria-label="Education">
            <div className="pb-flow">
              <div className="pb-pills"><span className="pb-chip pb-chipc"><i />Education</span></div>
              <h2 className="pb-h2 pb-xl">
                Learning the
                <br />
                <span className="pb-grad">fundamentals.</span>
              </h2>
              <p className="pb-p">The theory underneath the things I build.</p>
              <div className="pb-tl">
                <div className="pb-box pb-cur" data-glow style={{ "--t1": "#5ce1e6" } as React.CSSProperties}>
                  <div className="pb-ch"><span className="pb-deg">BTech, Computer Science &amp; Engineering</span><span className="pb-badge pb-lime">2026 to 2030</span></div>
                  <p className="pb-sub">AI &amp; ML specialisation</p>
                  <p className="pb-p">GTB 4th Centenary Engineering College (GTB4CEC). Core computer science with a focus on artificial intelligence and machine learning. Currently pursuing.</p>
                </div>
                <div className="pb-box" data-glow style={{ "--t1": "#c7aaf3" } as React.CSSProperties}>
                  <div className="pb-ch"><span className="pb-deg">Class of 2025</span><span className="pb-badge">Completed</span></div>
                  <p className="pb-sub">Andhra Education Society, Janakpuri</p>
                  <p className="pb-p">School years that laid the base for everything after.</p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div className="pb-marq" aria-hidden="true">
        <div className="pb-mtrack">
          {[0, 1].map((k) => (
            <div key={k} className="pb-mset">
              {["AI Products", "Automations", "Video Editing", "MuttuSwami", "Founder", "New Delhi"].map((t, i) => (
                <span key={t} className={i % 2 ? "pb-mo" : ""}>{t}<em>✦</em></span>
              ))}
            </div>
          ))}
        </div>
      </div>

      <footer ref={footerRef} className="pb-footer" id="contact">
        <div className="pb-fmain">
          <div className="pb-fcall">
            <span className="pb-chip"><i />Contact me</span>
            <h2 className="pb-h2">
              Have an idea or a project?
              <br />
              <span className="pb-grad">Let&rsquo;s talk.</span>
            </h2>
            <div className="pb-soc">
              <a href={linkedin} {...external} aria-label="LinkedIn" title="LinkedIn" data-brand="linkedin"><Brand d={LINKEDIN_PATH} size={28} /></a>
              <a href={gmail} {...external} aria-label="Gmail" title="Gmail" data-brand="gmail"><Brand d={GMAIL_PATH} size={28} /></a>
            </div>
            <a className="pb-phone" href={"tel:" + phone}>
              <Stroke size={13}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></Stroke>
              {phoneLabel}
            </a>
          </div>
          <nav className="pb-fcols" aria-label="Footer">
            <div>
              <h3>Sections</h3>
              {SECTIONS.filter((x) => x.id !== "contact").map((x) => <a key={x.id} href={"#" + x.id} onClick={goto(x.id)}>{x.label}</a>)}
            </div>
            <div>
              <h3>Elsewhere</h3>
              <a href={github} {...external}>GitHub</a>
              <a href={cvHref} download>Download CV</a>
              <span>New Delhi, IN</span>
            </div>
          </nav>
        </div>
        <div className="pb-fbar">
          <span>© 2026 {name}</span>
          <a href="#top" onClick={goto("top")}>Back to top <b aria-hidden="true">↑</b></a>
        </div>
      </footer>
    </div>
  )
}

const SANS = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

const CSS = `
.pb-root{--pb-ink:#0a0a0c;--pb-text:#f1f0f4;--pb-mute:#8f8e98;--pb-line:rgba(255,255,255,.08);--pb-lilac:#c7aaf3;--pb-lime:#e7ec3c;--pb-k:1;
position:relative;width:100%;background:var(--pb-ink);color:var(--pb-text);font-family:${SANS};-webkit-font-smoothing:antialiased;overflow-x:clip}
.pb-root *{box-sizing:border-box}
.pb-root img{max-width:none;display:block}
.pb-root :where(a,button){color:inherit;text-decoration:none;font:inherit;background:none;border:0;padding:0;cursor:pointer}
.pb-root :where(h1,h2,h3,p,figure,dl,dd){margin:0}
.pb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pb-track{position:relative}
.pb-stage{position:sticky;top:0;overflow:hidden;width:100%}
.pb-ink{position:absolute;inset:0;background:radial-gradient(120% 90% at 50% 70%,#141418 0%,var(--pb-ink) 60%)}
.pb-headline,.pb-gl{position:absolute;inset:0;width:100%;height:100%;display:block;will-change:opacity}

/* loader: the name is built from pixel cells, then the curtain lifts */
.pb-loader{position:fixed;inset:0;z-index:100;background:var(--pb-ink);transition:transform .9s cubic-bezier(.76,0,.24,1),border-radius .9s cubic-bezier(.76,0,.24,1);will-change:transform}
.pb-loader.pb-out{transform:translate3d(0,-101%,0);border-radius:0 0 50% 50%/0 0 9vh 9vh}
.pb-loader-cv{position:absolute;inset:0;width:100%;height:100%;display:block}
.pb-loader-foot{position:absolute;left:0;right:0;bottom:9vh;display:flex;flex-direction:column;align-items:center;gap:14px;font-size:13px;color:#d6d6de;font-variant-numeric:tabular-nums}
.pb-loader-foot small{margin-left:1px;color:var(--pb-mute)}
.pb-loader-line{display:block;width:min(240px,52vw);height:2px;border-radius:2px;background:rgba(255,255,255,.1);overflow:hidden}
.pb-loader-line i{display:block;width:100%;height:100%;background:var(--pb-lime);transform-origin:0 50%;transform:scaleX(0)}

/* nav */
.pb-nav{position:absolute;top:calc(18px * var(--pb-k));left:0;right:0;display:flex;justify-content:center;z-index:5;pointer-events:none}
.pb-pill{pointer-events:auto;display:flex;align-items:center;gap:calc(14px * var(--pb-k));height:calc(46px * var(--pb-k));padding:0 calc(6px * var(--pb-k));border-radius:calc(14px * var(--pb-k));background:rgba(20,20,26,.94);border:1px solid rgba(255,255,255,.10);box-shadow:0 8px 28px rgba(0,0,0,.45);font-size:calc(13px * var(--pb-k));white-space:nowrap}
.pb-grid{display:grid;place-items:center;width:calc(34px * var(--pb-k));height:calc(34px * var(--pb-k));border-radius:calc(9px * var(--pb-k));background:rgba(255,255,255,.07);color:#bdbcc6;transition:background .3s,color .3s}
.pb-grid[aria-expanded=true]{background:var(--pb-lime);color:#121208}
.pb-grid:focus-visible,.pb-root a:focus-visible,.pb-root button:focus-visible{outline:2px solid var(--pb-lilac);outline-offset:2px}
.pb-dots{position:relative;display:block;width:14px;height:14px}
.pb-dots i{position:absolute;width:2.6px;height:2.6px;border-radius:.7px;background:currentColor;transition:transform .45s cubic-bezier(.65,0,.35,1),opacity .3s}
.pb-dots i:nth-child(3n+1){left:.2px}.pb-dots i:nth-child(3n+2){left:5.7px}.pb-dots i:nth-child(3n){left:11.2px}
.pb-dots i:nth-child(-n+3){top:.2px}.pb-dots i:nth-child(n+4):nth-child(-n+6){top:5.7px}.pb-dots i:nth-child(n+7){top:11.2px}
.pb-grid[aria-expanded=true] .pb-dots i:nth-child(1){transform:translate(2.75px,2.75px)}
.pb-grid[aria-expanded=true] .pb-dots i:nth-child(3){transform:translate(-2.75px,2.75px)}
.pb-grid[aria-expanded=true] .pb-dots i:nth-child(7){transform:translate(2.75px,-2.75px)}
.pb-grid[aria-expanded=true] .pb-dots i:nth-child(9){transform:translate(-2.75px,-2.75px)}
.pb-grid[aria-expanded=true] .pb-dots i:nth-child(2n){opacity:0;transform:scale(.3)}
.pb-menu{position:absolute;top:calc(54px * var(--pb-k));left:50%;width:min(calc(100% - 32px),calc(360px * var(--pb-k)));transform:translate(-50%,-8px) scale(.97);transform-origin:50% 0;opacity:0;visibility:hidden;pointer-events:auto;padding:calc(8px * var(--pb-k));border-radius:calc(16px * var(--pb-k));background:rgba(26,26,31,.94);border:1px solid var(--pb-line);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 24px 60px -20px rgba(0,0,0,.7);transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .3s,visibility 0s .45s}
.pb-menu[data-open]{transform:translate(-50%,0) scale(1);opacity:1;visibility:visible;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .3s,visibility 0s}
.pb-menu ol{list-style:none;margin:0;padding:0}
.pb-menu li{opacity:0;transform:translateY(6px);transition:opacity .35s,transform .45s cubic-bezier(.2,.8,.2,1)}
.pb-menu[data-open] li,.pb-menu[data-open] .pb-menu-foot{opacity:1;transform:none}
.pb-menu li a{display:grid;grid-template-columns:calc(30px * var(--pb-k)) 1fr;align-items:baseline;column-gap:4px;padding:calc(11px * var(--pb-k)) calc(12px * var(--pb-k));border-radius:calc(10px * var(--pb-k));font-size:calc(21px * var(--pb-k));letter-spacing:-.01em;color:#f1f0f4;transition:background .25s}
.pb-menu li a small{font-size:calc(11px * var(--pb-k));color:var(--pb-mute);font-variant-numeric:tabular-nums}
.pb-menu li a span{grid-column:2;font-size:calc(12px * var(--pb-k));color:var(--pb-mute);letter-spacing:0;margin-top:2px}
.pb-menu li a[aria-current]{background:rgba(255,255,255,.06)}
.pb-menu li a[aria-current] small{color:var(--pb-lime)}
.pb-menu-foot{display:flex;justify-content:space-between;gap:12px;margin-top:calc(6px * var(--pb-k));padding:calc(12px * var(--pb-k)) calc(12px * var(--pb-k)) calc(6px * var(--pb-k));border-top:1px solid var(--pb-line);font-size:calc(12px * var(--pb-k));color:var(--pb-mute);opacity:0;transform:translateY(6px);transition:opacity .35s,transform .45s cubic-bezier(.2,.8,.2,1)}
.pb-menu-foot a{color:#e9e8ee}
.pb-sep{width:1px;height:calc(16px * var(--pb-k));background:var(--pb-line)}
.pb-status{display:inline-flex;align-items:center;gap:8px;color:#bcbbc5}
.pb-status i,.pb-chip i{width:6px;height:6px;border-radius:50%;background:#8fd9a8;box-shadow:0 0 0 3px rgba(143,217,168,.14);animation:pb-blink 2.4s ease-in-out infinite}
.pb-link{position:relative;color:#c9c8d1;transition:color .25s}
.pb-link::after{content:'';position:absolute;left:50%;bottom:calc(-9px * var(--pb-k));width:4px;height:4px;margin-left:-2px;border-radius:50%;background:var(--pb-lime);transform:scale(0);transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.pb-link[aria-current]{color:#fff}
.pb-link[aria-current]::after{transform:scale(1)}
.pb-ico{display:grid;place-items:center;width:calc(34px * var(--pb-k));height:calc(34px * var(--pb-k));border-radius:calc(9px * var(--pb-k));background:rgba(255,255,255,.07);color:#cfcdd6;transition:background .3s,color .3s,transform .3s cubic-bezier(.2,.8,.2,1)}
.pb-ico.pb-cv{background:var(--pb-lime);color:#121208}
.pb-root[data-size=m] .pb-status{display:none}
.pb-root[data-size=s] .pb-wide,.pb-root[data-size=s] .pb-status,.pb-root[data-size=s] .pb-sep{display:none}
.pb-root[data-size=s] .pb-pill{gap:10px}

/* arrival: the chrome comes in beats once the loader has lifted */
.pb-pill,.pb-badges,.pb-tag,.pb-scroll{opacity:0;transform:translateY(10px);transition:opacity .9s cubic-bezier(.2,.8,.2,1),transform 1s cubic-bezier(.2,.8,.2,1)}
.pb-pill{transform:translateY(-10px)}
.pb-root[data-ready] .pb-pill,.pb-root[data-ready] .pb-badges,.pb-root[data-ready] .pb-tag,.pb-root[data-ready] .pb-scroll{opacity:1;transform:none}
.pb-root[data-ready] .pb-pill{transition-delay:.9s}
.pb-root[data-ready] .pb-badges{transition-delay:1.5s}
.pb-root[data-ready] .pb-tag{transition-delay:1.8s}
.pb-root[data-ready] .pb-scroll{transition-delay:2.4s}

/* hero */
.pb-herowrap{position:absolute;inset:0;z-index:3;pointer-events:none;will-change:transform,opacity}
.pb-hero{position:absolute;left:calc(40px * var(--pb-k));bottom:calc(40px * var(--pb-k));width:min(34%,calc(430px * var(--pb-k)));pointer-events:auto}
.pb-badges,.pb-pills{display:flex;align-items:center;gap:12px;margin-bottom:calc(14px * var(--pb-k))}
.pb-chip{display:inline-flex;align-items:center;gap:8px;height:calc(28px * var(--pb-k));padding:0 calc(11px * var(--pb-k));border-radius:calc(8px * var(--pb-k));background:rgba(255,255,255,.08);border:1px solid var(--pb-line);font-size:calc(12px * var(--pb-k));color:#e6e5eb;white-space:nowrap}
.pb-meta{font-size:calc(12px * var(--pb-k));color:var(--pb-mute);white-space:nowrap}
.pb-tag{font-size:calc(22px * var(--pb-k));line-height:1.22;letter-spacing:-.01em;color:#f3f2f6}
.pb-tag span,.pb-h2 span{color:var(--pb-mute)}
.pb-scroll{position:absolute;right:calc(40px * var(--pb-k));bottom:calc(40px * var(--pb-k));display:flex;align-items:center;gap:12px;font-size:calc(12px * var(--pb-k));color:var(--pb-mute)}
.pb-scroll i{position:relative;display:block;width:1px;height:calc(44px * var(--pb-k));background:var(--pb-line);overflow:hidden}
.pb-scroll i::after{content:'';position:absolute;left:0;top:0;width:1px;height:40%;background:var(--pb-lime);animation:pb-drop 2s cubic-bezier(.6,0,.4,1) infinite}
.pb-root[data-size=s] .pb-hero{left:16px;bottom:22px;width:min(calc(100% - 32px),420px)}
.pb-root[data-size=s] .pb-tag{font-size:20px}
.pb-root[data-size=s] .pb-scroll{display:none}

/* panes */
.pb-pane{position:absolute;top:calc(90px * var(--pb-k));bottom:0;z-index:3;overflow:hidden;contain:layout style paint}
.pb-right{left:54%;right:calc(40px * var(--pb-k))}
.pb-left{left:calc(40px * var(--pb-k));right:54%}
.pb-flow{position:absolute;left:0;right:0;top:0;display:flex;flex-direction:column;gap:calc(18px * var(--pb-k));padding:calc(4px * var(--pb-k)) 0 calc(28px * var(--pb-k));will-change:transform}
.pb-flow .pb-pills{margin:0}
.pb-h2{font-size:calc(30px * var(--pb-k));line-height:1.22;font-weight:400;letter-spacing:-.018em;color:#f4f3f7;text-wrap:balance}
.pb-h2s{font-size:calc(26px * var(--pb-k))}
.pb-p{max-width:calc(520px * var(--pb-k));font-size:calc(15px * var(--pb-k));line-height:1.6;color:#a9a8b2}
.pb-p b{font-weight:500;color:#f1f0f4}
.pb-sub{font-size:calc(14px * var(--pb-k));color:#d3d2da}
.pb-sub span{color:var(--pb-mute)}
.pb-box{display:flex;flex-direction:column;gap:calc(10px * var(--pb-k));padding:calc(18px * var(--pb-k));border-radius:calc(18px * var(--pb-k));background:rgba(28,28,33,.86);border:1px solid var(--pb-line)}
.pb-ch{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:calc(14px * var(--pb-k));color:#ecebf1}
.pb-badge{display:inline-flex;align-items:center;height:calc(26px * var(--pb-k));padding:0 calc(10px * var(--pb-k));border-radius:calc(8px * var(--pb-k));background:rgba(255,255,255,.08);font-size:calc(12px * var(--pb-k));color:#d5d4dc;white-space:nowrap}
.pb-lime{color:var(--pb-lime)}
.pb-chip i.pb-live{background:var(--pb-lime);box-shadow:0 0 0 3px rgba(231,236,60,.14)}
.pb-facts{gap:0;max-width:calc(520px * var(--pb-k));padding-top:calc(6px * var(--pb-k));padding-bottom:calc(6px * var(--pb-k))}
.pb-facts>div{display:flex;justify-content:space-between;gap:16px;padding:calc(11px * var(--pb-k)) 0;font-size:calc(13px * var(--pb-k));border-top:1px solid var(--pb-line)}
.pb-facts>div:first-child{border-top:0}
.pb-facts dt{color:var(--pb-mute)}
.pb-facts dd{color:#ecebf1;text-align:right}
.pb-facts a{color:var(--pb-lilac)}
.pb-do{display:flex;flex-direction:column;gap:calc(12px * var(--pb-k))}
.pb-item{display:grid;grid-template-columns:calc(46px * var(--pb-k)) 1fr;gap:calc(16px * var(--pb-k));align-items:start;padding:calc(16px * var(--pb-k));border-radius:calc(18px * var(--pb-k));background:rgba(28,28,33,.86);border:1px solid var(--pb-line)}
.pb-itile{display:grid;place-items:center;width:calc(46px * var(--pb-k));height:calc(46px * var(--pb-k));border-radius:calc(13px * var(--pb-k));background:rgba(199,170,243,.12);color:var(--pb-lilac)}
.pb-item h3{font-size:calc(17px * var(--pb-k));font-weight:500;letter-spacing:-.01em;color:#f4f3f7;margin-bottom:calc(5px * var(--pb-k))}
.pb-item p{font-size:calc(14px * var(--pb-k));line-height:1.55;color:#a9a8b2}
.pb-role{display:flex;align-items:center;gap:calc(14px * var(--pb-k))}
.pb-logo{display:grid;place-items:center;width:calc(52px * var(--pb-k));height:calc(52px * var(--pb-k));border-radius:calc(14px * var(--pb-k));background:#ff5a3c;color:#140806;font-size:calc(24px * var(--pb-k));font-weight:700}
.pb-win{border-radius:calc(16px * var(--pb-k));overflow:hidden;background:#080808;border:1px solid var(--pb-line);box-shadow:0 24px 60px -24px rgba(0,0,0,.8)}
.pb-wbar{display:flex;align-items:center;gap:6px;height:calc(32px * var(--pb-k));padding:0 calc(12px * var(--pb-k));background:#121214;border-bottom:1px solid var(--pb-line)}
.pb-wbar i{width:8px;height:8px;border-radius:50%;background:#34343a}
.pb-wbar span{margin-left:calc(10px * var(--pb-k));font-size:calc(11px * var(--pb-k));color:var(--pb-mute)}
.pb-wbody{display:flex;flex-direction:column;gap:calc(9px * var(--pb-k));padding:calc(14px * var(--pb-k))}
.pb-whead{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding-bottom:calc(6px * var(--pb-k))}
.pb-whead b{font-size:calc(15px * var(--pb-k));font-weight:600;color:#fff}
.pb-whead em{font-style:normal;font-size:calc(10px * var(--pb-k));color:var(--pb-mute)}
.pb-msg{max-width:82%;padding:calc(9px * var(--pb-k)) calc(12px * var(--pb-k));border-radius:calc(14px * var(--pb-k));font-size:calc(13px * var(--pb-k));line-height:1.45}
.pb-me{align-self:flex-end;background:#ff5a3c;color:#140806;border-bottom-right-radius:4px}
.pb-bot{align-self:flex-start;background:#1a1a1d;border:1px solid var(--pb-line);color:#e9e8ee;border-bottom-left-radius:4px}
.pb-wins{display:flex;justify-content:space-between;align-items:center;margin-top:calc(4px * var(--pb-k));height:calc(38px * var(--pb-k));padding:0 calc(6px * var(--pb-k)) 0 calc(14px * var(--pb-k));border-radius:calc(12px * var(--pb-k));background:#141416;border:1px solid var(--pb-line);font-size:calc(12px * var(--pb-k));color:var(--pb-mute)}
.pb-wins b{display:grid;place-items:center;width:calc(28px * var(--pb-k));height:calc(28px * var(--pb-k));border-radius:calc(8px * var(--pb-k));background:#ff5a3c;color:#140806;font-weight:600}
.pb-shot{width:100%;height:auto}
.pb-keys{display:flex;flex-wrap:wrap;gap:calc(8px * var(--pb-k))}
.pb-keys>*{display:inline-flex;align-items:center;gap:8px;height:calc(36px * var(--pb-k));padding:0 calc(14px * var(--pb-k));border-radius:calc(10px * var(--pb-k));background:rgba(255,255,255,.07);border:1px solid var(--pb-line);font-size:calc(13px * var(--pb-k));color:#dedde4;white-space:nowrap;transition:background .3s}
.pb-tl{position:relative;display:flex;flex-direction:column;gap:calc(14px * var(--pb-k));padding-left:calc(24px * var(--pb-k))}
.pb-tl::before{content:'';position:absolute;left:5px;top:22px;bottom:22px;width:1px;background:var(--pb-line)}
.pb-tl>.pb-box{position:relative}
.pb-tl>.pb-box::before{content:'';position:absolute;left:calc(-24px * var(--pb-k));top:calc(24px * var(--pb-k));width:11px;height:11px;border-radius:50%;background:#4a4952;box-shadow:0 0 0 4px var(--pb-ink)}
.pb-tl>.pb-cur::before{background:var(--pb-lime)}
.pb-root[data-size=s] .pb-track{height:auto !important}
.pb-root[data-size=s] .pb-stage{position:relative;height:auto !important;padding-top:100svh;overflow:visible}
.pb-root[data-size=s] .pb-ink,.pb-root[data-size=s] .pb-headline,.pb-root[data-size=s] .pb-gl,.pb-root[data-size=s] .pb-herowrap{height:100svh;bottom:auto}
.pb-root[data-size=s] .pb-nav{position:fixed;top:max(14px,env(safe-area-inset-top));z-index:40}
.pb-root[data-size=s] .pb-pane{position:relative;top:auto;bottom:auto;left:auto;right:auto;width:100%;max-width:560px;margin:0 auto;padding:44px 18px 24px;background:var(--pb-ink);overflow:visible;visibility:visible !important;opacity:1 !important;scroll-margin-top:76px;border-top:1px solid var(--pb-line)}
.pb-root[data-size=s] .pb-flow{position:relative;transform:none !important;padding:0;gap:18px}
.pb-root[data-size=s] .pb-char-state{top:50svh}
.pb-root[data-short] .pb-pane{bottom:56px}
.pb-root[data-size=m] .pb-right{left:52%}
.pb-root[data-size=m] .pb-left{right:52%}
.pb-root[data-size=s] .pb-h2{font-size:22px}
.pb-root[data-size=s] .pb-h2s{font-size:20px}
.pb-root[data-size=s] .pb-p{font-size:14px}

/* contact (footer) */
.pb-footer{position:relative;padding:calc(88px * var(--pb-k)) calc(40px * var(--pb-k)) calc(28px * var(--pb-k));border-top:1px solid var(--pb-line);background:radial-gradient(70% 120% at 0% 0%,rgba(199,170,243,.07),transparent 60%),var(--pb-ink);font-size:calc(13px * var(--pb-k));color:var(--pb-mute)}
.pb-fmain{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:calc(48px * var(--pb-k));align-items:end}
.pb-fcall{display:flex;flex-direction:column;align-items:flex-start;gap:calc(22px * var(--pb-k))}
.pb-fcall .pb-h2{font-size:calc(42px * var(--pb-k))}
.pb-soc{display:flex;gap:calc(14px * var(--pb-k))}
.pb-soc a{display:grid;place-items:center;width:calc(68px * var(--pb-k));height:calc(68px * var(--pb-k));border-radius:calc(20px * var(--pb-k));background:rgba(255,255,255,.06);border:1px solid var(--pb-line);color:#f1f0f4;transition:transform .4s cubic-bezier(.2,.8,.2,1),background .3s,color .3s,border-color .3s}
.pb-phone{display:inline-flex;align-items:center;gap:8px;font-size:calc(13px * var(--pb-k));color:var(--pb-mute);font-variant-numeric:tabular-nums;transition:color .25s}
.pb-fcols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:calc(24px * var(--pb-k))}
.pb-fcols div{display:flex;flex-direction:column;align-items:flex-start;gap:calc(10px * var(--pb-k));min-width:0}
.pb-fcols h3{font-size:calc(11px * var(--pb-k));font-weight:500;letter-spacing:.02em;color:var(--pb-mute);margin-bottom:calc(4px * var(--pb-k))}
.pb-fcols a{color:#f1f0f4;overflow-wrap:anywhere;transition:color .25s}
.pb-fbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:calc(64px * var(--pb-k));padding-top:calc(20px * var(--pb-k));border-top:1px solid var(--pb-line)}
.pb-fbar a{color:#e9e8ee}
.pb-fbar a b{display:inline-block;transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.pb-root[data-size=s] .pb-footer,.pb-root[data-size=m] .pb-footer{padding:56px 16px 72px}
.pb-root[data-size=s] .pb-fmain{grid-template-columns:1fr;gap:40px}
.pb-root[data-size=s] .pb-fcall .pb-h2{font-size:30px}
.pb-root[data-size=s] .pb-fbar,.pb-root[data-size=m] .pb-fbar{flex-direction:column;align-items:flex-start;margin-top:40px}
@keyframes pb-blink{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes pb-drop{0%{transform:translateY(-100%)}100%{transform:translateY(260%)}}
@media (hover:hover) and (pointer:fine){
.pb-link:hover{color:#fff}.pb-fbar a:hover b{transform:translateY(-3px)}.pb-fcols a:hover{color:var(--pb-lime)}
.pb-menu li a:hover{background:rgba(255,255,255,.06)}.pb-grid:hover{color:#fff}
.pb-ico:hover{background:rgba(255,255,255,.14);color:#fff;transform:translateY(-1px)}.pb-ico.pb-cv:hover{background:#f0f56a;color:#121208}
.pb-keys>*:hover{background:rgba(255,255,255,.12)}.pb-facts a:hover{text-decoration:underline}
.pb-soc a:hover{transform:translateY(-4px)}
.pb-soc a[data-brand=linkedin]:hover{background:#0a66c2;border-color:#0a66c2;color:#fff}
.pb-soc a[data-brand=gmail]:hover{background:#ea4335;border-color:#ea4335;color:#fff}
.pb-phone:hover{color:#f1f0f4}
}
@media (prefers-reduced-motion:reduce){.pb-status i,.pb-chip i,.pb-scroll i::after{animation:none}.pb-pill,.pb-badges,.pb-tag,.pb-scroll,.pb-menu,.pb-menu li,.pb-menu-foot,.pb-dots i,.pb-loader{transition:none}}

/* ---------- colour, display type and motion layer ---------- */
.pb-root{--pb-orange:#ff6a3d;--pb-pink:#ff7ad9;--pb-cyan:#5ce1e6;--pb-disp:'Bricolage Grotesque','Inter',ui-sans-serif,system-ui,sans-serif}
@property --ang{syntax:'<angle>';inherits:false;initial-value:0deg}
.pb-pane[data-acc=lilac]{--a1:#c7aaf3;--a2:#ff7ad9}
.pb-pane[data-acc=lime]{--a1:#e7ec3c;--a2:#5ce1e6}
.pb-pane[data-acc=orange]{--a1:#ff8a3d;--a2:#ff4d8d}
.pb-pane[data-acc=cyan]{--a1:#5ce1e6;--a2:#c7aaf3}
.pb-hero,.pb-footer{--a1:#e7ec3c;--a2:#ff7ad9}
.pb-h2,.pb-tag,.pb-item h3,.pb-logo,.pb-whead b,.pb-tile b,.pb-deg{font-family:var(--pb-disp)}
.pb-grad{background:linear-gradient(90deg,var(--a1,#e7ec3c),var(--a2,#c7aaf3),var(--a1,#e7ec3c));background-size:220% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;animation:pb-shine 5s linear infinite}
.pb-h2 span.pb-grad,.pb-tag span.pb-grad{color:transparent}
.pb-chipc{color:#fff;border-color:color-mix(in srgb,var(--a1,#e7ec3c) 50%,transparent);background:color-mix(in srgb,var(--a1,#e7ec3c) 14%,transparent);font-weight:500}
.pb-chipc i{background:var(--a1,#8fd9a8);box-shadow:0 0 0 3px color-mix(in srgb,var(--a1,#8fd9a8) 25%,transparent)}
.pb-chip{font-size:calc(13px * var(--pb-k));height:calc(30px * var(--pb-k))}
.pb-meta{font-size:calc(13px * var(--pb-k))}
.pb-tag{font-size:calc(27px * var(--pb-k));font-weight:600;letter-spacing:-.02em;line-height:1.18}
.pb-h2{font-size:calc(34px * var(--pb-k));font-weight:600;letter-spacing:-.03em;line-height:1.1}
.pb-xl{font-size:calc(46px * var(--pb-k));font-weight:700;letter-spacing:-.035em;line-height:1.04}
.pb-p{font-size:calc(17px * var(--pb-k));line-height:1.6;color:#b6b5bf;max-width:calc(560px * var(--pb-k))}
.pb-p b{color:#fff;font-weight:600}
.pb-flow{gap:calc(20px * var(--pb-k))}
.pb-sub{font-size:calc(15px * var(--pb-k))}

/* ambient light behind everything (static GPU-friendly gradients, no per-frame full-viewport repaint) */
.pb-blob{position:absolute;width:70vmax;height:70vmax;border-radius:50%;pointer-events:none;opacity:.55}
.pb-b1{left:-25vmax;top:-30vmax;background:radial-gradient(closest-side,rgba(199,170,243,.34),transparent 70%)}
.pb-b2{right:-30vmax;bottom:-35vmax;background:radial-gradient(closest-side,rgba(231,236,60,.20),transparent 70%)}
.pb-b3{right:5vmax;top:-30vmax;width:55vmax;height:55vmax;background:radial-gradient(closest-side,rgba(255,106,61,.20),transparent 70%)}
.pb-prog{position:fixed;left:0;top:0;height:3px;width:100%;z-index:90;transform-origin:0 50%;transform:scaleX(0);background:linear-gradient(90deg,#e7ec3c,#ff7ad9,#c7aaf3,#5ce1e6);pointer-events:none}

/* about: tiles */
.pb-tiles{display:grid;grid-template-columns:1fr 1fr;gap:calc(12px * var(--pb-k));max-width:calc(560px * var(--pb-k))}
.pb-tile,.pb-item,.pb-tl>.pb-box{position:relative;overflow:hidden}
.pb-tile{display:flex;flex-direction:column;gap:6px;padding:calc(16px * var(--pb-k)) calc(18px * var(--pb-k));border-radius:calc(18px * var(--pb-k));background:linear-gradient(160deg,color-mix(in srgb,var(--t1) 16%,rgba(24,24,29,.92)),rgba(24,24,29,.9) 70%);border:1px solid color-mix(in srgb,var(--t1) 38%,transparent);transition:transform .45s cubic-bezier(.2,.8,.2,1)}
.pb-tile small{font-size:calc(12px * var(--pb-k));color:color-mix(in srgb,var(--t1) 80%,#fff);letter-spacing:.01em}
.pb-tile b{font-size:calc(18px * var(--pb-k));font-weight:600;color:#fff;letter-spacing:-.015em}
.pb-gh{display:inline-flex;align-items:center;gap:calc(10px * var(--pb-k));align-self:flex-start;height:calc(42px * var(--pb-k));padding:0 calc(18px * var(--pb-k)) 0 calc(14px * var(--pb-k));border-radius:99px;background:#f1f0f4;color:#0a0a0c;font-size:calc(14px * var(--pb-k));font-weight:600;transition:transform .4s cubic-bezier(.2,.8,.2,1),box-shadow .4s}

/* what i do: cards with a travelling light on the border */
.pb-item{grid-template-columns:calc(58px * var(--pb-k)) 1fr;gap:calc(18px * var(--pb-k));padding:calc(20px * var(--pb-k));border-radius:calc(22px * var(--pb-k));background:rgba(22,22,27,.9);border:0;transition:transform .45s cubic-bezier(.2,.8,.2,1)}
.pb-item::before{content:'';position:absolute;inset:0;border-radius:inherit;padding:1.5px;background:linear-gradient(135deg,rgba(255,255,255,.08),var(--a1) 45%,var(--a2) 80%,rgba(255,255,255,.08));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.pb-pane[data-hidden] .pb-item::before,.pb-pane[data-hidden] .pb-itile{animation-play-state:paused}
.pb-itile{width:calc(58px * var(--pb-k));height:calc(58px * var(--pb-k));border-radius:calc(17px * var(--pb-k));background:linear-gradient(140deg,var(--a1),var(--a2));color:#0d0d10;box-shadow:0 10px 30px -8px color-mix(in srgb,var(--a1) 70%,transparent);animation:pb-bob 4.5s ease-in-out infinite}
.pb-item h3{font-size:calc(21px * var(--pb-k));font-weight:600;letter-spacing:-.02em}
.pb-item p{font-size:calc(15px * var(--pb-k));line-height:1.55;color:#b0afb9}
.pb-mini{display:flex;flex-wrap:wrap;gap:6px;margin-top:calc(12px * var(--pb-k))}
.pb-mini span{padding:4px 10px;border-radius:99px;font-size:calc(12px * var(--pb-k));color:#fff;background:color-mix(in srgb,var(--a1) 16%,transparent);border:1px solid color-mix(in srgb,var(--a1) 35%,transparent)}

/* spotlight that follows the pointer */
[data-glow]::after{content:'';position:absolute;inset:0;border-radius:inherit;background:radial-gradient(240px circle at var(--mx,50%) var(--my,50%),rgba(255,255,255,.12),transparent 65%);opacity:0;transition:opacity .35s;pointer-events:none}

/* career */
.pb-founder{font-size:calc(54px * var(--pb-k));line-height:1}
.pb-logo{width:calc(68px * var(--pb-k));height:calc(68px * var(--pb-k));border-radius:calc(20px * var(--pb-k));font-size:calc(34px * var(--pb-k));background:linear-gradient(140deg,#ff8a3d,#ff4d8d);color:#fff;box-shadow:0 14px 40px -10px rgba(255,90,60,.7);animation:pb-bob 5s ease-in-out infinite}
.pb-role{gap:calc(18px * var(--pb-k))}
.pb-now{display:inline-flex;align-items:center;gap:6px;margin-left:8px;padding:2px 10px;border-radius:99px;background:rgba(143,217,168,.14);color:#9fe8b8;font-size:calc(12px * var(--pb-k))}
.pb-now i{width:6px;height:6px;border-radius:50%;background:#8fd9a8;animation:pb-blink 1.8s infinite}
.pb-win{border:1px solid rgba(255,138,61,.3);box-shadow:0 30px 80px -30px rgba(255,90,60,.45),0 0 0 1px rgba(255,255,255,.03)}
.pb-whead{align-items:center;justify-content:flex-start;gap:calc(12px * var(--pb-k));padding-bottom:calc(10px * var(--pb-k));border-bottom:1px solid var(--pb-line)}
.pb-whead>div{display:flex;flex-direction:column;gap:2px;flex:1}
.pb-whead b{font-size:calc(18px * var(--pb-k));font-weight:700;letter-spacing:-.02em}
.pb-whead small{display:flex;align-items:center;gap:6px;font-size:calc(11px * var(--pb-k));color:#9fe8b8}
.pb-whead small i{width:6px;height:6px;border-radius:50%;background:#8fd9a8;animation:pb-blink 1.6s infinite}
.pb-whead em{padding:3px 8px;border-radius:7px;background:rgba(255,90,60,.16);color:#ff9a7c;font-size:calc(11px * var(--pb-k));font-weight:600}
.pb-wlogo{display:grid;place-items:center;width:calc(36px * var(--pb-k));height:calc(36px * var(--pb-k));border-radius:calc(11px * var(--pb-k));background:linear-gradient(140deg,#ff8a3d,#ff4d8d);color:#fff;font-weight:800;font-family:var(--pb-disp)}
.pb-chat{display:flex;flex-direction:column;gap:calc(10px * var(--pb-k));min-height:calc(190px * var(--pb-k));padding:calc(6px * var(--pb-k)) 0}
.pb-msg{font-size:calc(15px * var(--pb-k));line-height:1.45;opacity:0;animation-duration:14s;animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.2,.8,.2,1)}
.pb-me{background:linear-gradient(135deg,#ff8a3d,#ff4d5e);color:#fff;font-weight:500;box-shadow:0 8px 24px -10px rgba(255,90,60,.8)}
.pb-bot{background:#17171a;border:1px solid rgba(255,255,255,.1);color:#f1f0f4}
.pb-m1{animation-name:pb-m1}.pb-m2{animation-name:pb-m2}.pb-m3{animation-name:pb-m3}.pb-m4{animation-name:pb-m4}
.pb-typing{display:flex;gap:4px;align-self:flex-start;padding:11px 14px;border-radius:14px;background:#17171a;border:1px solid var(--pb-line);opacity:0;position:absolute;animation-duration:14s;animation-iteration-count:infinite}
.pb-chat{position:relative}
.pb-typing i{width:6px;height:6px;border-radius:50%;background:#ff9a7c;animation:pb-dot 1s ease-in-out infinite}
.pb-typing i:nth-child(2){animation-delay:.15s}.pb-typing i:nth-child(3){animation-delay:.3s}
.pb-t1{animation-name:pb-t1;top:calc(46px * var(--pb-k))}.pb-t2{animation-name:pb-t2;top:calc(138px * var(--pb-k))}
.pb-wins{height:calc(42px * var(--pb-k));font-size:calc(13px * var(--pb-k))}
.pb-visit{height:calc(44px * var(--pb-k));padding:0 calc(20px * var(--pb-k));background:linear-gradient(135deg,#ff8a3d,#ff4d8d);border:0;color:#fff;font-weight:600;font-size:calc(15px * var(--pb-k));box-shadow:0 14px 34px -12px rgba(255,90,60,.8);transition:transform .4s cubic-bezier(.2,.8,.2,1),box-shadow .4s}
.pb-visit b{display:inline-block;transition:transform .35s}

/* education */
.pb-deg{font-size:calc(18px * var(--pb-k));font-weight:600;letter-spacing:-.015em;color:#fff}
.pb-tl>.pb-box{background:linear-gradient(160deg,color-mix(in srgb,var(--t1) 12%,rgba(24,24,29,.92)),rgba(24,24,29,.9) 70%);border:1px solid color-mix(in srgb,var(--t1) 34%,transparent);transition:transform .45s cubic-bezier(.2,.8,.2,1)}
.pb-tl>.pb-box::before{background:var(--t1);box-shadow:0 0 0 4px var(--pb-ink),0 0 18px var(--t1)}
.pb-tl>.pb-cur::before{background:var(--t1)}
.pb-box .pb-p{font-size:calc(15px * var(--pb-k))}

/* marquee band + contact */
.pb-marq{overflow:hidden;border-top:1px solid var(--pb-line);background:#0d0d10;padding:calc(26px * var(--pb-k)) 0;transform:rotate(-1.2deg) scale(1.03);margin:calc(30px * var(--pb-k)) 0 calc(-6px * var(--pb-k));position:relative;z-index:2;border-bottom:1px solid var(--pb-line)}
.pb-mtrack{display:flex;width:max-content;animation:pb-marq 30s linear infinite}
.pb-mset{display:flex;flex:none}
.pb-mset span{display:inline-flex;align-items:center;gap:calc(34px * var(--pb-k));padding-right:calc(34px * var(--pb-k));font-family:var(--pb-disp);font-weight:800;font-size:calc(64px * var(--pb-k));letter-spacing:-.03em;white-space:nowrap;color:#f1f0f4}
.pb-mset span.pb-mo{color:transparent;-webkit-text-stroke:1.5px #c7aaf3}
.pb-mset em{font-style:normal;color:var(--pb-lime);font-size:.5em}
.pb-fcall .pb-h2{font-size:calc(52px * var(--pb-k));font-weight:700;letter-spacing:-.035em}
.pb-soc a{width:calc(78px * var(--pb-k));height:calc(78px * var(--pb-k));border-radius:calc(24px * var(--pb-k))}
.pb-soc a[data-brand=linkedin]{color:#6db4ff;border-color:rgba(10,102,194,.5);background:rgba(10,102,194,.14)}
.pb-soc a[data-brand=gmail]{color:#ff7a6e;border-color:rgba(234,67,53,.5);background:rgba(234,67,53,.14)}
.pb-soc svg{width:calc(34px * var(--pb-k));height:calc(34px * var(--pb-k))}
.pb-phone{font-size:calc(14px * var(--pb-k))}
.pb-menu li a{font-family:var(--pb-disp);font-weight:600}
.pb-root[data-size=s] .pb-xl{font-size:32px}
.pb-root[data-size=s] .pb-founder{font-size:38px}
.pb-root[data-size=s] .pb-h2{font-size:25px}
.pb-root[data-size=s] .pb-p{font-size:15px}
.pb-root[data-size=s] .pb-tiles{grid-template-columns:1fr 1fr}
.pb-root[data-size=s] .pb-mset span{font-size:38px}
.pb-root[data-size=s] .pb-fcall .pb-h2{font-size:34px}
.pb-char-state{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2;display:flex;align-items:center;gap:10px;padding:10px 16px;border-radius:14px;background:rgba(20,20,26,.82);border:1px solid rgba(199,170,243,.28);backdrop-filter:blur(12px);font-size:13px;color:#d9d7e3;pointer-events:none;text-align:center}
.pb-char-miss{flex-direction:column;gap:4px;max-width:min(340px,82vw);padding:14px 18px;box-shadow:0 20px 50px -20px rgba(168,85,247,.45)}
.pb-char-miss b{font-weight:600;color:#f4f3f8}
.pb-char-miss span{font-size:12px;line-height:1.45;color:#a9a8b4}
.pb-char-spin{width:14px;height:14px;border-radius:50%;border:2px solid rgba(199,170,243,.25);border-top-color:#c7aaf3;animation:pb-rot .8s linear infinite}
@keyframes pb-rot{to{transform:rotate(360deg)}}

@keyframes pb-shine{to{background-position:220% 0}}
@keyframes pb-spin{to{--ang:360deg}}
@keyframes pb-bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-4px) rotate(-2deg)}}
@keyframes pb-float1{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(8vmax,6vmax,0)}}
@keyframes pb-float2{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(-9vmax,-5vmax,0)}}
@keyframes pb-marq{to{transform:translateX(-50%)}}
@keyframes pb-dot{0%,60%,100%{transform:translateY(0);opacity:.5}30%{transform:translateY(-4px);opacity:1}}
@keyframes pb-m1{0%,3%{opacity:0;transform:translateY(12px) scale(.94)}7%,93%{opacity:1;transform:none}98%,100%{opacity:0}}
@keyframes pb-t1{0%,8%{opacity:0}9%,17%{opacity:1}18%,100%{opacity:0}}
@keyframes pb-m2{0%,17%{opacity:0;transform:translateY(12px) scale(.94)}22%,93%{opacity:1;transform:none}98%,100%{opacity:0}}
@keyframes pb-m3{0%,40%{opacity:0;transform:translateY(12px) scale(.94)}44%,93%{opacity:1;transform:none}98%,100%{opacity:0}}
@keyframes pb-t2{0%,46%{opacity:0}47%,56%{opacity:1}57%,100%{opacity:0}}
@keyframes pb-m4{0%,56%{opacity:0;transform:translateY(12px) scale(.94)}61%,93%{opacity:1;transform:none}98%,100%{opacity:0}}
@media (hover:hover) and (pointer:fine){
[data-glow]:hover::after{opacity:1}
.pb-tile:hover,.pb-item:hover,.pb-tl>.pb-box:hover{transform:translateY(-4px)}
.pb-gh:hover{transform:translateY(-2px);box-shadow:0 14px 34px -12px rgba(231,236,60,.7)}
.pb-visit:hover{transform:translateY(-2px);box-shadow:0 20px 44px -12px rgba(255,90,60,.95)}
.pb-visit:hover b{transform:translate(3px,-3px)}
}
@media (prefers-reduced-motion:reduce){.pb-grad,.pb-blob,.pb-item::before,.pb-itile,.pb-logo,.pb-mtrack,.pb-typing i{animation:none}.pb-msg{opacity:1;animation:none}.pb-typing{display:none}.pb-chat{min-height:0}}
`
