# iClawAgent Agent Guide

This repository contains the iClawAgent platform. This file is the canonical baseline for ALL coding agents (Claude Code, Codex, Cursor, ...). Follow these rules before making changes.

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment was shut down in December 2026. Rules below that mention Zeabur describe that last deployment. Some paths named in older documents (internal planning, skills and tool configuration) are not part of this public repository.

Primary references:

- `docs/ai-agent/iClawAgent-ai-development-rules.md` — architecture, testing, security, and contract rules
- `docs/ai-agent/general-coding-principles.md` — read before writing, reviewing, or refactoring code (Karpathy-derived principles + hard limits: route handlers < 30 lines, files < 400 lines, hooks < 200 lines)
- `docs/ai-agent/troubleshooting-protocol.md` — follow when asked to investigate a bug or system issue (autonomous investigation + final analysis format)

Core architecture docs:

- `iclawagent-spec/system-design/iClawAgent-c4-architecture.md`
- `iclawagent-spec/system-design/network-contract.md`
- `iclawagent-spec/system-design/testing-strategy.md`

Incident docs (read before touching the related area):

- Config sync: `docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md`
- Telegram webhook: `docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md`
- Telegram on Zeabur: `docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md`
- LLM OAuth / API keys: `docs/incidents/INC-2026-04-14-codex-oauth-llm-api-issue/` (directory)

Layered guides (loaded on demand, do not duplicate their content here):

- `iclawagent-app/AGENTS.md` — monorepo-wide code quality, GHCR images, Docker/pnpm build conventions
- `iclawagent-app/apps/*/AGENTS.md` and `iclawagent-app/packages/*/AGENTS.md` — per-module responsibilities and gotchas
- `.claude/rules/` — path-scoped rules auto-loaded by Claude Code; other agents should read the matching file when editing those paths

Role definitions:

- `.claude/agents/*.md` — Claude Code role agents. This is the only role set in this public repository; the equivalent Codex and ACS role sets and the task-specific skills are not published.

## Mandatory Rules

- Confirm the owning service before coding. Keep member flows in `portal-api`, admin flows in `backoffice-api`, lifecycle and runtime control in `orchestrator`, Telegram ingress in `gatekeeper`, and per-instance runtime logic in `iclaw-openclaw-proxy` (still commonly called `sidecar` in code/comments).
- Before implementing a new function or behavior change, check whether an existing unit test should be added or updated first.
- If requirements changed, prefer updating outdated test expectations to match the requirement, not preserving old behavior just to keep tests green.
- Do not break the current architecture by bypassing service boundaries.
- Avoid duplicated logic. Reuse local helpers inside a package, and move truly cross-package contracts or utilities into `packages/shared`.
- After implementation, run the relevant tests and fix either code or tests according to the requirement and design docs.
- Before finishing, review all current changes against the task TODO list, requirements, and system-design docs.

## Critical iClawAgent Invariants

- Zeabur was the last deployment platform. It was shut down in December 2026 and no backend is deployed today. Legacy `fly_*` naming (code, database columns, shared types) is historical residue from the platform before Zeabur.
- Telegram public ingress must stay in `gatekeeper`.
- The Telegram flow as last deployed is `Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook` on Zeabur.
- Do not depend on direct Orchestrator -> Gateway communication.
- Use `iclaw-openclaw-proxy(sidecar) /admin/config-patch` for non-secret OpenClaw config changes.
- Use `iclaw-openclaw-proxy(sidecar) /admin/rotate-key` for LLM API key or OAuth token rotation.
- Keep real LLM credentials inside `iclaw-openclaw-proxy(sidecar)`, not in the OpenClaw main container.
- Preserve per-member isolated instance behavior.
- Preserve auth, rate limit, internal-only, webhook-secret, and reply-proxy security boundaries.

## Code Organization

- Keep route handlers thin.
- Put business logic in `services`.
- Put external integrations in `clients`.
- Put cross-cutting request concerns in `middleware`.
- Put shared types, constants, and reusable cross-package helpers in `packages/shared`.

## Change Safety

- When touching Telegram, `iclaw-openclaw-proxy(sidecar)`, config sync, provisioning, or network routing, read the related design and incident docs first.
- If code comments or helper names disagree with the latest docs, prefer the latest docs and align the code.
- If a behavior change affects contracts, schema, or architecture, update the relevant documentation too.
