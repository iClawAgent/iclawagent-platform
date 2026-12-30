# iClawAgent LLM Integration Overview

> Review timestamp: 2026-06-23
> Review result: Re-verified 2026-06-23: core sidecar credential-isolation and BYOK flow remain accurate. Corrected provider catalogue to the structured LLM_PROVIDERS map with byokSupported gating (openai/anthropic/openrouter enabled; google/deepseek blocked; google base now /v1beta with x-goog-api-key); removed the stale /admin/llm-keyring follow-up (endpoint now implemented end-to-end); noted 'platform' is now a DB default/reset value, not a Portal-selectable mode; OpenRouter /api base-path concern resolved by proxy base-path join.
> Primary code references: packages/shared/src/config.ts:122 (LLM_PROVIDERS + derived LLM_PROVIDER_BASE_URLS); packages/iclaw-openclaw-proxy/src/routes/proxy.ts:86 (apiStyle header injection + base-path join); packages/iclaw-openclaw-proxy/src/routes/admin.ts:88 (/admin/llm-keyring, /admin/set-provider, /admin/rotate-key, /admin/config-patch); packages/orchestrator/src/services/sidecar-key.ts:158 (keyring seed/status via exec); packages/orchestrator/src/routes/instances.ts:510 (auth-mode/set-provider/rotate-key/config/llm-keyring/telegram-webhook routes); packages/portal-api/src/services/llm-credentials.ts:13 (member_llm_credentials store); packages/portal-api/src/routes/members.ts:245 (PATCH /members/me/config BYOK handling); apps/portal-web/src/app/(dashboard)/settings/page.tsx:32 (auth-mode + byokSupported provider list)


> 文件日期：2026-04-19
> 狀態：Phase 1 current implementation
> 關聯文件：
> - [C4 系統架構圖](./iClawAgent-c4-architecture.md)
> - [網路介面契約](./network-contract.md)
> - [OpenAI Codex OAuth Hybrid Architecture](./iClawAgent-codex-oauth-hybrid-architecture.md)
> - [INC-2026-03-22 Config Sync 6PN/IPv6](../../docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md)
> - [INC-2026-03-23 Telegram Webhook Gateway Hang](../../docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md)

---

## 1. Purpose

This document records the current LLM integration implemented in `iclawagent-app`.
It focuses on:

1. Supported LLM auth modes.
2. Supported LLM API key providers.
3. The BYOK propagation path from Portal settings to a member's own `iclaw-openclaw-proxy(sidecar)` runtime.
4. What Telegram can and cannot prove about LLM readiness.

The current architecture keeps real LLM credentials in `iclaw-openclaw-proxy(sidecar)`. OpenClaw is configured with `apiKey: "proxy-managed"` and calls `http://localhost:8080/v1/*`; the sidecar injects the real upstream credential.

---

## 2. Current Auth Modes

Auth modes selectable in Portal are `api_key` and `codex_oauth` only (see `apps/portal-web/src/app/(dashboard)/settings/page.tsx:32`). `platform` is no longer a UI-selectable setup mode; it survives only as the DB default/reset state (for example, written when a member disconnects Codex OAuth in `packages/portal-api/src/routes/members.ts:211`, and during onboarding reset).

| Auth mode | UI label | Current status | Runtime behavior |
|---|---|---|---|
| `api_key` | API Key (BYOK) | Implemented (Portal-selectable) | Member keys are encrypted in `member_llm_credentials`, then seeded/rotated into the member's sidecar runtime. |
| `codex_oauth` | Codex OAuth | Implemented for OpenAI only (Portal-selectable) | OpenClaw native `openai-codex` provider uses OAuth profile files; standard providers still point at sidecar proxy. |
| `platform` | (none) | DB default/reset value only; not Portal-selectable | Sidecar uses platform-managed runtime key/config. Set on Codex OAuth disconnect and onboarding reset. |

`codex_oauth` is only available when the selected provider is `openai` in Portal Web.

