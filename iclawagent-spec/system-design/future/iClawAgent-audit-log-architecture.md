# iClawAgent Audit Log Architecture

> Review timestamp: 2026-06-04
> Review result: Future proposal; no current implementation expected. Service ownership remains aligned for Portal member actions and Backoffice admin actions.
> Primary code references: packages/portal-api/src/index.ts; packages/backoffice-api/src/index.ts


> Status: Future design proposal
>
> Date: 2026-04-19
>
> Scope: Audit logging for member actions in Portal and admin user actions in Backoffice.
>
> Baseline references:
> - `../iClawAgent-c4-architecture.md`
> - `../network-contract.md`
> - `../testing-strategy.md`
> - `../../ai-agent/iClawAgent-ai-development-rules.md`

---

## 1. Summary

iClawAgent should add a first-class audit log layer for state-changing actions made through:

- Portal Website -> Portal API: member self-service actions.
- Backoffice Website -> Backoffice API: admin user operational actions.

The audit records should be stored separately by domain:

- `portal_audit_logs`: actions initiated by authenticated members against their own Portal resources.
- `backoffice_audit_logs`: actions initiated by authenticated Backoffice users against members, instances, bot bindings, quotas, and operational resources.

The implementation should use a shared audit event envelope and domain-specific writers in `portal-api` and `backoffice-api`. The web apps may provide UI context such as page or client request id, but the APIs must be the source of truth because they already own authentication, authorization, service-boundary enforcement, and database writes.

---

## 2. Current System Analysis

### 2.1 Existing service boundaries

The current architecture separates member and admin flows:

| Layer | Current owner | Relevant behavior |
|------|---------------|-------------------|
| `apps/portal-web` | Member-facing UI | Uses Supabase session and calls Portal API for member actions. It also performs browser-direct ClawHub search for public skill discovery. |
| `packages/portal-api` | Member-facing business API | Verifies Supabase Auth JWT in `authMiddleware`, sets `c.var.user`, updates `members`, `member_configs`, Telegram binding state, skills, backups, and instance lifecycle through Orchestrator. |
| `apps/backoffice-web` | Admin-facing UI | Uses Supabase session and calls Backoffice API for admin workflows. |
| `packages/backoffice-api` | Admin-facing business API | Verifies Supabase Auth JWT and checks `users.role = admin` in `adminAuthMiddleware`, sets `c.var.admin`, manages members, quotas, bot bindings, instance operations, Zeabur server capacity, and analytics. |
| `packages/orchestrator` | Internal runtime control | Owns instance lifecycle and runtime control. It should not become the public audit API. |
| `packages/shared` | Shared contracts | Owns cross-package types, constants, and reusable helpers. |

### 2.2 Current write surfaces that should be audited

Portal API state-changing routes:

| Route group | Example actions |
|------------|-----------------|
| `/members/me` | Update member profile, Telegram user id. |
| `/members/me/config` | Change LLM provider, auth mode, model, timezone, language, API key status, Google token status. |
| `/members/me/codex-oauth/*` | Start/poll/disconnect Codex OAuth. |
| `/instances` | Provision, start, stop, destroy member instance. |
| `/telegram/*` | Create link token, bind Telegram, switch bot type, BYOB operations. |
| `/skills/*` | Install, update, dependency install, uninstall skills. |
| `/backups/*` | Create, delete, restore backups. |

Backoffice API state-changing routes:

| Route group | Example actions |
|------------|-----------------|
| `/members/:id` | Disable/enable member, override plan. |
| `/members/:id/quota` | Override quota and sync Redis/Orchestrator. |
| `/bot-bindings/:id/revoke` | Revoke member BYOB binding. |
| `/instances/:id/*` | Force stop, destroy, upgrade, batch upgrade. |
| `/zeabur-servers/*` | Create, update, and retire capacity servers. |
| Future admin routes | Alert acknowledgement, support actions, incident operations. |

### 2.3 Important constraints

- Do not record secrets or encrypted secret payloads.
- Preserve Portal and Backoffice domain separation.
- Do not bypass `portal-api` / `backoffice-api` by logging directly from web apps as the authoritative record.
- Do not make Orchestrator a member or admin audit surface. Portal API and Backoffice API should log the human-facing intent; Orchestrator can add technical operation logs later if needed.
- Logs must support new action names and new field-change shapes without requiring a database enum migration for every new product feature.

---

## 3. Requirements

| ID | Requirement | Design response |
|----|-------------|-----------------|
| R1 | Record Portal member actions | `portal-api` writes `portal_audit_logs` after authenticated state-changing operations. |
| R2 | Record Backoffice user actions | `backoffice-api` writes `backoffice_audit_logs` after authenticated admin operations. |
| R3 | Save Portal and Backoffice audit logs separately | Use two physical tables with similar envelopes and different actor columns. |
| R4 | Add new action types easily | Use `action TEXT` plus shared TypeScript constants/registry, not a PostgreSQL enum. |
| R5 | Add new changed fields flexibly | Use `changes JSONB`, `metadata JSONB`, `schema_version`, and optional generated/indexed fields for common queries. |
| R6 | Show before/after field changes | Store sanitized per-field changes as JSONB with redaction rules. |
| R7 | Preserve sensitive boundaries | Redact or omit secrets, tokens, encrypted values, Authorization headers, webhook secrets, provider tokens, API keys, OAuth credentials. |
| R8 | Query by actor, target, action, and time | Add indexes on actor id, target type/id, action, created_at, request_id, and JSONB when needed. |
| R9 | Audit failed high-risk attempts | Support `outcome = success | failure | denied | partial`; log validation/authz denial for high-risk routes without leaking payload secrets. |
| R10 | Support user-facing audit views | Define Portal and Backoffice read contracts, cursor pagination, summary rendering rules, and authorization behavior before UI development. |

---

## 4. Proposed Architecture

### 4.1 Container view

