# portal-web Agent Guide

Member-facing UI ONLY (Next.js 15 App Router + React 19, deployed to Cloudflare Pages). Global rules: root `AGENTS.md`; monorepo rules incl. Frontend Rules: `../../AGENTS.md`.

## Boundaries

- Talks to `portal-api` only, through the unified API client (`src/lib/api.ts`) — no direct `fetch` to backends and no admin endpoints. Exception: ClawHub search may connect directly from the browser (CORS: *).
- Admin UI belongs in `apps/backoffice-web`; do not add admin features here.
- No secrets in client code or `NEXT_PUBLIC_*` vars beyond what is already established.

## Layout

- `src/app` — App Router pages: `(dashboard)` group, `auth`, `login`, `setup`, `pricing`.
- `src/components/ui` (shadcn/ui) vs `src/components` (business components); `src/hooks`; `src/lib`; `src/types`.
- Protected routes must stay synchronized between middleware and the sidebar route list.

## Demo mode

- `NEXT_PUBLIC_DEMO_MODE=1` (build-time, inlined) turns the portal into a public showcase: no login, no Supabase or Google env vars, no network calls for app data, and no writes. Unset means normal behaviour.
- `src/lib/demo/config.ts` holds the flag and `demoDisabledProps()`; spread the latter onto any control that writes or starts an external flow.
- `src/lib/demo/handler.ts` replaces `request()`: GET paths map to `src/lib/demo/fixtures/*`, any other method rejects with `demo_disabled`. A new GET endpoint in `api.ts` needs a fixture; `src/lib/__tests__/api-demo-mode.test.ts` fails otherwise.
- Fixtures are fake data only (`@example.com`, `demo-*` ids). Subscription, pricing and Codex OAuth stay hidden in this mode.
- `NEXT_PUBLIC_DEMO_ADMIN_URL` (optional) adds a link to the admin console demo in the banner and on the landing page.

## Commands & Deploy

- Dev: `pnpm --filter @iclawagent/portal-web dev`; typecheck: `pnpm --filter @iclawagent/portal-web typecheck`.
- Cloudflare Pages build: `pnpm pages:build` (`@cloudflare/next-on-pages`); preview: `pnpm pages:preview`; production deploy targets the `iclawagent-portal` Pages project.
- Use the `cloudflare-pages-deploy` skill for deploy workflows and wrangler troubleshooting (504s, CI env detection).
- Favicon is generated: `pnpm generate:favicon` (edit `scripts/generate-favicon.mjs`, not the output).
