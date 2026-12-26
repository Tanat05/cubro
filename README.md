<p align="center">
  <img src="./public/logo.png" alt="Cubro logo" width="112" height="112" style="border-radius: 26px;" />
</p>

<h1 align="center">Cubro</h1>

<p align="center">
  <strong>The real world, built in blocks.</strong><br />
  Minimalist voxel map &amp; turn-by-turn navigation.
</p>

<p align="center">
  <img alt="Status" src="https://img.shields.io/badge/status-initializing-03C75A?style=flat-square" />
  <img alt="Primary Color" src="https://img.shields.io/badge/brand-%2303C75A-03C75A?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/platform-Web%20%C2%B7%20Android%20(planned)-191F28?style=flat-square" />
</p>

---

## Brand &amp; Design System

Cubro pairs a **quiet, Toss-inspired neutral UI** with **Naver Green (`#03C75A`)** so the block world stays the hero of the screen.

### Color Tokens

| Role | Light | Dark | Token |
| :--- | :--- | :--- | :--- |
| Primary Accent | `#03C75A` | `#03C75A` | `--color-primary` |
| Primary Hover | `#02B150` | `#02B150` | `--color-primary-hover` |
| Primary Tint | `#E8FAF0` | `rgba(3, 199, 90, 0.16)` | `--color-primary-tint` |
| Surface (Card) | `#FFFFFF` | `#22252C` | `--color-surface` |
| Surface (Subtle) | `#F2F4F6` | `#17191E` | `--color-surface-subtle` |
| Text Primary | `#191F28` | `#F9FAFB` | `--color-text` |
| Text Secondary | `#4E5968` | `#9CA3AF` | `--color-text-secondary` |
| Text Muted | `#8B95A1` | `#6B7280` | `--color-text-muted` |

### Typography &amp; Geometry

- **Font**: `Pretendard Variable` (with `Plus Jakarta Sans` fallback) + `tabular-nums` for distances, ETAs, and speeds
- **Corner Radius**: Floating cards `20px` · Inputs &amp; buttons `14px` · Pills &amp; badges `999px`
- **Elevation**: Subtle borders (`1px solid rgba(0, 0, 0, 0.06)`) and soft shadows (`0 4px 20px rgba(0, 0, 0, 0.08)`)
- **Voice &amp; Tone**: Plain, friendly Korean UX copy with technical internals hidden from end users

---

## Planned Architecture

- **Frontend**: React + TypeScript + Vite (clean design-token CSS, mobile-first bottom sheet + desktop floating search bar)
- **Map &amp; Voxel Engine**: Clean ground-up voxel rendering pipeline with real-world geometry aligned to a unified block grid
- **Navigation**: Turn-by-turn routing, smooth camera tracking, real-time GPS heading, and prioritized voice guidance
- **Native Packaging**: Web / PWA first, followed by Android APK via Capacitor
- **Release &amp; Deploy**: GitHub Pages preview and automated GitHub Releases on version tags

---

<p align="center"><sub>Built fresh from scratch as Cubro (큐브로).</sub></p>
