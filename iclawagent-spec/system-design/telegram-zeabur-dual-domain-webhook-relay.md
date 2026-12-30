# iClawAgent Telegram Zeabur Dual-Domain Webhook Relay Design

> Review timestamp: 2026-06-23
> Review result: Re-verified 2026-06-23: still a proposal, not implemented. Baseline exec path is accurate — Gatekeeper Zeabur branch forwards to Orchestrator /instances/:id/telegram-webhook which execs curl to localhost:8787/telegram-webhook. No telegram_webhook_endpoint column, no telegramWebhookEndpoint route field, and no tgwh domains exist anywhere in code, shared types, or supabase migrations. Recent auth.me/gog/TELEGRAM_API_BASE changes do not affect this inbound relay path. Note: ZEABUR_DEFAULTS.sidecarPort=8787 (config.ts:413) mislabels the same port the doc correctly calls the OpenClaw Gateway native webhook listener — naming residue, not a contract change.
> Primary code references: packages/gatekeeper/src/routes/webhook.ts:151-163; packages/orchestrator/src/routes/instances.ts:1576-1627; packages/shared/src/config.ts:17-19,42-48; packages/shared/src/types.ts:495-525


> 文件日期：2026-05-20
> 狀態：Proposal / not implemented in current source; current production path remains Orchestrator exec fallback
> Owner services：Gatekeeper、Orchestrator、iclaw-openclaw-proxy(sidecar)、OpenClaw Gateway
> 關聯文件：
> - [Network Contract](./network-contract.md)
> - [Telegram Integration Architecture](./telegram-integration-architecture.md)
> - [INC-2026-04-11 Zeabur Telegram Webhook Port Limitation](../../docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md)

---

## 1. 背景

目前 Zeabur hosted OpenClaw instance 的 Telegram inbound path 是：

```text
Telegram API
  -> Gatekeeper /wh/:botId
  -> Orchestrator /instances/:id/telegram-webhook
  -> Zeabur executeCommand
  -> curl http://localhost:8787/telegram-webhook
  -> OpenClaw Gateway native Telegram webhook listener
```

這條路徑是 `INC-2026-04-11` 的 temporary workaround。它恢復了 OpenClaw 原生 grammY Telegram 能力，但每一則 Telegram 訊息都需要一次 Zeabur remote exec。remote exec 適合維運與控制面操作，不適合作為高頻 runtime message relay。

> 程式碼參考：Gatekeeper Zeabur 分支轉發到 Orchestrator 見 `packages/gatekeeper/src/routes/webhook.ts:151-163`；Orchestrator exec route 內 `curl http://localhost:8787/telegram-webhook` 見 `packages/orchestrator/src/routes/instances.ts:1576-1627`（curl 至 `OPENCLAW_DEFAULTS.webhookPort` 於 line 1613）。

本次討論確認以下事實：

- 所有 Telegram inbound messages 仍必須先進 Gatekeeper。
- Platform Bot 與 BYOB Bot 都走 `Gatekeeper /wh/:botId`。
- Gatekeeper 保留 webhook secret validation、route resolution、quota/rate limit、deep link binding、cold-start handling。
- `8787` 是 OpenClaw Gateway native Telegram webhook listener，不是 sidecar 監聽。
- `8080` 是 `iclaw-openclaw-proxy(sidecar)`，包含 LLM proxy、admin API、以及 catch-all webhook relay。

> 程式碼參考：port 語意見 `packages/shared/src/config.ts:17-19`（`OPENCLAW_DEFAULTS.gatewayPort=18789`、`webhookPort=8787`）與 `config.ts:42-48`（`SERVICE_PORTS.sidecar=8080`）。
- 目前 backend control plane 與 member OpenClaw runtime 可能位於不同 Zeabur project/environment；實測 Gatekeeper backend environment 解析 runtime service private hostname 會 `ENOTFOUND`，不能依賴跨 environment private networking。

---

## 2. Design Decision

為每個 Zeabur member OpenClaw service 綁定兩個 public domains，分別映射到同一個 service 的不同 port：

```text
iclaw-openclaw-{member-email-prefix}.zeabur.app
  -> port 18789
  -> OpenClaw Gateway main interface
  -> Control UI / WS RPC / HTTP / health/debug

iclaw-openclaw-tgwh-{member-email-prefix}.zeabur.app
  -> port 8787
  -> OpenClaw Gateway native Telegram webhook listener
  -> POST /telegram-webhook
```

Gatekeeper 對 Zeabur provider 的 Telegram forward path 改為：

