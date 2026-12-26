<p align="center">
  <img src="./public/logo.png" alt="Cubro logo" width="112" height="112" style="border-radius: 26px;" />
</p>

<h1 align="center">Cubro</h1>

<p align="center">
  <strong>The real world, built in blocks.</strong><br />
  Minimalist 3D voxel map &amp; navigation with English-default multi-language support (EN · KO · JA).
</p>

<p align="center">
  <a href="https://tanat05.github.io/cubro/"><img alt="Live Demo" src="https://img.shields.io/badge/demo-GitHub%20Pages-03C75A?style=flat-square" /></a>
  <a href="https://github.com/Tanat05/cubro/releases"><img alt="Releases" src="https://img.shields.io/badge/release-v0.18.1-191F28?style=flat-square" /></a>
  <img alt="Languages" src="https://img.shields.io/badge/i18n-EN%20%7C%20KO%20%7C%20JA-03C75A?style=flat-square" />
</p>

---

## Promo Video

<p align="center">
  <img src="./docs/media/cubro-promo.gif" alt="Cubro Promo Video" width="760" />
</p>

<p align="center">
  <a href="./docs/media/cubro-promo.mp4">Download / Watch HD Promo Video (MP4)</a>
</p>

---

## Screenshots

| 3D Voxel City | 2D `filled_map` Mode | Settings &amp; Multi-Language UI |
| :---: | :---: | :---: |
| ![3D Voxel City](./docs/media/cubro-3d-city.png) | ![2D Filled Map](./docs/media/cubro-2d-map.png) | ![Settings & Multi-Language UI](./docs/media/cubro-ui.png) |

---

## Features

- **World-Locked 1m × 1m Voxel Ground** — Real-world landcover, parks, sand, snow, water, and optional block roads rendered onto a unified Web Mercator voxel grid with mipmapped block textures.
- **Arnis-Inspired 3D Buildings & Landmarks** — Footprint-aware modular styles (cottage, mansion, terracotta villa, brick mid-rise, modern glass tower, supertall skyscraper), procedural roofs/parapets/cores inspired by [louis-e/arnis](https://github.com/louis-e/arnis), and 10 dedicated 3D world landmarks.
- **Minecraft-Style LOD & 60+ FPS** — Distance-based LOD `cellStep`, 1D horizontal RLE greedy roof meshing, and 45% viewport overscan so a larger area than the screen stays rendered smoothly.
- **2D `filled_map` Mode** — Crisp ~1px high-density Minecraft map view with authentic 3-level relief shading, checkerboard water depth dithering, and unified building colors.
- **Optional Real-World Terrain Elevation** — AWS Mapzen Terrarium DEM integration for stepped 1m mountain/hill blocks, elevation-grounded buildings, and elevated markers & 3D route ribbons.
- **Local Resource Pack Loader** — Bring your own Minecraft `.jar` / `.zip` texture pack locally in your browser (stored in IndexedDB, never uploaded).
- **Multi-Language UI (English Default)** — Instant switching between **English**, **한국어**, and **日本語** in Settings.

---

## Live Links

- **Web App**: https://tanat05.github.io/cubro/
- **Releases**: https://github.com/Tanat05/cubro/releases

---

## Design System

Cubro pairs a **quiet, Toss-inspired neutral UI** with **Naver Green (`#03C75A`)** so the block world stays the hero of the screen.

| Role | Light | Dark | Token |
| :--- | :--- | :--- | :--- |
| Primary Accent | `#03C75A` | `#03C75A` | `--color-primary` |
| Surface (Card) | `#FFFFFF` | `#22252C` | `--color-surface` |
| Surface (Subtle) | `#F2F4F6` | `#17191E` | `--color-surface-subtle` |
| Text Primary | `#191F28` | `#F9FAFB` | `--color-text` |
| Text Muted | `#8B95A1` | `#6B7280` | `--color-text-muted` |

---

## Development

```bash
npm install
npm run dev
npm run build
```

Built with **React 19**, **TypeScript**, **Vite 6**, and **MapLibre GL v5**.

<p align="center"><sub>Cubro — The real world, built in blocks.</sub></p>