---

## 3. Supported LLM API Key Providers

Provider support is defined by the structured `LLM_PROVIDERS` descriptor map in `packages/shared/src/config.ts:122` (each entry has `id`/`label`/`baseUrl`/`apiStyle`/`defaultModel`/`byokSupported`). `LLM_PROVIDER_BASE_URLS` is now a backward-compat map derived from `LLM_PROVIDERS` (`config.ts:181`), not an independent source of truth. A provider appears in Portal and accepts a BYOK upsert only when `byokSupported` is `true`: Portal filters the Settings list by `byokSupported` (`apps/portal-web/src/app/(dashboard)/settings/page.tsx:45`) and portal-api rejects BYOK upserts for blocked providers (`packages/portal-api/src/routes/members.ts:251`).

Auth header behavior is driven by each descriptor's `apiStyle`, not a static per-provider value, and is applied in the sidecar proxy (`packages/iclaw-openclaw-proxy/src/routes/proxy.ts:110`).

| Provider ID | Portal label | Base URL in code | `apiStyle` → auth header in sidecar | `byokSupported` / support level |
|---|---|---|---|---|
| `openai` | OpenAI | `https://api.openai.com` | `openai` → `Authorization: Bearer <key>` | `true`. Exposed in Portal. Supports BYOK and `codex_oauth`. |
| `anthropic` | Anthropic Claude | `https://api.anthropic.com` | `anthropic` → `x-api-key: <key>` + `anthropic-version` | `true`. Exposed in Portal; contract tests pass. |
| `openrouter` | OpenRouter | `https://openrouter.ai/api` | `openai` → `Authorization: Bearer <key>` | `true`. Exposed in Portal; contract tests pass. The sidecar preserves the `/api` base path when joining upstream URLs (`proxy.ts:90-92`) and injects OpenRouter attribution headers (`HTTP-Referer`/`X-Title`) from the keyring entry via `getRequiredAuthHeaders` (`proxy.ts:121-125`). |
| `deepseek` | DeepSeek | `https://api.deepseek.com` | `openai` → `Authorization: Bearer <key>` | `false` (BLOCKED). Present in `LLM_PROVIDERS` but hidden from Portal and rejected for BYOK until contract tests pass. |
| `google` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `google-generative-ai` → `x-goog-api-key: <key>` | `false` (BLOCKED). No longer the default; hidden from Portal and rejected for BYOK until contract tests pass. The sidecar strips the `/v1` prefix so `/v1/models/…` maps onto the `/v1beta` base path (`proxy.ts:86-88`). |

Not currently implemented in the application code as first-class Portal options:

| Provider | Current state |
|---|---|
| MiniMax | Mentioned in older planning docs, but not present in `LLM_PROVIDERS`. |
| NVIDIA NIM | Mentioned in older planning docs, but not present in `LLM_PROVIDERS`. |

Do not document MiniMax or NVIDIA NIM as currently supported until the provider ID, base URL, model list, sidecar header behavior, and tests are added. `deepseek` and `google` are present in `LLM_PROVIDERS` but `byokSupported: false`; do not document them as Portal-selectable until their contract tests pass and `byokSupported` is flipped to `true`.

---

## 4. BYOK End-To-End Flow

### 4.1 Settings Save On A Running Instance

```mermaid
sequenceDiagram
    actor Member
    participant Web as Portal Web Settings
    participant API as Portal API
    participant DB as Supabase
    participant Orch as Orchestrator
    participant Sidecar as iclaw-openclaw-proxy(sidecar)
    participant Gateway as OpenClaw Gateway

    Member->>Web: Select provider/model/auth mode and enter API key
    Web->>API: PATCH /members/me/config
    API->>API: encrypt(llmApiKey, memberId)
    API->>DB: UPDATE member_configs
    API->>Orch: POST /instances/:id/auth-mode
    Orch->>Sidecar: POST /admin/set-auth-mode
    API->>Orch: POST /instances/:id/set-provider
    Orch->>Sidecar: POST /admin/set-provider { provider, upstreamUrl }
    API->>Orch: POST /instances/:id/rotate-key
    Orch->>Sidecar: POST /admin/rotate-key { apiKey, upstreamUrl? }
    API->>Orch: PATCH /instances/:id/config
    Orch->>Sidecar: POST /admin/config-patch
    Sidecar->>Gateway: openclaw gateway call config.patch
```

