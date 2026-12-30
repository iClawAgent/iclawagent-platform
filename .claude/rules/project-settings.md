---
agents:
  - system-analytics
  - design-reviewer
  - developer
  - senior-reviewer
---

# iClawAgent Project Settings & Source-of-Truth Rules

Project-level settings for AI agents. Commands below are written so they can be
run from the repository root. Role workflows and handoff formats live in
`.claude/agents/*.md`.

## Project Settings

```yaml
project_name: "iClawAgent"
runtime: "Node.js >=22 + TypeScript pnpm monorepo; Hono APIs/services; Next.js 15 + React 19 web apps; Bun runtime for packages/iclaw-openclaw-proxy"
package_manager: "pnpm workspace under iclawagent-app; packages/iclaw-openclaw-proxy also uses Bun runtime scripts"
test_command: "pnpm --dir iclawagent-app test"
build_command: "pnpm --dir iclawagent-app typecheck && pnpm --dir iclawagent-app build"
lint_command: "N/A - root lint script exists but currently fails because workspace packages do not define lint scripts; use pnpm --dir iclawagent-app typecheck for static checks"
generated_artifacts_command: "N/A for normal development; portal favicon only: pnpm --dir iclawagent-app --filter @iclawagent/portal-web generate:favicon"
health_check_command: "pnpm --dir iclawagent-app validate:ws; pnpm --dir iclawagent-app validate:e2e when validating WebSocket/Telegram flows"

important_paths:
  agent_instructions: "AGENTS.md"
  architecture_doc: "iclawagent-spec/system-design/iClawAgent-c4-architecture.md; iclawagent-spec/system-design/network-contract.md; iclawagent-spec/system-design/testing-strategy.md"
  contribution_doc: "CLAUDE.md"
  coding_rules: "docs/ai-agent/iClawAgent-ai-development-rules.md; docs/ai-agent/general-coding-principles.md; docs/ai-agent/troubleshooting-protocol.md"
  incident_docs: "see AGENTS.md 'Incident docs' list (canonical source, do not duplicate here)"
  backlog: "N/A - the backlog is not part of this public repository"
  review_checklist: "iclawagent-spec/review/iClawAgent-review-report.md; iclawagent-spec/review/codebase-quality-review-2026-03-25.md; iclawagent-spec/review/security-design-completeness-review.md"
  api_docs: "N/A - no generated OpenAPI spec; API route handlers live under iclawagent-app/packages/*-api/src/routes and service contracts are documented in iclawagent-spec/system-design/network-contract.md"
  database_schema: "iclawagent-app/supabase/migrations/; iclawagent-app/supabase/seed.sql; shared row/contract types in iclawagent-app/packages/shared/src/types.ts"
```

## Source-of-Truth Rules

- When code, old helper names, or old comments conflict with docs, prefer `AGENTS.md` plus `docs/ai-agent/iClawAgent-ai-development-rules.md` and the latest system-design/incident docs.
- Database schema changes start from `iclawagent-app/supabase/migrations`; propagate changes to `iclawagent-app/packages/shared/src/types.ts`, affected API handlers, and tests.
- Every migration / DB script must be re-runnable (idempotent): use `IF [NOT] EXISTS` / `CREATE OR REPLACE` / `DROP ... IF EXISTS` (drop-then-create for policies, triggers, constraints), order statements so dependents are dropped before and recreated after what they depend on, and prefer wrapping multi-statement scripts in a transaction so a partial run rolls back cleanly. See `docs/ai-agent/iClawAgent-ai-development-rules.md` §5.
- Cross-package contracts, shared constants, and reusable utilities belong in `iclawagent-app/packages/shared`; avoid duplicated route payload or validation logic.
- Member flows belong in portal-api/portal-web; admin flows belong in backoffice-api/backoffice-web; lifecycle and runtime control belong in orchestrator; Telegram public ingress belongs in gatekeeper; per-instance runtime logic belongs in iclaw-openclaw-proxy(sidecar).
- The Telegram flow as last deployed is `Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook` on Zeabur; do not depend on direct Orchestrator -> Gateway communication.
- Use iclaw-openclaw-proxy(sidecar) `/admin/config-patch` for non-secret OpenClaw config changes, and `/admin/rotate-key` for LLM API key or OAuth token rotation.
- Keep real LLM credentials inside iclaw-openclaw-proxy(sidecar), not in the OpenClaw main container or generated build artifacts.
- Generated/build output such as `coverage/`, `dist/`, `.next/`, `.vercel/`, `.wrangler/`, and `node_modules/` is not source of truth and should not be staged unless explicitly requested.

## Package Ownership

- `apps/portal-web`: member-facing UI only.
- `apps/backoffice-web`: admin-facing UI only.
- `packages/portal-api`: member-facing business logic and authenticated member APIs.
- `packages/backoffice-api`: admin-facing business logic and authenticated admin APIs.
- `packages/orchestrator`: instance lifecycle, provisioning, config sync orchestration, and internal control plane.
- `packages/gatekeeper`: Telegram ingress, webhook validation, quota enforcement, route resolution, and reply proxy.
- `packages/iclaw-openclaw-proxy`: per-instance LLM proxy, admin relay, webhook relay, and runtime helpers. Existing code/comments may still call this `sidecar`.
- `packages/shared`: cross-package types, constants, contracts, and reusable utilities.

## Common Rules

1. Read the files listed in `important_paths` only when relevant to the task.
2. Inspect the current git state before editing.
3. Preserve unrelated user changes.
4. Prefer existing patterns over new abstractions.
5. Keep the diff focused on the requested task.
6. Add or update tests for behavior that can regress.
7. Report commands run and commands skipped.

When a file is generated, never edit only the generated file. Find and edit the
source file, then regenerate.

## Handoff Files

Use handoff files for non-trivial changes:

```text
docs/agent-handoffs/<feature-slug>-system-development.md
```

If the directory does not exist, create it. If the plan is temporary scratch,
ask before committing it.

Every handoff file carries status frontmatter so stale plans are not mistaken
for current work — start new files with `status: active`, and flip to
`status: done` (plus `completed: YYYY-MM-DD`) when the change ships:

```yaml
---
status: active | done
completed: YYYY-MM-DD   # when done
---
```