```mermaid
flowchart LR
    Member["Member"] --> PortalWeb["Portal Website"]
    PortalWeb --> PortalAPI["Portal API"]
    PortalAPI --> PortalAudit["portal_audit_logs"]
    PortalAPI --> DB["Supabase DB"]
    PortalAPI --> Orch["Orchestrator"]

    Admin["Backoffice User"] --> BackofficeWeb["Backoffice Website"]
    BackofficeWeb --> BackofficeAPI["Backoffice API"]
    BackofficeAPI --> BackofficeAudit["backoffice_audit_logs"]
    BackofficeAPI --> DB
    BackofficeAPI --> Orch

    Orch --> Runtime["Per-member OpenClaw runtime"]
```

### 4.2 Write path

The recommended writer pattern is explicit service-level auditing, not generic request logging:

1. API auth middleware verifies the actor and creates a request context.
2. Route/service reads current state when field-level diff is needed.
3. Route/service applies the business operation.
4. Route/service writes an audit event with:
   - actor identity,
   - target identity,
   - action name,
   - outcome,
   - sanitized changed fields,
   - request context,
   - operation metadata.
5. If audit insert fails, the API should not fail most user operations. It should log an application error and emit a metric. For high-risk admin actions, Phase 2 may choose fail-closed behavior.

Denied and failed attempts need explicit write points. They should not be inferred from generic access logs or from a failed business write.

Recommended policy:

| Attempt type | Write point | Actor identity | Target identity | Outcome |
|--------------|-------------|----------------|-----------------|---------|
| Missing or invalid authentication | Service security logs and metrics in Phase 1; consider a separate security-events table later if abuse investigation needs database retention | No stable authenticated actor | Route-level target only if safely known | `denied` outside domain audit tables |
| Authenticated member ownership denial | Route/service authorization branch before returning 403/404 | `actor_member_id` from `c.var.user.id` | Requested target id if non-sensitive | `denied` |
| Authenticated admin authorization denial | `adminAuthMiddleware` or route-level authorization branch | `actor_type = admin` with Backoffice user id when present; `actor_type = supabase_user` with Supabase user id when authenticated but not an admin | Route-level target if safely known | `denied` |
| Validation failure on high-risk state changes | Route/service validation branch before returning 400 | Authenticated actor when available | Intended target if safely known | `failure` |
| Business operation succeeds but upstream sync fails | Route/service after local write and attempted upstream sync | Authenticated actor | Real target id | `partial` |

Phase 1 should implement denied/failure auditing only for high-risk, state-changing routes so the logs remain useful and do not become noisy. Examples include config credential updates, instance destroy/stop, BYOB token operations, quota overrides, and admin member status/plan changes. All denied/failure audit payloads must use action-specific sanitized metadata and must not store full request bodies.

This keeps route handlers thin by moving reusable audit logic into services:

```text
packages/portal-api/src/services/audit-log.ts
packages/backoffice-api/src/services/audit-log.ts
packages/shared/src/audit.ts
```

### 4.3 Why not log only from middleware?

Generic middleware can record request method/path/status, but it cannot reliably know:

- which logical action occurred,
- which resource was changed,
- which field values changed,
- whether an upstream sync was partial,
- whether a secret field was rotated without exposing the secret.

Middleware is still useful for request id and coarse observability, but the audit record should be written at the business operation boundary.

---

## 5. Event Model

### 5.1 Shared envelope

Both tables should follow the same conceptual event envelope:

| Field | Type | Purpose |
|-------|------|---------|
| `id` | UUID | Audit event id. |
| `occurred_at` | TIMESTAMPTZ | When the business action occurred. |
| `created_at` | TIMESTAMPTZ | When the audit record was persisted. |
| `request_id` | TEXT | Correlates API logs, frontend calls, and upstream calls. |
| `session_id` | TEXT nullable | Optional browser/session correlation id. |
| `action` | TEXT | Stable action key, for example `portal.config.update_llm`. |
| `category` | TEXT | Coarse grouping such as `member`, `config`, `instance`, `telegram`, `skill`, `backup`, `quota`, `security`. |
| `outcome` | TEXT | `success`, `failure`, `denied`, or `partial`. |
| `target_type` | TEXT | Resource type such as `member`, `member_config`, `instance`, `bot_binding`, `skill`, `backup`. |
| `target_id` | TEXT nullable | Resource id; text supports UUIDs, provider ids, slugs, and composite ids. |
| `target` | JSONB | Additional stable target descriptors, such as member id plus instance id. |
| `changed_fields` | TEXT[] | Field names changed in this action, redacted and normalized. |
| `changes` | JSONB | Field-level changes with safe before/after values. |
| `metadata` | JSONB | Non-sensitive operation metadata, including upstream sync results. |
| `schema_version` | INTEGER | Event payload schema version. |
| `source` | TEXT | `portal-api`, `backoffice-api`, `system-job`, etc. |
| `ip_address` | INET nullable | Client IP after trusted proxy normalization. |
| `user_agent` | TEXT nullable | Browser or API client user agent. |

### 5.2 Portal-specific actor fields

`portal_audit_logs` should include:

| Field | Type | Purpose |
|-------|------|---------|
| `actor_member_id` | UUID nullable | The authenticated member id from `c.var.user.id`. Nullable for system events. |
| `actor_email` | TEXT nullable | Email at event time for forensic readability. |
| `actor_type` | TEXT | `member` or `system`. |
| `member_id` | UUID | The member whose domain was affected. Usually equals `actor_member_id`. |

### 5.3 Backoffice-specific actor fields

`backoffice_audit_logs` should include:

| Field | Type | Purpose |
|-------|------|---------|
| `actor_type` | TEXT | `admin`, `supabase_user`, or `system`. |
| `actor_user_id` | UUID nullable | The authenticated Backoffice user id from `c.var.admin.id`. Required when `actor_type = admin`; nullable for Supabase-authenticated non-admin denials and future system jobs. |
| `actor_supabase_user_id` | UUID nullable | Supabase Auth user id when the request authenticated but no Backoffice `users` row/admin role exists. Used only for denied security events. |
| `actor_email` | TEXT nullable | Admin or Supabase email at event time when available. |
| `actor_role` | TEXT nullable | Current Backoffice role, initially `admin`; nullable for non-admin denials. |
| `target_member_id` | UUID nullable | Member affected by the admin action when applicable. |

Backoffice denied-attempt policy:

