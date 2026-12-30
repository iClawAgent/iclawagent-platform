# ADR-0002 — Audit log architecture (two-table portal/backoffice writer model)

- **Status:** Draft (approval pending) — 2026-07-06
- **Scope:** Phase 1 (foundation migration + shared registry + request-id middleware + two writer services) and Phase 2 (high-value route coverage). Phase 3 (read APIs/UI) and Phase 4 (partitioning) are out of scope.
- **Related design:** [iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md](../system-design/future/iClawAgent-audit-log-architecture.md) (§10.5 handoff baseline)
- **Related handoff:** docs/agent-handoffs/implement-the-audit-log-architecture-system-development.md (not included in this public snapshot)
- **Superseding context:** [ADR-0001-byok-multi-provider.md](./ADR-0001-byok-multi-provider.md) and migration `iclawagent-app/supabase/migrations/00014_member_llm_credentials.sql` (BYOK moved off `member_configs.llm_api_key_enc`)
- **Module rules:** `.claude/rules/module-responsibilities.md` (sidecar submodule isolation; no `@iclawagent/shared` import)
- **Network contract:** `iclawagent-spec/system-design/network-contract.md` (unchanged by this ADR)

---

## Context

The platform has no structured audit trail for member and admin business operations
(BYOK credential changes, tier/quota changes, provisioning, Telegram binding, admin actions).
The design doc proposes an append-only audit surface written at the API business boundary.
The doc predates ADR-0001 and migration 00014 and carries several stale references
(migration numbered `00012`, LLM key modeled as a `member_configs.llm_api_key_enc` change field).
This ADR records the decisions that resolve those gaps and fix the design for implementation.

## Decision 1 — Two separated tables, not one polymorphic table

`portal_audit_logs` and `backoffice_audit_logs` are distinct tables owned by
`packages/portal-api` and `packages/backoffice-api` respectively.

- **Consequences:** Each writer stays inside its service boundary (member flows in portal-api,
  admin flows in backoffice-api) with no cross-package coupling. Actor-type unions, RLS policies,
  and FK targets differ cleanly per domain. Slight duplication of envelope shape is accepted in
  exchange for boundary integrity and per-domain RLS.

## Decision 2 — `action` is TEXT with a TypeScript registry, not a PG enum

Actions are free TEXT constrained by a shared registry in `packages/shared/src/audit.ts`.

- **Consequences:** New actions ship without a migration; the registry (constants + classification)
  is the single source of truth and is unit-tested. `Database.Enums` in
  `packages/shared/src/types.ts` is left unchanged. Trade-off: DB does not enforce the action
  vocabulary — enforcement lives in the shared registry and writer tests.

## Decision 3 — Fail-open audit writes for all Phase 1 routes

Audit inserts are `await`ed (so failures are observable) but wrapped so the writer swallows its
own errors (log + metric, never throw).

- **Consequences:** A Supabase hiccup never rolls back or 500s a successful business operation
  (config sync, provisioning, webhook, admin action). This keeps audit off the critical path and
  preserves the incident-sensitive Telegram flow. Trade-off: audit can lag or drop a row under
  DB failure; acceptable for Phase 1 (no legal-hold read UI yet).

## Decision 4 — Immutable snapshot columns and `ON DELETE SET NULL` forensic FKs

`member_id_snapshot`/email snapshot (portal) and the admin actor snapshot (backoffice) are
`NOT NULL` immutable columns; FKs to `members`/`users` are `ON DELETE SET NULL`.

- **Consequences:** Audit rows survive member/credential/admin deletion even though
  `member_llm_credentials` and the `users -> auth.users` chain cascade. **Confirmed 2026-07-06:**
  the backoffice actor FK is `actor_user_id UUID REFERENCES
  users(id) ON DELETE SET NULL` + immutable `actor_user_id_snapshot UUID NOT NULL` and an
  `actor_email` snapshot — NOT `ON DELETE RESTRICT`, because RESTRICT would wedge the
  `users -> auth.users ON DELETE CASCADE` chain and block admin-account deletion. The actor
  CHECK constraints must reference the immutable snapshot column (`actor_user_id_snapshot IS NOT
  NULL` when `actor_type='admin'`), not the nullable FK, so a later `SET NULL` cannot violate them.
  `member_email_snapshot`/`actor_email` are PII; empty-string emails are normalized to NULL.
  **Re-scoped 2026-07-09:** the anonymization gate binds
  the **Portal member-facing** read surface only. `member_email_snapshot` stays excluded from every
  read DTO on every surface (and is never SELECTed), but `actor_email` IS exposed on the admin-only,
  `adminAuthMiddleware`-gated Backoffice read API for accountability and the Operations actor
  filter.
  **Residual PII risk (accepted):** the platform persists member/admin email with no erasure hook
  until the anonymization policy ships — that policy must land before any Portal member-facing
  read UI (§8.1), and remains the gate for `member_email_snapshot` exposure anywhere.

