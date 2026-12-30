# iClawAgent Portal openclaw.json Editor Redaction Design

> Review timestamp: 2026-06-23
> Review result: Implemented and verified up-to-date as of 2026-06-23. Portal API redacts /channels/telegram/botToken to {ENCRYPTED} on read and preserves the real token on write when the unchanged placeholder is submitted, with baseConfigHash stale-save protection (409). Internal chain portal-web -> portal-api /workspace/config -> orchestrator /instances/:id/config-raw -> sidecar /admin/config confirmed. Shared response metadata (configHash/redactedPaths/redactionPlaceholder) is now present in shared types.
> Primary code references: packages/portal-api/src/services/openclaw-config-redaction.ts; packages/portal-api/src/routes/workspace.ts:217; packages/portal-api/src/__tests__/workspace-config.test.ts; packages/orchestrator/src/routes/instances.ts:1462; packages/iclaw-openclaw-proxy/src/routes/admin.ts:520; packages/shared/src/types.ts:1261; apps/portal-web/src/app/(dashboard)/workspace/page.tsx:410; apps/portal-web/src/lib/api.ts:293


> Document date: 2026-05-03  
> Status: Implemented  
> Scope: Restore the Portal Workspace `openclaw.json` editor without exposing Telegram bot tokens in member-facing API responses.

---

## 1. Background

An earlier commit removed the `openclaw.json` entry from the Portal Workspace UI. The reason was security-driven: raw `openclaw.json` can contain `channels.telegram.botToken`, so returning the file unchanged from Portal API would expose a Telegram bot token to the browser.

The current transport path already exists:

```text
Portal Web
  -> Portal API /workspace/config
  -> Orchestrator /instances/:id/config-raw
  -> iclaw-openclaw-proxy(sidecar) /admin/config
  -> OPENCLAW_CONFIG_PATH openclaw.json
```

> Code refs: `apps/portal-web/src/lib/api.ts:293` (`api.workspace.configRead`/`configWrite`); `packages/portal-api/src/routes/workspace.ts:217`; `packages/orchestrator/src/routes/instances.ts:1462` (`config-raw` -> `callSidecarApi('GET'|'PUT','/admin/config')`); `packages/iclaw-openclaw-proxy/src/routes/admin.ts:520` (sidecar `/admin/config`).

This design restores the member editor while making Portal API responsible for redacting configured fields before data reaches Portal Web.

---

## 2. Goals

1. Restore the `openclaw.json` editor entry in `portal-web`.
2. Prevent `channels.telegram.botToken` from being returned to Portal Web.
3. Preserve the existing server-side bot token when the user saves a config that still contains the redaction placeholder.
4. Keep the raw JSON editor fully editable. The only v1 write-time special case is placeholder preservation for `channels.telegram.botToken`.
5. Preserve current architecture boundaries: Portal Web stays UI-only, Portal API owns member-facing business logic, Orchestrator remains the internal control plane, and Sidecar remains the per-instance runtime bridge.

## 3. Non-goals

1. Do not implement Telegram bot token rotation through the raw JSON editor in v1.
2. Do not move Telegram setup, webhook setup, Redis route state, or DB-encrypted BYOB token ownership into the Workspace editor.
3. Do not expose Orchestrator or Sidecar directly to Portal Web.
4. Do not change the existing Sidecar `/admin/config` raw read/write contract for internal callers.
5. Do not add broad secret scanning or redact every secret-like field in `openclaw.json` in v1. The v1 security purpose is specifically to avoid exposing the platform-owned Telegram bot token to member browsers.

---

## 4. Current State

The Portal Workspace page still has config read/write code paths:

- `portal-web`: `api.workspace.configRead()` and `api.workspace.configWrite(content)`
- `portal-api`: `GET /workspace/config` and `PUT /workspace/config`
- `orchestrator`: `GET/PUT /instances/:id/config-raw`
- `sidecar`: `GET/PUT /admin/config`

