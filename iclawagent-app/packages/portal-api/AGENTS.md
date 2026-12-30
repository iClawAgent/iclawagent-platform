# portal-api Agent Guide

Member-facing business logic and authenticated member APIs. Global rules: root `AGENTS.md`; monorepo rules: `../../AGENTS.md`.

## Responsibilities & Boundaries

- Handles **member** logic ONLY — admin flows belong in `backoffice-api`.
- Authentication: Supabase Auth JWT + `members` table.
- All instance operations (provision / stop / start / upgrade) must be delegated to `orchestrator` — never call the sidecar admin API or platform APIs directly.
- Internal service routes are protected by `INTERNAL_SERVICE_TOKEN`; member routes by JWT middleware. Never expose an unauthenticated path.

## Security

- Encryption uses per-member DEK (AES-256); member API keys must never be stored or logged in plaintext.
- LLM credentials live in the sidecar, not here — this service only orchestrates rotation via orchestrator.
- Queries must filter by the authenticated member (`user.id` / `memberId`); there is no RLS safety net.

## Layout & Commands

- `src/routes` (thin handlers), `src/services` (business logic), `src/middleware` (auth, cross-cutting), `src/payment` (billing/payment integration), `src/lib`, tests in `src/__tests__`.
- `pnpm --filter @iclawagent/portal-api typecheck` / `build`; run tests with `pnpm vitest run` from `iclawagent-app/`.
- Current deploys ship the `ghcr.io/iclawagent/iclaw-portal-api` image to Zeabur.
