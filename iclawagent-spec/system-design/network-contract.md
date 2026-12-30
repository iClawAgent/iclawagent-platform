# iClawAgent 網路介面契約（Network Contract）

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. See [`../README.md`](../README.md).

> Review timestamp: 2026-06-23
> Review result: Active contract, verified accurate as of 2026-06-23. Zeabur path confirmed in code: Gatekeeper -> Orchestrator POST /instances/:id/telegram-webhook -> provisioner.exec curl -> http://localhost:8787/telegram-webhook (webhook.ts / instances.ts). All ports (sidecar 8080, gateway 18789, webhook 8787, orchestrator 8081, gatekeeper 8082, portal-api 8080, backoffice-api 8083) match shared/src/config.ts. fly_* dual-provider branching is current compatibility residue. Not yet documented: TELEGRAM_API_BASE test seam, the /reply/:botId/:method reply-proxy contract, and the Bearer ORCHESTRATOR_INTERNAL_TOKEN header on the §6.2 relay.
> Primary code references: packages/gatekeeper/src/routes/webhook.ts:151; packages/orchestrator/src/routes/instances.ts:1576; packages/iclaw-openclaw-proxy/src/index.ts:54; packages/iclaw-openclaw-proxy/src/routes/admin.ts:176; packages/shared/src/config.ts:42; packages/gatekeeper/src/routes/reply-proxy.ts:32


> 文件日期：2026-02-28（2026-04-19 更新：依目前平台方向調整為 Zeabur 主線；保留的 `fly_*` 命名視為歷史殘留）
> 狀態：Phase 0 阻塞條件
> 關聯：[系統設計可行性](./archive/iClawAgent-system-design-feasibility.md)、[C4 架構](./iClawAgent-c4-architecture.md)、[審查報告](../review/iClawAgent-review-report.md) §3.3 / §7

---

## 1. 文件目的

統一定義 iClawAgent 各服務元件之間的網路介面：端口、協議、健康檢查路徑、TLS 終止點與內外網邊界，消除文件集中 `18789`/`8787` 不一致描述，作為所有開發、佈建與維運工作的單一真實來源。

---

## 2. 服務元件清單

| 元件 | 部署位置 | 角色 |
|------|---------|------|
| **Portal Website** | Cloudflare Pages（`www.iclawagent.com`） | 會員自助管理前端 |
| **Backoffice Website** | Cloudflare Pages（`bo.iclawagent.com`） | 管理員後台前端 |
| **Portal API** | Zeabur | 會員端業務邏輯 API |
| **Backoffice API** | Zeabur | 管理端業務邏輯 API |
| **Orchestrator** | Zeabur | 實例生命週期編排 |
| **Gatekeeper** | Zeabur | Telegram Webhook 閘道 |
| **OpenClaw Instance** | Zeabur Dedicated Server / Service (Per-User) | AI Agent 引擎 |
| **Supabase** | Supabase Cloud | PostgreSQL 資料庫 |
| **Upstash Redis** | Upstash Cloud | 配額即時查詢 |

---

## 3. 端口分配表

### 3.1 OpenClaw Instance 端口

OpenClaw Machine 包含兩個進程（OpenClaw Gateway + Inference Proxy `iclaw-openclaw-proxy(sidecar)`），共同監聽以下端口：

| 端口 | 進程 | 協議 | 綁定 | 用途 | 使用者 |
|:----:|------|------|------|------|--------|
| **18789** | Gateway | WebSocket / HTTP | `0.0.0.0`（IPv4 only） | Gateway 主介面：WebSocket RPC + Control UI + Hooks API | `iclaw-openclaw-proxy(sidecar)`（localhost relay / admin tools） |
| **8787** | Gateway Telegram webhook listener | HTTP | `0.0.0.0`（IPv4 only） | OpenClaw native Telegram webhook 接收端，當前由 `POST /telegram-webhook` 使用 | `iclaw-openclaw-proxy(sidecar)` 或 Orchestrator exec relay |
| **8080** | `iclaw-openclaw-proxy(sidecar)` | HTTP | `::` (IPv6 dual-stack) | LLM Proxy + Admin API + Telegram webhook relay | OpenClaw（LLM 呼叫）、Orchestrator（admin relay）、Gatekeeper（runtime ingress） |