```text
Telegram API
  -> Gatekeeper /wh/:botId
  -> https://iclaw-openclaw-tgwh-{member}.zeabur.app/telegram-webhook
  -> OpenClaw Gateway :8787 /telegram-webhook
```

現有 Orchestrator `executeCommand -> curl localhost:8787` path 保留為 migration fallback，不再作為正常主路徑。

---

## 3. Non-Goals

本設計不做以下事項：

- 不移除 Gatekeeper。
- 不讓 Telegram 直接打 member OpenClaw service。
- 不把 Telegram routing、quota enforcement 下沉到 member runtime。
- 不依賴 Zeabur 跨 project/environment private networking。
- 不移除 `18789` public domain。
- 不把 `8080` sidecar admin/LLM port 整體公開作為正常 ingress。

---

## 4. Rationale

### 4.1 為什麼保留 Gatekeeper

Gatekeeper 是平台級 Telegram public ingress。它集中處理：

- Telegram webhook secret validation
- Platform Bot / BYOB route resolution
- per-member rate limit
- quota enforcement
- deep link binding
- `/connect_openai` Telegram command interception
- cold-start user hint
- Reply Proxy / Bot token isolation

移除 Gatekeeper 會把平台安全與商業規則分散到每個 member runtime，破壞目前 service boundary。

### 4.2 為什麼不用 Orchestrator exec 作為主路徑

`executeCommand` 每則訊息都要透過 Zeabur API 進入 container 執行 shell/curl。這會增加：

- latency
- Zeabur API dependency
- shell command surface
- Orchestrator load
- failure modes and retries

Telegram runtime delivery 應該是 HTTP request path，不應依賴 remote command execution。

### 4.3 為什麼不用 private networking

Gatekeeper backend service 與 member OpenClaw runtime service 可能位於不同 Zeabur project/environment。實測 backend Gatekeeper environment 無法解析 runtime OpenClaw private hostname：

```text
service-{openclawServiceId} -> ENOTFOUND
oc-member-a.zeabur.internal -> ENOTFOUND
```

因此本設計選擇 public HTTPS domain + webhook secret validation，而不是假設內網互通。

### 4.4 為什麼新增 `tgwh` domain 而不是改掉 `18789`

`18789` 仍承載 OpenClaw Gateway main interface。直接把 existing public domain 改到 `8787` 會影響 Control UI、WS RPC、debug/health 等能力。

雙 domain 方案保留兩個用途：

- `public_endpoint`: member OpenClaw main endpoint, maps to `18789`
- `telegram_webhook_endpoint`: Gatekeeper-only runtime delivery endpoint, maps to `8787`

---

## 5. Target Contracts

### 5.1 Database

`instances` 增加欄位：

```text
telegram_webhook_endpoint text null
```

Semantics:

- `public_endpoint`: public Gateway main endpoint, normally `https://iclaw-openclaw-{member}.zeabur.app`
- `telegram_webhook_endpoint`: public Telegram webhook endpoint base, normally `https://iclaw-openclaw-tgwh-{member}.zeabur.app`

Do not infer `telegram_webhook_endpoint` from `public_endpoint` by string replacement. Store it explicitly.

### 5.2 Shared Types

Update shared instance and route contracts:

```ts
interface InstanceRow {
  public_endpoint: string | null;
  telegram_webhook_endpoint: string | null;
}

interface UserRoute {
  publicEndpoint: string | null;
  telegramWebhookEndpoint: string | null;
}

interface RedisRouteHash {
  publicEndpoint: string;
  telegramWebhookEndpoint: string;
}
```

> 程式碼參考：目前 `UserRoute` 與 `RedisRouteHash` 僅有 `publicEndpoint`、尚無 `telegramWebhookEndpoint` 欄位，見 `packages/shared/src/types.ts:495-525`。本節為未實作的目標契約。

### 5.3 Zeabur Domain Mapping

Orchestrator provisioning must bind two generated domains for Zeabur OpenClaw services:

```text
iclaw-openclaw-{member-email-prefix}.zeabur.app
  -> 18789

iclaw-openclaw-tgwh-{member-email-prefix}.zeabur.app
  -> 8787
```

The exact Zeabur API shape for binding a generated domain to a specific declared port must be verified during implementation. The design assumes the manually tested Zeabur behavior can be represented in provisioning.

### 5.4 Gatekeeper Forwarding

For Zeabur routes:

```text
targetUrl = `${route.telegramWebhookEndpoint}/telegram-webhook`
headers:
  Content-Type: application/json
  X-Telegram-Bot-Api-Secret-Token: route.openclawWebhookSecret
body:
  original Telegram Update JSON
```

If `telegramWebhookEndpoint` is missing, Gatekeeper may fall back to the existing Orchestrator exec relay during migration.

