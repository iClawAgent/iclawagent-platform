# iClawAgent Design System

## Overview

**iClawAgent** is an internal platform that hosts an AI agent instance for each member of an organisation — private, containerized, one per person. The mascot and central brand metaphor is a **lobster** ("meet your lobster"), giving the product a distinctive playful-yet-technical personality. Users pick an AI provider (OpenAI, Gemini, Anthropic, xAI), connect a Telegram bot, and provision a private container on Zeabur or similar cloud infra — all within a three-step onboarding flow.

### Products in this codebase

| Surface | Path | Description |
|---|---|---|
| **Portal Web** (member UI) | `iclawagent-app/apps/portal-web/` | Next.js 15, Tailwind CSS 4, shadcn/ui. Landing page, onboarding setup flow, member dashboard. |
| **Backoffice Web** (admin UI) | `iclawagent-app/apps/backoffice-web/` | Admin-only management interface. |
| **OpenClaw Proxy / Sidecar** | `iclawagent-app/packages/iclaw-openclaw-proxy/` | Per-instance LLM proxy, admin relay, hooks relay. |

### Sources provided

- **GitHub repo**: `iClawAgent/iclawagent-platform` (`iclawagent-app/apps/portal-web`)
- **Design handoff**: `design/` directory in the repo root
  - Key design tokens live in `design/project/design/lobster.jsx` → `getT(dark)` function
  - Implemented components: `design/project/app/`, `design/project/components/`

---

## CONTENT FUNDAMENTALS

### Tone & Voice

iClawAgent writes like a confident, slightly witty small team — technical enough to be credible, human enough to feel approachable. It avoids corporate-speak entirely.

**Key traits:**
- **First person "we" for the company**, "you" for the user. Not "the user" or "one".
- **Lowercase-casual in microcopy**: "meet your lobster", "three taps and go", "taste the claw".
- **Playful nautical/sea metaphors**: "swim", "claw", "lobster", "ocean", "drift". Used sparingly so they land.
- **Technical precision in descriptions**: Specific numbers preferred over vague superlatives ("90 seconds", "8 messages/day", "one per person").
- **No exclamation marks in headings** — confidence, not excitement. Statements, not shouts.
- **Title case for product names and section heads** (`iClawAgent`, `OpenClaw`, `ClawLogo`). Lowercase for generic nouns.
- **No emoji** in UI copy. Brand is too refined for decorative emoji.
- **Sentence fragments are fine** in headers: "Three steps. One claw. Go." — punchy and direct.
- **Italic emphasis** on key phrases in large display headings: *"swimming in your own cloud"*, *"yours"*, *"home"*.

### Example copy patterns

```
Hero h1: "Your own AI, swimming in your own cloud."
Subhead:  "Spin up a private AI that lives in your container, runs round-the-clock..."
CTA:       "Get started"  /  "OpenClaw now →"
Badge:    "Now in beta · Your own AI, your own rules"
Footer:   "Made with care by a very small team and their lobsters."
Step eyebrow: "Step 1 of 3"
```

### Casing rules

- Product: `iClawAgent` (camelCase i)
- Feature: `OpenClaw` (PascalCase)
- Mascot: "lobster" (lowercase, like a friend)
- Brand name in headings: Fraunces serif, sentence case
- Nav links: Title Case (`Features`, `Docs`)
- Eyebrow labels: ALL CAPS with wide letter-spacing (`STEP 1 OF 3`, `WHAT YOU GET`)

---

## VISUAL FOUNDATIONS

### Color System

The palette is a **warm dark / warm light** dual-mode system. No cool grays, no blue-tinted darks. All neutrals are on the warm brown/amber axis.

#### Dark Mode (primary design direction)
| Token | Value | Role |
|---|---|---|
| `bg` | `#1c1917` (HSL 24 10% 10%) | Page background |
| `bgAlt` | `#141210` | Deeper alt background, footer |
| `card` | `#252220` (HSL 24 8% 14%) | Card surfaces |
| `text` | `#f2ece6` (HSL 30 25% 93%) | Primary text |
| `textSub` | `#c4b0a6` | Secondary / body text |
| `textMuted` | `#8a7a70` | Tertiary / captions |
| `textFaint` | `#4a3c34` | Decorative separators |
| `navBg` | `rgba(28,25,22,0.92)` | Sticky nav with blur |
| `inputBg` | `#2e2a27` | Input field backgrounds |