- Missing or invalid authentication stays in service security logs and metrics in Phase 1, not in `backoffice_audit_logs`, because there is no stable authenticated actor.
- Supabase-authenticated users who fail the Backoffice admin check are written to `backoffice_audit_logs` only for selected high-risk admin surfaces with `actor_type = supabase_user`, `actor_supabase_user_id` populated, `actor_user_id = NULL`, and `outcome = denied`.
- Authenticated admins denied by route-level authorization are written with `actor_type = admin`, `actor_user_id` populated, and `outcome = denied`.
- UI and read APIs must label `supabase_user` records as denied access attempts, not as Backoffice admin actions.

### 5.4 Change payload format

Use a predictable per-field JSON object:

```json
{
  "plan": {
    "before": "free_trial",
    "after": "plus"
  },
  "llm_api_key": {
    "before": "present",
    "after": "rotated",
    "redacted": true
  },
  "quota.daily_limit": {
    "before": 8,
    "after": 100
  }
}
```

Rules:

- Store safe display values, not raw secrets.
- For secret fields, store state transitions only: `absent`, `present`, `rotated`, `cleared`, `unchanged`.
- For large or nested objects, store only changed leaves and a short summary in `metadata`.
- For arrays, store semantic changes when possible, for example added/removed skill slugs.
- Field names should use dot notation for nested values.

---

## 6. Action Taxonomy

Action names should be stable lower-case strings:

```text
<domain>.<resource>.<verb>
```

Examples:

### 6.1 Portal actions

| Action | Target | Change fields |
|--------|--------|---------------|
| `portal.member.update_profile` | `member` | `display_name`, `telegram_user_id` |
| `portal.config.update_llm` | `member_config` | `llm_provider`, `llm_auth_mode`, `llm_model`, `llm_api_key` |
| `portal.config.update_preferences` | `member_config` | `timezone`, `preferred_language` |
| `portal.codex_oauth.start_device_flow` | `member_config` | none; metadata has device flow id hash/status |
| `portal.codex_oauth.disconnect` | `member_config` | `llm_auth_mode`, `codex_oauth` |
| `portal.instance.provision` | `instance` | `provider`, `region`, `status` |
| `portal.instance.start` | `instance` | `status` |
| `portal.instance.stop` | `instance` | `status` |
| `portal.instance.destroy` | `instance` | `status` |
| `portal.telegram.create_link_token` | `telegram_link_token` | `bot_type`, `bot_username`, `expires_at` |
| `portal.telegram.bind_account` | `member` | `telegram_user_id`, `telegram_bot_type` |
| `portal.skill.install` | `skill` | `slug`, `install_status` |
| `portal.skill.update` | `skill` | `enabled`, action-registry-approved `skill_env.<key>` entries, secret state markers such as `skill_secret.<key>` |
| `portal.skill.uninstall` | `skill` | `slug` |
| `portal.backup.create` | `backup` | `label`, `status` |
| `portal.backup.delete` | `backup` | `status` |
| `portal.backup.restore` | `backup` | `restore_status` |

### 6.2 Backoffice actions

| Action | Target | Change fields |
|--------|--------|---------------|
| `backoffice.member.update_status` | `member` | `status` |
| `backoffice.member.override_plan` | `member` | `plan`, quota fields |
| `backoffice.quota.override` | `quota` | `daily_limit`, `sidecar_daily_limit`, `trial_expires_at` |
| `backoffice.bot_binding.revoke` | `bot_binding` | `status`, `member.telegram_bot_type` |
| `backoffice.instance.force_stop` | `instance` | `status` |
| `backoffice.instance.destroy` | `instance` | `status` |
| `backoffice.instance.upgrade` | `instance` | `image_version` |
| `backoffice.instance.batch_upgrade` | `instance_batch` | `image_version`, result summary |
| `backoffice.zeabur_server.create` | `zeabur_server` | `code`, `region`, `capacity`, `status`, `labels` |
| `backoffice.zeabur_server.update` | `zeabur_server` | `code`, `region`, `capacity`, `status`, `labels` |
| `backoffice.zeabur_server.retire` | `zeabur_server` | `status`, `retired_at`, result summary |
| `backoffice.alert.acknowledge` | `alert` | `status`, `acknowledged_by` |
| `backoffice.support.note_create` | `support_note` | `note_type`, `visibility` |

The action registry should live in `packages/shared/src/audit.ts` as TypeScript constants and optional payload schemas. Avoid PostgreSQL enums for action names so new actions can be shipped by code-only changes.

The registry must also classify action-specific fields before they can be emitted:

| Classification | Storage rule | Examples |
|----------------|--------------|----------|
| `plain` | Safe before/after values may be stored. | `plan`, `status`, `timezone`, `region`, `capacity`. |
| `identifier` | Stable ids/slugs may be stored; avoid derived network routes. | `member_id`, `instance_id`, `bot_username`, `skill_slug`, `zeabur_server_id`. |
| `secret_state` | Store only `absent`, `present`, `rotated`, `cleared`, or `unchanged`; raw and encrypted values are forbidden. | LLM API keys, skill env secrets, Telegram bot tokens, webhook secrets, OAuth tokens. |
| `sensitive_metadata` | Store only allowlisted summaries or hashes. | Device flow id hash. |
| `forbidden` | Never store. | Authorization headers, cookies, Supabase JWTs, internal tokens, encrypted secret payloads, full provider payloads. |

Every action with dynamic fields, especially `portal.skill.update`, must declare either an allowlist or a classifier callback in `packages/shared/src/audit.ts`. Skill env keys default to `secret_state` unless the action registry explicitly marks the key as `plain`. Provider metadata, webhook secrets, sidecar admin tokens, hooks tokens, and internal Orchestrator tokens default to `forbidden`.

---

## 7. Database Design

### 7.1 Portal audit table

