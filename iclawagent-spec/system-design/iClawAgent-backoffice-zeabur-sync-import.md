# iClawAgent Backoffice — Zeabur Instance Sync & Import

> Review timestamp: 2026-06-23
> Review result: Still not implemented (no zeabur-sync files/types/tests exist as of 2026-06-23). Service ownership and schema assumptions verified. Before development, correct the token env var keys to OPENCLAW_GATEWAY_TOKEN / OPENCLAW_HOOKS_TOKEN / SIDECAR_ADMIN_TOKEN, and fix the public_endpoint vs internal_endpoint edge-case wording.
> Primary code references: packages/orchestrator/src/services/provision.ts (token env var keys); packages/orchestrator/src/providers/zeabur-provisioner.ts (ZEABUR_API_TOKEN owner, no list/getEnvVars methods); packages/backoffice-api/src/index.ts (adminAuthMiddleware); packages/backoffice-api/src/services/orchestrator-client.ts (proxy fns); packages/backoffice-api/src/routes/zeabur-servers.ts; packages/orchestrator/src/index.ts; supabase/migrations/00001_initial_schema.sql; supabase/migrations/00006_instances_provider.sql; supabase/migrations/00009_zeabur_servers.sql


> Status: Design proposal — pending implementation scheduling
>
> Date: 2026-05-19
>
> Scope: Backoffice feature that discovers iclaw-openclaw container services running on Zeabur that are not yet tracked in the iClawAgent control plane, and allows one-click import into the `instances` table with tokens read directly from Zeabur env vars.
>
> Baseline references:
> - `iClawAgent-c4-architecture.md`
> - `network-contract.md`
> - `future/iClawAgent-zeabur-dynamic-server-provisioning.md`
> - `../../packages/orchestrator/src/providers/zeabur-provisioner.ts`
> - `../../packages/orchestrator/src/services/zeabur-servers.ts`

---

## 1. Problem Statement

When an admin manually creates an `iclaw-openclaw` container service on the Zeabur console (outside the iClawAgent provisioning flow), the system has no knowledge of it:

- The service is absent from the `instances` table — Orchestrator cannot exec, config-sync, or rotate keys on it.
- Gatekeeper / Telegram routing cannot resolve it to a member.
- The `zeabur_server_load` view undercounts capacity consumption, potentially causing over-provisioning on that Project+Environment. (View and `live_instance_count` defined in `supabase/migrations/00009_zeabur_servers.sql`; the live count is `status IN ('provisioning','running','stopped','error')`.)

The current workaround is a manual `INSERT` directly into Supabase, which requires the admin to know all token values and is error-prone.

---

## 2. Goal

Provide a **"Sync from Zeabur"** action in the Backoffice that:

1. Queries the Zeabur GraphQL API to list all services in configured Project+Environments.
2. Diffs the result against `instances.zeabur_service_id` to identify untracked services.
3. Reads tokens (`OPENCLAW_GATEWAY_TOKEN`, `OPENCLAW_HOOKS_TOKEN`, `SIDECAR_ADMIN_TOKEN`) directly from Zeabur env vars for each untracked service. (Provisioning writes the `OPENCLAW_`-prefixed gateway/hooks keys; only `SIDECAR_ADMIN_TOKEN` is unprefixed — see `packages/orchestrator/src/services/provision.ts` `sidecarEnv`/`commonEnv`. Reading `GATEWAY_TOKEN` / `HOOKS_TOKEN` would find nothing and fail every import with `missing_tokens`.)
4. Presents a preview UI where the admin confirms the member mapping per service.
5. Imports selected services into `instances` with a single confirm action.

---

## 3. Non-Goals

- Syncing `zeabur_servers` (server pool) entries — these represent Zeabur Project+Environment capacity pools and require admin-supplied `code` / `max_instances` values that Zeabur has no concept of. Use the existing `POST /zeabur-servers` flow (see `packages/backoffice-api/src/routes/zeabur-servers.ts`).
- Syncing services that are not named `openclaw-*` (i.e., non-iclaw-openclaw Zeabur services).
- Two-way reconciliation or continuous polling — this is a one-shot on-demand action.

---

## 4. Architecture

### 4.1 Data Flow

```
Backoffice UI
  ──GET /zeabur-sync/preview───────────────► backoffice-api
                                               ──GET /internal/zeabur-sync/preview──► orchestrator
                                                                                         ├─ Zeabur GQL: listServices(projectId, envId)
                                                                                         ├─ filter: name starts with "openclaw-"
                                                                                         ├─ diff vs instances.zeabur_service_id
                                                                                         └─ return untracked list

Admin reviews preview, assigns member per service

  ──POST /zeabur-sync/import───────────────► backoffice-api
                                               ──POST /internal/zeabur-sync/import──► orchestrator
                                                                                         ├─ Zeabur GQL: getEnvVars(serviceId, envId)
                                                                                         │   reads OPENCLAW_GATEWAY_TOKEN, OPENCLAW_HOOKS_TOKEN, SIDECAR_ADMIN_TOKEN
                                                                                         ├─ resolve public_endpoint from Zeabur domain
                                                                                         └─ INSERT into instances
```

