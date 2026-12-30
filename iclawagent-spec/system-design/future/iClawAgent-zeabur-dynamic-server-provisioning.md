# iClawAgent Zeabur Dynamic Server Provisioning & Portal Selection

> Review timestamp: 2026-06-04
> Review result: Partially implemented. Zeabur server pool, load view, reservation RPC, backoffice CRUD, and portal placement exist; dynamic server purchase/provisioning remains future.
> Primary code references: supabase/migrations/00009_zeabur_servers.sql; supabase/migrations/00010_zeabur_placement_reserve.sql; packages/orchestrator/src/services/server-placement.ts; apps/backoffice-web/src/app/(admin)/zeabur-servers/page.tsx


> Status: Future design proposal
>
> Date: 2026-04-19
>
> Scope: Close the gap between "member creates an instance from Portal" and "Zeabur server capacity is actually available for that instance". Covers dynamic vs. manual server provisioning on Zeabur, Portal-side region/server selection UX, and orchestrator capacity placement.
>
> Baseline references:
> - `../iClawAgent-c4-architecture.md`
> - `../network-contract.md`
> - `../../survey/zeabur-server-capacity-planning.md`
> - `../../survey/zeabur-integration-analysis.md`
> - `../../deployment/zeabur-control-plane-runbook.md`
> - `../../incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md`
> - `../../ai-agent/iClawAgent-ai-development-rules.md`

---

## 1. Problem Statement

Today iClawAgent can provision an `iclaw-openclaw` instance on Zeabur from Portal Web, but the underlying Zeabur Dedicated Server is **not** provisioned dynamically:

- `ZEABUR_SERVER_POOL` in `packages/shared/src/config.ts` is a **static array**. Each entry is keyed by an env-var pair (`ZEABUR_PROJECT_ID_*`, `ZEABUR_ENVIRONMENT_ID_*`) that an operator fills in **after** manually renting a server on the Zeabur dashboard.
- `orchestrator/src/services/provision.ts#provisionInstance` resolves `ZEABUR_SERVER_POOL.find(s => s.code === region)`. It does **not** check `maxInstances`, does **not** consider current live instance density per server, and does **not** fall back to another server if the selected one is full.
- Portal Web exposes a region dropdown built from `PROVIDER_REGIONS.zeabur`, which is mapped 1:1 from `ZEABUR_SERVER_POOL`. Members therefore select a *region label*, but there is no guarantee the mapped server has free slots.
- The Zeabur GraphQL API exposes `rentServer`, `listServers`, `getServer`, and `listDedicatedServerPlans`, but introspection is disabled and `rentServer` has not been exercised in production. We do not yet have a verified path to programmatically rent a new VPS, bootstrap a Project + Environment, and register the pair back into the pool.

Net effect: members can press "Create workspace", the orchestrator will happily provision into the first matching server regardless of load, and there is no automated recovery when the pool runs out of capacity. This proposal defines the system design to close that loop safely.

---

## 2. Goals & Non-Goals

### Goals

- Make server capacity a first-class, **queryable** piece of state in the control plane (not a static array).
- Give Portal Web an accurate Region/Server selector that reflects only placements a member can actually use.
- Prevent over-placement: enforce `maxInstances` at the orchestrator before creating a Zeabur service.
- Provide a phased path from "manual pre-purchase" (today) to "semi-automatic" (orchestrator picks the least-loaded server) to "fully automatic" (orchestrator rents a new Zeabur server when the pool is exhausted).
- Keep the design aligned with existing service boundaries: only `orchestrator` speaks to Zeabur; Portal Web and `portal-api` never call Zeabur GraphQL directly.

### Non-Goals

- Replacing the Fly.io provider path. Fly.io instances remain per-region machines on a shared App and are not covered here.
- Automated billing approvals. Human approval for renting a new Dedicated Server remains mandatory until Phase 3.
- Multi-region latency-aware routing beyond what `PROVIDER_REGIONS` already expresses.
- Moving real LLM credentials out of `iclaw-openclaw-proxy(sidecar)`. Out of scope.

---

## 3. Current State Analysis

### 3.1 Static server pool

`packages/shared/src/config.ts`:

```ts
export const ZEABUR_SERVER_POOL: Array<{
  code: string;
  label: string;
  cloud: string;
  projectId: string;
  environmentId: string;
  maxInstances: number;
}> = [
  {
    code: "tencent-sv",
    label: "Santa Clara, CA (US)",
    cloud: "Tencent Cloud",
    projectId: process.env.ZEABUR_PROJECT_ID_SV ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_SV ?? "",
    maxInstances: 3,
  },
];
```

Implications:
- Adding a server requires a code change + redeploy of every service that imports `@iclawagent/shared`.
- `maxInstances` is a static hint that is never consulted at runtime.
- `projectId` / `environmentId` must be known *before* the service starts.