```sql
CREATE TABLE portal_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  request_id TEXT,
  session_id TEXT,

  actor_type TEXT NOT NULL DEFAULT 'member',
  actor_member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  actor_email TEXT,
  member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  member_id_snapshot UUID NOT NULL,
  member_email_snapshot TEXT,

  action TEXT NOT NULL,
  category TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'success',

  target_type TEXT NOT NULL,
  target_id TEXT,
  target JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'portal-api',

  ip_address INET,
  user_agent TEXT
);

CREATE INDEX idx_portal_audit_member_time
  ON portal_audit_logs(member_id_snapshot, occurred_at DESC);

CREATE INDEX idx_portal_audit_actor_time
  ON portal_audit_logs(actor_member_id, occurred_at DESC);

CREATE INDEX idx_portal_audit_action_time
  ON portal_audit_logs(action, occurred_at DESC);

CREATE INDEX idx_portal_audit_target
  ON portal_audit_logs(target_type, target_id);

CREATE INDEX idx_portal_audit_request_id
  ON portal_audit_logs(request_id);

CREATE INDEX idx_portal_audit_metadata_gin
  ON portal_audit_logs USING GIN (metadata);
```

`portal_audit_logs` must not cascade-delete with `members`. Audit rows are forensic records and may be subject to incident or dispute retention holds. `member_id` is nullable for relational convenience after member deletion, while `member_id_snapshot` preserves the immutable affected-member identifier needed for support and backoffice timelines. `member_email_snapshot` is optional and should be treated as PII: retain it only for the online retention window, and anonymize or drop it during account erasure/export/archive workflows when policy requires it.

### 7.2 Backoffice audit table

```sql
CREATE TABLE backoffice_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  request_id TEXT,
  session_id TEXT,

  actor_type TEXT NOT NULL DEFAULT 'admin',
  actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  actor_supabase_user_id UUID,
  actor_email TEXT,
  actor_role TEXT,
  target_member_id UUID REFERENCES members(id) ON DELETE SET NULL,

  action TEXT NOT NULL,
  category TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'success',

  target_type TEXT NOT NULL,
  target_id TEXT,
  target JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'backoffice-api',

  ip_address INET,
  user_agent TEXT
);

CREATE INDEX idx_backoffice_audit_actor_time
  ON backoffice_audit_logs(actor_user_id, occurred_at DESC);

CREATE INDEX idx_backoffice_audit_supabase_actor_time
  ON backoffice_audit_logs(actor_supabase_user_id, occurred_at DESC);

CREATE INDEX idx_backoffice_audit_member_time
  ON backoffice_audit_logs(target_member_id, occurred_at DESC);

CREATE INDEX idx_backoffice_audit_action_time
  ON backoffice_audit_logs(action, occurred_at DESC);

CREATE INDEX idx_backoffice_audit_target
  ON backoffice_audit_logs(target_type, target_id);

CREATE INDEX idx_backoffice_audit_request_id
  ON backoffice_audit_logs(request_id);

CREATE INDEX idx_backoffice_audit_metadata_gin
  ON backoffice_audit_logs USING GIN (metadata);
```

Add database checks, or equivalent migration tests if Supabase check constraints become awkward during iteration, to enforce:

- `actor_type IN ('admin', 'supabase_user', 'system')`.
- `actor_user_id IS NOT NULL` when `actor_type = 'admin'`.
- `actor_supabase_user_id IS NOT NULL` when `actor_type = 'supabase_user'`.
- `actor_user_id IS NULL` when `actor_type = 'supabase_user'`.

### 7.3 RLS policy direction

The APIs currently use service-role Supabase clients for business operations, while browser clients should not write authoritative audit rows.

Recommended policies:

- Enable RLS on both audit tables.
- Do not allow browser inserts.
- Portal members may read their own `portal_audit_logs` in a future "Account activity" UI, using `member_id_snapshot = auth.uid()`.
- Backoffice users may read `backoffice_audit_logs` and, if needed, member-scoped `portal_audit_logs` through Backoffice API. Avoid broad direct browser reads until an admin role policy is intentionally designed.

Example direction:

```sql
ALTER TABLE portal_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE backoffice_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY portal_audit_select_own
  ON portal_audit_logs
  FOR SELECT
  USING (member_id_snapshot = auth.uid());

-- Inserts are service_role only.
-- Backoffice reads should go through Backoffice API in Phase 1.
```

### 7.4 Partitioning and retention

Phase 1 can use plain tables with indexes. Before high traffic, migrate to monthly range partitioning on `occurred_at`:

```text
portal_audit_logs_2026_04
backoffice_audit_logs_2026_04
```

Recommended retention:

| Log | Default retention | Reason |
|-----|-------------------|--------|
| Portal audit | 18 months online, archive after | Member support and account safety. |
| Backoffice audit | 24 months online, archive after | Admin accountability and incident forensics. |

Archive format can be compressed JSONL in object storage later. Do not delete logs that are under incident or dispute hold.

---

## 8. API and UI Design

### 8.1 Portal API endpoints

Phase 3 read endpoints:

```text
GET /audit-logs
GET /audit-logs/:id
```

Filters for `GET /audit-logs`:

| Query | Meaning |
|-------|---------|
| `from`, `to` | Time range. |
| `action` | Exact action key. |
| `category` | Coarse category. |
| `targetType`, `targetId` | Resource filter. |
| `outcome` | `success`, `failure`, `denied`, `partial`. |
| `cursor` | Opaque cursor returned by the previous page. |
| `limit` | Page size, default 25, max 100. |

Portal API must always scope reads to `member_id_snapshot = c.var.user.id`. `GET /audit-logs/:id` returns 404 when the row does not belong to the authenticated member.

