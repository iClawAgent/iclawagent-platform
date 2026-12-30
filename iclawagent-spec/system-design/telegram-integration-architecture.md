# iClawAgent Telegram 整合架構文件（最新實作）

> Review timestamp: 2026-06-23
> Review result: Core security/routing model verified accurate against current code (webhook-secret, webhook-guard, deep-link, routing, reply-proxy, byob-token API, telegram-bind). Minor drift: on Zeabur (current platform) delivery is Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec curl -> localhost:8787/telegram-webhook; the Sidecar 6PN catch-all relay is now the Fly.io fallback only. The sidecar /hooks/telegram deprecated route no longer exists, and provision.ts now sets dmPolicy:'allowlist'+conditional allowFrom+webhookUrl (contradicts §11.1). TELEGRAM_API_BASE hermetic-test seam added in shared config.
> Primary code references: packages/gatekeeper/src/routes/webhook.ts:151; packages/orchestrator/src/routes/instances.ts:1576; packages/orchestrator/src/services/provision.ts:472; packages/iclaw-openclaw-proxy/src/index.ts:54; packages/shared/src/config.ts:320


> 文件日期：2026-03-25
> 狀態：已實作並部署，反映當前線上程式碼
> 基於：
> - 舊文件 整合架構缺陷分析 (not included in this public snapshot)（已封存）
> - 舊文件 修復方案 v2 (not included in this public snapshot)（已封存）
> - 舊文件 Codebase 驗證報告 (not included in this public snapshot)（已封存）
> 關聯：
> - [網路介面契約](./network-contract.md)
> - [端到端流程規範](./archive/iClawAgent-e2e-flow-specification.md)
> - [Telegram 帳號綁定與 BYOB 設計](./telegram-binding-and-plan-migration.md)
> - [Telegram 時序圖](./archive/telegram-integration-sequence-diagrams.md)

---

## 目錄