### 3.2 Orchestrator placement logic

`packages/orchestrator/src/services/provision.ts`:

```ts
if (provider === "zeabur") {
  const server = ZEABUR_SERVER_POOL.find((s) => s.code === region);
  if (!server) throw new Error(`No Zeabur server for region: ${region}`);
  zeaburProjectId = server.projectId;
  zeaburEnvironmentId = server.environmentId;
}
```

This is the **only** placement decision. No query against `instances` table, no check on live service count, no fallback to another server. A single over-subscribed server will silently accept new placements until the Zeabur runtime itself starts OOM'ing OpenClaw containers.

### 3.3 Zeabur API capability matrix

From `zeabur-integration-analysis.md` and `zeabur-server-capacity-planning.md`:

| Capability | Zeabur Op | Verified? | Notes |
|---|---|---|---|
| List owned dedicated servers | `listServers` | Partially (CLI source) | Read-only, low risk |
| Get one server | `getServer` | Partially | Includes status |
| Enumerate purchasable plans | `listDedicatedServerPlans` | Not tested | Needed before renting |
| Rent a new server | `rentServer` | **Not tested** | Triggers real billing — introspection disabled |
| Create Project | `createProject` | Yes | Needed after rent |
| Create Environment | `createEnvironment` | Yes | Needed after rent |
| Create prebuilt service | `createPrebuiltService` | Yes (used today) | Current instance-creation path |

**Conclusion**: Dynamic server rental is *theoretically* possible via the existing Zeabur API, but the critical mutation (`rentServer`) needs empirical validation with a small plan before we can depend on it. Even after validation, unattended automated rental is a billing risk; the design must keep a human-in-the-loop switch.

---

## 4. Proposed System Design

### 4.1 High-level shape

```
┌───────────────┐   GET /portal/regions                  ┌────────────────┐
│  Portal Web   │ ─────────────────────────────────────▶ │   portal-api   │
│ region picker │ ◀── list of placements w/ availability │                │
└───────┬───────┘                                         └────────┬───────┘
        │ POST /portal/instances {placement_code}                  │
        ▼                                                          ▼
┌───────────────┐   POST /instances {placement_code}       ┌──────────────┐
│  portal-api   │ ───────────────────────────────────────▶ │ orchestrator │
└───────────────┘                                          │  placement   │
                                                           │  + capacity  │
                                                           │  + Zeabur    │
                                                           └──────┬───────┘
                                                                  │
                                              Zeabur GraphQL      ▼
                                             (createService /   Zeabur
                                              rentServer*)      Dedicated
                                                                  Servers
```

`*` `rentServer` only in Phase 3 and behind a feature flag + approval gate.

### 4.2 Data model changes

Introduce a `zeabur_servers` table as the authoritative source of truth for available server capacity. This replaces `ZEABUR_SERVER_POOL` as runtime state; the static array becomes a **seed** only.

```sql
CREATE TABLE zeabur_servers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,          -- e.g. "hetzner-nbg-1"
  label            text NOT NULL,                 -- "Nuremberg, DE (EU)"
  cloud            text NOT NULL,                 -- "Hetzner" | "Tencent Cloud"
  region_hint      text,                          -- "eu" | "asia" | "us"
  project_id       text NOT NULL,
  environment_id   text NOT NULL,
  zeabur_server_id text,                          -- from Zeabur listServers; null if unknown
  max_instances    integer NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'active',
                   -- 'active' | 'draining' | 'retired' | 'provisioning'
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  notes            text
);

CREATE INDEX idx_zeabur_servers_status ON zeabur_servers(status);
```

Join against `instances` (existing table, already has `zeabur_project_id`, `zeabur_environment_id`, `status`) to compute live load:

```sql
-- Live server load view
CREATE OR REPLACE VIEW zeabur_server_load AS
SELECT
  s.id,
  s.code,
  s.label,
  s.cloud,
  s.max_instances,
  s.status,
  COUNT(i.id) FILTER (
    WHERE i.provider = 'zeabur' AND i.status IN ('provisioning','running','error')
  ) AS live_instance_count,
  GREATEST(s.max_instances - COUNT(i.id) FILTER (
    WHERE i.provider = 'zeabur' AND i.status IN ('provisioning','running','error')
  ), 0) AS free_slots
FROM zeabur_servers s
LEFT JOIN instances i
  ON i.zeabur_project_id = s.project_id
 AND i.zeabur_environment_id = s.environment_id
GROUP BY s.id;
```

Rationale:
- Matches on `(project_id, environment_id)` because that is the deployment target the orchestrator actually uses.
- Counts `provisioning` and `error` as live because they still consume Zeabur service slots until explicitly destroyed.
- `destroyed` instances are excluded, so a retried provision after destroy correctly frees a slot.

