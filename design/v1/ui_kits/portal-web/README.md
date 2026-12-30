# iClawAgent Portal Web — UI Kit

Interactive hi-fi prototype of the `portal-web` member-facing application.

## Screens

1. **Landing Page** — Nav, hero (lobster + clouds), features, how-it-works, CTA, footer
2. **Onboarding / Setup** — 3-step wizard: Choose AI → Link Telegram → Provision workspace
3. **Dashboard** — Sidebar, stat cards, instances list

## Files

| File | Description |
|---|---|
| `index.html` | Root shell — click-through prototype with screen switcher |
| `NavHeader.jsx` | Landing sticky nav |
| `LobsterScene.jsx` | Lobster + Cloud mascot components |
| `Landing.jsx` | Full landing page |
| `Onboarding.jsx` | 3-step setup flow |
| `Dashboard.jsx` | Dashboard sidebar + main content |
| `Sidebar.jsx` | Collapsible sidebar component |

## Usage

Run the quick-start script:

```powershell
.\start-server.cmd
```

Or double-click `start-server.cmd` from this folder.

It starts a tiny static server and opens `http://localhost:4173/index.html` in your browser.

Manual equivalent:

```powershell
cd design\v1\ui_kits\portal-web
py -m http.server 4173
```

Open `http://localhost:4173/index.html`.

No build step is needed. The prototype uses React via CDN + Babel, so it needs browser access to the CDN scripts.

## Design Token Source

All tokens from `../../colors_and_type.css` and `../../README.md`.

- Accent hue: 40 (orange)
- Dark bg: `#1c1917`
- Display font: Fraunces
- UI font: Inter
- Icons: Lucide
