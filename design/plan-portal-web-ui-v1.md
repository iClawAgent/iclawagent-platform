# Portal Web UI v1 — Development Plan

Status: Draft
Owner: portal-web (member-facing UI only)
Branch base: refactor/ui-enhancement-v2
Design source: design/v1/
Target app: iclawagent-app/apps/portal-web

> Scope reminder: per AGENTS.md and .claude/rules/architecture-guardrails.md, this plan touches member UI only. No service boundaries (gatekeeper / orchestrator / sidecar) and no API contracts are changed. Admin equivalents in apps/backoffice-web are explicitly out of scope.

---

## 1. Overview — what design v1 covers

design/v1/ is a complete brand + UI kit for portal-web. It includes:

- Brand system (design/v1/README.md, colors_and_type.css, assets/):
  - Warm dark / warm light dual-mode palette on the brown-amber axis (no cool grays).
  - Orange accent (hue 40) expressed in oklch().
  - Dual typeface: Fraunces (display, italic emphasis pattern), Inter (UI body), ui-monospace for eyebrow ALL-CAPS labels and step numbers.
  - Tokenized radii (10–32px scale + 999px pills + 12px input), shadow scale, and an animation set (lobsterDrift, lobsterHeroBob, cloudDrift, pulseDot).
  - Brand assets: ClawLogo (orange rounded-square claw) and Lobster / Cloud / LobsterCloudScene (parametric SVG mascot, used as hero and accent decoration).
- Hi-fi prototype (design/v1/ui_kits/portal-web/):
  - Landing.jsx — sticky frosted nav, hero with lobster + cloud scene, beta pill badge, features grid, How-it-works gradient section, CTA, footer.
  - Onboarding.jsx — 3-step setup (Choose AI access -> Link Telegram -> Provision workspace) with vertical (desktop) and horizontal-compact (mobile) ProgressRail, lobster help card, cyan-selected option cards.
  - Sidebar.jsx — collapsible dashboard sidebar (mobile drawer + desktop collapse), 7 link items, Lucide icons.
  - Dashboard.jsx — stat cards, instance rows with start/stop/destroy and pulsing status dot, setup-resume banner.
  - theme.jsx — ThemeProvider + ThemeToggle (sun/moon) reading data-theme and localStorage("iclaw-theme").
- Reference globals (design/v1/assets/globals.css) — already aligned with what portal-web/src/app/globals.css should look like (warm light HSL 40 50% 97%, dark 24 10% 10%, primary 27 78% 50%).

The prototype is a static index.html shell (React + Babel via CDN) and is intentionally a visual reference, not code we copy verbatim into Next.js.

## 2. Current state — apps/portal-web