### 4.3 Orchestrator responsibilities (new)

Add a `server-placement` service inside `packages/orchestrator`:

- `listPlacements(filter)` — read `zeabur_server_load`, return active servers with `free_slots > 0`. Used by portal-api.
- `choosePlacement({ preferredCode?, memberRegionHint? })` — implements the selection rule below and returns `{ projectId, environmentId, serverCode }`.
- `reserveSlot(serverCode)` — advisory check inside a DB transaction to prevent race on the last slot.

Selection rule (Phase 2):

1. If `preferredCode` provided and that server has `free_slots > 0` and `status = 'active'` → use it.
2. Else pick the `active` server with the highest `free_slots`, tie-break by `region_hint` match, then by lowest `code` for determinism.
3. If no server has free slots → throw `PLACEMENT_POOL_EXHAUSTED`. Phase 2 surfaces this as HTTP 409 to Portal. Phase 3 triggers the auto-rent workflow.

`provisionInstance` changes:

```ts
// Replace the static lookup
const placement = await placementService.choosePlacement({
  preferredCode: params.region,
  memberRegionHint: params.regionHint,
});
zeaburProjectId = placement.projectId;
zeaburEnvironmentId = placement.environmentId;
params.region = placement.serverCode; // persist actual target
```

`region` continues to map to `zeabur_servers.code` for backwards compatibility with the existing `instances.region` column.

### 4.4 portal-api responsibilities (new)

- Add `GET /portal/regions` (or rename existing region-options endpoint) returning:

  ```ts
  type PortalPlacement = {
    code: string;       // zeabur_servers.code, stable key for POST
    label: string;      // human-readable
    cloud: string;
    regionHint: string | null;
    available: boolean; // free_slots > 0
  };
  ```

  The response omits `projectId`/`environmentId` — members never see internal Zeabur identifiers.

- `POST /portal/instances` accepts `{ placement_code }` (renamed from `region` at the contract level, but internally still `region` until a migration is done) and passes it through to `orchestrator /instances` unchanged.

- Portal Web renders the selector with disabled options when `available === false`, and shows a short "This region is full" helper text. When the pool is entirely full, Portal shows a message pointing to the admin-contact flow.

### 4.5 backoffice-api responsibilities (new)

Admins manage the `zeabur_servers` table:

- `GET /backoffice/zeabur-servers` — list with live load.
- `POST /backoffice/zeabur-servers` — register a manually-purchased server (Phase 1 & 2 happy path).
- `PATCH /backoffice/zeabur-servers/:id` — update `max_instances`, `status` (e.g. set `draining` before retirement), labels.
- `POST /backoffice/zeabur-servers/:id/retire` — only allowed when `live_instance_count = 0`.
- Phase 3 only: `POST /backoffice/zeabur-servers/rent` — call `rentServer` + create Project + Environment, then insert a row with `status='provisioning'`. Requires explicit approval role.

All mutations are audit-logged via the audit-log design in `iClawAgent-audit-log-architecture.md`.

### 4.6 Bootstrap & seeding

On orchestrator startup:

1. Read `ZEABUR_SERVER_POOL` (kept as the code-level seed).
2. Upsert each entry into `zeabur_servers` by `code`, only filling fields that are currently empty. Never overwrite `max_instances` or `status` if already set — the DB is authoritative after first boot.

This keeps existing deployments working without migration pain while enabling runtime mutation via backoffice.

---

## 5. Phased Roadmap

### Phase 1 — Manual pre-purchase + capacity check (immediate)

- Create `zeabur_servers` table and seed from `ZEABUR_SERVER_POOL`.
- Implement `choosePlacement` with **preferred + capacity check** only (no auto-balance across servers in this phase; Portal still drives the choice).
- Reject provisioning when `free_slots <= 0` with a clear error.
- No backoffice UI yet; seeding remains code-driven.

**Effort**: ~1-2 days. Pure additive change.

### Phase 2 — Backoffice server management + auto-balance (short term)

- Backoffice UI to CRUD `zeabur_servers` rows and to observe live load.
- Portal Web selector uses the new `GET /portal/regions` contract with `available` flags.
- Orchestrator `choosePlacement` gains auto-balance across multiple servers when the member has no preference (or the preference is full and `allow_fallback = true`).
- Ops can add a newly-purchased server by pasting Project/Environment IDs from the Zeabur dashboard — no redeploy.

**Effort**: ~3-5 days. Requires backoffice UI and `portal-api` contract update.

### Phase 3 — Automated server rental (conditional)

