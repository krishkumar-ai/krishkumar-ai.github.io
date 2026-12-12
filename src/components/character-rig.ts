import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"

export type CharacterStatus = "loading" | "ready" | "missing_model" | "no_webgl"

export type MorphRef = {
  influences: number[]
  index: number
}

export type CharacterBones = {
  head: THREE.Object3D | null
  neck: THREE.Object3D | null
  spine: THREE.Object3D | null
  leftShoulder: THREE.Object3D | null
  rightShoulder: THREE.Object3D | null
  leftEye: THREE.Object3D | null
  rightEye: THREE.Object3D | null
  baseRot: Map<THREE.Object3D, THREE.Euler>
}

export type CharacterMorphs = {
  blinkL: MorphRef[]
  blinkR: MorphRef[]
  browUp: MorphRef[]
  smile: MorphRef[]
  eyeWide: MorphRef[]
  jawOpen: MorphRef[]
  lookInL: MorphRef[]
  lookOutL: MorphRef[]
  lookUpL: MorphRef[]
  lookDownL: MorphRef[]
  lookInR: MorphRef[]
  lookOutR: MorphRef[]
  lookUpR: MorphRef[]
  lookDownR: MorphRef[]
}

export type RiggedCharacterController = {
  scene: THREE.Scene
  rootGroup: THREE.Group
  eyeFocusY: number
  isReady: () => boolean
  load: (modelUrl: string, onStatus: (s: CharacterStatus, progress: number) => void) => void
  triggerClick: () => void
  update: (params: {
    dt: number
    time: number
    reduce: boolean
    ptrInside: boolean
    ndcX: number
    ndcY: number
    camera: THREE.PerspectiveCamera
    poseX: number
    poseY: number
    poseYaw: number
    poseFar: number
    rise: number
    tilt: number
  }) => void
  dispose: () => void
}

const BONE_PATTERNS = {
  head: [/^head$/i, /^head_?0?1$/i, /mixamorig:?head$/i, /bip.*head$/i, /head_jnt/i, /head/i],
  neck: [/^neck$/i, /^neck_?0?1$/i, /mixamorig:?neck$/i, /neck/i],
  spine: [/upperchest/i, /spine_?0?2/i, /mixamorig:?spine2/i, /chest/i, /spine_?0?1/i, /^spine$/i],
  leftShoulder: [/leftshoulder/i, /mixamorig:?leftshoulder/i, /clavicle_l/i, /shoulder_l/i, /l_clavicle/i],
  rightShoulder: [/rightshoulder/i, /mixamorig:?rightshoulder/i, /clavicle_r/i, /shoulder_r/i, /r_clavicle/i],
  leftEye: [/^lefteye$/i, /^eyeleft$/i, /eye_l/i, /l_eye/i, /left_eye/i, /mixamorig:?lefteye/i],
  rightEye: [/^righteye$/i, /^eyeright$/i, /eye_r/i, /r_eye/i, /right_eye/i, /mixamorig:?righteye/i],
  leftArm: [/^leftarm$/i, /mixamorig:?leftarm$/i, /upperarm_l/i, /arm_l/i],
  rightArm: [/^rightarm$/i, /mixamorig:?rightarm$/i, /upperarm_r/i, /arm_r/i],
  leftForeArm: [/^leftforearm$/i, /mixamorig:?leftforearm$/i, /lowerarm_l/i],
  rightForeArm: [/^rightforearm$/i, /mixamorig:?rightforearm$/i, /lowerarm_r/i],
} as const

function findBone(root: THREE.Object3D, patterns: readonly RegExp[]): THREE.Object3D | null {
  for (const re of patterns) {
    let boneMatch: THREE.Object3D | null = null
    let fallback: THREE.Object3D | null = null
    root.traverse((obj) => {
      if (boneMatch) return
      if (obj.name && re.test(obj.name) && !/end|nub|top|socket|lid/i.test(obj.name)) {
        if ((obj as THREE.Bone).isBone) boneMatch = obj
        else if (!fallback) fallback = obj
      }
    })
    if (boneMatch) return boneMatch
    if (fallback) return fallback
  }
  return null
}