1. [概述](#1-概述)
2. [架構總覽：透明轉發](#2-架構總覽透明轉發)
3. [元件清單與端口分配](#3-元件清單與端口分配)
4. [訊息流程：Platform Bot](#4-訊息流程platform-bot)
5. [訊息流程：BYOB Bot](#5-訊息流程byob-bot)
6. [Deep Link 綁定流程](#6-deep-link-綁定流程)
7. [BYOB Bot 設定流程](#7-byob-bot-設定流程)
8. [Webhook Secret 驗證機制](#8-webhook-secret-驗證機制)
9. [Webhook Guard 自癒機制](#9-webhook-guard-自癒機制)
10. [BYOB Token 快取韌性](#10-byob-token-快取韌性)
11. [Gateway Config Patch 佈建](#11-gateway-config-patch-佈建)
12. [Platform Bot vs BYOB 比較表](#12-platform-bot-vs-byob-比較表)
13. [各服務修改清單](#13-各服務修改清單)
14. [已知限制與未來規劃](#14-已知限制與未來規劃)

---

## 1. 概述

### 1.1 文件目的

本文件記錄 iClawAgent Telegram 整合的**當前已部署實作**。此架構採用「透明轉發」策略，所有 Telegram 訊息處理邏輯由 OpenClaw Gateway 的原生 grammY Telegram channel 負責，Gatekeeper 與 Sidecar 作為通道無關（channel-agnostic）的 proxy 層。

### 1.2 架構變遷摘要

| 階段 | 架構 | 狀態 |
|------|------|:----:|
| 初始設計 | GK → Sidecar hooks.ts 解析 → Gateway hooks/agent | 已棄用 |
| v2 透明轉發 | GK → Sidecar catch-all proxy → Gateway :8787 grammY | Fly.io fallback |
| Zeabur exec relay | GK → Orchestrator `/instances/:id/telegram-webhook` → `provisioner.exec` curl → localhost:8787 | **當前線上（Zeabur 平台方向）** |

初始架構的 hooks API 路徑因 Sidecar 只讀 `message.text`（丟棄所有媒體）且 Gateway Telegram channel 未啟用（回覆不通），導致所有 Telegram 功能不可用。v2 架構利用 Sidecar 既有的 catch-all proxy 將原始 Telegram Update 直送 Gateway:8787，由 grammY 原生處理所有訊息類型。

> 平台差異：在當前 Zeabur 平台方向上，Zeabur 只對外暴露單一端口，Gatekeeper 無法直接打到 webhook 端口，因此投遞路徑為 `Gatekeeper → Orchestrator POST /instances/:id/telegram-webhook（Bearer ORCHESTRATOR_INTERNAL_TOKEN）→ provisioner.exec curl → localhost:8787/telegram-webhook`。`webhook.ts` 依 `route.provider` 分支：`zeabur` 走 Orchestrator exec relay，其餘走 Fly.io fallback（直接 GK → Sidecar 6PN catch-all → Gateway:8787，即下文 §2 主路徑）。
> 程式碼參考：`packages/gatekeeper/src/routes/webhook.ts:151`、`packages/orchestrator/src/routes/instances.ts:1576`。

### 1.3 兩種 Bot 情境

| 情境 | 說明 |
|------|------|
| **Platform Bot** | 平台維護的共用 Bot（`@example_shared_bot`），所有使用者預設使用。透過 `telegramUserId` 路由到各自的 OpenClaw Instance。 |
| **BYOB（Bring Your Own Bot）** | 使用者自行在 BotFather 建立的 Bot。一個 Bot 對應一個使用者，透過 `botUsername` 路由。 |

---

## 2. 架構總覽：透明轉發

### 2.1 訊息主路徑

```
Ingress (Fly.io fallback): Telegram API → HTTPS :443 → Gatekeeper :8082 → HTTP 6PN → Sidecar :8080 catch-all → localhost → Gateway :8787 (grammY)
Ingress (Zeabur，當前線上):  Telegram API → HTTPS :443 → Gatekeeper :8082 → Orchestrator POST /instances/:id/telegram-webhook → provisioner.exec curl → localhost :8787/telegram-webhook (grammY)
Egress:  Gateway → Telegram API（grammY 直接呼叫 sendMessage/sendPhoto/...）
```

> 注意：下文 §2.2/§2.3 拓撲與 §4/§5 時序圖描繪的是 Fly.io fallback 的 6PN 直送路徑。Zeabur 平台方向上，GK 不直接打 Sidecar，而是把 Update 交給 Orchestrator 由 `provisioner.exec` 在容器內以 curl 投遞到 localhost:8787（見 §1.2 平台差異說明）。
> 程式碼參考：`packages/gatekeeper/src/routes/webhook.ts:151`、`packages/orchestrator/src/routes/instances.ts:1576`。

### 2.2 各層職責

```
┌─────────────────────────────────────────────────────────────────────┐
│                  Gatekeeper（通道無關 Proxy）:8082                     │
│                                                                     │
│  ✅ 公網 HTTPS 入口 → 接收 Telegram webhook                          │
│  ✅ Webhook 簽名驗證 → platform: env secret / BYOB: Redis route hash │
│  ✅ 多租戶路由 → Redis → Supabase fallback                           │
│  ✅ 配額 / 限速 → per-member                                         │
│  ✅ Deep Link 攔截 → /start {token} 觸發綁定                         │
│  ✅ /connect_openai 攔截 → Codex OAuth device flow                   │
│  ✅ 冷啟動緩衝 → Machine 停止時回覆等待訊息                             │
│  ✅ 透明轉發 → 原始 Telegram Update JSON 原封不動送出                  │
│  ✅ Reply Proxy → /reply/:botId/:method 代理 Telegram Bot API        │
│                                                                     │
│  ❌ 不解析 caption/photo/voice/video/document                        │
│  ❌ 不做 Telegram Update → hooks/agent 格式轉換                       │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│               Sidecar（通道無關 IPv6→IPv4 橋接）:8080                  │
│                                                                     │
│  ✅ catch-all proxy → app.all('*') 轉發到 127.0.0.1:8787{path}      │
│  ✅ LLM Proxy → /v1/* Gateway LLM 呼叫代理                           │
│  ✅ Admin API → /admin/* config.patch CLI 中繼                        │
│  （無 Telegram 專屬路由：純 catch-all proxy，已無 /hooks/telegram）   │
│                                                                     │
│  ❌ 不解析任何 channel 的訊息結構                                      │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                  Gateway（所有通道處理邏輯）                            │
│                                                                     │
│  ✅ :8787 Telegram webhook 監聽器（grammY 原生）                      │
│  ✅ 使用 webhookSecret 驗證 X-Telegram-Bot-Api-Secret-Token header  │
│  ✅ grammY 原生解析所有訊息類型（文字、圖片、語音、影片、文件…）          │
│  ✅ 媒體處理: getFile → 下載 → Vision/STT → Agent                    │
│  ✅ 回覆: grammY 直接 sendMessage/sendPhoto/sendDocument              │
│  ✅ :18789 WS RPC / Hooks API / Control UI                           │
└─────────────────────────────────────────────────────────────────────┘
```

### 2.3 網路拓撲

```mermaid
flowchart TB
    subgraph internet ["公網"]
        TgAPI["Telegram API Server"]
        UserTg["使用者 Telegram App"]
    end

    subgraph flyProxy ["Fly Proxy（TLS 終止）"]
        GKProxy["gatekeeper.example.com :443"]
    end

    subgraph fly6PN ["Fly 6PN WireGuard 內網（IPv6）"]
        GK["Gatekeeper :8082"]
        PortalAPI["Portal API :8080"]
        Orch["Orchestrator :8081"]

        subgraph ocMachine ["OpenClaw Machine（Per-User）"]
            SC["Sidecar :8080\n（IPv6 dual-stack）"]
            GW87["Gateway :8787\n（Telegram webhook, IPv4）"]
            GW["Gateway :18789\n（WS RPC, IPv4）"]
        end
    end

    subgraph saas ["外部 SaaS"]
        Supa["Supabase"]
        Redis["Upstash Redis"]
    end

    UserTg -->|訊息| TgAPI
    TgAPI -->|"POST /wh/{botId}"| GKProxy
    GKProxy --> GK
    GK -->|"6PN :8080\n/telegram-webhook"| SC
    SC -->|"localhost :8787\n/telegram-webhook"| GW87
    GW87 -->|"grammY 處理後\nsendMessage"| TgAPI
    TgAPI -->|推送回覆| UserTg

    GK ---|Redis Protocol| Redis
    GK ---|HTTPS| Supa
    Orch -->|"6PN :8080\n/admin/*"| SC
    PortalAPI -->|":8081"| Orch
```

> Code refs：Gatekeeper ingress / 投遞分支 `packages/gatekeeper/src/routes/webhook.ts:151`；Zeabur exec relay `packages/orchestrator/src/routes/instances.ts:1576`；Sidecar 純 catch-all proxy `packages/iclaw-openclaw-proxy/src/index.ts:54`（`app.all('*')` → `http://127.0.0.1:8787{path}`，無 `/hooks/telegram`）。

---

## 3. 元件清單與端口分配

### 3.1 服務清單

| 元件 | Fly App | 內部端口 | 外部端口 | 角色 |
|------|---------|:-------:|:-------:|------|
| Portal Website | Cloudflare Pages | — | 443 | 會員自助管理前端 |
| Portal API | iclaw-portal-api | 8080 | 443 | 會員業務邏輯（BYOB setup、Deep Link） |
| Orchestrator | iclaw-orchestrator | 8081 | — | Instance 生命週期 + BYOB token API |
| Gatekeeper | iclaw-gatekeeper | 8082 | 443 | Webhook 閘道 + Reply Proxy |
| Sidecar | iclaw-openclaw (per-user) | 8080 | — | IPv6→IPv4 proxy + LLM proxy + Admin |
| Gateway | iclaw-openclaw (per-user) | 8787 / 18789 | — | AI Agent 引擎 |

### 3.2 OpenClaw Machine 內部端口

| 端口 | 進程 | 綁定 | IPv6 可達 | 用途 |
|:----:|------|------|:--------:|------|
| 8080 | Sidecar | `::` (dual-stack) | ✅ | catch-all proxy、LLM proxy、Admin API |
| 8787 | Gateway | `127.0.0.1` (IPv4) | ❌（經 Sidecar 橋接） | Telegram webhook 監聽器（grammY） |
| 18789 | Gateway | `0.0.0.0` (IPv4) | ❌ | WS RPC、Hooks API、Control UI |

---

## 4. 訊息流程：Platform Bot

### 4.1 文字訊息端到端

```mermaid
sequenceDiagram
    participant User as 使用者 Telegram
    participant TgAPI as Telegram API
    participant GK as Gatekeeper :8082
    participant Redis as Upstash Redis
    participant SC as Sidecar :8080
    participant GW as Gateway :8787
    participant LLM as LLM Provider

    User->>TgAPI: 發送「幫我查天氣」
    TgAPI->>GK: POST /wh/example_shared_bot<br/>X-Telegram-Bot-Api-Secret-Token: {webhookSecret}

    GK->>GK: verifyWebhookSecret（env 全局 secret）→ ok
    GK->>GK: extractUserId → from.id
    GK->>Redis: resolveRoute → HGETALL route:platform:{from.id}
    Redis-->>GK: { openclawEndpoint, openclawWebhookSecret, plan }
    GK->>GK: memberRateLimit + checkAndIncrementQuota

    GK->>SC: POST http://{machine}:8080/telegram-webhook<br/>X-Telegram-Bot-Api-Secret-Token: {hooksToken}<br/>Body: 原始 Telegram Update JSON

    Note over SC: catch-all proxy 透傳<br/>（不解析 body）

    SC->>GW: POST http://127.0.0.1:8787/telegram-webhook<br/>原始 headers + body

    GW->>GW: grammY 解析 Update → text="幫我查天氣"
    GW->>LLM: Agent 推理（via Sidecar LLM Proxy :8080）
    LLM-->>GW: AI 回覆

    GW->>TgAPI: sendMessage(chatId, "今天天氣...")
    TgAPI-->>User: ✅ 收到 AI 回覆
```

### 4.2 圖片 + Caption（grammY 原生處理）

```mermaid
sequenceDiagram
    participant User as 使用者 Telegram
    participant TgAPI as Telegram API
    participant GK as Gatekeeper
    participant SC as Sidecar
    participant GW as Gateway :8787
    participant LLM as LLM (Vision)

    User->>TgAPI: 傳送圖片 + caption「這份報價單合理嗎？」
    TgAPI->>GK: POST /wh/{botId}<br/>Body: { photo: [...], caption: "..." }

    GK->>SC: 透明轉發（GK 不解析 photo/caption）
    SC->>GW: catch-all proxy → localhost:8787

    Note over GW: grammY 偵測 message.photo[]<br/>+ message.caption

    GW->>TgAPI: getFile(file_id) → 下載圖片
    GW->>LLM: Vision: [image, "這份報價單合理嗎？"]
    LLM-->>GW: 圖片分析結果

    GW->>TgAPI: sendMessage(chatId, "分析結果...")
    TgAPI-->>User: ✅ 圖片分析回覆
```

### 4.3 語音訊息（grammY 原生處理）

```mermaid
sequenceDiagram
    participant User as 使用者
    participant TgAPI as Telegram API
    participant GK as Gatekeeper
    participant SC as Sidecar
    participant GW as Gateway :8787
    participant LLM as LLM (STT + Chat)

    User->>TgAPI: 傳送語音訊息
    TgAPI->>GK: Body: { message: { voice: { file_id, duration } } }

    GK->>SC: 透明轉發
    SC->>GW: catch-all → 8787

    GW->>TgAPI: getFile(voice.file_id) → 下載語音
    GW->>LLM: STT 轉寫 → 文字 → Agent 處理
    LLM-->>GW: AI 回覆

    GW->>TgAPI: sendMessage(chatId, "你說的是...")
    TgAPI-->>User: ✅ 語音理解回覆
```

### 4.4 支援的訊息類型

| 訊息類型 | 支援 | 處理者 |
|---------|:----:|-------|
| 純文字 | ✅ | Gateway grammY |
| Callback Query | ✅ | Gateway grammY |
| 圖片 + caption | ✅ | Gateway grammY → Vision |
| 純圖片 | ✅ | Gateway grammY → Vision |
| 語音訊息 | ✅ | Gateway grammY → STT |
| 影片 | ✅ | Gateway grammY |
| 文件 | ✅ | Gateway grammY |
| 貼圖 | ✅ | Gateway grammY |
| 位置 | ✅ | Gateway grammY |

### 4.5 特殊指令處理

| 指令 | 處理點 | 行為 |
|------|--------|------|
| `/start {token}` | Gatekeeper | Deep Link 綁定流程（§6） |
| `/connect_openai` | Gatekeeper | Codex OAuth Device Code 流程 |
| 其他 `/` 指令 | Gateway（透明轉發） | Agent 自行處理 |
| 純 `/start`（無 payload） | Gateway（透明轉發） | 若無路由則 GK 顯示引導訊息 |

---

## 5. 訊息流程：BYOB Bot

BYOB 的訊息流程與 Platform Bot 結構一致，差異在驗簽和路由：

| 區段 | Platform Bot | BYOB |
|------|-------------|------|
| Webhook Secret 驗證 | env `TELEGRAM_WEBHOOK_SECRET` | Redis `route:byob:{botId}.webhookSecret` |
| 路由 Redis Key | `route:platform:{telegramUserId}` | `route:byob:{botUsername}` |
| Gateway botToken | `PLATFORM_BOT_TOKEN`（provision 注入） | BYOB token（provision 注入 / 待實作） |
| GK 系統訊息 | `PLATFORM_BOT_TOKEN` (env) | Redis `byobtoken:{username}` 快取 → Orchestrator API fallback |

---

## 6. Deep Link 綁定流程

```mermaid
sequenceDiagram
    participant User as 使用者
    participant Portal as Portal Website
    participant API as Portal API :8080
    participant DB as Supabase
    participant TgApp as Telegram App
    participant TgAPI as Telegram API
    participant GK as Gatekeeper :8082
    participant Redis as Upstash Redis
    participant Orch as Orchestrator :8081
    participant SC as Sidecar :8080
    participant GW as Gateway :8787

    Note over User,GW: Phase 1: Portal 產生 Deep Link
    User->>Portal: 註冊 / 佈建完成
    Portal->>API: POST /telegram/link
    API->>DB: INSERT telegram_link_tokens
    API-->>Portal: { deepLinkUrl: "t.me/...?start={token}" }

    Note over User,GW: Phase 2: Deep Link 綁定
    User->>TgApp: 點擊 Deep Link
    TgApp->>TgAPI: /start {linkToken}
    TgAPI->>GK: POST /wh/{botId}

    GK->>GK: verifyWebhookSecret ✅
    GK->>GK: extractDeepLinkToken → linkToken
    GK->>DB: processDeepLink(token, tgUserId)
    Note over GK,DB: 驗證 token + TTL<br/>檢查 tgId 衝突<br/>UPDATE members.telegram_user_id

    GK->>DB: 查詢 instance
    GK->>Redis: HSET route:{type}:{key}<br/>{ memberId, openclawEndpoint,<br/>openclawWebhookSecret, plan, ... }

    Note over GK: Platform: 寫入 webhookSecret = hooks_token<br/>BYOB: 不寫 webhookSecret（保留 Portal 設定的值）

    GK->>Orch: POST /instances/{id}/telegram-bind
    Orch->>SC: POST /admin/config-patch<br/>{ channels.telegram.dmPolicy: "allowlist",<br/>  channels.telegram.allowFrom: ["{tgUserId}"] }
    SC->>GW: openclaw gateway call config.patch

    GK->>TgAPI: sendMessage("✅ 綁定成功！")
    TgAPI-->>User: 收到歡迎訊息
```

### 6.1 deep-link.ts 關鍵行為

- Platform bot: `routeRecord.webhookSecret = instance.hooks_token`
- BYOB bot: **不寫入 `webhookSecret`**，利用 Redis `hset` 的 merge 語義保留 Portal API 在 BYOB setup 時寫入的原始 Telegram webhook secret
- 驗證 token 有效性、TTL、以及 telegramUserId 是否已被其他會員佔用

### 6.2 instances.ts telegram-bind

`POST /instances/:id/telegram-bind` 只發送 `dmPolicy` + `allowFrom` 的 config.patch：

```typescript
{
  channels: {
    telegram: {
      dmPolicy: "allowlist",
      allowFrom: [String(telegramUserId)],
    },
  },
}
```

佈建時的 `enabled`、`botToken`、`webhookPort`、`webhookSecret` 不會被覆蓋（config.patch 為 merge patch 語義）。

> 程式碼參考：`packages/orchestrator/src/routes/instances.ts:326`（`POST /instances/:id/telegram-bind`）。

---

## 7. BYOB Bot 設定流程

```mermaid
sequenceDiagram
    participant User as 使用者
    participant Portal as Portal Website
    participant API as Portal API :8080
    participant TgAPI as Telegram API
    participant DB as Supabase
    participant Redis as Upstash Redis

    User->>Portal: 在 Bot 設定頁貼入 Bot Token
    Portal->>API: POST /telegram/byob { botToken }

    API->>TgAPI: GET /bot{token}/getMe
    TgAPI-->>API: { id, username }

    API->>API: webhookSecret = randomBytes(32).hex

    API->>TgAPI: POST setWebhook<br/>{ url, secret_token: webhookSecret }

    API->>DB: UPSERT member_telegram_bots<br/>{ bot_token_enc (AES-256-GCM), webhook_secret }

    API->>Redis: SET byobtoken:{username} = plaintext (TTL 24h)
    API->>Redis: HSET route:byob:{username}<br/>{ webhookSecret, memberId, botType, botUsername }

    API-->>Portal: { botUsername, webhookUrl, status: "active" }
```

### 7.1 關鍵：Portal 預寫 route:byob: 最小子集

Portal API 在 BYOB setup 成功後立即寫入 `route:byob:{botUsername}` 包含 `webhookSecret`、`memberId`、`botType`、`botUsername`。這使得 Gatekeeper 在 Deep Link 綁定時可以驗證 webhook secret，避免了舊架構的死鎖問題（route hash 只在 Deep Link 成功後才建立，但驗簽需先讀取該 hash）。

完整路由欄位（`openclawEndpoint`、`openclawWebhookSecret` 等）在 Deep Link 綁定成功後由 `processDeepLink` 補充。

> 程式碼參考：`packages/portal-api/src/routes/telegram.ts:190`（`POST /telegram/byob`；`getMe` + `setWebhook` 後寫入 `route:byob:{username}`，呼叫 Telegram API 時使用 `telegramApiBase()`）。

---

## 8. Webhook Secret 驗證機制

**檔案**：`gatekeeper/src/middleware/webhook-secret.ts`

```typescript
export interface VerifySecretResult {
  ok: boolean;
  isFullyBound?: boolean;  // BYOB: route hash 是否包含 openclawEndpoint
}
```

驗證流程：

1. **BYOB 優先**：Redis `HGET route:byob:{botId} webhookSecret` + `openclawEndpoint`
   - 找到 → `timingSafeEqual` 比對 → 返回 `{ ok, isFullyBound: !!endpoint }`
2. **Platform fallback**：與 env `TELEGRAM_WEBHOOK_SECRET` 比對
   - 匹配 → `{ ok: true, isFullyBound: true }`

`isFullyBound` 的用途：區分「已驗簽但 Deep Link 尚未完成」的 BYOB bot（此時 route 沒有 `openclawEndpoint`），Gatekeeper 可據此發送適當的引導訊息。

> 程式碼參考：`packages/gatekeeper/src/middleware/webhook-secret.ts:7`（`VerifySecretResult{ok,isFullyBound}`；BYOB Redis route lookup 後 Platform `TELEGRAM_WEBHOOK_SECRET` fallback，皆以 `timingSafeEqual` 比對）。

---

## 9. Webhook Guard 自癒機制

**檔案**：`gatekeeper/src/services/webhook-guard.ts`

Platform Bot 的 Webhook Guard 每 30 秒無條件執行一次 `setWebhook`：

```
每 30 秒 → setWebhook({ url, secret_token, allowed_updates }) → 冪等
```

與舊版（只檢查 URL 是否匹配）的差異：
- **舊版**：`getWebhookInfo` → URL 匹配就 return → secret drift 無法自癒
- **新版**：直接 `setWebhook`（冪等）→ 保證 URL 和 secret_token 同時正確

Telegram `getWebhookInfo` 不返回 `secret_token`（安全設計），因此 URL-only 檢查無法偵測 secret 被篡改的情況。

> 程式碼參考：`packages/gatekeeper/src/services/webhook-guard.ts:28`（無條件冪等 `setWebhook`，帶 `secret_token` 與 `allowed_updates=[message,callback_query]`，並透過 `telegramApiBase()` 取得 API base）。
>
> hermetic 測試接縫：`telegramApiBase()` 讀取 `TELEGRAM_API_BASE`（含 URL/scheme 驗證，預設 `https://api.telegram.org`），供 webhook-guard 與 portal-api 在測試環境改打本機假 Telegram API。`packages/shared/src/config.ts:320`。

---

## 10. BYOB Token 快取韌性

### 10.1 問題

Redis `byobtoken:{username}` TTL 24h，過期後 Gatekeeper Reply Proxy 無法取得 BYOB bot token 發送訊息。Gatekeeper 不持有 `ENCRYPTION_MASTER_KEY`，無法自行解密 DB 中的加密 token。

### 10.2 解決方案

**Orchestrator 新增內部 API**：`GET /telegram/byob-token/:botUsername`

- Bearer auth 保護（`ORCHESTRATOR_INTERNAL_TOKEN`）
- 查詢 `member_telegram_bots` → 解密 `bot_token_enc` → 返回明文 token

**檔案**：
- `orchestrator/src/routes/telegram.ts` — API endpoint
- `orchestrator/src/services/crypto.ts` — `decrypt` 函數（mirror of portal-api）
- `orchestrator/src/index.ts` — 註冊 `telegramRouter` + `/telegram/*` bearer auth

**Gatekeeper 快取策略**（`reply-proxy.ts` — `resolveByobBotToken`）：

```
1. Redis GET byobtoken:{username}
   ├─ HIT → 檢查 TTL
   │   ├─ TTL < 1 小時 → 背景 refresh（不阻塞）
   │   └─ 返回 cached token
   └─ MISS → 同步 refresh from Orchestrator API → 重新快取（TTL 24h）
```

> 程式碼參考：Orchestrator `GET /telegram/byob-token/:botUsername` `packages/orchestrator/src/routes/telegram.ts:19`（以 `crypto.decrypt` 解密 `bot_token_enc`）；Gatekeeper `resolveByobBotToken` `packages/gatekeeper/src/routes/reply-proxy.ts:128`（HIT 且 TTL<3600 觸發背景 refresh，MISS 則同步向 Orchestrator byob-token API refresh 後重新快取）。

---

## 11. Gateway Config Patch 佈建

### 11.1 Provision 時的配置

**檔案**：`orchestrator/src/services/provision.ts`

佈建時 `configPatchPayload` 的 Telegram channel 配置：

```typescript
channels: {
  telegram: {
    enabled: true,
    botToken: platformBotToken,
    webhookPort: OPENCLAW_DEFAULTS.webhookPort,  // 8787
    webhookUrl,                                  // `${gatekeeperWebhookBase}/wh/${platformBotUsername}`
    webhookSecret: hooksToken,
    dmPolicy: "allowlist",
    ...(telegramUserId ? { allowFrom: [String(telegramUserId)] } : {}),
  },
  slack: { enabled: false },
  discord: { enabled: false },
  whatsapp: { enabled: false },
},
```

關鍵點：
- `enabled: true` — Gateway 啟動後 :8787 即監聽 Telegram webhook
- `webhookUrl` — 指向 `${gatekeeperWebhookBase}/wh/${platformBotUsername}`，由 Gateway 自行設定 webhook 入口
- `webhookSecret: hooksToken` — Gateway 用此驗證 `X-Telegram-Bot-Api-Secret-Token` header（與 Gatekeeper 轉發時帶的 `route.openclawWebhookSecret` 匹配）
- `dmPolicy: "allowlist"` — 佈建時即設為 allowlist
- `allowFrom: [String(telegramUserId)]` — 僅在佈建時已知 `telegramUserId` 才帶入；未知時省略 `allowFrom`（避免 `"allowlist"` + 空陣列被 Gateway 拒絕）

> 程式碼參考：`packages/orchestrator/src/services/provision.ts:472`（`configPatchPayload.channels.telegram`）。

### 11.2 Webhook Secret 傳遞鏈

```
Telegram API  ──( webhookSecret A )──►  Gatekeeper
              GK 驗證 A 後丟棄

Gatekeeper   ──( hooksToken B )──►  Sidecar /telegram-webhook
              Sidecar 透傳 B（catch-all proxy）

Sidecar      ──( hooksToken B )──►  Gateway :8787
              Gateway 驗證 B == config.channels.telegram.webhookSecret ✅
```

### 11.3 既有 Instance 升級

已佈建的 Instance（使用舊 `telegram.enabled: false` 配置）需透過 `PATCH /instances/:id/config` 補發 config.patch：

```json
{
  "channels": {
    "telegram": {
      "enabled": true,
      "botToken": "<PLATFORM_BOT_TOKEN>",
      "webhookPort": 8787,
      "webhookSecret": "<instance.hooks_token>"
    }
  }
}
```

注意：需先重啟 OpenClaw Machine 確保 Gateway WS RPC 健康，否則 config.patch 會因 `ws://127.0.0.1:18789` 連線失敗而返回 502。

### 11.4 BYOB Instance 佈建

目前 `provision.ts` 固定使用 `platformBotToken`。BYOB 使用者的 Instance 佈建時需從 DB 解密其 bot token 注入到 config.patch。此邏輯待實作。

---

## 12. Platform Bot vs BYOB 比較表

| 面向 | Platform Bot | BYOB |
|------|-------------|------|
| **Bot 擁有者** | 平台（共用 Bot） | 使用者自建 |
| **Bot 數量** | 1 bot : N users | 1 bot : 1 user |
| **Webhook Secret 來源** | env `TELEGRAM_WEBHOOK_SECRET`（全局） | per-bot 隨機生成，存 DB + Redis route hash |
| **Redis 路由 Key** | `route:platform:{telegramUserId}` | `route:byob:{botUsername}` |
| **路由查詢依據** | `from.id`（Telegram User ID） | URL path `botId`（Bot username） |
| **Bot Token 存放** | Fly Secrets → env | DB `bot_token_enc`（AES-256-GCM）+ Redis 快取 |
| **Token 可用性** | 永久（環境變數） | Redis TTL 24h → Orchestrator API fallback |
| **Webhook 設定者** | Gatekeeper `webhook-guard`（每 30s 無條件 setWebhook） | Portal API `POST /telegram/byob` |
| **Webhook 自癒** | ✅ webhook-guard | ❌ 無自動修復 |
| **Deep Link 綁定時 webhookSecret** | `routeRecord.webhookSecret = hooks_token` | 不寫入（保留 Portal 設定值） |

---

## 13. 各服務修改清單

### 13.1 已完成的修改（相較於初始 hooks API 架構）

| 檔案 | 變更 | 修復目標 |
|------|------|---------|
| `orchestrator/src/services/provision.ts` | `channels.telegram` 從 `{ enabled: false }` → 完整配置（enabled + botToken + webhookPort + webhookSecret） | 啟用 Gateway grammY Telegram channel |
| `orchestrator/src/routes/telegram.ts` | **新增** `GET /telegram/byob-token/:botUsername` 內部 API | BYOB token 快取韌性 |
| `orchestrator/src/services/crypto.ts` | **新增** `decrypt` 函數（mirror of portal-api） | 支援 BYOB token 解密 |
| `orchestrator/src/index.ts` | 註冊 `telegramRouter` + `/telegram/*` bearer auth | 啟用新 API |
| `gatekeeper/src/routes/webhook.ts` | `ensureWebhookPort` 路徑從 `/hooks/telegram` → `/telegram-webhook` | 透明轉發到 Gateway :8787 |
| `gatekeeper/src/middleware/webhook-secret.ts` | 返回型別從 `boolean` → `VerifySecretResult { ok, isFullyBound }` | BYOB 綁定狀態感知 |
| `gatekeeper/src/services/deep-link.ts` | BYOB 不覆寫 `webhookSecret`（只 platform 寫入） | 修復 BYOB secret 被 hooks_token 覆蓋 |
| `gatekeeper/src/services/routing.ts` | `getRouteFromRedis` 新增 `!hash.openclawEndpoint` 檢查 | 不完整路由視為無效 |
| `gatekeeper/src/services/webhook-guard.ts` | 移除 getWebhookInfo + URL 檢查 early return → 無條件 setWebhook | Secret drift 自癒 |
| `gatekeeper/src/routes/reply-proxy.ts` | `resolveByobBotToken` 新增 TTL 檢測 + Orchestrator API fallback | BYOB token 快取韌性 |
| `portal-api/src/routes/telegram.ts` | BYOB setup 成功後新增 `redis.hset(route:byob:{username}, { webhookSecret, memberId, botType, botUsername })` | 修復 BYOB 首次綁定 403 死鎖 |

### 13.2 未修改的檔案

| 檔案 | 原因 |
|------|------|
| `sidecar/src/index.ts` | catch-all proxy（`app.all('*')`）已存在且可正確轉發到 8787；已無 `/hooks/telegram` 等 Telegram 專屬路由 |
| `orchestrator/src/routes/instances.ts` | `telegram-bind` 只設 dmPolicy + allowFrom，與新架構兼容 |

### 13.3 部署順序

| 階段 | 服務 | 原因 |
|------|------|------|
| 1 | Orchestrator | config.patch 需先包含完整 Telegram 配置 + BYOB token API 需先到位 |
| 2 | Portal API | BYOB route 寫入需在 Gatekeeper 更新前 |
| 3 | Gatekeeper | 最後切換轉發目標 |

> Sidecar 不需部署（使用既有 catch-all proxy）。

### 13.4 部署注意事項

- Orchestrator 需新增 Fly Secret：`ENCRYPTION_MASTER_KEY`（與 portal-api 相同值）
- 既有 Instance 需補發 config.patch 啟用 Telegram channel（§11.3）
- 補發 config.patch 前需重啟 Machine 確保 Gateway WS RPC 健康

---

## 14. 已知限制與未來規劃

### 14.1 當前已知限制

| 限制 | 影響 | 嚴重度 |
|------|------|:------:|
| BYOB Instance 佈建固定用 platformBotToken | BYOB 使用者的 Gateway Telegram channel 使用錯誤的 botToken | P2 |
| Reply Proxy body size 256KB | 無法透過 Reply Proxy 傳送大型媒體 | P3 |
| 核心路徑測試覆蓋不足 | 缺陷無法被 CI 攔截 | P3 |
| Gateway 冷啟動約 6 分鐘 | 首次訊息延遲 | P2 |
| BYOB webhook 無自動修復 | secret drift 不自癒 | P3 |

### 14.2 未來規劃

| 改進 | 說明 | 優先級 |
|------|------|:------:|
| BYOB botToken 佈建注入 | provision.ts 根據 bot_type 從 DB 解密 BYOB token | P2 |
| Reply Proxy 全代理 | 移除 Instance 中的 botToken，Telegram API 全經 Reply Proxy | P2 |
| 核心路徑自動化測試 | webhook、routing、deep-link 測試覆蓋 | P2 |
| Channel Adapter 封裝 | Gatekeeper 的 Telegram 感知邏輯封裝為可插拔 adapter | P3 |
| 新增通道支援 | Slack/Discord/WhatsApp：啟用 Gateway channel plugin + GK 路由 | P3 |
| Config Reconciliation | Orchestrator 定期對比 DB 配置與 Sidecar 實際狀態 | P3 |
