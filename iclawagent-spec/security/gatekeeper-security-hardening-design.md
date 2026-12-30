# Gatekeeper 安全強化設計

> **文件日期**：2026-03-19
> **設計目標**：解決 Gatekeeper 的三項安全缺口 — Webhook 簽名驗證、Bot Token 隔離（Reply Proxy）、Callback Query 配額策略 — 確保 Phase 1 上線安全基線
> **設計基線**：現有 Gatekeeper 架構（Hono + TypeScript on Fly.io, Port 8082）
>
> 相關文件：
> - [安全性弱點分析 §1.1](./iClawAgent-security-vulnerability-analysis.md)（Platform Bot Token 注入所有 Machine）
> - [安全性弱點分析 §4.1](./iClawAgent-security-vulnerability-analysis.md)（Gatekeeper 未驗證 Webhook 簽名）
> - [安全性弱點分析 §2.4](./iClawAgent-security-vulnerability-analysis.md)（Callback Query 配額計算不明確）
> - [網路合約](../system-design/network-contract.md)（Gatekeeper 端口與路由）
> - Telegram 方案 (not included in this public snapshot)（Phase 0-1 Webhook Proxy 模式）
> - [冪等與去重設計](../review/idempotency-design.md)（配額原子扣減 Lua Script）
> - [Sidecar 配額閘道設計](./sidecar-quota-gateway-design.md)（第二層配額）

## 目錄

