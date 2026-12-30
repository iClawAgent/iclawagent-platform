# iClawAgent AI Development Rules

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. Rules that describe Zeabur as the deployment platform describe the last deployment, which has been shut down.

This document defines the engineering rules that AI coding assistants should follow when working in the iClawAgent repository. It is intended to be used by Codex, Cursor, Antigravity, and similar tools.

These rules are derived from the current codebase and the latest architecture baseline in:

- `iclawagent-spec/system-design/iClawAgent-c4-architecture.md`
- `iclawagent-spec/system-design/archive/iClawAgent-system-design-feasibility.md` (archived; historical context)
- `iclawagent-spec/system-design/network-contract.md`
- `iclawagent-spec/system-design/testing-strategy.md`
- `docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md`
- `docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md`

If code, old helper names, or old comments conflict with these rules, prefer the latest system-design and incident decisions, then align the code to that direction.

## 1. Architecture First

Before implementing any feature or fix:

1. Identify which bounded context owns the change.
2. Confirm the target flow against the system-design docs.
3. Avoid "shortcut" implementations that bypass the intended service boundary.

Current service ownership in `iclawagent-app`:

- `apps/portal-web`: member-facing UI only.
- `apps/backoffice-web`: admin-facing UI only.
- `packages/portal-api`: member-facing business logic and authenticated member APIs.
- `packages/backoffice-api`: admin-facing business logic and authenticated admin APIs.
- `packages/orchestrator`: instance lifecycle, provisioning, config sync orchestration, internal control plane.
- `packages/gatekeeper`: Telegram ingress, webhook validation, quota enforcement, route resolution, reply proxy.
- `packages/iclaw-openclaw-proxy`: per-instance LLM proxy, admin relay, webhook relay, and runtime helpers. Existing code and comments may still call this component `sidecar`.
- `packages/shared`: cross-package types, constants, contracts, and reusable utilities.

Do not move business logic into the wrong layer just because it is convenient.

## 2. Non-Negotiable System Invariants

The following architecture constraints must be preserved.

### 2.1 Telegram ingress and reply path

- Telegram must enter through `Gatekeeper`, not directly into OpenClaw.
- `Gatekeeper` is the only public Telegram webhook entry point.
- OpenClaw replies must continue to use the controlled reply path and current security checks.
- When editing Telegram flow, preserve webhook secret validation, route resolution, quota checks, cold-start behavior, and internal-only reply proxy protections.

### 2.2 iclaw-openclaw-proxy(sidecar) is the bridge and secret holder

- `Orchestrator` must not assume it can directly reach OpenClaw Gateway.
- Config changes that touch OpenClaw Gateway must go through the `iclaw-openclaw-proxy(sidecar)` relay path.
- LLM API keys and OAuth access tokens must stay in `iclaw-openclaw-proxy(sidecar)`, not in the OpenClaw main container.
- API key or upstream rotation must use `iclaw-openclaw-proxy(sidecar) /admin/rotate-key`, not `config.patch`.
- Use `config.patch` only for non-secret OpenClaw configuration such as model defaults, Telegram channel behavior, allowlists, hooks config, or skill-related config.

### 2.3 Current Telegram forwarding path

Treat this as the current implemented flow:

`Telegram -> Gatekeeper /wh/:botId -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook` on Zeabur

Legacy `fly_*` names may still remain in code, types, or schema, but should not be treated as the current platform direction.

If you touch helpers or route builders that still encode old assumptions, verify them against the latest incident docs before reusing them.

### 2.4 Domain separation

- Member-facing operations belong in `Portal API`.
- Admin-only operations belong in `Backoffice API`.
- `Portal Web` should not bypass `Portal API` to call internal services directly, except for explicitly designed browser-direct integrations such as ClawHub search.
- `Backoffice Web` should talk to `Backoffice API`, not to internal services directly.
- `Orchestrator` is internal-only and should not become a public business API.

### 2.5 Per-user isolation

- Preserve the per-member isolated instance model.
- Do not implement shared runtime state that breaks per-user machine or per-user credential isolation.
- Cross-member caching, routing, and quota logic must remain scoped correctly by member identity and bot identity.

## 3. Code Placement Rules

When adding or changing code:

- Keep route handlers thin. Put reusable business logic in `services`.
- Put external service access code in `clients`.
- Put cross-cutting request concerns in `middleware`.
- Put cross-package contracts, shared constants, shared types, and reusable utilities in `packages/shared`.
- Do not move package-specific logic into `shared` unless it is genuinely used by multiple packages and does not import service-specific internals.
- Avoid cyclic dependencies between packages.

Use these heuristics:

- Reused only inside one package: keep it local to that package.
- Reused across multiple packages: promote it into `packages/shared`.
- Depends on request context or package-specific env: keep it out of `shared`.

## 4. Testing Rules

### 4.1 Test-first mindset for behavior changes

Before implementing a new function or changing behavior:

- Look for an existing unit test that should be added or updated first.
- If a requirement changed, update the test expectation to the new requirement instead of preserving an outdated expectation just to keep tests green.
- If a bug was found through a regression, add a regression test near the touched component whenever practical.

