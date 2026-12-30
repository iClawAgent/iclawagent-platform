# backoffice-api Agent Guide

Admin-facing business logic and authenticated admin APIs. Global rules: root `AGENTS.md`; monorepo rules: `../../AGENTS.md`.

## Responsibilities & Boundaries

- Handles **admin** logic ONLY — member flows belong in `portal-api`.
- Authentication: Supabase Auth JWT + `users` table + `role = 'admin'`. Admin checks are enforced at the API layer regardless of what the frontend shows.
- All instance operations must be delegated to `orchestrator` — never call the sidecar admin API or platform APIs directly.
- Must NOT directly modify encrypted fields in member data (per-member DEK encryption is portal-api's domain).

## Layout & Commands

- `src/routes` (thin handlers), `src/services` (business logic), `src/middleware` (admin auth, cross-cutting), tests in `src/__tests__`.
- `pnpm --filter @iclawagent/backoffice-api typecheck` / `build`; run tests with `pnpm vitest run` from `iclawagent-app/`.
- Current deploys ship the `ghcr.io/iclawagent/iclaw-backoffice-api` image to Zeabur.