> **重要 — 內部網路與 IPv6 限制**：目前程式仍保留 IPv6/internal-network 相容考量，但 OpenClaw Gateway 的部分監聽仍綁定 IPv4，因此 **Orchestrator 不能假設可直接連接 Gateway 管理介面**。`iclaw-openclaw-proxy(sidecar)` 綁定 IPv6 dual-stack（`::` 同時接受 IPv4 與 IPv6），作為 IPv6→IPv4 bridge 提供 `POST /admin/config-patch` relay endpoint。
>
> **釐清**：`18789` 是 OpenClaw Gateway 主進程的端口，處理 WebSocket RPC、HTTP Hooks（`/hooks/*`）、Control UI（`/control/*`）。`8787` 是當前程式碼仍在使用的 Telegram 專用 webhook 接收端口（`/telegram-webhook`）。`8080` 是 `iclaw-openclaw-proxy(sidecar)` 進程的端口，同時提供 LLM proxy、admin API、以及 Telegram webhook relay。

### 3.2 平台對外映射

公開入口由平台 service 對外暴露，TLS 在平台入口層終止：

```
外部 HTTPS :443 ──TLS 終止──▶ Platform Ingress ──▶ Service / Instance Port
```

`8787` **不對外暴露**，僅透過 runtime 內部 relay 可達。

### 3.3 各服務端口

| 服務 | 對外端口 | 內部端口 | 協議 | TLS |
|------|:-------:|:-------:|------|:---:|
| Portal Website | 443 | — | HTTPS | Cloudflare 終止 |
| Backoffice Website | 443 | — | HTTPS | Cloudflare 終止 |
| Portal API | 443 | 8080 | HTTPS | Platform ingress 終止 |
| Backoffice API | 443 | 8083 | HTTPS | Platform ingress 終止 |
| Orchestrator | — (內部) | 8081 | HTTP | 內網 / service-to-service |
| Gatekeeper | 443 | 8082 | HTTPS | Platform ingress 終止 |
| OpenClaw Gateway | 視部署而定 | 18789 | WSS/HTTPS | 依部署環境 |
| OpenClaw Webhook | — (內部) | 8787 | HTTP | 內部 relay |

---

## 4. 網路邊界與路由

### 4.1 網路拓撲

```mermaid
flowchart TB
    subgraph publicNet ["公網（Internet）"]
        TgAPI["Telegram API Server"]
        MemberBrowser["會員瀏覽器"]
        AdminBrowser["管理員瀏覽器"]
        LLM["LLM Providers"]
        GoogleAPI["Google APIs"]
    end

    subgraph cfPages ["Cloudflare Pages"]
        PortalPages["www.iclawagent.com"]
        BOPages["bo.iclawagent.com"]
    end

    subgraph platformIngress ["Platform Ingress（TLS 終止）"]
        GKProxy["gk.iclawagent.com :443"]
        PortalProxy["api.iclawagent.com :443"]
        BOProxy["bo-api.iclawagent.com :443"]
    end

    subgraph platformNet ["Platform Internal Network"]
        GK["Gatekeeper :8082"]
        API["Portal API :8080"]
        BOAPI["Backoffice API :8083"]
        Orch["Orchestrator :8081"]
        OC1["Member-A OpenClaw\n:18789 (GW) + :8787 (WH)"]
        OC2["Member-B OpenClaw\n:18789 (GW) + :8787 (WH)"]
    end

    subgraph external ["外部 SaaS"]
        Supa["Supabase"]
        Redis["Upstash Redis"]
    end

    MemberBrowser -->|"HTTPS"| PortalPages
    AdminBrowser -->|"HTTPS"| BOPages
    PortalPages -->|"HTTPS"| PortalProxy
    BOPages -->|"HTTPS"| BOProxy
    TgAPI -->|"POST /wh/{botId}"| GKProxy
    GKProxy --> GK
    PortalProxy --> API
    BOProxy --> BOAPI
    API -->|"HTTP :8081"| Orch
    BOAPI -->|"HTTP :8081"| Orch
    GK -->|"HTTP :8081 /instances/:id/telegram-webhook"| Orch
    Orch -->|"exec relay to localhost:8787 /telegram-webhook"| OC1
    Orch -->|"exec relay to localhost:8787 /telegram-webhook"| OC2
    Orch -->|"HTTP :8080 via internal relay\n(sidecar admin relay)"| OC1
    Orch -->|"HTTP :8080 via internal relay\n(sidecar admin relay)"| OC2
    OC1 -->|"HTTPS"| TgAPI
    OC1 -->|"HTTPS"| LLM
    OC1 -->|"HTTPS"| GoogleAPI
    API -->|"HTTPS"| Supa
    BOAPI -->|"HTTPS"| Supa
    GK -->|"Redis Protocol"| Redis
```

### 4.2 內網定址與 Relay

目前 Zeabur 路徑以下列 relay 為主：

`Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook`