- Next.js 15 + React 19, Tailwind 4 (@tailwindcss/postcss), shadcn-style primitives in src/components/ui/*, next-themes for theme switching.
- Existing surfaces:
  - src/app/page.tsx — landing (hero, features, CTA, footer).
  - src/app/login/page.tsx — auth entry.
  - src/app/setup/page.tsx -> components/onboarding/setup-experience.tsx orchestrating progress-rail.tsx, setup-shell.tsx, step-llm.tsx, step-telegram.tsx, step-workspace.tsx, step-complete.tsx (driven by hooks/use-onboarding.ts + lib/onboarding.ts).
  - src/app/(dashboard)/{dashboard,settings,subscription,telegram,skills,workspace,backups,google,x-twitter}/page.tsx plus (dashboard)/layout.tsx and components/dashboard-sidebar.tsx.
  - Shared chrome: components/{nav-header,footer,logo,page-header,theme-provider,theme-toggle}.tsx.
- Current theme tokens in src/app/globals.css are the shadcn defaults (cool neutral 240 10% 3.9%), not the warm-amber + orange tokens that v1 specifies. Light primary is 240 5.9% 10% (near-black), not the brand orange 27 78% 50%.
- Current Logo is a path-only blue-to-red gradient claw, not the v1 ClawLogo orange rounded-square nor the Lobster mascot.
- Sidebar already implements collapse + mobile drawer + member avatar; styling uses cool zinc/slate. No mascot, no warm tokens.
- Setup uses setup-shell utility (already present in globals.css) and Manrope + JetBrains_Mono fonts via --font-setup-sans / --font-setup-mono. v1 wants Inter + Fraunces unified across all surfaces (no separate setup-only typefaces).
- Landing fonts: only Inter is loaded in app/layout.tsx; Fraunces is referenced in CSS but never loaded by next/font.

## 3. Gap analysis

| Area | Current | v1 design | Gap |
|---|---|---|---|
| Color tokens (light) | shadcn cool defaults | warm amber bg 40 50% 97%, primary 27 78% 50% | Replace --background/--foreground/--card/--primary/--border/--ring/--sidebar* HSLs in globals.css. |
| Color tokens (dark) | cool zinc | warm bg 24 10% 10%, card 24 8% 14% | Replace dark block in globals.css. |
| Accent expression | flat --primary HSL | oklch(0.58 0.17 40) plus accent-text/bg/glow scale | Add --accent-orange, --accent-glow, --accent-bg-orange tokens (oklch). |
| Typography | Inter only via next/font | Inter + Fraunces both via next/font, eyebrow mono | Add Fraunces loader, expose --font-fraunces, drop or reuse Manrope / JetBrains_Mono in setup. |
| Radii | shadcn --radius 0.625rem only | extended --radius-card 20, --radius-card-lg 24, --radius-card-xl 32, --radius-pill 999, --radius-input 0.75rem | Add extended radii utilities. |
| Brand mark | gradient SVG Logo | ClawLogo (orange rounded square) + Lobster mascot | Port new components from design/v1/assets/logo.tsx and lobster.tsx as React components. |
| Landing hero | text-only with gradient text | hero with LobsterCloudScene, beta pill, italic Fraunces emphasis, radial orange glows | Rebuild hero content + add mascot scene. |
| Landing nav | functional but cool styling | warm frosted-glass blur nav, ClawLogo, italic display brand wordmark | Restyle nav-header.tsx. |
| Landing footer | minimal | bg-footer #0e0d0b (dark) / cream (light), small-team copy line | Restyle footer.tsx. |
| Sidebar | cool zinc | warm sidebar 24 8% 12%, larger rounded-2xl items already match | Token swap only; no structural change. |
| Setup shell | already exists | matches v1 — keep | Verify gradients still align after token swap. |
| ProgressRail | functional, color: orange/cyan/emerald per status | v1 dot+rail metaphor with active glow ring | Visual refinement only; keep API. |
| Dashboard stat & instance cards | shadcn Card | warmer cards, pulsing green dot for running, lobster avatar in instance row | Restyle (no API/data changes). |
| Animations | none registered globally | lobsterDrift, lobsterHeroBob, cloudDrift, pulseDot | Add to globals.css (already in design globals). |
| Theme toggle | next-themes class strategy | matches | Keep next-themes; align toggle visual to v1 sun/moon pill. |

## 4. Implementation plan (ordered tasks)

Each task names exact files and a verification step. Prefer surgical changes; do not refactor unrelated code.

### Phase A — Tokens, fonts, brand assets (foundation)

A1. Replace color & radius tokens in globals.css
- Files: iclawagent-app/apps/portal-web/src/app/globals.css
- Change:
  - Replace :root and .dark HSL blocks with the values in design/v1/colors_and_type.css (warm light: --background 40 50% 97%, --primary 27 78% 50%, etc.; warm dark: --background 24 10% 10%, --card 24 8% 14%, --sidebar 24 8% 12%, etc.).
  - Add extended tokens (still inside @theme inline or :root): --radius-card, --radius-card-lg, --radius-card-xl, --radius-pill, --radius-input, --radius-btn-lg, --radius-btn-sm.
  - Add brand oklch accents as plain CSS vars (do not wire them into @theme inline color mapping, which expects hsl(...) translation): --accent-orange, --accent-orange-text, --accent-orange-bg, --accent-orange-glow.
  - Keep existing .setup-shell, .setup-font, .setup-mono utilities. Add @keyframes lobsterDrift / lobsterHeroBob / cloudDrift / pulseDot (already in design/v1/colors_and_type.css).
  - Add a --font-fraunces font-family alias.
- Verify: pnpm --dir iclawagent-app typecheck; visually inspect landing/dashboard with pnpm --filter @iclawagent/portal-web dev — body should adopt warm cream/dark and primary buttons should turn orange.

A2. Load Fraunces via next/font
- Files: iclawagent-app/apps/portal-web/src/app/layout.tsx
- Change: import Fraunces from next/font/google with variable: "--font-fraunces", italic axes enabled, append the variable className to the body element. Keep Inter.
- Decision (open question 1, see section 10): keep Manrope + JetBrains_Mono only inside app/setup/page.tsx if a distinct setup voice is desired, or remove them in favor of Inter + Fraunces everywhere. Default proposal: remove them so the brand is consistent.
- Verify: in DevTools confirm Fraunces loads on landing; font-family: var(--font-fraunces) applied to h1/h2.

A3. Port ClawLogo and Lobster brand components
- Files (new):
  - iclawagent-app/apps/portal-web/src/components/brand/claw-logo.tsx — port from design/v1/assets/logo.tsx. Default hue=40, size prop. Keep useGradient capability if useful, but the v1 mark is solid-orange + white inset claw.
  - iclawagent-app/apps/portal-web/src/components/brand/lobster.tsx — port Lobster, Cloud, FloatingLobster, LobsterCloudScene from design/v1/assets/lobster.tsx. Convert to TSX with "use client" only on the scene wrapper that uses useEffect for animations (the static SVGs can stay server-renderable).
- Files (touch):
  - iclawagent-app/apps/portal-web/src/components/logo.tsx — keep for backward compat, mark deprecated in a comment, and re-export ClawLogo from ./brand/claw-logo. Plan to delete after consumers migrate.
- Verify: pnpm --dir iclawagent-app typecheck; render <ClawLogo size={32} /> in a temporary route and confirm rounded orange square.

### Phase B — Landing surface

B1. Restyle NavHeader
- Files: iclawagent-app/apps/portal-web/src/components/nav-header.tsx
- Change: swap Logo for ClawLogo; brand wordmark uses Fraunces (font-[var(--font-fraunces)]) at 20px medium with tracking-[-0.02em]; nav background bg-background/92 backdrop-blur-[14px]; primary CTA "Get started" uses orange (bg-primary) rounded-full button. Preserve mobile drawer behavior.
- Verify: visually compare with design/v1/preview/components-nav.html.

B2. Rebuild app/page.tsx hero + sections
- Files: iclawagent-app/apps/portal-web/src/app/page.tsx
- Change:
  - Hero: 2-column grid (mobile: stacked headline + 120px lobster). Add radial orange gradient backdrop (inline style or utility class). Render LobsterCloudScene desktop only.
  - H1 uses Fraunces with one italic emphasis phrase (for example, "swimming in your own cloud").
  - Beta pill: monospace + tracking-[0.14em] uppercase with pulsing dot.
  - Features grid: 4 cards, 20px radius, warm card token; replace Bot/Zap/Shield icon usage with Lucide icons already in use.
  - CTA + footer call-out per v1.
- Verify: page.tsx still renders; no contract drift.

B3. Restyle Footer
- Files: iclawagent-app/apps/portal-web/src/components/footer.tsx
- Change: dark warm #0e0d0b background in dark mode, cream in light; replace Bot icon with <ClawLogo size={20} />; add v1 copy: "Made with care by a very small team and their lobsters."
- Verify: footer appears in both themes consistently.

### Phase C — Dashboard surface

C1. Restyle DashboardSidebar (token swap, no behavior change)
- Files: iclawagent-app/apps/portal-web/src/components/dashboard-sidebar.tsx
- Change: replace bg-white/90 / dark:bg-zinc-900/90 with bg-sidebar/90 (token), borders use border-sidebar-border. Replace inline blue/red Logo with ClawLogo. Brand wordmark uses Fraunces. Active link uses bg-sidebar-accent. Do not change the sidebarLinks list, mobile drawer logic, sign-out, or member-avatar logic.
- Verify: navigation, collapse toggle, mobile drawer, and handleSignOut (calls createClient — graph god node) still work; pnpm --dir iclawagent-app typecheck.

C2. Restyle Dashboard cards & instance rows
- Files: iclawagent-app/apps/portal-web/src/app/(dashboard)/dashboard/page.tsx, iclawagent-app/apps/portal-web/src/components/page-header.tsx
- Change (presentation only):
  - Stat card titles use mono eyebrow (uppercase tracking-[0.14em]); large numeric value uses Inter 700 22-24px.
  - Add a small <Lobster size={26} hue={40} /> thumbnail in each instance row (left of inst.id).
  - Running status uses pulsing green dot via pulseDot keyframe + rgba(16,185,129).
  - Setup-resume banner adopts v1 cyan-tinted card (already close — keep semantics, refresh radii to 20px).
- Do not change: api.* calls, handleProvision, handleInstanceAction, loadStatus, region-options branching (graph god node loadStatus), or any of the PortalAuthMeResponse / PortalInstanceResponse / PortalTelegramStatusResponse / PortalOnboardingStateResponse shapes.
- Verify: pnpm --dir iclawagent-app typecheck; click through dashboard, ensure provisioning dialog still functions.

C3. Light-touch restyle of remaining (dashboard)/* pages
- Files: (dashboard)/{settings,subscription,telegram,skills,workspace,backups,google,x-twitter}/page.tsx
- Change: swap inline slate-* / zinc-* classes for token classes (text-muted-foreground, bg-card, border-border) where they are clearly mismatched with the new warm palette. No copy or behavior changes. Treat as cleanup, not redesign.
- Verify: visual smoke test on each page; pnpm --dir iclawagent-app typecheck.

### Phase D — Setup / Onboarding

D1. Refresh SetupShell chrome
- Files: iclawagent-app/apps/portal-web/src/components/onboarding/setup-shell.tsx
- Change: keep setup-shell background utility. Replace inline Logo next to h1 with ClawLogo. H1 uses Fraunces (font-[var(--font-fraunces)]) with italic emphasis. Subhead "Make three decisions." stays.
- Verify: /setup renders, three steps visible, inline message variants (error/success/info) still apply.

D2. ProgressRail visual alignment
- Files: iclawagent-app/apps/portal-web/src/components/onboarding/progress-rail.tsx
- Change: keep getStepVisualStatus / getAuthModeLabel / getTelegramModeLabel integration (graph community 2). Visually replace the colored card-per-step with the v1 dot+connector rail metaphor for desktop, while preserving the existing onStepClick / selectedStep API. Keep mobile horizontal compact layout. Add the "Need a hand?" lobster help card under the rail (desktop only).
- Verify: clicking each step still calls onStepClick; statuses (pending / current / working / complete / error) all render distinguishably.

D3. Step cards (LLM / Telegram / Workspace / Complete)
- Files: iclawagent-app/apps/portal-web/src/components/onboarding/step-{llm,telegram,workspace,complete}.tsx
- Change: bump card radius to rounded-[28px] / rounded-[32px], keep cyan selected state for option cards (intentional per v1: cyan = functional UI selection, orange = brand CTA), add eyebrow "Step N of 3" mono caps. Preserve all logic: handleSubmit, useGogSetup, OAuth device-code flow (handleCancelDeviceCode, stopDeviceCodePolling — graph community 7), handleRemoveByob / handleSetupByob / loadStatus (community 5), getSetupErrorMessage / saveButtonLabel (communities 11 and 28).
- Verify: complete a setup walkthrough end-to-end against staging; pnpm --dir iclawagent-app typecheck.

D4. Decide setup-only fonts
- Files: iclawagent-app/apps/portal-web/src/app/setup/page.tsx
- Change (proposed): drop Manrope + JetBrains_Mono and the setup-font / setup-mono utilities (or repoint them to Inter / ui-monospace) so the whole portal uses one type system. Keep setup-shell background.
- Verify: pnpm --dir iclawagent-app build — confirm no broken var(--font-setup-sans) references; grep for .setup-font / .setup-mono consumers and remove or rewire.

### Phase E — Cleanup & validation

E1. Migrate or delete the legacy Logo component
- Files: iclawagent-app/apps/portal-web/src/components/logo.tsx and all consumers (nav, sidebar, setup, footer).
- Change: after Phases B/C/D land, replace remaining Logo imports with ClawLogo; delete logo.tsx if no consumer remains. Confirm via Grep.
- Verify: pnpm --dir iclawagent-app typecheck; pnpm --dir iclawagent-app build.

E2. Update apple-icon.tsx, opengraph-image.tsx, manifest theme color
- Files: iclawagent-app/apps/portal-web/src/app/{apple-icon.tsx,opengraph-image.tsx,manifest.ts,layout.tsx}
- Change: align theme-color with the warm dark page bg #1c1917 (currently #050505); regenerate icons if the brand mark is changing (re-use scripts/generate-favicon.mjs).
- Verify: pnpm --dir iclawagent-app build; manifest has new theme color; apple-icon reflects updated mark.

E3. Final regression sweep
- Verify (run from repo root):

      pnpm --dir iclawagent-app typecheck
      pnpm --dir iclawagent-app test
      pnpm --dir iclawagent-app build

  Note: pnpm lint is unavailable (ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT). Manual smoke: /, /login, /setup, /dashboard, plus one of the secondary (dashboard)/* pages, in both light and dark mode.

## 5. Design tokens / theme summary

Final globals.css should expose:

- shadcn HSL set (light + dark) — values from design/v1/colors_and_type.css (warm).
- Extra raw vars: --accent-orange: oklch(0.58 0.17 40); --accent-orange-text-dark: oklch(0.72 0.17 40); --accent-orange-bg: oklch(0.24 0.06 40); --accent-orange-glow: oklch(0.55 0.17 40 / 0.30).
- Radii: base 0.625rem, plus --radius-card 20px, --radius-card-lg 24px, --radius-card-xl 32px, --radius-pill 999px, --radius-input 0.75rem, --radius-btn-lg 12px, --radius-btn-sm 10px.
- Fonts: --font-sans -> var(--font-inter); --font-fraunces -> var(--font-fraunces-google); --font-mono -> ui-monospace, Menlo, ...
- Animations: lobsterDrift 6s ease-in-out infinite, lobsterHeroBob 4.5s, cloudDrift 30s linear, pulseDot 2s ease-in-out.
- Existing setup-shell utility kept; setup-font / setup-mono either kept (pointing at Inter / mono) or removed per D4.

Tailwind 4 (@theme inline) wires colors via hsl(var(--token)). oklch accents are referenced as raw CSS vars (for example, the bg-[var(--accent-orange)] arbitrary-value class) since @theme inline cannot translate oklch automatically.

## 6. Out of scope (do not touch in this plan)

- apps/backoffice-web admin UI — explicit architecture rule.
- packages/portal-api, packages/backoffice-api, packages/orchestrator, packages/gatekeeper, packages/iclaw-openclaw-proxy — no contract or behavior changes.
- API request/response shapes in packages/shared — UI is presentation-only.
- Telegram ingress, sidecar admin endpoints, config sync, provisioning logic — guarded by AGENTS.md invariants.
- Authentication flow (auth/callback, auth/google, middleware.ts).
- The Phase 2 multi-region region-options branching in dashboard — keep both shapes (PortalRegionOptionsResponse | PortalPlacement[]) handled exactly as today.
- The interactive design/v1/ui_kits/portal-web/index.html itself — it remains a reference artifact.
- Adding new pages or routes.

## 7. Risk & test notes

- Token replacement risks regressing existing dashboards that hard-code slate-* / zinc-*. Mitigation: phased restyle (C3) and visual smoke checklist; do not assume token mapping picks up arbitrary slate-100 references.
- Replacing the Logo consumers requires Grep for from "@/components/logo" to avoid stranded imports.
- oklch color values require Chrome 111+ / Firefox 113+ / Safari 15.4+ — acceptable for current support matrix. No fallback required (per v1 README).
- Setup-only fonts removal (D4) is a behavior-visible change; if product wants to keep a distinct setup voice, defer D4 and only re-point the variables to Inter weights.

## 8. Verification commands

      pnpm --dir iclawagent-app test
      pnpm --dir iclawagent-app typecheck
      pnpm --dir iclawagent-app build
      pnpm --filter @iclawagent/portal-web dev

After code changes, the project CLAUDE.md asks us to run "graphify update ." from iclawagent-app/apps/portal-web so the knowledge graph stays current.

## 9. Suggested PR sequencing

1. PR-1 Tokens & fonts — Phase A (low-risk visual baseline).
2. PR-2 Brand assets — ClawLogo, Lobster, retire logo.tsx consumers in nav/sidebar/footer.
3. PR-3 Landing redesign — Phase B.
4. PR-4 Dashboard restyle — Phase C.
5. PR-5 Setup polish — Phase D.
6. PR-6 Cleanup — Phase E.

Each PR keeps surface scope tight and preserves the architecture invariants in AGENTS.md.

## 10. Open questions

1. Drop Manrope + JetBrains_Mono from setup? Default proposal: yes (single brand voice). Alternative: keep them and re-point --font-setup-sans to Inter only, retaining JetBrains_Mono for code blocks in setup. Need product confirmation.
2. Lobster mascot density on landing for mobile — v1 hides LobsterCloudScene on mobile and shows a 120px static lobster beside the headline. Confirm this is desired vs. always-on scene.
3. Beta badge copy — keep "Now in Beta" (current) or adopt v1 "Now in beta · Your own AI, your own rules"? Defaulting to v1 wording.
4. Accent CTA shape — v1 uses rounded-full for "Get started" on landing, but rounded-md shadcn Button is used everywhere else. Proposal: introduce a pill variant on Button in components/ui/button.tsx rather than ad-hoc inline styles.
5. Theme default — current defaultTheme="system"; v1 reference prototype defaults to dark. Recommend keep "system" for accessibility / user choice unless product specifies otherwise.
