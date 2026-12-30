---
paths:
  - "iclawagent-app/apps/**/*.{ts,tsx}"
  - "iclawagent-app/packages/**/*.{ts,tsx}"
---

# iClawAgent Module Responsibilities

Canonical sources — read the one matching the files you are editing before changing them:

- Root `AGENTS.md` — service ownership and architecture invariants.
- `iclawagent-app/AGENTS.md` — monorepo-wide code quality, communication constraints, frontend rules, Docker/pnpm build conventions.
- `iclawagent-app/apps/<app>/AGENTS.md` and `iclawagent-app/packages/<pkg>/AGENTS.md` — per-module responsibilities, boundaries, and gotchas.
- Deep architecture reference: `iclawagent-spec/system-design/iClawAgent-module-architecture-analysis.md`.

## Sidecar Submodule Isolation (MANDATORY)

- `packages/iclaw-openclaw-proxy` is a **separate git submodule** (its own repo). It MUST be fully self-contained.
- The sidecar MUST NOT import from `@iclawagent/shared`, `@iclawagent/orchestrator`, or any other monorepo package.
- All types, constants, and helpers needed by the sidecar must be defined locally within `packages/iclaw-openclaw-proxy/src/`.
- If a type is shared between the sidecar and other packages (e.g., API request/response shapes), define it in `packages/shared` for the callers, and define a parallel local type in the sidecar. Keep them in sync manually.
- Never add `@iclawagent/*` to the sidecar's `package.json` dependencies or devDependencies.