Important behavior:

- BYOK credentials are stored in `member_llm_credentials.api_key_enc`, encrypted with the per-member DEK derived from `ENCRYPTION_MASTER_KEY` (per-provider multi-BYOK store with `base_url` and `openrouter_referer`/`openrouter_title`; see `packages/portal-api/src/services/llm-credentials.ts:13`). The orchestrator routes used above are defined in `packages/orchestrator/src/routes/instances.ts` (auth-mode 510, set-provider 541, rotate-key 443, config PATCH 366, llm-keyring 465, telegram-webhook 1576).
- The real key is sent only through Portal API → Orchestrator → sidecar admin API.
- Secret rotation uses sidecar `/admin/rotate-key`, not OpenClaw `config.patch`.
- OpenClaw model defaults and provider proxy config use `/admin/config-patch` because they are non-secret config.
- Config patches must preserve `request.allowPrivateNetwork: true` because the OpenClaw provider points to `http://localhost:8080/v1`.

### 4.2 Key Saved Before Instance Provisioning

If a member stores a BYOK key before the workspace exists, the key remains encrypted in `member_llm_credentials`. During provisioning:

1. Orchestrator reads `llm_auth_mode`, `llm_provider`, `llm_model`, and the member's stored provider credential.
2. The new sidecar starts with placeholder `LLM_API_KEY=proxy-managed`.
3. After the sidecar/gateway admin path is reachable, Orchestrator decrypts the stored BYOK key.
4. Orchestrator calls sidecar `/admin/rotate-key` with `{ apiKey, upstreamUrl }`.
5. Onboarding can mark the LLM step complete only when BYOK mode has a stored key and the workspace has progress/ready evidence.

This avoids placing the real key in the OpenClaw config patch payload.

### 4.3 Start And Upgrade Re-Sync

Sidecar key rotation is an in-memory runtime update. To avoid losing the runtime key after a restart or image upgrade, Orchestrator re-syncs stored BYOK credentials after `startInstance()` and `upgradeInstance()` when:

- `member_configs.llm_auth_mode = 'api_key'`
- a matching row exists in `member_llm_credentials`

The re-sync path seeds the sidecar keyring when available and falls back to `/admin/rotate-key` for the active provider.

Multi-provider keyring seeding is fully implemented end-to-end. The sidecar exposes both `POST /admin/llm-keyring` (`packages/iclaw-openclaw-proxy/src/routes/admin.ts:88`) and `GET /admin/llm-keyring/status` (`admin.ts:108`). Orchestrator wires this via a dedicated route `POST /instances/:id/llm-keyring` (`packages/orchestrator/src/routes/instances.ts:465`) and seeding/status helpers in `packages/orchestrator/src/services/sidecar-key.ts` (status check at line 158, bulk seed at line 209) and `clients/sidecar.ts`. Orchestrator checks `GET /admin/llm-keyring/status`, bulk-seeds via `POST /admin/llm-keyring`, and uses `/admin/rotate-key` as the single-provider fallback.

---

## 5. Runtime Inference Path

```mermaid
flowchart LR
    TG["Telegram message"] --> GK["Gatekeeper"]
    GK -->|"Zeabur current path"| Orch["Orchestrator /instances/:id/telegram-webhook"]
    Orch -->|"exec relay"| WH["localhost:8787/telegram-webhook"]
    WH --> OC["OpenClaw Gateway"]
    OC -->|"http://localhost:8080/v1/*<br/>apiKey=proxy-managed"| SC["iclaw-openclaw-proxy(sidecar)"]
    SC -->|"Inject real key/token"| LLM["Selected LLM Provider"]
```