The referenced commit only removed the visible sidebar entry for selecting `openclaw.json`. Re-adding that UI entry restores discoverability, but without API redaction it would reintroduce token exposure.

---

## 5. Proposed Architecture

### 5.1 Request Flow

```mermaid
sequenceDiagram
    participant PW as Portal Web
    participant PA as Portal API
    participant OR as Orchestrator
    participant SC as Sidecar
    participant FS as openclaw.json

    PW->>PA: GET /workspace/config
    PA->>OR: GET /instances/:id/config-raw
    OR->>SC: GET /admin/config
    SC->>FS: read raw config
    FS-->>SC: raw JSON string
    SC-->>OR: raw content
    OR-->>PA: raw content
    PA->>PA: apply field policies and redact botToken
    PA-->>PW: content with "{ENCRYPTED}"

    PW->>PA: PUT /workspace/config { content, baseConfigHash }
    PA->>PA: parse edited JSON
    PA->>OR: GET /instances/:id/config-raw
    OR-->>PA: current raw content
    PA->>PA: reject stale base hash if current config changed
    PA->>PA: restore botToken only if submitted value is "{ENCRYPTED}"
    PA->>OR: PUT /instances/:id/config-raw { restored content }
    OR->>SC: PUT /admin/config
    SC->>FS: write restored raw config
    SC-->>PW: ok
```

### 5.2 Redaction Boundary

Portal API is the redaction boundary for member-facing config reads.

Rules:

- Raw `openclaw.json` may be read by Portal API from Orchestrator.
- Raw `openclaw.json` must not be returned by Portal API to Portal Web.
- Sidecar may keep returning raw config to Orchestrator because that path is internal and admin-token protected.
- Orchestrator may keep its current raw config contract because it is not a public business API.
- The raw write path is treated as a persisted-file editor path. It uses the existing `PUT /admin/config` contract and does not replace the normal non-secret runtime config-sync path through Sidecar `/admin/config-patch`.
- Runtime application still follows the existing Workspace UX: after saving `openclaw.json`, Portal Web should prompt the member to restart OpenClaw.

---

## 6. Field Policy Model

Add a Portal API-local policy registry for `openclaw.json` paths.

Initial v1 policy:

| JSON Pointer | Response behavior | Save behavior | Editable in raw editor |
|--------------|-------------------|---------------|-------------------------|
| `/channels/telegram/botToken` | Replace value with `"{ENCRYPTED}"` | Preserve current server-side value only when unchanged placeholder is submitted | Yes |

Suggested TypeScript shape (implemented in `packages/portal-api/src/services/openclaw-config-redaction.ts`: `ConfigFieldPolicy`, `OPENCLAW_CONFIG_FIELD_POLICIES`, `hashOpenclawConfig` (sha256), `redactOpenclawConfigContent`, `restoreOpenclawConfigForSave`, `OpenclawConfigRedactionError`):

```ts
type ConfigFieldPolicy = {
  pointer: string;
  redacted: boolean;
  placeholder: string;
  preservePlaceholderOnSave: boolean;
};
```

Default v1 values:

```ts
const OPENCLAW_CONFIG_FIELD_POLICIES: ConfigFieldPolicy[] = [
  {
    pointer: "/channels/telegram/botToken",
    redacted: true,
    placeholder: "{ENCRYPTED}",
    preservePlaceholderOnSave: true,
  },
];
```

The v1 policy is intentionally narrow. It exists to prevent the platform-owned Telegram bot token from being exposed to member browsers. Future fields can be added by policy entry if a later design decides they must be hidden from Portal Web, but v1 only enables the Telegram bot token policy.

---

## 7. API Contract

### 7.1 GET `/workspace/config`

> Code ref: `packages/portal-api/src/routes/workspace.ts:217` (resolves running instance, reads via Orchestrator, applies `redactOpenclawConfigContent` before returning).

