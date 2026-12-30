@AGENTS.md

# Claude Code

## Start Here

- `AGENTS.md` (imported above) is the canonical baseline for all agents; `docs/ai-agent/iClawAgent-ai-development-rules.md` is the primary rule reference. Do not duplicate their content here.
- `.claude/rules/` holds always-on project settings plus path-scoped rules auto-loaded when editing matching files.
- `.claude/agents/` holds the role agents (system-analytics, design-reviewer, developer, senior-reviewer, release-summarizer).
- Per-module guides live in `AGENTS.md` files under `iclawagent-app/` and each app/package directory.
- The task-specific skills used during development (deployment, image builds, Telegram debugging) are not part of this public repository.

## Working Directory

- App and test commands run from `iclawagent-app/` unless the task is documentation-only.
- The main codebase is a pnpm monorepo under `iclawagent-app/`.
- `iclawagent-app/packages/iclaw-openclaw-proxy` is a git submodule; clone with `--recurse-submodules`.

## Common Commands

```bash
cd iclawagent-app
pnpm install
pnpm --filter @iclawagent/shared build
pnpm test
pnpm vitest run path/to/file.test.ts
pnpm typecheck
```

- Root `pnpm lint` currently fails (workspace packages define no lint scripts) — use `pnpm typecheck` for static checks.

## Demo Mode

- Both web apps run without any backend when `NEXT_PUBLIC_DEMO_MODE=1` is set: no login, fixture data only, writes disabled. See the "Demo mode" section in `iclawagent-app/apps/portal-web/AGENTS.md` and `iclawagent-app/apps/backoffice-web/AGENTS.md`.
