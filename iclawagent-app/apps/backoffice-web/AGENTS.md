# backoffice-web Agent Guide

Admin-facing UI ONLY (Next.js 15 App Router + React 19, deployed to Cloudflare Pages). Global rules: root `AGENTS.md`; monorepo rules incl. Frontend Rules: `../../AGENTS.md`.

## Boundaries

- Talks to `backoffice-api` only, through the unified API client (`src/lib/api.ts`) — no direct `fetch` to backends and no member endpoints.
- Member UI belongs in `apps/portal-web`; do not add member features here.
- Admin checks must exist at BOTH the API layer and the frontend — hiding a button is not authorization.

## Layout

- `src/app` — App Router pages: `(admin)` group, `auth`, `login`.
- `src/components/ui` (shadcn/ui) vs `src/components` (business components); `src/hooks`; `src/lib` (incl. `lib/supabase`).
- Protected routes must stay synchronized between middleware and the sidebar route list.

## Commands & Deploy

- Dev: `pnpm --filter @iclawagent/backoffice-web dev` (port 3001); typecheck: `pnpm --filter @iclawagent/backoffice-web typecheck`.
- Cloudflare Pages build: `pnpm pages:build` (`@cloudflare/next-on-pages`); preview: `pnpm pages:preview`; production deploy targets the `iclawagent-backoffice` Pages project.
- Use the `cloudflare-pages-deploy` skill for deploy workflows and wrangler troubleshooting.

## Demo mode

`NEXT_PUBLIC_DEMO_MODE=1` (inlined at build time) turns the app into a public showcase: no login, no network, no writes.

- `src/lib/api.ts` hands every request to `src/lib/demo/handler.ts`: GETs read `src/lib/demo/fixtures/*`; anything else throws `ApiError(403, "demo_disabled")`. A new GET endpoint needs a route and a fixture there, or it throws `demo_no_fixture`.
- Middleware skips Supabase and redirects `/login`, `/auth/*` and `/zeabur-servers` to `/`.
- Spread `{...demoDisabledProps()}` last on every control that changes data. Do not render plan or subscription data when `DEMO_MODE` is set.
- Fixtures hold fake data only: `@example.com` emails, `demo-*` ids.
- `NEXT_PUBLIC_DEMO_PORTAL_URL` (optional) adds a link to the member portal demo in the banner.
- Use relative imports in `src/lib` files that tests load; the shared vitest config maps `@/` to portal-web.