---

## 6. Security Model

The `tgwh` endpoint is public, but it is not a general-purpose public API. It accepts Telegram webhook payloads only through OpenClaw Gateway native Telegram channel validation.

Security requirements:

- Gatekeeper must still verify the inbound Telegram webhook secret before forwarding.
- Gatekeeper must forward `X-Telegram-Bot-Api-Secret-Token: {hooksToken}` to OpenClaw.
- OpenClaw Gateway must reject requests with an invalid webhook secret.
- `telegram_webhook_endpoint` should not be shown in Portal UI as a user-facing URL.
- `tgwh` domain should not expose sidecar admin APIs.
- Orchestrator exec fallback should remain internal and authenticated.

Risk accepted:

- Each member runtime has a public `8787` webhook endpoint.
- The endpoint is protected by high-entropy hooks token and only accepts the Telegram webhook path.

Risk rejected:

- Public exposure of sidecar `8080`.
- Public exposure of `/admin/*`.
- Bypassing Gatekeeper quota/routing by pointing Telegram directly to the member endpoint.

---

## 7. Implementation Plan

1. Add `instances.telegram_webhook_endpoint` migration.
2. Update shared database and route types.
3. Update Zeabur provisioning to declare/bind both `18789` and `8787` generated domains.
4. Store both endpoints in `instances`.
5. Include `telegram_webhook_endpoint` in Gatekeeper route hydration and Redis route cache.
6. Update Gatekeeper Zeabur branch to prefer direct `telegramWebhookEndpoint`.
7. Keep Orchestrator `/instances/:id/telegram-webhook` exec route as fallback.
8. Add tests for:
   - Zeabur provisioning returns both endpoints.
   - Gatekeeper route hydration includes `telegramWebhookEndpoint`.
   - Gatekeeper forwards Zeabur Telegram updates directly when endpoint exists.
   - Gatekeeper falls back to Orchestrator exec relay when endpoint is missing.
9. Update `network-contract.md` after implementation lands.

---

## 8. Rollout Plan

Phase 1: New instances

- New Zeabur OpenClaw services receive both domains.
- Gatekeeper direct webhook delivery is enabled only when `telegram_webhook_endpoint` exists.

Phase 2: Existing instances

- Backfill `telegram_webhook_endpoint` by binding a `tgwh` domain to existing services.
- Update Redis route cache or let it refresh from Supabase fallback.

Phase 3: Fallback retirement

- Monitor direct delivery success rate.
- Keep exec fallback until all active Zeabur instances have `telegram_webhook_endpoint`.
- Remove exec fallback only after production telemetry confirms no active dependency.

---

## 9. Verification

Manual runtime verification for one instance:

```sh
curl -i https://iclaw-openclaw-tgwh-{member}.zeabur.app/telegram-webhook \
  -H 'Content-Type: application/json' \
  -H 'X-Telegram-Bot-Api-Secret-Token: {hooksToken}' \
  -d '{"update_id":1}'
```

Expected:

- Request reaches OpenClaw Gateway `:8787`.
- Invalid/missing secret is rejected.
- Valid Telegram webhook payload reaches grammY native Telegram channel.
- Telegram commands such as `/status` are handled as native Telegram commands.
- Typing indicators and media handling remain functional.

Gatekeeper verification:

```text
Telegram -> Gatekeeper /wh/:botId
Gatekeeper logs direct forward to telegramWebhookEndpoint
No Orchestrator executeCommand for normal Telegram messages
```

---

## 10. Open Questions

- What exact Zeabur GraphQL mutation parameters bind a generated domain to a specific port on a multi-port service?
- Does Zeabur health checking require one primary port, and can `8787` be exposed without changing the service health behavior?
- Should `telegram_webhook_endpoint` be nullable forever as fallback support, or required for all Zeabur instances after migration?
- Should `tgwh` domains be randomized more strongly than member email prefix to reduce endpoint discoverability?

---

## 11. Decision Summary

Accepted:

- Keep Gatekeeper as the only Telegram platform ingress.
- Add a second Zeabur generated domain per member OpenClaw service for Telegram webhook delivery.
- Map the existing member domain to `18789`.
- Map the new `tgwh` domain to `8787`.
- Gatekeeper forwards Zeabur Telegram updates directly to `telegram_webhook_endpoint`.
- Keep Orchestrator exec relay as migration fallback.

Rejected:

- Removing Gatekeeper.
- Replacing `18789` with `8787`.
- Depending on cross-project Zeabur private DNS.
- Publicly exposing sidecar `8080`.
- Continuing remote exec as the long-term normal Telegram message path.