| 來源 | 目標 | 位址範例 | 端口 | 協議 |
|------|------|---------|:----:|------|
| Gatekeeper → Orchestrator webhook relay | Orchestrator service | 8081 | HTTP（service-to-service） |
| Orchestrator → OpenClaw webhook listener | localhost in target runtime | 8787 | exec / internal relay |
| Orchestrator → `iclaw-openclaw-proxy(sidecar)` admin | target runtime internal API | 8080 | HTTP |
| Portal API → Orchestrator | Orchestrator service | 8081 | HTTP |
| Backoffice API → Orchestrator | Orchestrator service | 8081 | HTTP |

> **架構決策**：所有 config 操作仍改由 `iclaw-openclaw-proxy(sidecar):8080` 的 `POST /admin/config-patch` 代理。程式中殘留的 `fly_*` naming 應視為歷史命名，不代表當前平台。

> **NOTE (Phase 4 GOG token-exchange path)**: GOG OAuth setup uses a two-hop relay. The
> orchestrator relays the setup payload to the sidecar via `provisioner.exec curl localhost:8080`
> (in-container, no external network). The sidecar then makes an **outbound HTTPS call** to the
> portal-api public base (`TOKEN_CALLBACK_BASE_URL`) to exchange the one-time setup token for the
> OAuth client credentials. This outbound call originates from the OpenClaw container — it is outside
> the 6PN/IPv6 concern (INC-2026-03-22 class) because it is a standard HTTPS egress to a public URL,
> not an in-platform IPv6 internal address. `TOKEN_CALLBACK_BASE_URL` must be set identically in
> orchestrator, portal-api, and sidecar; startup validation in each service enforces presence.

### 4.3 TLS 邊界規則

| 通訊路徑 | TLS | 說明 |
|----------|:---:|------|
| 公網 → Platform ingress | TLS 1.3 | 平台入口層終止 TLS |
| Platform ingress → 內部服務 | 明文或平台內網 | 依平台內部網路而定 |
| 內部服務間 | 平台內網 | service-to-service 傳輸 |
| 內部服務 → 外部 SaaS | TLS 1.2+ | 出站至 Supabase/Redis 等均走 TLS |
| OpenClaw → LLM/Google | TLS 1.2+ | 出站 HTTPS |

---

## 5. 健康檢查端點

### 5.1 OpenClaw Instance

| 檢查方式 | 路徑/方法 | 端口 | 用途 | 檢查者 |
|---------|----------|:----:|------|--------|
| Platform HTTP Check | `GET /health` | 18789 | 平台健康檢查與自動復原依部署環境設定 | Runtime Platform |
| WebSocket RPC | `health` method | 18789 | 深度健康檢查（Agent 可用性） | Orchestrator Health Monitor |
| Telegram Webhook 可達性 | `POST /telegram-webhook` | 8787 | 驗證 OpenClaw native Telegram webhook listener 正常 | Orchestrator / 手動驗證 |

**平台健康檢查範例**：

```json
{
  "checks": [
    {
      "type": "http",
      "port": 18789,
      "path": "/health",
      "interval": "30s",
      "timeout": "5s",
      "grace_period": "15s"
    }
  ]
}
```

### 5.2 Gatekeeper

| 檢查方式 | 路徑 | 端口 | 回應 |
|---------|------|:----:|------|
| HTTP Liveness | `GET /healthz` | 8082 | `200 OK` |
| HTTP Readiness | `GET /readyz` | 8082 | `200 OK`（含 Redis 連線確認） |

### 5.3 Portal API

| 檢查方式 | 路徑 | 端口 | 回應 |
|---------|------|:----:|------|
| HTTP Liveness | `GET /healthz` | 8080 | `200 OK` |
| HTTP Readiness | `GET /readyz` | 8080 | `200 OK`（含 Supabase 連線確認） |

### 5.4 Backoffice API

| 檢查方式 | 路徑 | 端口 | 回應 |
|---------|------|:----:|------|
| HTTP Liveness | `GET /healthz` | 8083 | `200 OK` |
| HTTP Readiness | `GET /readyz` | 8083 | `200 OK`（含 Supabase 連線確認） |

### 5.5 Orchestrator

| 檢查方式 | 路徑 | 端口 | 回應 |
|---------|------|:----:|------|
| HTTP Liveness | `GET /healthz` | 8081 | `200 OK` |
| HTTP Readiness | `GET /readyz` | 8081 | `200 OK`（含 Supabase + Redis 連線確認） |

---

## 6. Webhook 路由契約

### 6.1 Telegram → Gatekeeper

```
POST https://gk.iclawagent.com/wh/{botId}
Content-Type: application/json
X-Telegram-Bot-Api-Secret-Token: {webhookSecret}

Body: Telegram Update JSON
```