Response contract:

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000005",
      "occurredAt": "2026-04-19T08:15:30.000Z",
      "action": "portal.config.update_llm",
      "category": "config",
      "outcome": "success",
      "actor": {
        "type": "member",
        "memberId": "00000000-0000-4000-8000-000000000003",
        "email": "member@example.com"
      },
      "target": {
        "type": "member_config",
        "id": "00000000-0000-4000-8000-000000000003",
        "label": "LLM settings"
      },
      "changedFields": ["llm_provider", "llm_model", "llm_api_key"],
      "changes": {
        "llm_provider": { "before": "anthropic", "after": "openai" },
        "llm_api_key": { "before": "present", "after": "rotated", "redacted": true }
      },
      "summary": "Updated LLM settings",
      "metadata": {
        "authMode": "api_key"
      },
      "requestId": "req_01HV...",
      "schemaVersion": 1
    }
  ],
  "pageInfo": {
    "nextCursor": "eyJvY2N1cnJlZEF0IjoiMjAyNi0wNC0xOVQwODoxNTozMC4wMDBaIiwiaWQiOiI5YzBiIn0=",
    "hasMore": true
  }
}
```

Portal response rules:

- Return camelCase JSON even though database columns are snake_case.
- Include only member-safe summaries and sanitized field changes.
- Hide `ip_address`, `user_agent`, raw `target`, and raw `metadata` by default. Expose selected metadata only when the action registry marks it `portalVisible`.
- Sort by `occurred_at DESC, id DESC`; cursors encode those two values.
- Generate `summary` from the shared action registry. If an action is unknown, render a generic summary from `category`, `target_type`, and `outcome` without dumping metadata.

### 8.2 Backoffice API endpoints

Phase 3 read endpoints:

```text
GET /audit-logs/backoffice
GET /audit-logs/portal
GET /audit-logs/members/:memberId
GET /audit-logs/:domain/:id
```

Backoffice filters:

- actor admin id/email,
- Supabase-authenticated denied actor id/email for `actor_type = supabase_user`,
- target member id,
- action/category/outcome,
- target type/id,
- time range,
- request id,
- `cursor` and `limit` pagination, default 50, max 200.

Backoffice may expose a merged timeline for support investigations, but storage remains separated. The merge should happen in Backoffice API or via a read-only SQL view, not by collapsing the two write tables.

`GET /audit-logs/backoffice` returns only Backoffice-domain rows. `GET /audit-logs/portal` returns Portal-domain rows and requires an explicit filter such as `memberId`, `requestId`, `targetType/targetId`, or a bounded time range. `GET /audit-logs/members/:memberId` returns a merged support timeline:

```json
{
  "items": [
    {
      "domain": "portal",
      "id": "00000000-0000-4000-8000-000000000005",
      "occurredAt": "2026-04-19T08:15:30.000Z",
      "action": "portal.telegram.bind_account",
      "category": "telegram",
      "outcome": "success",
      "actor": {
        "type": "member",
        "memberId": "00000000-0000-4000-8000-000000000003",
        "email": "member@example.com"
      },
      "target": {
        "type": "member",
        "id": "00000000-0000-4000-8000-000000000003"
      },
      "changedFields": ["telegram_user_id", "telegram_bot_type"],
      "changes": {},
      "summary": "Member bound Telegram account",
      "requestId": "req_01HV...",
      "schemaVersion": 1
    },
    {
      "domain": "backoffice",
      "id": "00000000-0000-4000-8000-000000000006",
      "occurredAt": "2026-04-19T08:20:12.000Z",
      "action": "backoffice.quota.override",
      "category": "quota",
      "outcome": "partial",
      "actor": {
        "type": "admin",
        "userId": "00000000-0000-4000-8000-000000000004",
        "email": "admin@example.com",
        "role": "admin"
      },
      "target": {
        "type": "quota",
        "id": "00000000-0000-4000-8000-000000000003"
      },
      "targetMemberId": "00000000-0000-4000-8000-000000000003",
      "changedFields": ["daily_limit"],
      "changes": {
        "daily_limit": { "before": 8, "after": 100 }
      },
      "summary": "Admin updated quota",
      "requestId": "req_01HW...",
      "schemaVersion": 1
    }
  ],
  "pageInfo": {
    "nextCursor": null,
    "hasMore": false
  }
}
```

Backoffice authorization rules:

- All Backoffice read endpoints must run through `adminAuthMiddleware`; browser-direct Supabase reads are not part of Phase 3.
- Backoffice API may return technical metadata needed for investigations only if the registry marks it `backofficeVisible`.
- `supabase_user` denied records may be shown in operations audit, but they must not appear as actions on a member timeline unless a safe `target_member_id` exists.
- Merged timelines sort by `occurredAt DESC, domain, id DESC`; cursors encode these values.
- `GET /audit-logs/:domain/:id` accepts only `domain = portal | backoffice` and applies the same admin authorization and visibility rules.

### 8.3 UI placement

Portal Web:

- Add "Account activity" under settings or security.
- Show member-safe records only.
- Hide raw `metadata` by default; render known action summaries from shared action definitions.
- Use cursor pagination with a "load more" interaction. Do not expose arbitrary JSON payloads in the UI.
- Show denied/failure/partial outcomes with concise labels and the safe summary generated by the registry.

Backoffice Web:

- Add member detail "Audit" tab that merges member Portal actions and Backoffice actions against that member.
- Add admin "Operations audit" page for Backoffice-only actions.
- Show request id and outcome for incident investigation.
- Provide filters for actor, target member, action/category/outcome, request id, and date range.
- Render `supabase_user` denied events as security events, not as successful admin operations.

### 8.4 Web feature delivery table

| Web app | Feature | API dependency | Delivery phase | Notes |
|---------|---------|----------------|----------------|-------|
| `portal-web` | Account activity page under settings/security | `GET /audit-logs`, `GET /audit-logs/:id` from Portal API | Phase 3 | Member-scoped only; render shared-registry summaries and sanitized changes. |
| `portal-web` | Activity filters and cursor pagination | Portal API filters: `from`, `to`, `action`, `category`, `targetType`, `targetId`, `outcome`, `cursor`, `limit` | Phase 3 | Use load-more pagination; default to recent activity. |
| `portal-web` | Outcome states for success/failure/denied/partial | Portal API response `outcome`, `summary`, `changedFields`, sanitized `changes` | Phase 3 | Do not expose raw metadata, IP address, user agent, or arbitrary JSON. |
| `backoffice-web` | Member detail Audit tab | `GET /audit-logs/members/:memberId` from Backoffice API | Phase 3 | Merged Portal + Backoffice timeline for the selected member. |
| `backoffice-web` | Operations audit page | `GET /audit-logs/backoffice` from Backoffice API | Phase 3 | Backoffice-only operational history, including member/quota, instance, BYOB, and Zeabur server actions. |
| `backoffice-web` | Portal audit investigation search | `GET /audit-logs/portal` from Backoffice API | Phase 3 | Require an explicit filter such as member id, request id, target, or bounded time range. |
| `backoffice-web` | Audit detail view | `GET /audit-logs/:domain/:id` from Backoffice API | Phase 3 | Domain must be `portal` or `backoffice`; show only registry-approved metadata. |
| `backoffice-web` | Admin/security event rendering | Backoffice API records with `actor_type = admin` or `supabase_user` | Phase 3 | Label `supabase_user` denied records as security events, not successful admin actions. |

---

## 9. Redaction and Security Rules

### 9.1 Never store these values

- Raw LLM API keys.
- OAuth access tokens or refresh tokens.
- Encrypted secret payloads such as `llm_api_key_enc`, `google_oauth_token_enc`, `openai_oauth_refresh_token_enc`.
- Telegram bot tokens.
- Webhook secrets.
- Internal tokens: gateway token, hooks token, sidecar admin token, Orchestrator internal token.
- Authorization headers, cookies, Supabase JWTs.
- Full provider payloads containing personal data.

### 9.2 Safe replacements

| Sensitive operation | Audit representation |
|--------------------|----------------------|
| API key added | `llm_api_key: { before: "absent", after: "present", redacted: true }` |
| API key rotated | `llm_api_key: { before: "present", after: "rotated", redacted: true }` |
| API key removed | `llm_api_key: { before: "present", after: "cleared", redacted: true }` |
| OAuth connected | `codex_oauth: { before: "disconnected", after: "connected", redacted: true }` |
| Telegram BYOB token changed | `bot_token: { before: "present", after: "rotated", redacted: true }` |

### 9.3 Request context

Capture:

- normalized client IP,
- user agent,
- request id,
- session id if available,
- API source service,
- upstream operation ids if safe.

Do not capture full request bodies. Use action-specific sanitized metadata.

### 9.4 Telegram audit metadata

Telegram audit records should capture human intent and stable resource identifiers only:

- member requested Telegram bind/switch,
- member generated or consumed a link token,
- member added/rotated/cleared a BYOB token,
- Backoffice user revoked a BYOB binding,
- sanitized outcome and upstream operation summary.

Do not encode the current Telegram relay path, runtime port, provider-specific route, webhook URL, hooks token, webhook secret, sidecar admin token, or internal Orchestrator route in audit `target` or `metadata`. The project has historical routing drift between Gatekeeper, Orchestrator exec relay, sidecar hooks relay, and Gateway webhook behavior; audit records must stay stable if that route changes. Use `member_id`, `instance_id`, `bot_binding_id`, `bot_type`, `bot_username`, and safe operation outcomes instead.

---

## 10. Implementation Plan

### Phase 1: Foundation

1. Add migration for `portal_audit_logs` and `backoffice_audit_logs`.
2. Add shared audit types and action constants in `packages/shared/src/audit.ts`.
3. Add request id middleware in both APIs.
4. Add domain-specific audit writer services:
   - `packages/portal-api/src/services/audit-log.ts`
   - `packages/backoffice-api/src/services/audit-log.ts`
5. Add the shared action/field redaction registry and unit tests for secret redaction, dynamic skill env classification, provider metadata, webhook secrets, and internal tokens.

### Phase 2: Cover high-value actions

Portal:

- member profile update,
- member config update,
- Codex OAuth disconnect,
- instance provision/start/stop/destroy,
- Telegram bind/switch,
- skill install/update/uninstall,
- backup create/delete/restore.

Backoffice:

- member status and plan changes,
- quota override,
- BYOB revoke,
- instance force stop/destroy/upgrade,
- batch upgrade.
- Zeabur server create/update/retire.

### Phase 3: Read APIs and UI

1. Add member-scoped Portal API read endpoints using the response contract in section 8.1.
2. Add Backoffice API audit search and merged member timeline endpoints using the response contract in section 8.2.
3. Add Portal Web account activity view.
4. Add Backoffice member audit timeline and operations audit page.

### Phase 4: Scale and compliance

1. Add monthly partitioning if table volume requires it.
2. Add archive job to object storage.
3. Add retention controls and legal hold process.
4. Add alerting for audit writer failures.

### 10.5 System Analytics handoff plan

This section is the developer-ready handoff required by `.claude/agents/system-analytics.md`. If implementation is split into a separate handoff file, copy this section to `docs/agent-handoffs/audit-log-system-development.md` and keep this design as the architecture reference.

#### Requirement

Add first-class audit logging for state-changing Portal member actions and Backoffice admin actions. Portal-domain events must be written by `packages/portal-api`; Backoffice-domain events must be written by `packages/backoffice-api`. Browser apps may pass context, but API services remain the source of truth.

#### Current System

- `apps/portal-web` and `apps/backoffice-web` call their corresponding APIs with Supabase Auth sessions.
- `packages/portal-api/src/middleware/auth.ts` verifies member JWTs and sets `c.var.user`.
- `packages/backoffice-api/src/middleware/admin-auth.ts` verifies admin JWTs, checks the `users` table, and sets `c.var.admin`.
- `packages/backoffice-api/src/routes/members.ts` currently performs admin member and quota updates directly in route handlers.
- `packages/backoffice-api/src/routes/zeabur-servers.ts` currently exposes create/update/retire operational capacity actions with existing `TODO(audit)` comments.
- Source-of-truth schema is `iclawagent-app/supabase/migrations/`; shared row and contract types live in `iclawagent-app/packages/shared/src/types.ts`.

#### Existing Code to Reuse

- Reuse `getSupabase()` from `packages/portal-api/src/env.ts` and `packages/backoffice-api/src/env.ts` inside domain-specific audit writer services.
- Reuse actor context from `authMiddleware` and `adminAuthMiddleware`; do not re-verify tokens in audit services.
- Reuse route-level ownership checks in existing Portal routes before writing success audit events.
- Reuse shared constants/type export pattern in `packages/shared/src/index.ts`.

#### Proposed Implementation

Required foundation:

1. Add a Supabase migration, expected next file `iclawagent-app/supabase/migrations/00012_audit_logs.sql`, creating `portal_audit_logs` and `backoffice_audit_logs` with RLS enabled.
2. Add `iclawagent-app/packages/shared/src/audit.ts` for action constants, category constants, outcome/source/actor types, sanitized change value types, action-specific field registry, visibility flags, summary builders, and small payload helpers that do not depend on service env.
3. Export audit shared contracts from `iclawagent-app/packages/shared/src/index.ts`.
4. Update `iclawagent-app/packages/shared/src/types.ts` with `PortalAuditLogRow` and `BackofficeAuditLogRow`.
5. Add request context middleware or helper in both APIs to normalize `request_id`, `session_id`, trusted client IP, and user agent. The middleware must not log request bodies.
6. Add `packages/portal-api/src/services/audit-log.ts` and `packages/backoffice-api/src/services/audit-log.ts` as domain-specific writers. Writers should accept already-sanitized payloads, fill actor/service defaults, insert rows with the service-role Supabase client, log insert failures, and return without throwing for normal flows.
7. Add shared redaction/diff tests before route coverage. Secret fields must be represented only as safe state transitions. Dynamic skill env keys default to `secret_state` unless the registry explicitly allows them as `plain`.

Required Phase 2 route coverage:

- `iclawagent-app/packages/portal-api/src/routes/members.ts`: profile/config updates and Codex OAuth disconnect.
- `iclawagent-app/packages/portal-api/src/routes/instances.ts`: provision/start/stop/destroy.
- `iclawagent-app/packages/portal-api/src/routes/telegram.ts`: Telegram bind/switch and BYOB token operations.
- `iclawagent-app/packages/portal-api/src/routes/skills.ts`: install/update/uninstall.
- `iclawagent-app/packages/portal-api/src/routes/backups.ts`: create/delete/restore.
- `iclawagent-app/packages/backoffice-api/src/routes/members.ts`: member status/plan and quota overrides.
- `iclawagent-app/packages/backoffice-api/src/routes/bot-bindings.ts`: BYOB revoke.
- `iclawagent-app/packages/backoffice-api/src/routes/instances.ts`: force stop/destroy/upgrade/batch upgrade.
- `iclawagent-app/packages/backoffice-api/src/routes/zeabur-servers.ts`: create/update/retire server capacity operations.

#### Expected File Changes

Required source changes:

- `iclawagent-app/supabase/migrations/00012_audit_logs.sql`
- `iclawagent-app/packages/shared/src/audit.ts`
- `iclawagent-app/packages/shared/src/index.ts`
- `iclawagent-app/packages/shared/src/types.ts`
- `iclawagent-app/packages/shared/src/__tests__/audit.test.ts`
- `iclawagent-app/packages/portal-api/src/services/audit-log.ts`
- `iclawagent-app/packages/portal-api/src/__tests__/audit-log.test.ts`
- `iclawagent-app/packages/backoffice-api/src/services/audit-log.ts`
- `iclawagent-app/packages/backoffice-api/src/__tests__/audit-log.test.ts`
- Route tests near existing API tests, especially `members-config.test.ts`, `instances.test.ts`, `telegram.test.ts`, and new focused tests when existing files would become too broad.
- Backoffice route tests near `zeabur-servers.test.ts` for server create/update/retire audit events.

Optional Phase 3 files:

- `iclawagent-app/packages/portal-api/src/routes/audit-logs.ts`
- `iclawagent-app/packages/backoffice-api/src/routes/audit-logs.ts`
- Portal Web and Backoffice Web audit UI pages/components, added only after read APIs exist.

#### Data Flow

Portal authenticated success flow:

1. `authMiddleware` verifies the Supabase user and sets `c.var.user`.
2. Route/service reads current row when before/after changes are needed.
3. Route/service validates ownership and applies the state change.
4. Route/service performs required Orchestrator, Redis, provider, or sidecar sync.
5. Route/service writes one human-intent audit event with `outcome = success` or `partial`.

Backoffice success flow:

1. `adminAuthMiddleware` verifies the Supabase user and admin row.
2. Route/service reads target rows needed for diffs.
3. Route/service applies the admin operation and any Redis/Orchestrator sync.
4. Route/service writes `backoffice_audit_logs` with actor admin id/email/role and target member/resource identifiers.

Backoffice Supabase-authenticated non-admin denial flow:

1. `adminAuthMiddleware` verifies the Supabase JWT but finds no admin Backoffice `users` row or role.
2. For selected high-risk admin surfaces, the middleware writes `backoffice_audit_logs` with `actor_type = supabase_user`, `actor_supabase_user_id` populated, `actor_user_id = NULL`, and `outcome = denied`.
3. The response remains the existing denial response and must not disclose admin-only resource existence.

Denied/failure flow:

1. For selected high-risk routes, the route or auth branch writes an audit event before returning 400/403/404.
2. The event uses `outcome = denied` for authorization/ownership denials and `outcome = failure` for validation failures.
3. Payloads include only safe route-level target descriptors and sanitized metadata.

#### Edge Cases

- Audit insert failure must not roll back normal user operations in Phase 1, but it must be logged with request id and counted by metrics.
- For destructive member deletion or account erasure, audit rows must survive. Use nullable FKs plus immutable snapshot identifiers; anonymize PII snapshots according to retention policy instead of deleting rows.
- Do not store raw secrets, encrypted secret payloads, tokens, Authorization headers, cookies, webhook secrets, Telegram bot tokens, or full provider payloads.
- For secret rotations, store only `absent`, `present`, `rotated`, `cleared`, or `unchanged`.
- For partial sync, record local DB success plus sanitized upstream sync result summaries, not raw upstream requests.
- For 404-as-privacy behavior, avoid leaking whether another member's resource exists. Use target descriptors only when safe.
- For arrays and nested objects, store semantic changes rather than entire object bodies.
- Telegram audit records must use stable resource ids and safe outcomes, not relay paths, ports, webhook URLs, hooks tokens, or sidecar/internal route details.

#### Test Plan

- Unit test shared action constants and redaction/diff helpers in `packages/shared/src/__tests__/audit.test.ts`.
- Unit test action registry classification and visibility rules, including dynamic `portal.skill.update` env keys, provider metadata, webhook secrets, and internal tokens.
- Unit test Portal and Backoffice audit writers for default actor/source fields, insert payload shape, and non-throwing insert failure behavior.
- API test `PATCH /members/me/config` for redacted `portal.config.update_llm` events, including API key add/rotate/clear without raw values.
- API test Codex OAuth disconnect records only connection-state and auth-mode changes.
- API test Portal ownership denial on high-risk routes creates no misleading success event and, where configured, records `outcome = denied`.
- API test `PATCH /members/:id` and `PATCH /members/:id/quota` write Backoffice actor and target member fields, including `partial` metadata when Redis or Orchestrator sync fails.
- API test `POST /bot-bindings/:id/revoke` redacts Telegram token/webhook secret fields.
- API test `POST /zeabur-servers`, `PATCH /zeabur-servers/:id`, and `POST /zeabur-servers/:id/retire` write Backoffice operational audit events with sanitized capacity metadata.
- API test Supabase-authenticated non-admin Backoffice denials write `actor_type = supabase_user` only on selected high-risk routes.
- Read API tests verify Portal cursor pagination, own-member scoping, Backoffice merged timeline ordering, response visibility flags, and `supabase_user` denied-event rendering rules.
- Integration test migration creates both tables, indexes, and RLS policies.
- Integration test browser-role insert is rejected and member read policy scopes to `member_id_snapshot = auth.uid()`.

#### Verification Commands

Run from the repo root:

```bash
pnpm --dir iclawagent-app vitest run packages/shared/src/__tests__/audit.test.ts
pnpm --dir iclawagent-app vitest run packages/portal-api/src/__tests__/audit-log.test.ts
pnpm --dir iclawagent-app vitest run packages/backoffice-api/src/__tests__/audit-log.test.ts
pnpm --dir iclawagent-app vitest run packages/portal-api/src/__tests__/members-config.test.ts
pnpm --dir iclawagent-app vitest run packages/portal-api/src/__tests__/instances.test.ts
pnpm --dir iclawagent-app vitest run packages/portal-api/src/__tests__/telegram.test.ts
pnpm --dir iclawagent-app vitest run packages/backoffice-api/src/__tests__/zeabur-servers.test.ts
pnpm --dir iclawagent-app test
pnpm --dir iclawagent-app typecheck
pnpm --dir iclawagent-app build
```

Do not use `pnpm lint`; the workspace does not currently define a reliable lint script.

#### Non-Goals

- Do not make Orchestrator the authoritative member/admin audit surface.
- Do not add browser-direct audit inserts.
- Do not add broad Backoffice browser-direct Supabase reads in Phase 1.
- Do not implement partitioning, archive jobs, legal hold workflows, or UI views in the foundation change.
- Do not audit every low-risk validation error or every generic request.
- Do not introduce PostgreSQL enums for action names.

#### Open Questions

- Which high-risk routes should fail closed if audit insert fails? Recommendation: none in Phase 1; revisit destructive bulk admin operations later.
- Should member account erasure anonymize `member_email_snapshot` immediately or at archive time? Product/legal policy should decide before read UI ships.

---

## 11. Testing Strategy

### 11.1 Unit tests

- Audit payload builders produce expected action, target, and changed fields.
- Secret redaction converts raw values into safe state transitions.
- Diff builder handles `undefined`, `null`, arrays, and nested fields.
- Audit writer ignores insert failure for normal operations and logs an application error.

### 11.2 API tests

Portal API:

- `PATCH /members/me/config` writes a `portal.config.update_llm` record with redacted secret changes.
- `POST /instances/:id/stop` writes an instance stop audit record only for the owning member.
- Failed ownership checks produce no misleading success audit record; high-risk denied attempts may write `outcome = denied`.

Backoffice API:

- `PATCH /members/:id` writes actor admin id/email and target member id.
- `PATCH /members/:id/quota` records quota changes and partial Redis/Orchestrator sync metadata.
- `POST /bot-bindings/:id/revoke` records both bot binding status and member bot type changes.
- `POST /zeabur-servers`, `PATCH /zeabur-servers/:id`, and `POST /zeabur-servers/:id/retire` record operational capacity changes.
- Supabase-authenticated non-admin denials on selected high-risk Backoffice routes record `actor_type = supabase_user` without creating a misleading admin action.

Read APIs:

- Portal read endpoint returns only the authenticated member's records, uses cursor pagination, and never exposes raw metadata.
- Backoffice read endpoints return separated or merged timelines with stable ordering, registry-controlled metadata visibility, and admin-only access.

### 11.3 Integration tests

- Supabase migration creates both tables and indexes.
- RLS prevents browser inserts.
- Portal member read endpoint cannot read another member's audit log.
- Backoffice audit search respects admin auth middleware.
- Migration checks enforce Backoffice actor consistency for `admin` and `supabase_user` records.

---

## 12. Operational Notes

- Audit insert should be fast and non-blocking for normal flows, but it should still be awaited after the business action so failures are visible in service logs.
- Add dashboard metrics:
  - audit insert success/failure count,
  - audit insert latency,
  - events by action/outcome,
  - missing request id count.
- Use the same `request_id` in service logs and audit logs to make incident reconstruction simple.
- For multi-step operations, record one human-intent event plus operation metadata. Avoid generating noisy internal events unless they materially help investigations.

---

## 13. Open Decisions

| Decision | Recommendation |
|----------|----------------|
| Should audit failure block admin operations? | Phase 1: no, except optionally for critical future actions such as credential recovery or destructive bulk operations. |
| Should Backoffice directly query Portal audit rows? | Prefer Backoffice API endpoints or a read-only view; do not expose broad browser-direct Supabase access first. |
| Should action names be database constrained? | No PostgreSQL enum. Use TypeScript registry plus tests to keep flexibility. |
| Should Orchestrator write audit logs? | Not for human-facing audit in Phase 1. Portal API and Backoffice API should record intent; Orchestrator may later add separate technical operation logs. |
| Should Supabase-authenticated non-admin Backoffice denials be stored? | Yes, only for selected high-risk admin surfaces, with `actor_type = supabase_user`, nullable `actor_user_id`, populated `actor_supabase_user_id`, and `outcome = denied`. |

---

## 14. Final Recommendation

Adopt two separated audit tables with a shared event envelope:

- `portal_audit_logs` for member-domain actions.
- `backoffice_audit_logs` for admin-domain actions.

Write audit records from `portal-api` and `backoffice-api` services immediately after business operations, using explicit action names, sanitized JSONB changes, and stable target metadata. Keep action names as `TEXT` and field changes as JSONB so new actions and new field-change payloads can be added without recurring database schema churn. This design preserves the current iClawAgent service boundaries while giving both member support and admin operations a reliable forensic trail.
