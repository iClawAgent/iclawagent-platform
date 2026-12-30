# shared Agent Guide

Cross-package types, constants, contracts, and pure utilities. Global rules: root `AGENTS.md`; monorepo rules: `../../AGENTS.md`.

## Hard Constraints

- **Zero runtime dependencies and zero I/O** — no fetch, DB, Redis, or fs. Types, constants, and pure helpers (e.g., URL builders) only.
- Single source of truth for cross-package business constants (quota, plan, `REDIS_KEYS`) — other modules must not redefine them.
- When adding types, place them in the corresponding domain section (DB / Portal / Backoffice / Infra) of `src/types.ts`.
- `packages/iclaw-openclaw-proxy` (sidecar) is a separate submodule and MUST NOT import this package; if the sidecar needs a shared shape, keep a parallel local copy there in sync manually.

## Change Safety

- Any change to types or constants here fans out to every consumer. Before editing, grep for all usages across `apps/*` and `packages/*` and verify consumers remain unaffected.
- DB row types follow `iclawagent-app/supabase/migrations/` — schema changes start there and propagate here, then to API handlers and tests.
- `fly_*`-named types/columns are historical residue kept for DB compatibility — do not rename them casually.

## Build Order & Commands

- Other packages consume the compiled output: run `pnpm --filter @iclawagent/shared build` after edits (Docker images and local consumers resolve `dist/`, not `src/`).
- `pnpm --filter @iclawagent/shared typecheck`; tests live in `src/__tests__` (`pnpm vitest run` from `iclawagent-app/`).