- Validate `rentServer` and `listDedicatedServerPlans` in a sandboxed Zeabur account.
- Implement `orchestrator.rentServerIfPoolExhausted`:
  1. Feature-flagged (`ZEABUR_AUTO_RENT=true`).
  2. Requires a monthly-budget guardrail (e.g. `ZEABUR_MONTHLY_BUDGET_USD=<budget>`, checked against accumulated cost in `zeabur_servers`).
  3. Requires `requested_by=system` + backoffice `approved_by=<admin>` before the rent actually fires (async approval queue).
  4. On success: call `createProject` + `createEnvironment`, insert `zeabur_servers` row with `status='provisioning'`, wait for `getServer` to report ready, flip to `active`.
- Portal Web does **not** trigger this flow directly. Members hitting an exhausted pool receive a "capacity request queued" message and an admin is notified to approve.

**Effort**: 2+ weeks including API validation and guardrails. Do not start until Phase 2 is in production and usage data justifies it.

---

## 6. Failure Modes & Safeguards

| Failure | Detection | Mitigation |
|---|---|---|
| Race on last free slot | Two concurrent `provisionInstance` both read `free_slots=1` | Wrap the read + `createPrebuiltService` in a short advisory lock keyed by `zeabur_servers.id`, or re-query `free_slots` inside a transaction and compare-and-set. |
| Zeabur server silently down | `live_instance_count` looks healthy but new services fail to start | Existing `waitForReady` timeout in `provision.ts` (180s). On timeout, orchestrator marks the target server `status='draining'` after N consecutive failures and pages ops. |
| Manual DB row drift (admin typo on Project ID) | Provision fails immediately with Zeabur 4xx | Surface `zeabur_service_id` sanity check at row-insert time by calling `getServer` and validating the Project belongs to it. |
| Phase 3 runaway billing | Unexpected number of `rentServer` calls | Hard cap in orchestrator: max 1 auto-rent per 24h globally; monthly budget guard; all rents require backoffice approval row before the GraphQL call fires. |
| Destroyed instance slot not freed | Instance row stays `destroyed` but Zeabur service lingers | Existing destroy path already deletes the Zeabur service. View filters out `destroyed` rows, so the slot is reclaimed as soon as the destroy transaction commits. Reconciliation job (Phase 2) compares `listServices(projectId)` with DB quarterly. |

---

## 7. Testing Strategy

Aligned with `../testing-strategy.md`:

- **Unit (orchestrator)**: `choosePlacement` with fixtures for (a) preferred + free, (b) preferred + full, (c) preferred + full + fallback allowed, (d) pool empty, (e) tie-break on `region_hint`.
- **Unit (portal-api)**: `GET /portal/regions` hides internal IDs and correctly reflects `available` from the view.
- **Integration**: provision + destroy + re-provision cycle on a single-slot test server — verifies slot reuse via the `destroyed` exclusion in the view.
- **Concurrency**: two parallel provision requests against a 1-slot server — exactly one must succeed with `PLACEMENT_POOL_EXHAUSTED` for the other.
- **Phase 3 only**: mocked `rentServer` GraphQL client with an injected billing guard.

Do not mock the `zeabur_server_load` view in integration tests — use a real Supabase against a test DB, consistent with existing guidance to avoid mock/migration drift.

---

## 8. Open Questions

1. Should `region` in the `instances` table be renamed to `placement_code` to reflect that it is a server identifier, not a geographic region? Proposed answer: keep the column name for now (backwards compatibility) and document the semantic in the schema comment.
2. Do we expose `regionHint` (eu/asia/us) to Portal Web members, or keep the selector purely as named servers? Proposed answer: expose only the `label`; use `regionHint` internally for auto-balance tie-breaks.
3. How do we handle the existing single-server deployment during the migration? Proposed answer: the bootstrap upsert makes Phase 1 a no-op for existing environments — nothing changes in behavior until `max_instances` is hit.
4. Is the `rentServer` dependency blocked by Zeabur's closed introspection indefinitely? If so, Phase 3 may require a vendor-support request before we can proceed.

---

## 9. Summary

- **Today**: Zeabur servers are pre-purchased manually and hard-coded as a static array; orchestrator does no capacity check; Portal selector is a label, not a guarantee.
- **Phase 1 (do now)**: Move the pool into a `zeabur_servers` table, add capacity check + `free_slots` view, fail fast when full.
- **Phase 2 (next)**: Backoffice CRUD for servers + Portal-visible availability + multi-server auto-balance.
- **Phase 3 (later, gated)**: Validate `rentServer`, add budget + approval guardrails, and let the orchestrator request new Zeabur servers when the pool is exhausted. Only pursue when manual management cost exceeds automation risk.
- **Boundaries preserved**: Only `orchestrator` talks to Zeabur; `portal-api` and Portal Web see placements as opaque codes; `backoffice-api` owns the management surface.
