# Lotervise — Interactive WebGPU 3D Portfolio

[![Live Site](https://img.shields.io/badge/Live-lotervise.github.io-ff7b29?style=for-the-badge)](https://lotervise.github.io/)
[![WebGPU](https://img.shields.io/badge/WebGPU-WGSL-0f172a?style=for-the-badge)](https://www.w3.org/TR/webgpu/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Zero_Runtime_Deps-3178c6?style=for-the-badge)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff?style=for-the-badge)](https://vite.dev/)

Interactive 3D developer portfolio for **Andrii Perehinets (Lotervise)**, built from scratch with **WebGPU**, **WGSL**, and **TypeScript** — with **zero runtime dependencies** (no Three.js, no UI frameworks).

> **Live demo:** [https://lotervise.github.io/](https://lotervise.github.io/)

---

## Key Features

- **Zero-Dependency WebGPU Engine:** Custom renderer, matrix math, procedural 3D extrusion, and animation choreography written directly in TypeScript and WGSL.
- **Procedural 3D Glass Geometry:** Custom contour generation, superellipse bevel profiles, ear-clipping triangulation, and angle-weighted smooth normals for the **LTS** monogram, skill squircle lenses, and the translucent **Studying** dock.
- **Liquid-Glass Shading & Optics:**
  - Two-pass front/back refraction (`cullMode: front` + premultiplied `cullMode: back`) with 3-IOR chromatic dispersion (`1.44 / 1.50 / 1.57`) and Beer-Lambert absorption.
  - Volumetric 3-stratum flowing amber caustics inside the **LTS** logo using analytical 3D gyroid gradients.
  - Embedded skill icons rendered via a mipmapped `texture_2d_array` with parallax refraction and subtle internal drop shadows.
- **HDR Post-Processing Pipeline:** `rgba16float` 4× MSAA scene rendering, 5-level Karis-weighted 13-tap downsample / 9-tap tent upsample bloom, **AgX** filmic tonemapping, and interleaved gradient noise dithering.
- **Responsive Choreography & Accessibility:**
  - Tailored desktop (side-strike breakthrough + single-row skills) and mobile portrait (bottom-up entry with vertical shake + 2-row skill grid + compact Studying dock) layouts.
  - Accessible invisible hit targets paired with top-layer `popover="manual"` skill hovercards, keyboard navigation (`Tab`, `Enter`/`Space`, `Escape`), `R` replay shortcut, and `prefers-reduced-motion` support.
- **Adaptive Performance & Graceful Fallback:**
  - Cached static studio backdrop pass (skipped once camera shake settles), parallel `createRenderPipelineAsync` compilation, pre-warmed skill PSOs during `preDelay`, and a zero-allocation `requestAnimationFrame` loop.
  - Two-stage FPS safeguard: automatically caps render DPR to `1` if sustained FPS drops below `17`, and transitions to a lightweight static HTML portfolio if performance remains low, WebGPU is unsupported, or the GPU device is lost.

---

## Render Pipeline

```text
Pass 1a (1× HDR, cached)   ─▶ Studio backdrop + micro-grid (bgShader.wgsl) -> bgSceneTex
Pass 1b (4× MSAA HDR)      ─▶ Blit bgSceneTex
                           ─▶ LTS back/front liquid glass (shader.wgsl)
                           ─▶ Studying dock + instanced skill lenses (skillShader.wgsl)
                           ─▶ Resolve -> hdrSceneTex
Pass 2  (HDR Bloom)        ─▶ Karis-weighted prefilter + 5-level downsample/upsample (postprocess.wgsl)
Pass 3  (Swapchain)        ─▶ Composite + AgX filmic tonemapping + IGN dithering -> canvas
```

---

## Project Structure

```text
├── .github/workflows/deploy.yml   # Automated GitHub Pages build & deploy (SHA-256 repo compatible)
├── index.html                     # Entry HTML, hero copy, Status & Contacts glass cards
├── src/
│   ├── main.ts                    # App lifecycle, zero-alloc render loop, FPS monitor & fallback
│   ├── renderer.ts                # WebGPU device, pipelines, HDR/MSAA/bloom targets, frame submission
│   ├── math.ts                    # Column-major Mat4 utilities (WebGPU [0, 1] clip depth)
│   ├── bgShader.wgsl              # Studio architectural micro-grid & ambient backdrop
│   ├── shader.wgsl                # LTS liquid-glass refraction, analytical gyroid caustics & GGX
│   ├── skillShader.wgsl           # Instanced squircle skill lenses & Studying glass dock
│   ├── postprocess.wgsl           # Karis bloom pyramid, AgX tonemapper & dithering
│   ├── style.css                  # Glassmorphism HUD, responsive mobile layout & minimalist fallback
│   ├── animation/
│   │   └── choreography.ts        # Intro timeline, responsive skill row layout & glide curves
│   ├── assets/skills/             # SVG technology icons bundled into a 2D texture array
│   ├── camera/
│   │   └── camera.ts              # Perspective framing, tile matrix writes & screen-space projection
│   ├── config/
│   │   └── renderConfig.ts        # FOV, MSAA/bloom parameters & animation timing constants
│   ├── data/
│   │   ├── skills.json            # Main skills metadata & per-tile optical glass tints
│   │   ├── studying.json          # Currently studying skills (up to 3 items)
│   │   └── skills.ts              # Typed loader & sRGB-to-Beer-Lambert optical conversion
│   ├── geometry/
│   │   ├── extrude.ts             # Polygon inset, ear-clipping triangulation & angle-weighted normals
│   │   ├── ltsLogo.ts             # Procedural italic LTS monogram contours & mesh builder
│   │   └── skillTile.ts           # Squircle skill tile & rounded-rect Studying dock meshes
│   └── ui/
│       ├── skillAtlas.ts          # Offscreen SVG rasterizer & 9-level mipmap chain generator
│       ├── skillOverlay.ts        # Accessible hit-targets, pointer tilt & top-layer hovercard
│       ├── textReveal.ts          # Per-character sine-wave reveal controller
│       └── minimalPage.ts         # Lightweight static HTML fallback page
├── package.json
└── tsconfig.json
```

---

## Customization

- **Skills & Studying items:** Edit [`src/data/skills.json`](src/data/skills.json) and [`src/data/studying.json`](src/data/studying.json), and place matching `.svg` / `.png` / `.webp` icons in `src/assets/skills/`. Each entry accepts a `glass` object (`tint` hex or `"clear"`, plus optical `density`).
- **Profile copy, Status & Contacts:** Edit [`index.html`](index.html) (`#hero-text` and `#corner-widgets`). The minimalist fallback automatically reads this copy from the DOM.
- **Animation & Render Tuning:** Adjust timing, bloom, and DPR settings in [`src/config/renderConfig.ts`](src/config/renderConfig.ts).

---

## Local Development

**Requirements:** Node.js `20+` (CI uses Node `22`) and a WebGPU-capable browser (Chrome/Edge 113+, Safari 26+, or Firefox with WebGPU enabled) to view the 3D scene; unsupported browsers automatically load the minimalist fallback.

```bash
# Install dependencies
npm install

# Start Vite dev server
npm run dev

# Type-check and build production bundle to dist/
npm run build

# Preview production build locally
npm run preview
```

> **Tip:** Press **`R`** at any time on desktop to replay the full intro animation.

---

## Deployment

This repository deploys automatically to **GitHub Pages** via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push to `main` (or manually via `workflow_dispatch`):

1. Clones `main` (compatible with SHA-256 Git repositories).
2. Installs dependencies (`npm ci`) and runs `npm run build` (`tsc && vite build`).
3. Uploads `./dist` and deploys to `https://lotervise.github.io/`.

---

## Contacts

- **GitHub:** [github.com/LoterVise](https://github.com/LoterVise)
- **LinkedIn:** [Andrii Perehinets](https://www.linkedin.com/in/andrii-perehinets-33b533453/)
- **Telegram:** [@Lotervise](https://t.me/Lotervise)