## Decision 5 — External webhook actor

(This section is not included in this public snapshot.)

## Decision 6 — BYOK taxonomy realignment (supersedes design §6.1/§9.1)

The design modeled LLM key changes as a `portal.config.update_llm` change-field `llm_api_key` on
`member_configs`. That column was dropped by migration 00014. This ADR replaces it with
per-provider credential actions.

- Add `portal.llm_credential.upsert`, `portal.llm_credential.rotate`, `portal.llm_credential.delete`,
  target_type `member_llm_credential`, `target_id = provider` (composite PK `(member_id, provider)`).
- All key material (`api_key_enc`) is classified `secret_state`; `base_url` = identifier;
  `openrouter_referer`/`openrouter_title` = plain.
- `portal.config.update_llm` is kept only for the non-secret `member_configs` fields
  (`llm_provider`, `llm_auth_mode`, `llm_model`); the `llm_api_key` change-field is removed and
  §9.1's `llm_api_key_enc` never-store entry is repointed to `member_llm_credentials.api_key_enc`
  as the live secret boundary.
- **upsert vs rotate is derived, not routed:** there is one write path (`PATCH /members/me/config`
  -> `upsertLlmCredential`) with a single DB upsert on the PK. The writer must read the prior
  credential row to derive the transition (absent->present = add, present->present = rotated,
  present->absent = cleared). Do not model three endpoints.
- Add `portal.telegram.byob_setup`/`portal.telegram.byob_remove` targeting `member_telegram_bots`
  in the same taxonomy pass (design listed only link-token/bind actions).
- **Consequences:** No dead reference to a dropped column; secret classification matches the live
  schema. No `backoffice.llm_credential.*` write action — backoffice only reads credential status.

## Decision 7 — Sidecar and Orchestrator are non-goal audit surfaces

Audit is written only by portal-api/backoffice-api. LLM key/OAuth rotation via sidecar
`/admin/rotate-key` is audited by the portal-api caller (`portal.llm_credential.rotate`), never
inside `packages/iclaw-openclaw-proxy` (which cannot import `@iclawagent/shared`).

- **Consequences:** Submodule isolation preserved; Orchestrator stays off the human audit surface.

## Decision 8 — Migration numbered `00015_audit_logs.sql`, idempotent

Supersedes the design doc's `00012` references (`00012` is already `00012_retire_not_found.sql`;
current max is `00014`).

- **Consequences:** Migration uses `CREATE TABLE/INDEX IF NOT EXISTS`, `DROP POLICY IF EXISTS`
  before `CREATE POLICY`, drop-then-create CHECK constraints, wrapped in a transaction, mirroring
  00014. RLS enabled with a SELECT-own policy (`member_id_snapshot = auth.uid()`) and no INSERT
  policy (service-role inserts only). `network-contract.md` needs no revision; the §9.4
  payload-stability constraint (no relay path / ports / tokens / internal addresses in audit rows)
  is enforced via the shared registry's `forbidden`/`secret_state` classification and unit tests.

## Decision 9 — supabase_user-denied auditing lives in the auth-middleware rejection branch

Confirmed 2026-07-06. Denied admin access is audited from the
`adminAuthMiddleware` rejection branch — the one deliberate exception to the design's "audit at the
business boundary, not middleware" rule — gated by a small **hardcoded allowlist** of high-risk
surfaces (method + path-prefix match). No per-route risk map in Phase 1/2.

- Both denial branches (no `users` row; `users` row with `role != admin`) are recorded as
  `actor_type = supabase_user` with the id in `actor_supabase_user_id` and `actor_user_id` NULL, so
  the §7.2 actor CHECK holds. Missing/invalid-auth branches have no stable actor and stay
  metrics-only (out of the table).
- **Consequences:** The 403 response body stays byte-identical (no resource-existence disclosure);
  the writer is fail-open so a write failure never alters the 403. Write-abuse protection is
  **self-contained inside the denial-audit write site** (`isDenialAuditRateLimited` in
  `admin-auth.ts`, keyed by the authenticated-but-non-admin Supabase user id,
  `RATE_LIMITS.backofficeAuthDenialAudit` = 5/60s), not delegated to the route-level `rateLimiter`
  middleware — that middleware only runs via `next()` after `adminAuthMiddleware` succeeds and is
  keyed on `admin.id` (always unset on a denial branch), so it structurally cannot see or throttle
  this path (code review finding, fixed 2026-07-08). Fails open on a Redis error, matching
  `rateLimiter`'s existing convention (residual risk: unbounded denial writes during a Redis
  outage). Trade-off: a DB write is added to the denied-request path for allowlisted routes only,
  now bounded per-user regardless of middleware ordering.

## Status / Approval

Draft. Former open questions Q1–Q3 are resolved in Decisions 4, 5 and 9. Remaining open questions: Google-token action, composite-vs-separate config events, partial semantics on fire-and-forget paths, bind_account attribution, ip_address under proxy, RLS CI verification.