### 4.2 Service Ownership

| Concern | Owner |
|---|---|
| Zeabur GraphQL calls | `orchestrator` (holds `ZEABUR_API_TOKEN` — see `packages/orchestrator/src/providers/zeabur-provisioner.ts`; note its current methods are provision/exec/stop/start/destroy/getStatus/updateImage/updateEnvVars only — no `listServices`/`getServiceDomains`/`getEnvVars`) |
| Business logic (diff, import) | `orchestrator/src/services/zeabur-sync.ts` |
| HTTP routes (internal) | `orchestrator/src/routes/zeabur-sync.ts` |
| Proxy routes (admin-auth) | `backoffice-api/src/routes/zeabur-sync.ts` |
| UI | `apps/backoffice-web` |

---

## 5. Zeabur GraphQL Queries

> These query shapes must be verified against the live Zeabur schema via the `zeabur-api` skill before implementation begins.

### List all services in a project

```graphql
query ListServices($projectID: ObjectID!) {
  project(_id: $projectID) {
    services {
      edges {
        node {
          _id
          name
        }
      }
    }
  }
}
```

### Get domain for a service

```graphql
query GetServiceDomain($serviceID: ObjectID!, $envID: ObjectID!) {
  service(_id: $serviceID) {
    domains(environmentID: $envID) {
      domain
      isGenerated
    }
  }
}
```

### Get environment variables for a service

```graphql
query GetEnvVars($serviceID: ObjectID!, $envID: ObjectID!) {
  environmentVariables(serviceID: $serviceID, environmentID: $envID) {
    key
    value
  }
}
```

Expected env var keys to extract: `OPENCLAW_GATEWAY_TOKEN`, `OPENCLAW_HOOKS_TOKEN`, `SIDECAR_ADMIN_TOKEN` (the keys provisioning actually writes — see `packages/orchestrator/src/services/provision.ts`).

---

## 6. API Design

### 6.1 Orchestrator Internal Routes

#### `GET /internal/zeabur-sync/preview`

Discovers untracked openclaw services across all known `zeabur_servers` Project+Environment pairs.

**Response `200`:**
```typescript
{
  untracked: Array<{
    zeaburServiceId: string;        // Zeabur ObjectID
    name: string;                   // "openclaw-abc123"
    zeaburProjectId: string;
    zeaburEnvironmentId: string;
    status: string;                 // "RUNNING" | "SUSPENDED" | ...
    publicDomain: string | null;    // "openclaw-abc123.zeabur.app"
    inferredMemberCode: string | null; // parsed suffix after "openclaw-"
  }>
}
```

#### `POST /internal/zeabur-sync/import`

Fetches tokens from Zeabur env vars and inserts instance records.

**Request:**
```typescript
{
  imports: Array<{
    zeaburServiceId: string;
    zeaburProjectId: string;
    zeaburEnvironmentId: string;
    memberId: string;               // admin-confirmed UUID
    region: string;                 // e.g. "asia-east"
    imageVersion: string;           // e.g. "latest"
  }>
}
```

**Response `200`:**
```typescript
{
  imported: string[];               // zeaburServiceId list
  failed: Array<{
    zeaburServiceId: string;
    reason: string;                 // "missing_tokens" | "member_has_live_instance" | "zeabur_api_error" | ...
  }>
}
```

### 6.2 Backoffice-API Proxy Routes

Both routes require the existing admin auth middleware — actually named `adminAuthMiddleware` (from `./middleware/admin-auth.js`), registered per path-prefix in `packages/backoffice-api/src/index.ts`; a new `app.use('/zeabur-sync/*', adminAuthMiddleware, rateLimiter)` registration would be needed.

- `GET /zeabur-sync/preview` → proxy to `orchestrator GET /internal/zeabur-sync/preview`
- `POST /zeabur-sync/import` → proxy to `orchestrator POST /internal/zeabur-sync/import`

---

## 7. Files to Create or Modify

| Path | Change |
|---|---|
| `packages/orchestrator/src/providers/zeabur-provisioner.ts` | Add `listServices()`, `getServiceDomains()`, `getEnvVars()` methods |
| `packages/orchestrator/src/services/zeabur-sync.ts` | **New** — preview diff logic and import orchestration |
| `packages/orchestrator/src/routes/zeabur-sync.ts` | **New** — internal routes |
| `packages/orchestrator/src/index.ts` | Mount zeabur-sync router under `/internal` (existing internal routes use the `/internal/...` convention, e.g. `packages/orchestrator/src/routes/instances.ts`; routers are mounted via `app.route('/', ...)` with the `/internal` prefix in the route definitions) |
| `packages/backoffice-api/src/routes/zeabur-sync.ts` | **New** — proxy routes with adminAuth |
| `packages/backoffice-api/src/services/orchestrator-client.ts` | Add `previewZeaburSync()` and `importZeaburSync()` |
| `packages/backoffice-api/src/index.ts` | Mount zeabur-sync router |
| `packages/shared/src/types.ts` | Add `ZeaburSyncPreviewItem`, `ZeaburSyncImportRequest`, `ZeaburSyncImportResponse` types |
| `apps/backoffice-web` | Add Sync panel to Zeabur Servers page |