function collectMorphs(root: THREE.Object3D): CharacterMorphs {
  const morphs: CharacterMorphs = {
    blinkL: [],
    blinkR: [],
    browUp: [],
    smile: [],
    eyeWide: [],
    jawOpen: [],
    lookInL: [],
    lookOutL: [],
    lookUpL: [],
    lookDownL: [],
    lookInR: [],
    lookOutR: [],
    lookUpR: [],
    lookDownR: [],
  }

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    const dict = mesh.morphTargetDictionary
    const inf = mesh.morphTargetInfluences
    if (!dict || !inf) return

    for (const [rawName, index] of Object.entries(dict)) {
      const n = rawName.toLowerCase().replace(/[^a-z0-9]/g, "")
      const ref: MorphRef = { influences: inf, index }
      if (n === "eyeblinkleft" || n === "blinkleft" || n === "blinkl" || n === "blink") morphs.blinkL.push(ref)
      if (n === "eyeblinkright" || n === "blinkright" || n === "blinkr" || n === "blink") morphs.blinkR.push(ref)
      if (n === "browinnerup" || n === "browouterupleft" || n === "browouterupright" || n === "browup") morphs.browUp.push(ref)
      if (n.includes("mouthsmile") || n === "smile" || n === "happy") morphs.smile.push(ref)
      if (n === "eyewideleft" || n === "eyewideright" || n === "eyewide") morphs.eyeWide.push(ref)
      if (n === "jawopen" || n === "mouthopen") morphs.jawOpen.push(ref)
      if (n === "eyelookinleft") morphs.lookInL.push(ref)
      if (n === "eyelookoutleft") morphs.lookOutL.push(ref)
      if (n === "eyelookupleft") morphs.lookUpL.push(ref)
      if (n === "eyelookdownleft") morphs.lookDownL.push(ref)
      if (n === "eyelookinright") morphs.lookInR.push(ref)
      if (n === "eyelookoutright") morphs.lookOutR.push(ref)
      if (n === "eyelookupright") morphs.lookUpR.push(ref)
      if (n === "eyelookdownright") morphs.lookDownR.push(ref)
    }
  })

  return morphs
}

function setMorphList(list: MorphRef[], v: number) {
  const clamped = Math.max(0, Math.min(1, v))
  for (let i = 0; i < list.length; i++) {
    list[i].influences[list[i].index] = clamped
  }
}