Existing response remains compatible:

```ts
interface OpenclawConfigContentResponse {
  content: string | null;
  sizeBytes: number;
  modifiedAt: string;
  tooLarge: boolean;
}
```

Response adds metadata used by the editor (now present in `packages/shared/src/types.ts:1261`):

```ts
interface OpenclawConfigContentResponse {
  content: string | null;
  sizeBytes: number;
  modifiedAt: string;
  tooLarge: boolean;
  configHash?: string;
  redactedPaths?: string[];
  redactionPlaceholder?: string;
}
```

Behavior:

- If content is `null` because the file is too large, no redaction is attempted.
- If content is valid JSON, Portal API redacts configured policy paths before returning it.
- If current raw content is invalid JSON, Portal API should return a safe error instead of returning raw content that may contain secrets.
- Portal API should include a `configHash` derived from the raw content when `content` is not `null`. Portal Web should send this hash back on save as `baseConfigHash`.

### 7.2 PUT `/workspace/config`

> Code ref: `packages/portal-api/src/routes/workspace.ts:246` (reads current raw config, calls `restoreOpenclawConfigForSave` with `baseConfigHash` for stale-save and placeholder-preserve handling, then writes via Orchestrator).

Request includes stale-save protection:

```ts
{ content: string; baseConfigHash: string }
```

Behavior:

1. Parse submitted `content` as JSON.
2. Fetch current raw config from Orchestrator.
3. Parse current raw config as JSON.
4. Require `baseConfigHash`. If it is missing, reject with `400` and `missing_base_config_hash`.
5. If `baseConfigHash` does not match the current raw config hash, reject with `409` and `config_conflict`.
6. For each configured policy:
   - If submitted value equals the policy placeholder and `preservePlaceholderOnSave` is true, replace it with the current raw value.
   - If submitted value is missing, `null`, or any value other than the placeholder, keep the submitted value. The raw editor is intentionally allowed to edit every property.
7. Serialize restored JSON with stable indentation.
8. Forward the restored raw config through the existing Orchestrator config write.

This ensures an unchanged placeholder does not overwrite the real token with `"{ENCRYPTED}"`, while still allowing members to intentionally delete or replace any raw config property.

---

## 8. Token Editing Policy

For v1, `channels.telegram.botToken` is hidden on read and placeholder-preserved on save.

Reason:

- The platform-owned Telegram bot token may exist in `openclaw.json`.
- That token serves public members and must not be exposed to member browsers.
- The Workspace raw editor should remain fully editable; v1 does not prevent deletion, replacement, or other edits to `channels.telegram.botToken`.

The only save-time protection is placeholder preservation: if the user saves the redacted value unchanged, Portal API restores the current raw token before forwarding the write.

---

## 9. UI Changes

Restore the Workspace sidebar entry removed by that earlier commit (implemented in `apps/portal-web/src/app/(dashboard)/workspace/page.tsx:410`, with `CONFIG_SENTINEL` at line 40):

- Section label: `Configuration`
- Item: `openclaw.json`
- Icon: existing `Settings`
- Action: call existing `handleFileClick(CONFIG_SENTINEL)`

The editor can continue to be a raw JSON textarea in v1. It should show the same JSON validation behavior already present before save. Optional UI copy may indicate that the Telegram bot token is hidden on read and preserved if the placeholder remains unchanged.

---

## 10. Security Considerations

- Portal API logs must not print raw config content or raw parse failures containing config snippets.
- Redaction must happen before returning any successful `GET /workspace/config` response.
- Placeholder restoration must happen before forwarding writes to Orchestrator.
- The field-policy registry must be path-based and explicit. Do not redact by broad substring matching because that can create false positives and missed nested fields.
- Stable error codes should be used for expected failures: `invalid_json`, `missing_base_config_hash`, `current_config_invalid`, `config_conflict`, `config_too_large`, `no_running_instance`, `instance_not_running`, `config_read_failed`, and `config_write_failed`.