#### Light Mode
| Token | Value | Role |
|---|---|---|
| `bg` | `#fbf7f0` (HSL 40 50% 97%) | Page background |
| `bgAlt` | `#f3ede6` | Alt background |
| `card` | `#ffffff` | Card surfaces |
| `text` | `#201815` (HSL 18 15% 11%) | Primary text |
| `textSub` | `#4a4037` | Secondary text |

#### Accent (Orange — Hue 40)
| Token | Value | Role |
|---|---|---|
| Accent primary | `oklch(0.58 0.17 40)` | Buttons, active states, rings |
| Accent text dark | `oklch(0.72 0.17 40)` | Colored headings, links on dark |
| Accent text light | `oklch(0.56 0.17 40)` | Colored headings, links on light |
| Accent bg | `oklch(0.24 0.06 40)` | Highlight cards |
| Accent glow | `oklch(0.55 0.17 40 / 0.30)` | Button box-shadows |

> **Implementation note**: All colors are `oklch()`. Do **not** convert to hex or hsl approximations. Older browser fallbacks via `@supports` are a P4 concern.

#### Semantic (shadcn/ui CSS vars)
- `--primary`: `hsl(27 78% 50%)` (orange)
- `--border` dark: `hsl(24 8% 18%)`
- `--border` light: `hsl(30 20% 88%)`
- `--radius`: `0.625rem` (base); `--radius-xl` = base + 4px; cards often use `20px`–`32px` hard-coded border-radius

### Typography

| Role | Font | Weight | Size / Usage |
|---|---|---|---|
| **Display / Brand** | Fraunces | 400–500 | H1 hero (clamp 44–78px), H2 sections (52px) |
| **UI / Body** | Inter | 400–600 | Body (14–19px), nav, labels, inputs |
| **Mono / Technical** | `ui-monospace, Menlo` | 400–600 | Eyebrow caps labels, code tokens, step numbers |

- **Fraunces** loaded via `next/font/google` → CSS var `--font-fraunces`. In Tailwind: `.setup-serif` utility.
- Letter-spacing: display headings use `−0.03em` to `−0.04em` (tight). Eyebrow caps use `+0.14em` to `+0.18em`.
- Line-height: display `1.02`; body `1.55`–`1.6`; code `1.4`.
- Italic display emphasis is a signature pattern: Fraunces italic on a key phrase per heading.

> **Substitute**: If Fraunces is unavailable, nearest match is **DM Serif Display** on Google Fonts (also has italics, similar optical weight).

### Spacing & Layout

- Base grid: `max-w-6xl` (1200px) centered, `padding: 80px 56px` on sections.
- Card padding: `28px 24px` (feature cards).
- Gap between grid items: `18px`–`24px` (cards), `40px`–`64px` (two-column editorial).
- Radius system: `--radius: 0.625rem` base. Cards: `16px`–`32px`. Pills: `999px`. Inputs: `0.75rem` (12px).

### Cards

Cards have:
- Background: `card` token, border `1px solid rgba(255,255,255,0.08)` on dark.
- Border-radius: `20px` feature cards, `32px` setup cards.
- No drop shadow on standard cards.
- Setup/onboarding cards: very large radius (`rounded-[32px]`), glassmorphic border (`border-white/80`), heavy shadow `0 24px 80px rgba(15,23,42,0.08)`.

### Backgrounds & Surfaces

- **Hero**: `radial-gradient` orange glows top-left + bottom-right over dark base.
- **How It Works section**: linear-gradient warm orange-dark.
- **Setup shell**: `setup-shell` class — layered radial teal/emerald + linear gradient, light mode cream, dark mode near-black.
- **Nav**: `backdrop-filter: blur(14px)` sticky frosted glass. Dark: `rgba(28,25,22,0.92)`.
- **Footer**: `#0e0d0b` (very dark warm black) — darker than page bg.
- No full-bleed photography in any current screens. Background decoration is purely CSS + SVG.