### 4.2 Match the project test pyramid

Follow the existing testing strategy:

- Unit tests for business logic and helpers.
- Integration tests for service-to-service, Redis, Supabase, or provider interactions.
- E2E tests for critical user journeys such as onboarding, Telegram flow, cold start, and quota exhaustion.

Prefer the smallest test scope that proves the change.

### 4.3 Run relevant tests after implementation

After implementation:

- Run the most relevant unit tests first.
- Run broader test scopes when the change crosses service boundaries or updates shared contracts.
- If a related test fails, fix either the code or the test according to the requirement and design docs.

Do not stop after writing code if the affected tests have not been checked.

## 5. Data and Contract Consistency

Any change to schema, shared contracts, or instance protocol must be propagated consistently.

If you change database-facing behavior:

- Update Supabase migrations if needed.
- Update shared row types and request/response types in `packages/shared`.
- Update affected API handlers and tests.

Every migration / DB script must be safe to run more than once (idempotent), so a
partial or repeated run never leaves the database in a broken state:

- Use the idempotent form of each statement: `CREATE TABLE IF NOT EXISTS`,
  `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD/DROP COLUMN IF [NOT] EXISTS`,
  `CREATE OR REPLACE VIEW/FUNCTION`, and `DROP ... IF EXISTS`.
- For objects without an `IF NOT EXISTS` form (e.g. policies, triggers, constraints),
  `DROP ... IF EXISTS` immediately before the `CREATE`.
- Order statements so dependencies are dropped before their dependents and created
  after them (e.g. drop a view before dropping a column it references, then recreate
  the view).
- Prefer wrapping multi-statement scripts in a single transaction (`BEGIN; ... COMMIT;`)
  so a failure rolls back cleanly, except for statements Postgres cannot run inside a
  transaction (e.g. `CREATE INDEX CONCURRENTLY`).

If you change routing, network paths, or instance control flow:

- Check `network-contract.md`.
- Check affected helpers in `packages/shared/src/config.ts`.
- Check affected service clients and any tests that encode the same assumptions.

If you change provisioning or runtime behavior:

- Review both provisioning code and post-provision sync flows.
- Review incidents for previously broken assumptions around relay paths, hooks, config patch, cold start, and startup timing.

## 6. Security Rules

- Never log or expose real secrets, tokens, API keys, or encrypted payloads.
- Do not introduce new public endpoints for internal-only operations unless the design explicitly requires it.
- Preserve auth middleware, admin token checks, internal-only guards, webhook secret validation, and rate limits.
- Keep security-sensitive behavior explicit. Do not hide it inside unrelated helpers.
- If a change affects LLM credentials, Telegram webhook validation, OAuth tokens, reply proxy, or internal control-plane auth, review the related security docs before finalizing the implementation.

## 7. Avoid Architecture Drift

When touching an area with known historical drift, verify the latest intended behavior before coding.

High-risk drift areas in this repo:

- OpenClaw config sync and network routing.
- Telegram webhook and hooks forwarding.
- Legacy helpers that still mention old webhook ports or old routes.
- Credential handling between Portal API, Orchestrator, `iclaw-openclaw-proxy(sidecar)`, and OpenClaw.

In these areas:

- Prefer current incident resolutions over stale helper names.
- Prefer the latest network contract over older comments.
- Prefer preserving runtime safety and correctness over reusing outdated code blindly.

## 8. Duplication and Reuse

- Avoid copy-pasting the same logic across routes, services, or packages.
- If the same rule, payload builder, route normalization, or validation logic appears more than once, extract it to an appropriate shared helper.
- Keep abstractions practical. Do not introduce indirection that hides the control flow of critical infrastructure code.

Good reuse in this repo usually looks like:

- shared constants and request types in `packages/shared`
- service-specific helpers local to one package
- client wrappers for repeated external calls

## 9. Documentation and Design Alignment

When behavior changes materially:

- Check whether the change affects system-design assumptions, network contract, onboarding flow, or testing strategy.
- Update the relevant spec doc if the implementation changes the intended architecture or public/internal contract.
- If the change is a bug fix caused by a documented incident pattern, mention or align with the incident record.

Do not leave the code intentionally diverged from the design docs without recording the new decision.

## 10. Final Change Review Checklist

Before considering the task done, verify:

1. The change respects the service boundary and current architecture.
2. Existing tests were updated first when requirements changed, or new tests were added when practical.
3. Relevant tests were run after implementation.
4. Shared types, helpers, and contracts are still consistent with the implementation.
5. No secrets or internal-only behavior were accidentally exposed.
6. Duplicate logic was not introduced without a good reason.
7. The task's TODO list is fully completed.
8. The change still matches the requirement and the latest design docs.

## 11. Practical Defaults for AI Coding Agents

When uncertain, prefer these defaults:

- Read the relevant system-design doc before changing cross-service behavior.
- Read the related incident doc before touching Telegram, `iclaw-openclaw-proxy(sidecar)`, or config sync.
- Keep routes thin, services explicit, and shared contracts centralized.
- Add or update tests before or together with behavior changes.
- Choose the safer architecture-preserving implementation, even if it is not the shortest patch.