1. [設計動機與範圍](#1-設計動機與範圍)
2. [Webhook 簽名驗證](#2-webhook-簽名驗證)
3. [Reply Proxy — Bot Token 隔離](#3-reply-proxy--bot-token-隔離)
4. [Callback Query 配額策略](#4-callback-query-配額策略)
5. [Gatekeeper 請求處理流程（強化版）](#5-gatekeeper-請求處理流程強化版)
6. [資料結構與儲存](#6-資料結構與儲存)
7. [Phase 分期路線圖](#7-phase-分期路線圖)

---

## 1. 設計動機與範圍

### 1.1 解決的安全問題

| 問題編號 | 問題 | 嚴重度 | 本文件的解決方案 |
|:--------:|------|:------:|---------------|
| §4.1 | Gatekeeper 未驗證入站 Telegram Webhook 簽名 — 任何人可偽造訊息 | 嚴重 | §2 Webhook 簽名驗證 |
| §1.1 | Platform Bot Token 注入所有 Machine — 單機洩漏影響全平台 | 嚴重 | §3 Reply Proxy |
| §2.4 | Callback Query 配額計算不明確 | 低-中 | §4 配額策略 |

### 1.2 設計邊界

本文件聚焦 Gatekeeper 層（`gk.iclawagent.com`, Port 8082）。不涵蓋：
- Sidecar 配額閘道（見 [sidecar-quota-gateway-design.md](./sidecar-quota-gateway-design.md)）
- Agent 沙箱（見 [agent-sandbox-hardening-design.md](./agent-sandbox-hardening-design.md)）
- Config 鎖定（見 [config-channel-lockdown-design.md](./config-channel-lockdown-design.md)）

---

## 2. Webhook 簽名驗證

### 2.1 問題

Gatekeeper Webhook 端點 `POST /wh/{botId}` 是公開可達的。Telegram 在 `setWebhook` 時支援設定 `secret_token`，之後每個 Webhook 請求都附帶 `X-Telegram-Bot-Api-Secret-Token` header。目前 Gatekeeper 未驗證此 header，攻擊者可偽造任何 Telegram Update。

### 2.2 Webhook Secret 管理

| Bot 類型 | Secret 來源 | 儲存位置 |
|---------|-----------|---------|
| Platform Shared Bot | Orchestrator 佈建時生成（64 字元 hex） | Gatekeeper Fly Secret `PLATFORM_WEBHOOK_SECRET` |
| BYOB Bot | Portal API 註冊 BYOB 時生成 | Supabase `user_telegram_bots.webhook_secret`（加密） + Redis 快取 |

### 2.3 驗證中間件設計

在 Gatekeeper 的 Hono 路由中，`/wh/{botId}` handler 最前端加入驗證：

```typescript
import { createMiddleware } from "hono/factory";

const webhookSecretVerify = createMiddleware(async (c, next) => {
  const botId = c.req.param("botId");
  const incomingSecret = c.req.header("X-Telegram-Bot-Api-Secret-Token");

  if (!incomingSecret) {
    return c.json({ ok: false, error: "missing_webhook_secret" }, 403);
  }

  const expectedSecret = await resolveWebhookSecret(botId);
  if (!expectedSecret) {
    return c.json({ ok: false, error: "unknown_bot" }, 404);
  }

  if (!timingSafeEqual(incomingSecret, expectedSecret)) {
    return c.json({ ok: false, error: "invalid_webhook_secret" }, 403);
  }

  await next();
});
```

### 2.4 Secret 解析邏輯

```typescript
async function resolveWebhookSecret(botId: string): Promise<string | null> {
  if (isPlatformBot(botId)) {
    return env.PLATFORM_WEBHOOK_SECRET;
  }

  const cacheKey = `wh-secret:${botId}`;
  const cached = await redis.get(cacheKey);
  if (cached) return cached;

  const row = await db
    .from("user_telegram_bots")
    .select("webhook_secret_encrypted")
    .eq("bot_id", botId)
    .eq("status", "active")
    .single();

  if (!row.data) return null;

  const secret = decrypt(row.data.webhook_secret_encrypted);
  await redis.set(cacheKey, secret, { EX: 3600 });
  return secret;
}
```

### 2.5 Timing-Safe 比較

防止 timing attack，使用恆定時間比較：

```typescript
import { timingSafeEqual as nodeTimingSafeEqual } from "crypto";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return nodeTimingSafeEqual(
    Buffer.from(a, "utf8"),
    Buffer.from(b, "utf8")
  );
}
```

### 2.6 setWebhook 時注入 Secret

Orchestrator 呼叫 Telegram `setWebhook` API 時必須設定 `secret_token`：

```typescript
await telegramApi.setWebhook({
  url: `https://gk.iclawagent.com/wh/${botId}`,
  secret_token: webhookSecret,
  allowed_updates: ["message", "callback_query", "my_chat_member"],
  drop_pending_updates: false,
  max_connections: 40,
});
```

### 2.7 遷移計畫（現有 Bot 未設 secret_token）

Phase 0 已部署的 Bot 可能未設定 `secret_token`，遷移步驟：

1. Gatekeeper 部署新版後，**暫時**允許無 secret 的請求通過（加 warning log）
2. Orchestrator 對所有現有 Bot 執行 `setWebhook` 更新，注入 `secret_token`
3. 確認所有 Bot 都已更新後，Gatekeeper 移除容忍邏輯，強制驗證

---

## 3. Reply Proxy — Bot Token 隔離

### 3.1 問題

Phase 0-1 Webhook Proxy 模式中，OpenClaw Machine 持有 `TELEGRAM_BOT_TOKEN` 並直接呼叫 Telegram Bot API 發送回覆。所有使用 Platform Shared Bot 的 Machine 共享同一個 Token。任何一個 Machine 被入侵，攻擊者即可：
- 冒充 Bot 發送訊息
- 呼叫 `deleteWebhook` 癱瘓平台
- 呼叫 `setWebhook` 劫持所有使用者訊息

### 3.2 設計目標

**Platform Shared Bot Token 僅存在於 Gatekeeper（平台級服務），不注入個別 Machine。** OpenClaw 的回覆透過 Gatekeeper Reply Proxy 代為發送。

### 3.3 架構概覽

```mermaid
flowchart TB
    subgraph phase01 ["Phase 0-1 現有架構（不安全）"]
        TG1["Telegram API"]
        GK1["Gatekeeper"]
        OC1["OpenClaw\n(持有 Bot Token)"]
        TG1 -->|"Webhook"| GK1
        GK1 -->|"轉發 Update"| OC1
        OC1 -->|"直接 sendMessage\n(Bot Token)"| TG1
    end

    subgraph phase1 ["Phase 1 Reply Proxy 架構（安全）"]
        TG2["Telegram API"]
        GK2["Gatekeeper\n(持有 Bot Token)"]
        OC2["OpenClaw\n(不持有 Bot Token)"]
        TG2 -->|"Webhook"| GK2
        GK2 -->|"轉發 Update"| OC2
        OC2 -->|"Reply Intent\n(6PN)"| GK2
        GK2 -->|"sendMessage\n(Bot Token)"| TG2
    end
```

### 3.4 Reply Proxy 端點設計

Gatekeeper 新增 Reply Proxy 端點，僅接受來自 6PN 內網的請求：

#### `POST /reply/{botId}`

OpenClaw 透過此端點請求 Gatekeeper 代為呼叫 Telegram Bot API。

**Request**：

```http
POST http://iclaw-gk.internal:8082/reply/{botId}
Content-Type: application/json
X-Reply-Token: {replyToken}

{
  "method": "sendMessage",
  "params": {
    "chat_id": 123456789,
    "text": "您好！我是您的 AI 助理。",
    "reply_markup": { ... }
  }
}
```

**Headers**：

| Header | 說明 |
|--------|------|
| `X-Reply-Token` | 每個 Machine 獨有的 Reply Token，佈建時由 Orchestrator 生成並注入 |

**Supported Methods**：

| Method | 風險等級 | 說明 |
|--------|:--------:|------|
| `sendMessage` | 允許 | 發送文字訊息 |
| `sendPhoto` | 允許 | 發送圖片 |
| `sendDocument` | 允許 | 發送文件 |
| `editMessageText` | 允許 | 編輯已發送的訊息 |
| `editMessageReplyMarkup` | 允許 | 編輯 Inline Keyboard |
| `answerCallbackQuery` | 允許 | 回覆 Callback Query |
| `deleteMessage` | 允許 | 刪除訊息 |
| `sendChatAction` | 允許 | 發送 typing 狀態 |
| `setWebhook` | **拒絕** | 禁止修改 Webhook |
| `deleteWebhook` | **拒絕** | 禁止刪除 Webhook |
| `getWebhookInfo` | **拒絕** | 禁止查詢 Webhook 資訊 |
| `getMe` | **拒絕** | 非必要 |
| `getUpdates` | **拒絕** | Long polling 模式，不適用 |

**Response**：

```json
{
  "ok": true,
  "result": { /* Telegram API 原始回應 */ }
}
```

**錯誤回應**：

```json
{
  "ok": false,
  "error": "method_not_allowed",
  "description": "Method 'setWebhook' is not allowed via Reply Proxy"
}
```

### 3.5 Reply Proxy 處理流程

```mermaid
sequenceDiagram
    participant OC as OpenClaw
    participant GK as Gatekeeper Reply Proxy
    participant TG as Telegram API

    OC->>GK: POST /reply/{botId}<br/>X-Reply-Token: {token}<br/>{ method: "sendMessage", params: {...} }

    Note over GK: 1. 驗證 Reply Token
    GK->>GK: resolveReplyToken(botId, token)
    alt Token 無效
        GK-->>OC: 403 Forbidden
    end

    Note over GK: 2. 驗證 Method 白名單
    GK->>GK: isMethodAllowed(method)
    alt Method 不允許
        GK-->>OC: 403 method_not_allowed
    end

    Note over GK: 3. 驗證 chat_id 範圍
    GK->>GK: validateChatScope(botId, token, chat_id)
    alt chat_id 不屬於此 Machine 的用戶
        GK-->>OC: 403 chat_id_not_authorized
    end

    Note over GK: 4. 解析 Bot Token
    GK->>GK: resolveBotToken(botId)

    Note over GK: 5. 代理呼叫 Telegram API
    GK->>TG: POST /bot{token}/{method}<br/>params
    TG-->>GK: Telegram response

    GK-->>OC: Proxy response
```

### 3.6 Reply Token 設計

每個 OpenClaw Machine 持有一個 Reply Token（取代原本的 Bot Token），用途是向 Gatekeeper 證明身份。

| 屬性 | 值 |
|------|---|
| 格式 | 64 字元 hex（32 bytes random） |
| 生成時機 | Orchestrator 佈建時生成 |
| 儲存位置 | Machine 環境變數 `REPLY_PROXY_TOKEN` + Redis `reply-token:{machineId}` |
| 對應關係 | 1 Machine : 1 Reply Token |
| 輪替 | 支援透過 Orchestrator 重新注入（需 Machine restart） |

**Redis 儲存**：

```
reply-token:{replyToken}
├── userId        (string)
├── machineId     (string)
├── botId         (string)
├── chatId        (number, 該用戶的 Telegram chat_id)
└── createdAt     (number, Unix timestamp)
```

### 3.7 chat_id 範圍驗證

Reply Proxy 驗證 OpenClaw 只能對自己綁定的用戶發送訊息，防止 Machine 向其他用戶發送垃圾訊息：

```typescript
async function validateChatScope(
  replyToken: string,
  chatId: number
): Promise<boolean> {
  const tokenData = await redis.hgetall(`reply-token:${replyToken}`);
  if (!tokenData) return false;

  return Number(tokenData.chatId) === chatId;
}
```

### 3.8 Bot Token 解析

```typescript
const ALLOWED_METHODS = new Set([
  "sendMessage", "sendPhoto", "sendDocument", "sendVideo",
  "sendVoice", "sendAnimation", "sendSticker",
  "editMessageText", "editMessageReplyMarkup",
  "answerCallbackQuery", "deleteMessage", "sendChatAction",
  "getFile",
]);

async function handleReplyProxy(c: Context): Promise<Response> {
  const botId = c.req.param("botId");
  const replyToken = c.req.header("X-Reply-Token");

  if (!replyToken) {
    return c.json({ ok: false, error: "missing_reply_token" }, 401);
  }

  const tokenData = await redis.hgetall(`reply-token:${replyToken}`);
  if (!tokenData || tokenData.botId !== botId) {
    return c.json({ ok: false, error: "invalid_reply_token" }, 403);
  }

  const body = await c.req.json<{ method: string; params: Record<string, unknown> }>();

  if (!ALLOWED_METHODS.has(body.method)) {
    return c.json({
      ok: false,
      error: "method_not_allowed",
      description: `Method '${body.method}' is not allowed via Reply Proxy`,
    }, 403);
  }

  if (body.params.chat_id != null) {
    const chatId = Number(body.params.chat_id);
    if (chatId !== Number(tokenData.chatId)) {
      return c.json({ ok: false, error: "chat_id_not_authorized" }, 403);
    }
  }

  const botToken = await resolveBotToken(botId);
  if (!botToken) {
    return c.json({ ok: false, error: "bot_token_not_found" }, 500);
  }

  const tgResp = await fetch(
    `https://api.telegram.org/bot${botToken}/${body.method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.params),
    }
  );

  const tgResult = await tgResp.json();
  return c.json(tgResult, tgResp.status as StatusCode);
}
```

### 3.9 OpenClaw 端整合

OpenClaw 需要修改其 Telegram Channel plugin 的回覆方式。有兩種整合策略：

**策略 A：環境變數注入 Proxy URL（推薦）**

OpenClaw 的 Telegram plugin 支援自訂 Bot API endpoint。佈建時注入：

```
TELEGRAM_API_URL=http://iclaw-gk.internal:8082/reply/{botId}
TELEGRAM_BOT_TOKEN={replyToken}
```

OpenClaw 的 grammY 框架支援自訂 API endpoint：

```typescript
const bot = new Bot(replyToken, {
  client: {
    baseFetchConfig: {
      headers: { "X-Reply-Token": replyToken },
    },
    apiRoot: `http://iclaw-gk.internal:8082/reply/${botId}`,
  },
});
```

grammY 的 `api.config.use()` transformer 可在不修改 OpenClaw 原始碼的情況下，透過 `openclaw.json` 設定注入自訂 API root。

**策略 B：Sidecar 層攔截**

在 Inference Proxy Sidecar 中新增 Telegram API 攔截，將所有 `api.telegram.org` 的出站請求重導到 Gatekeeper。此方案不需要修改 OpenClaw 設定但增加 Sidecar 複雜度。

**建議**：Phase 1 使用策略 A，利用 grammY 原生的自訂 API root 能力。

### 3.10 BYOB Bot 的處理

BYOB 使用者的 Bot Token 是自己的，洩漏風險僅影響該使用者。處理策略：

| 場景 | 策略 |
|------|------|
| BYOB Bot（用戶自有 Token） | Phase 1 可繼續直接注入 Machine（風險自擔）；Phase 2 統一走 Reply Proxy |
| Platform Shared Bot | Phase 1 必須走 Reply Proxy |

Phase 1 佈建邏輯：

```typescript
if (botType === "platform") {
  env.TELEGRAM_API_URL = `http://iclaw-gk.internal:8082/reply/${botId}`;
  env.REPLY_PROXY_TOKEN = replyToken;
  // 不注入 TELEGRAM_BOT_TOKEN
} else {
  env.TELEGRAM_BOT_TOKEN = byobBotToken;
  // BYOB 繼續直接持有 Token
}
```

### 3.11 Reply Proxy 效能考量

| 指標 | 預期影響 |
|------|---------|
| 延遲增加 | ~2-5ms（6PN 內網 RTT + Gatekeeper 處理） |
| Gatekeeper 負載增加 | 每條使用者訊息約產生 1-3 次 Reply Proxy 呼叫（sendChatAction + sendMessage） |
| 吞吐量 | Gatekeeper 作為 Hono 應用，單實例輕鬆處理 1000+ RPS |

### 3.12 Reply Proxy 降級策略

| 場景 | 策略 |
|------|------|
| Gatekeeper Reply Proxy 不可達 | OpenClaw Telegram plugin 回報錯誤，Agent 無法回覆。使用者在 Telegram 看到無回應。 |
| Redis 不可達（Token 驗證失敗） | 降級為使用本地快取的 Token 資料（Gatekeeper 啟動時預載） |
| Telegram API 限流 | Gatekeeper 將 429 回傳給 OpenClaw，由 grammY 的 auto-retry 處理 |

---

## 4. Callback Query 配額策略

### 4.1 問題

Callback Query 是使用者點擊 Agent 回覆中的 Inline Button 產生的 Update。若全部計入配額，`free` 等級（等級由管理員指定）8 asks/day 可能因為幾次按鈕互動就耗盡；若完全不計入，攻擊者可透過大量 Callback Query 繞過配額限制。

### 4.2 Update 類型分類

| Update 類型 | 來源 | 觸發 Agent? | 計入配額? |
|------------|------|:-----------:|:---------:|
| `message`（文字） | 使用者主動發送 | 是 | **是** |
| `message`（指令 `/start`） | 使用者或 Deep Link | 否（Gatekeeper 內部處理） | **否** |
| `message`（媒體） | 使用者主動發送 | 是 | **是** |
| `callback_query`（Agent 互動） | 使用者點擊 Agent 回覆按鈕 | 是（OpenClaw 處理） | **是** |
| `callback_query`（確認閘道 `confirm:*`） | 使用者點擊 Red 操作確認按鈕 | 是（但僅觸發已暫存的操作） | **否**（已在原始訊息計入配額） |
| `my_chat_member` | 使用者封鎖/解封 Bot | 否 | **否** |
| `edited_message` | 使用者編輯已發送訊息 | Phase 1 不處理 | **否** |

### 4.3 配額判斷邏輯

```typescript
function shouldCountQuota(update: TelegramUpdate): boolean {
  if (update.message) {
    if (isStartCommand(update.message)) return false;
    return true;
  }

  if (update.callback_query) {
    const data = update.callback_query.data ?? "";
    if (data.startsWith("ad:")) return false;
    if (data.startsWith("confirm:")) return false;
    if (data.startsWith("sys:")) return false;
    return true;
  }

  return false;
}
```

### 4.4 Agent Callback Query 的配額限制

為防止使用者快速點擊 Inline Button 耗盡配額，設計以下保護：

| 保護機制 | 值 | 說明 |
|---------|---|------|
| Callback Query 每分鐘限制 | 20 次/用戶 | 超過則 `answerCallbackQuery` 提示「操作過快」 |
| Callback Query 配額權重 | 0.5 | 每次 Callback Query 扣 0.5 配額（而非 1） |
| 系統 Callback Query 免計 | `confirm:*`, `sys:*` | 不觸發 Agent 的操作免計 |

配額權重意味著 `free` 等級 8 asks/day 實際可支持 8 條訊息 + 16 次按鈕點擊。

### 4.5 Redis Lua Script 修改

修改 [冪等與去重設計](../review/idempotency-design.md) §7.2 的 Lua Script，支援配額權重：

```lua
-- KEYS[1] = "quota:{userId}"
-- KEYS[2] = "tg:dedup:{botId}:{updateId}"
-- ARGV[1] = update_id
-- ARGV[2] = dedup TTL (86400)
-- ARGV[3] = quota_weight (1.0 for message, 0.5 for callback_query)
-- Returns: {status, remaining}

local dedupKey = KEYS[2]
local dedupResult = redis.call('SET', dedupKey, '1', 'NX', 'EX', tonumber(ARGV[2]))
if not dedupResult then
  return {2, -1}
end

local quotaKey = KEYS[1]
local weight = tonumber(ARGV[3]) or 1

local used = tonumber(redis.call('HGET', quotaKey, 'dailyUsed') or '0')
local limit = tonumber(redis.call('HGET', quotaKey, 'dailyLimit') or '0')
local bonus = tonumber(redis.call('HGET', quotaKey, 'bonusAsks') or '0')
local effective = limit + bonus

if (used + weight) <= effective then
  redis.call('HINCRBYFLOAT', quotaKey, 'dailyUsed', weight)
  local remaining = effective - used - weight
  return {1, math.floor(remaining * 10) / 10}
else
  redis.call('DEL', dedupKey)
  return {0, 0}
end
```

### 4.6 配額耗盡回覆

| Update 類型 | 配額耗盡時的回覆 |
|------------|-------------|
| `message` | Gatekeeper 直接回覆（使用 Reply Proxy 或 Platform Bot Token）：「您的每日配額已用完。重置時間：{resetAt}。」 |
| `callback_query` | `answerCallbackQuery` 彈出 toast：「配額已用完，明天再試」 |

---

## 5. Gatekeeper 請求處理流程（強化版）

整合上述三項安全強化後的完整請求流程：

```mermaid
flowchart TB
    REQ["POST /wh/{botId}"] --> SECRET["Webhook Secret 驗證\n(§2)"]
    SECRET -->|"失敗"| R403["403 Forbidden"]
    SECRET -->|"通過"| PARSE["解析 Update 類型"]

    PARSE -->|"message /start"| BIND["Deep Link 綁定流程\n(不計配額)"]
    PARSE -->|"my_chat_member"| MEMBER["成員變更處理\n(不計配額)"]
    PARSE -->|"callback_query confirm:*"| CONFIRM_FWD["轉發到 OpenClaw\n(不計配額)"]
    PARSE -->|"message / callback_query"| ROUTE["路由解析"]

    ROUTE --> DEDUP["Update 去重\n(Redis SETNX)"]
    DEDUP -->|"重複"| R200["200 OK (skip)"]
    DEDUP -->|"新"| QUOTA["配額檢查\n(Redis Lua, §4.5)"]

    QUOTA -->|"quota_exceeded"| QUOTA_MSG["回覆配額耗盡訊息\n(透過 Reply Proxy)"]
    QUOTA -->|"allowed"| FORWARD["轉發 Update\n到 OpenClaw (6PN)"]

    FORWARD --> RESP["200 OK"]
```

### 5.1 Hono 路由結構

```typescript
const app = new Hono();

app.get("/healthz", (c) => c.text("ok"));
app.get("/readyz", readinessCheck);

app.post("/wh/:botId", webhookSecretVerify, handleWebhook);

app.post("/reply/:botId", requireInternal6PN, handleReplyProxy);

export default app;
```

### 5.2 requireInternal6PN 中間件

Reply Proxy 端點僅接受 6PN 內網請求：

```typescript
const requireInternal6PN = createMiddleware(async (c, next) => {
  const remoteAddr = c.req.header("Fly-Client-IP") ?? c.env?.remoteAddr;
  if (!isInternal6PNAddress(remoteAddr)) {
    return c.json({ ok: false, error: "external_access_denied" }, 403);
  }
  await next();
});

function isInternal6PNAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr.startsWith("fdaa:") || addr === "127.0.0.1" || addr === "::1";
}
```

---

## 6. 資料結構與儲存

### 6.1 Redis 新增 Key

| Key | 用途 | TTL |
|-----|------|:---:|
| `reply-token:{token}` | Reply Token → Machine/User 映射（Hash） | 無（持久，隨 Machine 生命週期） |
| `wh-secret:{botId}` | BYOB Webhook Secret 快取 | 3600s |

### 6.2 Supabase 表修改

`instances` 表新增欄位：

| 欄位 | 型別 | 說明 |
|------|------|------|
| `reply_token` | `TEXT` | Reply Proxy Token（明文，僅 Orchestrator 和 Gatekeeper 使用） |

### 6.3 Orchestrator 佈建流程修改

在現有佈建流程的環境變數注入步驟：

```typescript
const replyToken = generateSecureToken(32);

await db.from("instances")
  .update({ reply_token: replyToken })
  .eq("user_id", userId);

await redis.hset(`reply-token:${replyToken}`, {
  userId,
  machineId,
  botId,
  chatId: String(telegramUserId),
  createdAt: String(Date.now()),
});

const env: Record<string, string> = {
  HOME: "/home/node",
  OPENCLAW_GATEWAY_TOKEN: gatewayToken,
  REPLY_PROXY_TOKEN: replyToken,
};

if (botType === "platform") {
  env.TELEGRAM_API_URL = `http://iclaw-gk.internal:8082/reply/${botId}`;
} else {
  env.TELEGRAM_BOT_TOKEN = byobBotToken;
}
```

---

## 7. Phase 分期路線圖

### Phase 0（立即）：Webhook 簽名驗證

| 項目 | 說明 | 估時 |
|------|------|:----:|
| 新增 `webhookSecretVerify` 中間件 | 含 timing-safe 比較 | 0.5d |
| 修改 `setWebhook` 注入 `secret_token` | Orchestrator + Portal API BYOB 註冊 | 0.5d |
| 遷移現有 Bot | 對已部署 Bot 執行 `setWebhook` 更新 | 0.5d |
| 移除容忍邏輯 | 確認全部 Bot 更新後，強制驗證 | 0.5d |

### Phase 1-A：Reply Proxy + 配額策略

| 項目 | 說明 | 估時 |
|------|------|:----:|
| 實作 `POST /reply/{botId}` 端點 | Method 白名單 + Token 驗證 + chat_id 範圍驗證 | 2d |
| 實作 `requireInternal6PN` 中間件 | 6PN 來源驗證 | 0.5d |
| Reply Token 管理 | 生成、Redis 儲存、Orchestrator 注入 | 1d |
| OpenClaw 端整合 | grammY 自訂 API root 設定（`openclaw.json` config.patch） | 1d |
| 佈建流程修改 | 條件注入 Reply Proxy URL 或 Bot Token | 1d |
| Callback Query 配額策略 | Update 類型分類 + 配額權重 + Lua Script 修改 | 1d |
| 配額耗盡回覆 | Message 和 Callback Query 兩種回覆格式 | 0.5d |

### Phase 1-B：強化與監控

| 項目 | 說明 | 估時 |
|------|------|:----:|
| Reply Proxy 請求日誌 | 記錄所有 Reply Proxy 呼叫（method、chatId、status） | 0.5d |
| Rate Limiting | Reply Proxy 每 Machine 限流（100 req/min） | 0.5d |
| 監控告警 | Reply Proxy 錯誤率、延遲 P95 告警 | 0.5d |

### Phase 2：BYOB 統一 Reply Proxy

| 項目 | 說明 |
|------|------|
| BYOB Bot 走 Reply Proxy | 所有 Bot（含 BYOB）統一走 Reply Proxy，Machine 不再持有任何 Bot Token |
| Reply Proxy 多媒體處理 | 支援 file upload proxy（`sendPhoto` 等帶 multipart body 的方法） |