- `{botId}` 為 Bot 的 Telegram username（平台共用 Bot 或 BYOB Bot）。
- Gatekeeper 從 URL path 解析 `botId`，查路由表取得 `memberId` 與 OpenClaw endpoint。

### 6.2 Gatekeeper → Orchestrator → OpenClaw Telegram Webhook（Zeabur 現行路徑）

```
POST http://orchestrator.internal/instances/{id}/telegram-webhook
Content-Type: application/json
X-Telegram-Bot-Api-Secret-Token: {hooksToken}
Authorization: Bearer {ORCHESTRATOR_INTERNAL_TOKEN}

Body: 原封不動轉發 Telegram Update JSON
```

> Gatekeeper 在此 relay 上額外帶 `Authorization: Bearer ORCHESTRATOR_INTERNAL_TOKEN`（內部服務驗證），程式參考 `packages/gatekeeper/src/routes/webhook.ts:151`、`packages/orchestrator/src/routes/instances.ts:1576`。

Orchestrator 收到後，透過 exec / 內部 relay 轉發到 OpenClaw native Telegram webhook listener：

```
POST http://127.0.0.1:8787/telegram-webhook
Content-Type: application/json
X-Telegram-Bot-Api-Secret-Token: {hooksToken}

Body: 原封不動轉發 Telegram Update JSON
```

OpenClaw 處理消息後透過 Telegram Bot API 或 Gatekeeper reply proxy 直接回覆用戶。

Gatekeeper reply proxy 為內部專用（internal-only）路由 `POST /reply/:botId/:method`：OpenClaw Machine 以 `Authorization: Bearer {hooks_token}` 帶標準 Telegram API payload（`chat_id`、`text` 等），Gatekeeper 驗證後以白名單方法（`REPLY_PROXY_ALLOWED_METHODS`）轉發至 Telegram Bot API。程式參考 `packages/gatekeeper/src/routes/reply-proxy.ts:32`。

### 6.3 Gatekeeper -> OpenClaw (legacy / future hooks proxy, not current)

```
POST http://{machineId}.vm.iclaw-openclaw.internal:8080/hooks/telegram
Content-Type: application/json
Authorization: Bearer {hooksToken}

Body: { "message": "...", "sessionKey": "hook:tg-user-{fromId}", ... }
```

> Review note: the current implementation does not use `/hooks/telegram` for Telegram delivery. Zeabur uses the Orchestrator exec relay in section 6.2; Fly compatibility code forwards `/telegram-webhook` to sidecar/Gateway.

---

## 7. Config 同步與 WS RPC 契約

> **NOTE (Phase 4 GOG secret sync)**: GOG OAuth setup secrets (OAuth client JSON, keyring
> password) flow via the GOG token-exchange relay, NOT via config-patch. The orchestrator stores the
> setup payload in Redis under a one-time token (`REDIS_KEYS.gogSetupToken`); the sidecar fetches it
> over HTTPS from `TOKEN_CALLBACK_BASE_URL` (Portal API public base) and writes credentials directly
> to its local filesystem. No Google credentials ever touch the OpenClaw config or the config-patch
> relay. This is consistent with the "keep real credentials inside the sidecar" invariant (§2.2).

### 7.1 Orchestrator → Sidecar Config Relay（正式路徑）

Orchestrator 透過 `iclaw-openclaw-proxy(sidecar)` HTTP API 代理 config 操作：

```
POST http://{machineId}.vm.iclaw-openclaw.internal:8080/admin/config-patch
Content-Type: application/json
X-Admin-Token: {sidecarAdminToken}

Body: { "raw": "{models: {...}, channels: {...}}" }
```

Sidecar 收到請求後，在同一 Machine 上執行：

```
1. openclaw gateway call config.get --url ws://127.0.0.1:18789 --token $OPENCLAW_GATEWAY_TOKEN --json
   → 取得 baseHash
2. openclaw gateway call config.patch --params '{"raw":"...","baseHash":"..."}' --url ws://127.0.0.1:18789 --token $OPENCLAW_GATEWAY_TOKEN --json
   → 套用 config，觸發 gateway SIGUSR1 restart
```

### 7.2 OpenClaw Gateway WS RPC v3 協議（Sidecar 內部使用）