Current Telegram ingress remains:

`Telegram -> Gatekeeper /wh/:botId -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook`

For LLM calls, OpenClaw does not receive the real BYOK key. It sends provider requests to the sidecar proxy, and the sidecar forwards them to the configured upstream provider.

---

## 6. Telegram Readiness Behavior

Telegram currently does not have a dedicated "BYOK key ready" command or readiness probe.

What Telegram can show:

- After deep-link binding, Gatekeeper sends a binding success or partial-sync message.
- Normal Telegram messages are routed to the member instance.
- If the instance is not reachable, Gatekeeper sends the cold-start or unavailable message.
- If the BYOK key or upstream provider is wrong, the user sees the result indirectly through the OpenClaw/sidecar/provider response path.

What Telegram does not currently prove:

- It does not validate the stored API key at settings-save time. `PATCH /members/me/config` handling (`packages/portal-api/src/routes/members.ts:245`) rejects providers where `byokSupported` is false (lines 251-253) and pre-warms the sidecar via `syncApiKeyRotation`, but runs no upstream smoke test.
- It does not call an LLM smoke test after `/admin/rotate-key`.
- It does not expose a command that reports "LLM API key is ready".

The Portal/onboarding state is the current source of UI readiness:

- `llm.authMode === 'api_key'`
- `llm.apiKeyStatus === 'set'`
- workspace/provisioning evidence exists

For a stronger product signal, add a future sidecar/admin LLM smoke test and expose its result to Portal and/or a Telegram command.

---

## 7. Security Boundaries

| Operation | Correct path | Notes |
|---|---|---|
| Store member BYOK key | Portal API encrypts into `member_llm_credentials.api_key_enc` | Do not log plaintext keys. |
| Hot-rotate BYOK key | Orchestrator → sidecar `/admin/rotate-key` | Secret path; do not use `config.patch`. |
| Change provider/base URL | Orchestrator → sidecar `/admin/set-provider` | Updates sidecar runtime provider and upstream URL. |
| Change OpenClaw default model/provider proxy config | Orchestrator → sidecar `/admin/config-patch` | Non-secret config; sidecar relays to Gateway with `openclaw gateway call`. |
| Telegram public ingress | Gatekeeper `/wh/:botId` | Do not bypass Gatekeeper. |
| Telegram runtime delivery | Gatekeeper → Orchestrator exec relay → localhost `:8787/telegram-webhook` | Current Zeabur path. |

---

## 8. Key Implementation Files

| Area | Files |
|---|---|
| Provider IDs/base URLs | `packages/shared/src/config.ts` |
| Settings UI provider/model/auth mode | `apps/portal-web/src/app/(dashboard)/settings/page.tsx`, `apps/portal-web/src/lib/onboarding.ts` |
| Member config save and encryption | `packages/portal-api/src/routes/members.ts`, `packages/portal-api/src/services/crypto.ts` |
| Config sync orchestration | `packages/portal-api/src/services/config-sync.ts`, `packages/portal-api/src/services/orchestrator-client.ts` |
| Orchestrator sidecar routes | `packages/orchestrator/src/routes/instances.ts` |
| Provision-time BYOK sync | `packages/orchestrator/src/services/provision.ts` |
| Start/upgrade BYOK re-sync | `packages/orchestrator/src/services/lifecycle.ts` |
| Sidecar admin APIs | `packages/iclaw-openclaw-proxy/src/routes/admin.ts` |
| Sidecar runtime proxy | `packages/iclaw-openclaw-proxy/src/routes/proxy.ts`, `packages/iclaw-openclaw-proxy/src/env.ts` |
| Telegram routing/readiness messages | `packages/gatekeeper/src/routes/webhook.ts`, `packages/gatekeeper/src/services/telegram.ts` |