---

## 11. Testing Plan

### Portal API unit tests

Add tests for the config redaction service/helper (implemented in `packages/portal-api/src/__tests__/workspace-config.test.ts:46`):

1. Redacts `/channels/telegram/botToken` to `"{ENCRYPTED}"`.
2. Preserves the current raw `botToken` when submitted content contains `"{ENCRYPTED}"`.
3. Allows replacement of `botToken` with a non-placeholder value.
4. Allows unrelated `openclaw.json` edits while preserving the current token.
5. Handles missing `channels.telegram.botToken` without creating a new token field.
6. Rejects malformed submitted JSON with `400`.
7. Does not return raw invalid current config content to Portal Web.
8. Rejects stale saves with `409 config_conflict` when `baseConfigHash` no longer matches the current raw config.
9. Rejects saves without `baseConfigHash` with `400 missing_base_config_hash`.

### Portal Web verification

1. `openclaw.json` appears under Workspace `Configuration`.
2. Selecting it loads redacted JSON.
3. Saving a non-secret change succeeds.
4. Saving with invalid JSON still shows validation error before the API call.
5. Saving after a concurrent config change shows a conflict error instead of overwriting the newer config.

### Suggested commands

```bash
pnpm test -- packages/portal-api/src/__tests__/workspace-config.test.ts
pnpm --filter @iclawagent/portal-web typecheck
pnpm test
```

---

## 12. Implementation Notes

Recommended placement:

- Portal API redaction and merge helper: `packages/portal-api/src/services/openclaw-config-redaction.ts`
- Portal API route integration: `packages/portal-api/src/routes/workspace.ts`
- Shared response metadata type (added): `packages/shared/src/types.ts:1261` (`OpenclawConfigContentResponse` now includes `configHash`/`redactedPaths`/`redactionPlaceholder`; `OpenclawConfigWriteResponse` adds `configHash`)
- Portal UI restore: `apps/portal-web/src/app/(dashboard)/workspace/page.tsx`

Keep route handlers thin. The route should resolve the running instance and delegate config redaction/restoration to a service helper.

`configHash` can be a deterministic hash of the raw config content, computed in Portal API. It is only used as a stale-save guard and must not encode or log raw config content.

`baseConfigHash` is required for normal editor saves. This ensures the editor only writes over the same raw config version it originally loaded. If a future legacy client path needs to omit it, that fallback must be explicitly documented and tested before implementation.

Expected error code mapping:

| Condition | HTTP status | Error code |
|-----------|-------------|------------|
| Submitted content is invalid JSON | `400` | `invalid_json` |
| Save request omits `baseConfigHash` | `400` | `missing_base_config_hash` |
| Current raw config cannot be parsed for safe redaction/restoration | `502` | `current_config_invalid` |
| Current raw config hash differs from submitted `baseConfigHash` | `409` | `config_conflict` |
| Config exceeds read or write size limits | `400` | `config_too_large` |
| Member has no running instance resolved by Portal API | `409` | `no_running_instance` |
| Orchestrator reports the instance is not running | `409` | `instance_not_running` |
| Orchestrator or Sidecar read fails | `502` | `config_read_failed` |
| Orchestrator or Sidecar write fails | `502` | `config_write_failed` |

---

## 13. Acceptance Criteria

1. `openclaw.json` is visible and editable from Portal Workspace.
2. `GET /workspace/config` never returns the raw Telegram bot token to Portal Web.
3. Saving unchanged redacted content preserves the real bot token in the runtime config.
4. Replacing or deleting the Telegram bot token through the raw editor is allowed.
5. Existing workspace file and skill editing behavior remains unchanged.
6. Stale saves are rejected when `baseConfigHash` does not match the current raw config.
7. Relevant Portal API and Portal Web checks pass.