```
WS ws://127.0.0.1:18789（僅 localhost）

握手：
← { type: "event", event: "connect.challenge", payload: { nonce, ts } }
→ { type: "req", id: "uuid", method: "connect", params: {
     minProtocol: 3, maxProtocol: 3,
     client: { id: "gateway-client", version: "1.0.0", platform: "linux", mode: "backend" },
     auth: { token: "{gatewayToken}" },
     scopes: ["operator.admin"]
   }}
← { type: "res", id: "uuid", ok: true, payload: { type: "hello-ok", ... } }

操作：
→ { type: "req", id: "uuid", method: "config.patch", params: { raw: "...", baseHash: "..." } }
← { type: "res", id: "uuid", ok: true, payload: { ... } }
```

> **注意**：直接 WS RPC 連線需要 device-identity 認證才能取得 `operator.admin` scope。Token-only 認證僅能取得基本存取權限，不足以執行 config.patch。目前 Sidecar 實作改用 `openclaw gateway call` CLI（自動處理 device-identity + baseHash），避免手動實作 WS RPC 協議。

### 7.3 連線管理規則

| 規則 | 說明 |
|------|------|
| 傳輸路徑 | Orchestrator → `iclaw-openclaw-proxy(sidecar)`:8080 → localhost CLI → Gateway:18789（WS RPC） |
| 超時 | Sidecar → CLI subprocess 35 秒超時；Orchestrator → Sidecar 60 秒超時 |
| 重試 | Orchestrator 端重試 3 次，間隔 5s / 10s / 15s（配合 gateway 啟動時間） |
| 認證 | Sidecar 使用 `X-Admin-Token`；CLI 使用 `OPENCLAW_GATEWAY_TOKEN` + device-identity |
| baseHash | CLI 自動先 `config.get` 取得 hash，再 `config.patch`（樂觀並發控制） |

---

## 8. DNS 與域名

| 域名 | 指向 | 用途 |
|------|------|------|
| `www.iclawagent.com` / `iclawagent.com` | Cloudflare Pages | Portal Website 前端（會員端） |
| `bo.iclawagent.com` | Cloudflare Pages | Backoffice Website 前端（管理端） |
| `api.iclawagent.com` | Zeabur（Portal API） | Portal API（會員端業務邏輯） |
| `bo-api.iclawagent.com` | Zeabur（Backoffice API） | Backoffice API（管理端業務邏輯） |
| `gk.iclawagent.com` | Zeabur（Gatekeeper） | Telegram Webhook 入口 |

> Zeabur OpenClaw instances currently receive a public Gateway endpoint for `18789`; Telegram delivery still goes through Gatekeeper and the current Orchestrator exec relay. Legacy `fly_*` names in code remain historical residue.

---

## 9. 速率限制

| 層級 | 限制 | 實施點 |
|------|------|--------|
| Telegram Webhook 入站 | 由 Telegram 控制（~30 updates/sec globally per bot） | Telegram API |
| Gatekeeper Per-Member | 10 req/min（可配置） | Gatekeeper Rate Limiter |
| Gatekeeper Global | 1000 req/min（可配置） | Gatekeeper Rate Limiter |
| Portal API Per-Member | 60 req/min | Portal API Middleware |
| Backoffice API Per-User | 120 req/min | Backoffice API Middleware |
| Orchestrator（內部） | 無硬限制，依賴 provider API / runtime relay 限制 | — |
| Runtime Provider API | 依實際平台文件與配額為準 | Zeabur / provider-specific |

> **測試環境 seam**：Telegram Bot API base 預設為 `https://api.telegram.org`，可由 `TELEGRAM_API_BASE` 覆寫以指向 hermetic 測試假伺服器；覆寫值會做 URL/scheme 驗證（僅允許 `http:`/`https:`），避免 token 外洩。程式參考 `packages/shared/src/config.ts:320`（`telegramApiBase()`）。

---

## 10. 異常場景與降級行為

| 場景 | 預期行為 |
|------|---------|
| Sidecar :8080 返回 503（Gateway 未就緒） | Gatekeeper 發送「⏳ 啟動中」提示 → wakeAndRetry |
| Machine stopped / crashed | 依平台自動喚醒或重建策略處理；Gatekeeper 發送「啟動中」提示；Telegram 重試 Update |
| OpenClaw :18789 不可達（Gateway restart 中） | Sidecar relay CLI 呼叫失敗，Orchestrator 等待重試（最多 3 次，間隔遞增） |
| Sidecar :8080 不可達（Sidecar 進程未啟動） | Orchestrator config.patch 請求失敗，重試邏輯同上 |
| Gatekeeper 不可達 | Telegram 自動重試（最多 24 小時）；告警觸發人工介入 |
| Redis 不可達 | Gatekeeper 放行有限數量請求（5 次/會員），不做配額扣減 |
| Supabase 不可達 | Portal API / Backoffice API 返回 503；Gatekeeper 使用 Redis 快取路由繼續服務 |