export function createRiggedCharacterController(renderer: THREE.WebGLRenderer | null): RiggedCharacterController {
  const scene = new THREE.Scene()
  const rootGroup = new THREE.Group()
  scene.add(rootGroup)

  const disposables: Array<{ dispose: () => void }> = []
  let envRT: THREE.WebGLRenderTarget | null = null
  let gltfRoot: THREE.Object3D | null = null
  let bones: CharacterBones | null = null
  let morphs: CharacterMorphs | null = null
  let ready = false
  let disposed = false
  let eyeFocusY = 0.42

  // Setup fast PBR environment + cinematic purple/blue rim lighting (wrapped in try/catch for mobile WebGL safety)
  if (renderer) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.06
    renderer.shadowMap.enabled = false

    try {
      const pmrem = new THREE.PMREMGenerator(renderer)
      const roomEnv = new RoomEnvironment()
      envRT = pmrem.fromScene(roomEnv, 0.04)
      scene.environment = envRT.texture
      roomEnv.dispose()
      pmrem.dispose()
    } catch {
      // Fallback gracefully to Hemisphere + Directional lights on restricted mobile GPUs
      envRT = null
    }
  }

  const hemiLight = new THREE.HemisphereLight(0xf2ecff, 0x2a1f32, 0.9)
  scene.add(hemiLight)

  // Soft beauty key + gentle front fill for clean, flattering Pixar-like facial shading
  const keyLight = new THREE.DirectionalLight(0xfff2e8, 2.3)
  keyLight.position.set(1.8, 2.7, 3.8)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(0xdce7ff, 1.05)
  fillLight.position.set(-2.4, 0.8, 2.8)
  scene.add(fillLight)

  // Soft purple & blue cinematic rim separation from the dark background (replaces heavy SpotLight kicker)
  const rimPurple = new THREE.DirectionalLight(0xa855f7, 2.6)
  rimPurple.position.set(-2.0, 2.4, -2.5)
  scene.add(rimPurple)

  const rimBlue = new THREE.DirectionalLight(0x38bdf8, 1.9)
  rimBlue.position.set(2.2, 2.0, -2.6)
  scene.add(rimBlue)

  // Soft volumetric-style aura behind the head/shoulders for depth separation (very subtle, no rings)
  const auraCanvas = document.createElement("canvas")
  auraCanvas.width = auraCanvas.height = 128
  const ag = auraCanvas.getContext("2d")
  if (ag) {
    const rg = ag.createRadialGradient(64, 64, 0, 64, 64, 64)
    rg.addColorStop(0, "rgba(150,110,240,0.55)")
    rg.addColorStop(0.45, "rgba(90,80,200,0.22)")
    rg.addColorStop(1, "rgba(20,20,40,0)")
    ag.fillStyle = rg
    ag.fillRect(0, 0, 128, 128)
  }
  const auraTex = new THREE.CanvasTexture(auraCanvas)
  auraTex.colorSpace = THREE.SRGBColorSpace
  const auraGeo = new THREE.PlaneGeometry(2.6, 2.6)
  const auraMat = new THREE.MeshBasicMaterial({ map: auraTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.52, toneMapped: false })
  const aura = new THREE.Mesh(auraGeo, auraMat)
  aura.position.set(0, 0.42, -0.9)
  aura.renderOrder = -1
  rootGroup.add(aura)
  disposables.push(auraTex, auraGeo, auraMat)

  // Damped animation state
  const state = {
    headYaw: 0,
    headPitch: 0,
    eyeYaw: 0,
    eyePitch: 0,
    proximity: 0,
    clickTimer: 0,
    blinkTimer: 2.8,
    blinkProg: -1,
    saccadeTimer: 1.6,
    saccadeX: 0,
    saccadeY: 0,
  }
  const tmp = {
    ray: new THREE.Vector3(),
    tgt: new THREE.Vector3(),
    inv: new THREE.Matrix4(),
    loc: new THREE.Vector3(),
  }

  /**
   * Premium over-ear headphones fitted to the real hair/head geometry.
   * All skinned hair + head vertices are sampled so the headband arc and ear cups are computed to sit
   * just OUTSIDE the hair everywhere (no clipping), then the rig is parented to the Head bone so the
   * headphones move exactly with the head & hair.
   */
  const buildHeadphones = (
    model: THREE.Object3D,
    head: THREE.Object3D,
    leftEye: THREE.Object3D | null,
    rightEye: THREE.Object3D | null,
    hairMesh: THREE.Mesh | null,
    headMesh: THREE.Mesh | null,
    S: number,
  ) => {
    model.updateMatrixWorld(true)
    const pts: THREE.Vector3[] = []
    const sample = (mesh: THREE.Mesh | null) => {
      if (!mesh) return
      const pos = mesh.geometry.getAttribute("position")
      if (!pos) return
      for (let i = 0; i < pos.count; i++) {
        const v = new THREE.Vector3()
        mesh.getVertexPosition(i, v)
        v.applyMatrix4(mesh.matrixWorld)
        pts.push(v)
      }
    }
    sample(hairMesh)
    sample(headMesh)
    if (pts.length < 10) return

    const headW = new THREE.Vector3()
    head.getWorldPosition(headW)
    const eyeY = (() => {
      const a = new THREE.Vector3()
      if (leftEye) {
        leftEye.getWorldPosition(a)
        if (rightEye) {
          const b = new THREE.Vector3()
          rightEye.getWorldPosition(b)
          a.add(b).multiplyScalar(0.5)
        }
        return a.y
      }
      return headW.y + 0.09 * S
    })()
    const cx = headW.x

    // Ear centre = widest head/hair point around ear height
    let earY = eyeY - 0.035 * S
    let earZ = headW.z
    {
      let best = 0
      for (const p of pts) {
        if (p.y < eyeY - 0.07 * S || p.y > eyeY + 0.0 * S) continue
        const dx = Math.abs(p.x - cx)
        if (dx > best) {
          best = dx
          earZ = p.z
        }
      }
      earZ = Math.min(earZ, headW.z + 0.03 * S)
      earY = eyeY - 0.03 * S
    }

    const cupR = 0.044 * S
    const cupDepth = 0.025 * S
    const cushionT = 0.012 * S
    // Measure the ear/head side from headMesh (not puffy upper hair) so the over-ear cup wraps snugly around the ear
    let earTipX = 0
    if (headMesh) {
      const pos = headMesh.geometry.getAttribute("position")
      if (pos) {
        const v = new THREE.Vector3()
        for (let i = 0; i < pos.count; i++) {
          headMesh.getVertexPosition(i, v)
          v.applyMatrix4(headMesh.matrixWorld)
          if (Math.abs(v.y - earY) > cupR * 0.95 || Math.abs(v.z - earZ) > cupR * 0.95) continue
          earTipX = Math.max(earTipX, Math.abs(v.x - cx))
        }
      }
    }
    if (earTipX < 0.04 * S) earTipX = 0.088 * S

    // Over-ear fit: cushion presses flush against the side of the head so the ear tucks neatly inside the cup
    const cushionX = earTipX - 0.006 * S
    const shellX = cushionX + cushionT * 0.9 + cupDepth * 0.48

    // Headband smoothly connects directly into the top of both ear cups while arching cleanly over the hair
    const bandR = 0.0072 * S
    const bandW = 2.35
    const clear = 0.005 * S
    const sliceZ = bandR * bandW + 0.014 * S
    let topY = earY + 0.08 * S
    let upperHairX = shellX
    for (const p of pts) {
      if (Math.abs(p.z - earZ) > sliceZ) continue
      topY = Math.max(topY, p.y)
      if (p.y > earY + cupR * 0.85) upperHairX = Math.max(upperHairX, Math.abs(p.x - cx))
    }
    const bandTopY = topY + bandR + clear
    const midOutX = Math.max(shellX + 0.006 * S, upperHairX + bandR + clear)
    const cupTopY = earY + cupR * 1.02

    // ---- fast PBR materials: glossy black tech plastic, soft leatherette cushions, brushed metal, violet LED ----
    const shellMat = new THREE.MeshStandardMaterial({ color: "#14151c", roughness: 0.24, metalness: 0.25, envMapIntensity: 1.3 })
    const padMat = new THREE.MeshStandardMaterial({ color: "#191920", roughness: 0.84, metalness: 0.04, envMapIntensity: 0.9 })
    const metalMat = new THREE.MeshStandardMaterial({ color: "#c2c6d2", roughness: 0.24, metalness: 0.95, envMapIntensity: 1.3 })
    const ledMat = new THREE.MeshBasicMaterial({ color: "#a78bfa", toneMapped: false })
    disposables.push(shellMat, padMat, metalMat, ledMat)

    const phones = new THREE.Group()
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      disposables.push(geo)
      const mesh = new THREE.Mesh(geo, mat)
      phones.add(mesh)
      return mesh
    }

    // Smooth closed-fit headband spline anchored directly to both cup tops and clearing the hair crown
    const bandCurve = (offsetOut: number, offsetY: number) => {
      const h = bandTopY - cupTopY
      const ptsCurve = [
        new THREE.Vector3(cx + shellX + offsetOut * 0.4, cupTopY, 0),
        new THREE.Vector3(cx + midOutX + offsetOut, cupTopY + h * 0.48 + offsetY * 0.3, 0),
        new THREE.Vector3(cx + midOutX * 0.68 + offsetOut * 0.6, bandTopY - h * 0.08 + offsetY * 0.85, 0),
        new THREE.Vector3(cx, bandTopY + offsetY, 0),
        new THREE.Vector3(cx - (midOutX * 0.68 + offsetOut * 0.6), bandTopY - h * 0.08 + offsetY * 0.85, 0),
        new THREE.Vector3(cx - (midOutX + offsetOut), cupTopY + h * 0.48 + offsetY * 0.3, 0),
        new THREE.Vector3(cx - (shellX + offsetOut * 0.4), cupTopY, 0),
      ]
      return new THREE.CatmullRomCurve3(ptsCurve, false, "centripetal")
    }
    const bandGeo = new THREE.TubeGeometry(bandCurve(0, 0), 96, bandR, 14, false)
    const band = add(bandGeo, shellMat)
    band.scale.set(1, 1, bandW)
    band.position.z = earZ
    const padGeo = new THREE.TubeGeometry(bandCurve(-bandR * 0.85, -bandR * 0.85), 96, bandR * 0.72, 12, false)
    const pad = add(padGeo, padMat)
    pad.scale.set(1, 1, bandW * 0.84)
    pad.position.z = earZ
    // thin metal accent line along the top of the band
    const accGeo = new THREE.TubeGeometry(bandCurve(bandR * 0.72, bandR * 0.72), 64, bandR * 0.22, 8, false)
    const acc = add(accGeo, metalMat)
    acc.position.z = earZ

    for (const side of [-1, 1]) {
      // metal slider fork seamlessly joining band end to the ear cup
      const yokeGeo = new THREE.TorusGeometry(cupR * 1.02, 0.0032 * S, 10, 32, Math.PI)
      const yoke = add(yokeGeo, metalMat)
      yoke.rotation.set(0, Math.PI / 2, 0)
      yoke.position.set(cx + side * shellX, earY, earZ)

      // soft oval over-ear cushion hugging the side of the head around the ear
      const cushGeo = new THREE.TorusGeometry(cupR * 0.76, cushionT, 14, 36)
      const cush = add(cushGeo, padMat)
      cush.rotation.y = Math.PI / 2
      cush.scale.set(0.92, 1.12, 1)
      cush.position.set(cx + side * cushionX, earY, earZ)

      // cup shell (slightly oval studio profile)
      const shellGeo = new THREE.CylinderGeometry(cupR, cupR * 0.94, cupDepth, 36, 1, false)
      const shell = add(shellGeo, shellMat)
      shell.rotation.z = Math.PI / 2
      shell.scale.set(1.12, 1, 0.92)
      shell.position.set(cx + side * shellX, earY, earZ)

      // outer face: brushed metal cap + glowing LED ring
      const capGeo = new THREE.CylinderGeometry(cupR * 0.60, cupR * 0.60, 0.004 * S, 32)
      const cap = add(capGeo, metalMat)
      cap.rotation.z = Math.PI / 2
      cap.scale.set(1.12, 1, 0.92)
      cap.position.set(cx + side * (shellX + cupDepth / 2 + 0.0012 * S), earY, earZ)
      const ledGeo = new THREE.TorusGeometry(cupR * 0.74, 0.0024 * S, 8, 36)
      const led = add(ledGeo, ledMat)
      led.rotation.y = Math.PI / 2
      led.scale.set(0.92, 1.12, 1)
      led.position.set(cx + side * (shellX + cupDepth / 2 + 0.0006 * S), earY, earZ)
    }

    head.attach(phones)
  }

  const load = (modelUrl: string, onStatus: (s: CharacterStatus, progress: number) => void) => {
    if (!renderer) {
      onStatus("no_webgl", 0)
      return
    }
    onStatus("loading", 0)

    const draco = new DRACOLoader()
    draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/")
    const loader = new GLTFLoader()
    loader.setDRACOLoader(draco)

    loader.load(
      modelUrl,
      (gltf) => {
        draco.dispose()
        if (disposed) return

        const model = gltf.scene

        // Measure initial width to distinguish T-pose (wide) vs A-pose (relaxed) before adjusting arms
        model.updateMatrixWorld(true)
        const preBox = new THREE.Box3().setFromObject(model)
        const preSize = new THREE.Vector3()
        preBox.getSize(preSize)
        const isTPose = preSize.y > 0.1 && preSize.x / preSize.y > 0.72
        const armDrop = isTPose ? 1.15 : 0.24

        const leftArm = findBone(model, BONE_PATTERNS.leftArm)
        const rightArm = findBone(model, BONE_PATTERNS.rightArm)
        const leftForeArm = findBone(model, BONE_PATTERNS.leftForeArm)
        const rightForeArm = findBone(model, BONE_PATTERNS.rightForeArm)
        const preLeftShoulder = findBone(model, BONE_PATTERNS.leftShoulder)
        const preRightShoulder = findBone(model, BONE_PATTERNS.rightShoulder)
        if (preLeftShoulder) preLeftShoulder.rotation.z += isTPose ? 0.10 : 0.04
        if (preRightShoulder) preRightShoulder.rotation.z -= isTPose ? 0.10 : 0.04
        if (leftArm) {
          leftArm.rotation.z += armDrop
          leftArm.rotation.x += 0.06
        }
        if (rightArm) {
          rightArm.rotation.z -= armDrop
          rightArm.rotation.x += 0.06
        }
        if (leftForeArm) leftForeArm.rotation.y += 0.14
        if (rightForeArm) rightForeArm.rotation.y -= 0.14

        model.updateMatrixWorld(true)
        const box = new THREE.Box3().setFromObject(model)
        const size = new THREE.Vector3()
        const center = new THREE.Vector3()
        box.getSize(size)
        box.getCenter(center)

        const head = findBone(model, BONE_PATTERNS.head)
        const neck = findBone(model, BONE_PATTERNS.neck)
        const spine = findBone(model, BONE_PATTERNS.spine)
        const leftShoulder = preLeftShoulder
        const rightShoulder = preRightShoulder
        const leftEye = findBone(model, BONE_PATTERNS.leftEye)
        const rightEye = findBone(model, BONE_PATTERNS.rightEye)

        // Calibrated upper-chest & full-head portrait framing (full hair/head + shoulders + upper chest visible)
        const eyeAnchor = new THREE.Vector3()
        let scale = size.y > 0.001 ? 1.55 / size.y : 1
        if (leftEye || head) {
          ;(leftEye || head)!.getWorldPosition(eyeAnchor)
          // Center horizontally on the midpoint between both eyes (or the head bone) so the face sits exactly on screen center
          if (leftEye && rightEye) {
            const rEye = new THREE.Vector3()
            rightEye.getWorldPosition(rEye)
            eyeAnchor.x = (eyeAnchor.x + rEye.x) * 0.5
            eyeAnchor.z = (eyeAnchor.z + rEye.z) * 0.5
          } else if (head) {
            const hp = new THREE.Vector3()
            head.getWorldPosition(hp)
            eyeAnchor.x = hp.x
          }
          const crownToEye = Math.max(0.08, box.max.y - eyeAnchor.y)
          const bustH = crownToEye * 3.85
          if (size.y > bustH * 1.25) {
            scale = 1.55 / bustH
          }
          model.scale.setScalar(scale)
          model.position.set(-eyeAnchor.x * scale, 0.16 - eyeAnchor.y * scale, -eyeAnchor.z * scale)
        } else {
          model.scale.setScalar(scale)
          model.position.set(-center.x * scale, -center.y * scale, -center.z * scale)
        }

        // Fast PBR material tuning (MeshStandardMaterial avoids expensive MeshPhysicalMaterial sheen/clearcoat passes)
        let topMesh: THREE.Mesh | null = null
        let hairMesh: THREE.Mesh | null = null
        let headMesh: THREE.Mesh | null = null
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh
          if (!mesh.isMesh) return
          const name = mesh.name.toLowerCase()
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const m of mats) {
            if (!m) continue
            const std = m as THREE.MeshStandardMaterial
            if (!std.isMeshStandardMaterial) continue

            if (/outfit_top|top|shirt|hoodie/.test(name)) {
              topMesh = mesh
              std.map = null
              std.color.set("#0e0f14")
              std.roughness = 0.88
              std.metalness = 0.02
              std.emissive.set("#06060a")
              std.emissiveIntensity = 0.25
              std.envMapIntensity = 0.75
            } else if (/head|body|skin/.test(name)) {
              if (/head/.test(name)) headMesh = mesh
              std.roughness = 0.54
              std.metalness = 0.0
              std.emissive.set("#2b120b")
              std.emissiveIntensity = 0.13
              std.envMapIntensity = 0.95
            } else if (/hair/.test(name)) {
              hairMesh = mesh
              std.color.set("#18171e")
              std.roughness = 0.48
              std.metalness = 0.05
              std.envMapIntensity = 1.05
            } else if (/eye/.test(name)) {
              std.roughness = 0.10
              std.metalness = 0.04
              std.envMapIntensity = 1.45
            } else if (/teeth/.test(name)) {
              std.roughness = 0.28
            } else {
              std.envMapIntensity = Math.max(std.envMapIntensity ?? 1, 1.05)
            }
            std.needsUpdate = true
          }
        })

        // Black tee + glowing </> chest emblem, and premium over-ear tech headphones fitted around the hair.
        model.updateMatrixWorld(true)
        if (neck || spine) {
          const neckW = new THREE.Vector3()
          ;(neck || spine)!.getWorldPosition(neckW)
          const S = model.scale.x // dimensions below are real-world metres x model scale

          // Ray-cast the outfit to find the real chest surface & the actual front neckline height
          const ray = new THREE.Raycaster()
          const chestHit = (x: number, y: number) => {
            if (!topMesh) return null
            ray.set(new THREE.Vector3(x, y, neckW.z + 3), new THREE.Vector3(0, 0, -1))
            const h = ray.intersectObject(topMesh, false)[0]
            return h ? h.point : null
          }
          let nfY = neckW.y + 0.03 * S
          let nfZ = neckW.z + 0.075 * S
          for (let y = neckW.y - 0.06 * S; y < neckW.y + 0.2 * S; y += 0.004 * S) {
            const p = chestHit(neckW.x, y)
            if (p) {
              nfY = y
              nfZ = p.z
            } else if (y > neckW.y) break
          }

          const hoodie = new THREE.Group()
          hoodie.position.set(neckW.x, nfY, neckW.z)
          const toLocal = (v: THREE.Vector3) => v.sub(hoodie.position)

          // Glowing </> tech emblem on the left chest
          const ec = document.createElement("canvas")
          ec.width = 256
          ec.height = 128
          const eg = ec.getContext("2d")
          if (eg) {
            const grad = eg.createLinearGradient(0, 0, 256, 0)
            grad.addColorStop(0, "#7dd3fc")
            grad.addColorStop(1, "#c084fc")
            eg.font = "800 96px 'JetBrains Mono', Consolas, monospace"
            eg.textAlign = "center"
            eg.textBaseline = "middle"
            eg.shadowColor = "rgba(168,85,247,0.9)"
            eg.shadowBlur = 18
            eg.fillStyle = grad
            eg.fillText("</>", 128, 68)
          }
          const eTex = new THREE.CanvasTexture(ec)
          eTex.colorSpace = THREE.SRGBColorSpace
          eTex.anisotropy = 4
          const eMat = new THREE.MeshBasicMaterial({ map: eTex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 })
          const eGeo = new THREE.PlaneGeometry(0.062 * S, 0.031 * S)
          disposables.push(eTex, eMat, eGeo)
          const ex = neckW.x + 0.072 * S
          const ey = nfY - 0.16 * S
          const ep = chestHit(ex, ey)
          if (ep) {
            const emblem = new THREE.Mesh(eGeo, eMat)
            emblem.position.copy(toLocal(new THREE.Vector3(ex, ey, ep.z + 0.003 * S)))
            emblem.rotation.set(-0.08, 0.18, 0)
            hoodie.add(emblem)
          }

          // Parent to the upper-chest bone so the emblem breathes & turns with the body
          const chestBone = (neck?.parent as THREE.Object3D | null) || spine
          if (chestBone) chestBone.attach(hoodie)
          else rootGroup.add(hoodie)

          if (head) buildHeadphones(model, head, leftEye, rightEye, hairMesh, headMesh, S)
        }

        const baseRot = new Map<THREE.Object3D, THREE.Euler>()
        for (const b of [head, neck, spine, leftShoulder, rightShoulder, leftEye, rightEye]) {
          if (b) baseRot.set(b, b.rotation.clone())
        }

        bones = { head, neck, spine, leftShoulder, rightShoulder, leftEye, rightEye, baseRot }
        morphs = collectMorphs(model)

        // Compute world eye height for headline split framing
        model.updateMatrixWorld(true)
        if (leftEye || head) {
          const refPos = new THREE.Vector3()
          ;(leftEye || head)!.getWorldPosition(refPos)
          eyeFocusY = refPos.y
        } else {
          eyeFocusY = 0.08
        }

        gltfRoot = model
        rootGroup.add(model)
        ready = true
        onStatus("ready", 1)
      },
      (ev) => {
        if (disposed || !ev.total) return
        onStatus("loading", Math.min(0.99, ev.loaded / ev.total))
      },
      () => {
        draco.dispose()
        if (!disposed) onStatus("missing_model", 0)
      },
    )
  }

  const triggerClick = () => {
    if (!ready) return
    state.clickTimer = 1.15
  }

  const update: RiggedCharacterController["update"] = ({
    dt,
    time,
    reduce,
    ptrInside,
    ndcX,
    ndcY,
    camera,
    poseX,
    poseY,
    poseYaw,
    poseFar,
    rise,
    tilt,
  }) => {
    // Subtle breathing & idle orbital ring motion
    const breath = reduce ? 0 : Math.sin(time * 1.45) * 0.012
    rootGroup.position.set(poseX, poseY + 0.25 + rise + breath, 0)

    if (!ready || !gltfRoot || !bones) return

    // Cursor proximity notice (pointer near character screen projection)
    const proj = tmp.loc.set(0, eyeFocusY, 0).applyMatrix4(rootGroup.matrixWorld).project(camera)
    const dist = ptrInside ? Math.hypot(ndcX - proj.x, ndcY - proj.y) : 1
    const proxTarget = ptrInside && !reduce ? Math.max(0, Math.min(1, 1 - dist / 0.55)) : 0
    state.proximity += (proxTarget - state.proximity) * (1 - Math.exp(-dt * 4.5))
    rootGroup.position.z = state.proximity * 0.14

    // Idle micro-saccades when cursor is stationary or outside
    state.saccadeTimer -= dt
    if (state.saccadeTimer <= 0) {
      state.saccadeTimer = 1.6 + Math.random() * 2.4
      state.saccadeX = reduce ? 0 : (Math.random() - 0.5) * 0.06
      state.saccadeY = reduce ? 0 : (Math.random() - 0.5) * 0.04
    }

    const idleYaw = reduce || ptrInside ? 0 : Math.sin(time * 0.65) * 0.05
    const idlePitch = reduce || ptrInside ? 0 : Math.sin(time * 0.9) * 0.025
    const targetHeadYaw = (ptrInside ? ndcX * 0.36 : idleYaw) * (0.4 + 0.6 * poseFar)
    const targetHeadPitch = (ptrInside ? -ndcY * 0.18 : idlePitch) * (0.4 + 0.6 * poseFar) + tilt

    const headEase = reduce ? 1 : 1 - Math.exp(-dt * 5.2)
    state.headYaw += (targetHeadYaw - state.headYaw) * headEase
    state.headPitch += (targetHeadPitch - state.headPitch) * headEase

    // Click reaction decay
    if (state.clickTimer > 0) state.clickTimer = Math.max(0, state.clickTimer - dt)
    const clickWeight = Math.sin(Math.min(1, state.clickTimer / 1.15) * Math.PI)

    // Root body base yaw from scroll pose; if GLB is unrigged (no Head/Neck bones), route full smooth tracking here
    const hasHeadRig = Boolean(bones.head || bones.neck)
    const rootPitchMul = hasHeadRig ? 0.14 : 0.72
    const rootYawMul = hasHeadRig ? 0.20 : 0.85
    rootGroup.rotation.set(
      state.headPitch * rootPitchMul - (hasHeadRig ? 0 : clickWeight * 0.05),
      poseYaw + state.headYaw * rootYawMul,
      clickWeight * (hasHeadRig ? 0.04 : 0.07),
      "YXZ",
    )
    // Hierarchical bone articulation: spine -> neck -> head -> secondary shoulders
    const applyBone = (b: THREE.Object3D | null, rx: number, ry: number, rz = 0) => {
      if (!b) return
      const base = bones!.baseRot.get(b)
      if (!base) return
      b.rotation.set(base.x + rx, base.y + ry, base.z + rz, base.order)
    }

    applyBone(bones.spine, state.headPitch * 0.18 + breath * 0.8, state.headYaw * 0.22)
    applyBone(bones.neck, state.headPitch * 0.28, state.headYaw * 0.34)
    applyBone(bones.head, state.headPitch * 0.52 - clickWeight * 0.05, state.headYaw * 0.52, clickWeight * 0.06)
    applyBone(bones.leftShoulder, -breath * 1.4, 0, breath * 1.2)
    applyBone(bones.rightShoulder, -breath * 1.4, 0, -breath * 1.2)

    // Independent damped eye tracking toward cursor ray (with subtle idle micro-saccades)
    let tgtEyeYaw = state.saccadeX
    let tgtEyePitch = state.saccadeY
    if (ptrInside && !reduce) {
      tmp.ray.set(ndcX, ndcY, 0.5).unproject(camera).sub(camera.position).normalize()
      const planeZ = 1.6
      const tRay = (planeZ - camera.position.z) / (tmp.ray.z || -1)
      tmp.tgt.copy(camera.position).addScaledVector(tmp.ray, Math.max(0.5, tRay))
      const refObj = bones.head || rootGroup
      refObj.updateWorldMatrix(true, false)
      tmp.inv.copy(refObj.matrixWorld).invert()
      tmp.loc.copy(tmp.tgt).applyMatrix4(tmp.inv)
      const dz = Math.max(0.25, tmp.loc.z)
      tgtEyeYaw = Math.max(-0.38, Math.min(0.38, Math.atan2(tmp.loc.x, dz))) + state.saccadeX * 0.35
      tgtEyePitch = Math.max(-0.24, Math.min(0.24, -Math.atan2(tmp.loc.y, Math.hypot(tmp.loc.x, dz)))) + state.saccadeY * 0.35
    }

    const eyeEase = reduce ? 1 : 1 - Math.exp(-dt * 15)
    state.eyeYaw += (tgtEyeYaw - state.eyeYaw) * eyeEase
    state.eyePitch += (tgtEyePitch - state.eyePitch) * eyeEase

    const hasGazeMorphs = Boolean(morphs && (morphs.lookInL.length || morphs.lookOutL.length))
    if (!hasGazeMorphs) {
      applyBone(bones.leftEye, state.eyePitch, state.eyeYaw)
      applyBone(bones.rightEye, state.eyePitch, state.eyeYaw)
    }

    // Randomized natural blinking
    if (!reduce) {
      state.blinkTimer -= dt
      if (state.blinkTimer <= 0 && state.blinkProg < 0) {
        state.blinkProg = 0
        state.blinkTimer = 2.4 + Math.random() * 3.0
      }
      if (state.blinkProg >= 0) {
        state.blinkProg += dt / 0.16
        if (state.blinkProg >= 1) state.blinkProg = -1
      }
    }
    const blinkVal = state.blinkProg >= 0 ? Math.sin(state.blinkProg * Math.PI) : 0

    if (morphs) {
      setMorphList(morphs.blinkL, blinkVal)
      setMorphList(morphs.blinkR, blinkVal)
      setMorphList(morphs.browUp, state.proximity * 0.22 + clickWeight * 0.55)
      setMorphList(morphs.smile, 0.24 + state.proximity * 0.22 + clickWeight * 0.60)
      setMorphList(morphs.eyeWide, state.proximity * 0.18 + clickWeight * 0.45)
      setMorphList(morphs.jawOpen, clickWeight * 0.18)

      // Drive ARKit eye-look blendshapes (moves eyeballs + eyelids together smoothly)
      if (hasGazeMorphs) {
        const gx = Math.max(-1, Math.min(1, state.eyeYaw / 0.36))
        const gy = Math.max(-1, Math.min(1, -state.eyePitch / 0.24))
        setMorphList(morphs.lookOutL, Math.max(0, -gx))
        setMorphList(morphs.lookInL, Math.max(0, gx))
        setMorphList(morphs.lookInR, Math.max(0, -gx))
        setMorphList(morphs.lookOutR, Math.max(0, gx))
        setMorphList(morphs.lookUpL, Math.max(0, gy))
        setMorphList(morphs.lookUpR, Math.max(0, gy))
        setMorphList(morphs.lookDownL, Math.max(0, -gy))
        setMorphList(morphs.lookDownR, Math.max(0, -gy))
      }
    }

    // Key light gently shifts with pointer for subtle cinematic shading
    keyLight.position.set(2.0 + (ptrInside ? ndcX * 0.9 : 0), 3.2 + (ptrInside ? ndcY * 0.6 : 0), 3.6)
  }

  const dispose = () => {
    disposed = true
    envRT?.dispose()
    for (const d of disposables) d.dispose()
    if (gltfRoot) {
      gltfRoot.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.geometry?.dispose()
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        for (const m of mats) m?.dispose()
      })
    }
  }

  return {
    scene,
    rootGroup,
    get eyeFocusY() {
      return eyeFocusY
    },
    isReady: () => ready,
    load,
    triggerClick,
    update,
    dispose,
  }
}