---

## 8. UI Design

Sync panel appears below the server list on the Zeabur Servers backoffice page.

```
┌─────────────────────────────────────────────────────────┐
│  Zeabur Servers                    [+ Add Server]        │
│  ─────────────────────────────────────────────────────  │
│  tw-1  Taiwan (GCP)  active  8/10 instances             │
│  sg-1  Singapore     active  3/10 instances             │
│                                                         │
│  ▼ Sync Untracked Services from Zeabur  [Scan ↺]        │
│  ─────────────────────────────────────────────────────  │
│  Found 2 untracked services:                            │
│                                                         │
│  ☑  openclaw-abc123  RUNNING   Member: [alice ▾]        │
│  ☑  openclaw-xyz789  RUNNING   Member: [bob   ▾]        │
│  ☐  openclaw-old001  SUSPENDED Member: [--    ▾]        │
│                                                         │
│  Region: [asia-east ▾]   Image: [latest      ]          │
│                                        [Import Selected]│
└─────────────────────────────────────────────────────────┘
```

Member dropdown is populated from the members list. `inferredMemberCode` is used to pre-select a match if the suffix maps to a known member username or code.

---

## 9. Edge Cases & Error Handling

| Case | Handling |
|---|---|
| Service name does not match `openclaw-*` | Filtered out in preview, never shown |
| Zeabur env vars missing one or more tokens | Import fails for that service with `reason: "missing_tokens"`; others continue |
| Member already has a live instance (`running`/`stopped`/`error`/`provisioning`) | Import fails with `reason: "member_has_live_instance"` |
| Service already tracked (`zeabur_service_id` exists) | Excluded from preview diff |
| Zeabur API error during scan | `GET /preview` returns 502; UI shows retry option |
| Zeabur API error during import for one service | Partial success; failed entries listed separately |
| `publicDomain` not found for service | `public_endpoint` (the Zeabur-domain column added in migration `00006`, resolved by the §4 data flow) left null/empty; admin warned in UI. `internal_endpoint` is `TEXT NOT NULL`, so it must still receive a non-null value to satisfy the constraint (e.g. the localhost gateway form used by other provisioned rows) — see `supabase/migrations/00001_initial_schema.sql` / `supabase/migrations/00006_instances_provider.sql`. |

---

## 10. Verification Plan

### Unit Tests

- `packages/orchestrator/src/__tests__/zeabur-sync.test.ts`
  - `previewSync`: mocks Zeabur API responses and DB — asserts correct diff (known services excluded, openclaw-* only)
  - `importSync`: mocks env var response with tokens — asserts correct `instances` INSERT payload
  - `importSync`: missing token case — asserts failure entry returned, no INSERT

### Integration

- `packages/orchestrator/src/__tests__/zeabur-sync.integration.test.ts` (optional, live Zeabur API)
  - Verify `listServices` query shape against live schema

### Manual QA Steps

1. Create an `openclaw-test-xxx` service manually on Zeabur console (with env vars set).
2. Hit `GET /zeabur-sync/preview` → service appears in `untracked`.
3. Assign a member and call `POST /zeabur-sync/import`.
4. Verify row appears in `instances` with correct `zeabur_service_id` and tokens.
5. Verify `zeabur_server_load` view now counts the service toward `live_instance_count`.

### Commands

```bash
cd iclawagent-app
pnpm vitest run packages/orchestrator/src/__tests__/zeabur-sync.test.ts
pnpm typecheck
# No workspace-level lint script exists in the current repo.
```

---

## 11. Open Questions

1. **Zeabur GraphQL schema** — The exact query names (`project`, `environmentVariables`) must be confirmed with the `zeabur-api` skill before implementation. The ZeaburProvisioner currently has no "list" or "read env vars" operations.
2. **Multi-project scan** — Preview currently scans all `zeabur_servers` Project+Environment pairs. If a Zeabur service was created in a project NOT yet registered in `zeabur_servers`, it will not appear. Document this limitation or add a "scan arbitrary project" input field.
3. **`fly_app_name` legacy column** — `instances` table has `fly_app_name TEXT NOT NULL DEFAULT 'iclaw-openclaw'` (legacy; see `supabase/migrations/00001_initial_schema.sql`). Because of the `DEFAULT`, an `INSERT` that omits this column will not fail, so no placeholder is strictly required. Optionally set it to the Zeabur service name (e.g. `"openclaw-abc123"`) for clarity.