### Animation

- `lobsterDrift`: `ease-in-out infinite` 6–9s, translateY(−14px) + 3deg rotate. Used on background lobsters.
- `lobsterHeroBob`: `ease-in-out infinite` 4–5s, translateY(−16px) + ±2deg. Hero lobster.
- `cloudDrift`: `linear infinite` 26–40s, translateX(40px). Very slow cloud movement.
- `pulseDot`: 0.5 opacity + scale(1.4) on status indicators.
- **No spring/bounce animations.** All `ease-in-out` or `linear`.
- Sidebar transitions: `transition-all duration-300` (collapse/expand).

### Iconography

See the [ICONOGRAPHY](#iconography) section below.

### Hover / Press States

- **Buttons**: No scale transform. Background color shift only. Primary button: stays orange, no opacity change. Ghost/outline: subtle bg fill on hover.
- **Nav links**: color change from `textMuted` → `textSub` on hover. No underline.
- **Sidebar links**: `bg-slate-100` / `dark:bg-zinc-800` active state. Hover: `bg-slate-50` / `dark:bg-zinc-800/60`.
- **Cards (selectable)**: border color shifts to accent (`border-cyan-300`) + background tint (`bg-cyan-50`) when selected. Note: in the setup step cards, selected state uses **cyan** (not orange). This is intentional — cyan for functional UI selections, orange for brand CTAs.
- No opacity-fade hover states anywhere.

### Borders & Dividers

- Card borders: `rgba(255,255,255,0.08)` dark, `rgba(0,0,0,0.06)` light. Subtle transparency-based.
- Dividers in sidebar: `h-px w-full bg-slate-100 dark:bg-zinc-800`.
- Nav bottom: `1px solid rgba(255,255,255,0.06)`.

### Blur / Transparency

- Frosted glass used on: sticky nav, sidebar, setup cards. Always paired with solid-ish background (no full transparency).
- `backdrop-filter: blur(14px)` nav. `backdrop-filter: blur(8px)` step cards in HowItWorks.

### Corner Radii

- `999px` / `rounded-full`: Pills (CTA badge, avatar)
- `32px` / `rounded-[32px]`: Setup/onboarding cards
- `24px`: How-It-Works cards
- `20px`: Feature grid cards
- `12px`: CTA buttons (large), option buttons
- `0.625rem` (10px): shadcn/ui base radius
- `rounded-2xl` (16px): Input fields, sidebar nav items

---

## ICONOGRAPHY

### Icon library: Lucide React

The codebase exclusively uses **Lucide React** for UI icons. No custom icon font, no PNG icons, no SVG sprite.

**CDN**: `https://unpkg.com/lucide@latest` (or import from `lucide-react` npm package).

Common icons used:
- `LayoutDashboard`, `Settings`, `MessageSquare`, `LogOut` — sidebar nav
- `Wrench`, `Puzzle`, `FileText`, `HardDrive` — dashboard sections
- `Menu`, `X`, `PanelLeftClose`, `PanelLeftOpen` — layout controls
- `Activity`, `ArrowRight`, `Plus`, `RefreshCw`, `Sparkles`, `ChevronDown` — dashboard
- `Play`, `Square`, `ExternalLink` — instance actions
- `KeyRound`, `Eye`, `EyeOff`, `Copy`, `Link2` — onboarding/settings
- `AlertTriangle`, `CheckCircle2` — feedback states

**Usage**: `<Icon className="h-4 w-4" />` — always 16×16 unless specified. Sidebar icons `h-4 w-4`.

### Brand / Logo assets

Two brand marks in `assets/`:

| File | Description |
|---|---|
| `assets/icon.svg` | The iClawAgent wordmark/logo path (claw icon glyph, white on transparent). Use with colored background rect. |
| `assets/logo.tsx` | React component: `<ClawLogo>` (orange rounded-square icon), `<Logo>` (standalone glyph with gradient option) |
| `assets/lobster.tsx` | React component: `<Lobster>`, `<Cloud>`, `<FloatingLobster>`, `<LobsterCloudScene>` |

**ClawLogo**: Orange (`oklch(0.55 0.18 18)`) rounded square with white claw glyph. `size` prop (default 32px). `hue` prop (default 18, but brand uses HUE=40 for orange). Used in nav and footer.

**Lobster**: Fully parametric SVG component. `hue` prop shifts fill color. `size` prop. `tilt` prop rotates. Used as mascot, decorative floats, and card illustrations.

**No emoji used as icons** anywhere in the product.

---

---

## File Index

```
README.md                  — This file (design system overview + guidelines)
SKILL.md                   — Agent skill manifest (Claude Code compatible)
colors_and_type.css        — CSS custom properties: colors, type, spacing, animations
assets/
  icon.svg                 — iClawAgent claw glyph (SVG path, use with colored bg)
  globals.css              — Source Tailwind/shadcn global CSS (reference copy)
  logo.tsx                 — ClawLogo + Logo React components (TypeScript)
  lobster.tsx              — Lobster + Cloud + LobsterCloudScene components (TypeScript)
preview/
  colors-dark.html         — Dark palette swatches
  colors-light.html        — Light palette swatches
  colors-accent.html       — Orange accent scale (hue 40)
  colors-semantic.html     — Semantic color tokens + cyan UI states
  type-display.html        — Fraunces display specimens
  type-body.html           — Inter body scale
  type-mono.html           — Monospace eyebrow labels + step numbers
  spacing-tokens.html      — Spacing scale + border radius system
  spacing-shadows.html     — Shadow / elevation system
  brand-logo.html          — ClawLogo wordmark (dark + light)
  brand-lobster.html       — Lobster mascot variants (animated)
  brand-animations.html    — Keyframe animation demos
  components-buttons.html  — Button variants (primary, ghost, outline, destructive)
  components-cards.html    — Card styles (feature, setup, banner)
  components-badges.html   — Badge variants
  components-inputs.html   — Input, select, radio option cards, code token
  components-nav.html      — Landing nav header
  components-sidebar.html  — Dashboard sidebar
ui_kits/
  portal-web/
    README.md              — Portal Web UI Kit guide
    index.html             — ★ Main interactive prototype (Landing → Onboarding → Dashboard)
    LobsterScene.jsx       — Lobster + Cloud mascot components
    Landing.jsx            — Full marketing landing page
    Sidebar.jsx            — Collapsible dashboard sidebar
    Dashboard.jsx          — Dashboard main content
    Onboarding.jsx         — 3-step setup flow
```

---

## Files in this Design System

```
README.md                  — This file
SKILL.md                   — Agent skill manifest
colors_and_type.css        — CSS custom properties: colors, type, spacing tokens
assets/
  icon.svg                 — iClawAgent logo/claw glyph (SVG path)
  globals.css              — Source Tailwind/shadcn global CSS (reference)
  logo.tsx                 — ClawLogo + Logo React components
  lobster.tsx              — Lobster + Cloud + LobsterCloudScene components
preview/
  colors-dark.html         — Dark palette swatches
  colors-light.html        — Light palette swatches
  colors-accent.html       — Accent / orange scale
  colors-semantic.html     — Semantic color tokens
  type-display.html        — Fraunces display type specimens
  type-body.html           — Inter body type specimens
  type-mono.html           — Monospace / eyebrow specimens
  spacing-tokens.html      — Spacing, radius, shadow tokens
  spacing-in-use.html      — Spacing in context
  brand-logo.html          — Logo + mascot mark
  brand-lobster.html       — Lobster mascot variants
  brand-animations.html    — Animation keyframes demo
  components-buttons.html  — Button variants
  components-cards.html    — Card styles
  components-inputs.html   — Input / form elements
  components-badges.html   — Badge variants
  components-nav.html      — Nav header
  components-sidebar.html  — Dashboard sidebar
ui_kits/
  portal-web/
    README.md              — Portal Web UI Kit guide
    index.html             — Interactive portal prototype (landing + dashboard + onboarding)
    NavHeader.jsx          — Sticky landing nav component
    LobsterScene.jsx       — Lobster + Cloud mascot components
    Dashboard.jsx          — Dashboard screen
    Onboarding.jsx         — 3-step setup flow
    Sidebar.jsx            — Dashboard sidebar
```
