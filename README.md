# Krish Kumar | Portfolio

Interactive 3D portfolio built with **React 18 + Vite 6 + Tailwind v4 + Three.js**. Features a rigged 3D character with real-time cursor eye & head tracking, over-ear headphones, smooth scroll-driven sections (About, What I do, Career & Experience, Education, Contact), and GitHub Pages CI/CD.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/
```

## Customization
- **3D Character:** Rigged `.glb` model at `public/character.glb` (customizable via `modelUrl` prop).
- **CV:** Put your PDF at `public/Krish-Kumar-CV.pdf` (the CV icon in the nav and footer downloads it).
- **MuttuSwami screenshot (optional):** Save one as `public/muttuswami.png`; it replaces the drawn chat mock automatically.
- **Edit text & links:** Everything is in `src/components/portfolio.tsx` (`Portfolio` props + section copy).

## Deploy to GitHub Pages
1. Push this repository to GitHub on branch `main`.
2. Go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` builds and publishes `dist/` automatically on every push to `main`.
