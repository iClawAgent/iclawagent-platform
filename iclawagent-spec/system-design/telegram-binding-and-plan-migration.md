# iClawAgent Telegram Bot 策略重構：帳號綁定與 BYOB 設計

> Review timestamp: 2026-06-23
> Review result: Design decisions (tier/BYOB decoupling, deep-link binding, unified route:platform/route:byob routing, by-need BYOB token decryption, envelope encryption) are all implemented and accurate. Naming-level drift only: doc's pseudo-SQL/diagrams use `users`/`user_telegram_bots`/`userId`/`bot_token_encrypted`, but real code uses `members`/`member_telegram_bots`/`memberId`/`bot_token_enc`; route field is `openclawEndpoint` not `openclawWebhookUrl`; §3.5 inline handler is illustrative (real flow splits middleware secret check + processDeepLink and forwards via Orchestrator exec on Zeabur); 'Fly Secrets' for platform token is historical residue under Zeabur.
> Primary code references: packages/gatekeeper/src/routes/webhook.ts; packages/gatekeeper/src/services/routing.ts; packages/gatekeeper/src/services/deep-link.ts; packages/gatekeeper/src/routes/reply-proxy.ts; packages/portal-api/src/routes/telegram.ts; supabase/migrations/00001_initial_schema.sql; packages/shared/src/config.ts


> **本文件為架構變更提案**，將原有「`free` 共用 Bot / `plus`、`pro` 專屬 Bot」策略，重構為「所有用戶預設共用 Bot + 可選自建 Bot（BYOB）」，Bot 選擇與配額等級（由管理員指定）完全脫鉤。
>
> 文件日期：2026-03-17
> 狀態：架構變更提案（Phase 1 前必須決議）
> 取代：原 `shared/dedicated` Bot 策略基線（2026-02-28）
>
> 相關文件：
> - iClawAgent Telegram 整合方案 (not included in this public snapshot)
> - [iClawAgent Telegram 時序圖](./archive/telegram-integration-sequence-diagrams.md)
> - [iClawAgent 系統設計可行性分析](./archive/iClawAgent-system-design-feasibility.md)
> - [iClawAgent C4 架構](./iClawAgent-c4-architecture.md)
> - [金鑰與機密管理設計](./security-key-management.md)
> - 用戶旅程異常路徑 (not included in this public snapshot)
> - [審查報告](../review/iClawAgent-review-report.md)

## 目錄

1. [變更動機](#1-變更動機)
2. [新 Bot 策略總覽](#2-新-bot-策略總覽)
3. [Portal ↔ Telegram 帳號綁定（Deep Link）](#3-portal--telegram-帳號綁定deep-link)
   - [3.1 問題回顧](#31-問題回顧)
   - [3.2 Deep Link 綁定方案](#32-deep-link-綁定方案)
   - [3.3 共用 Bot 綁定時序圖](#33-共用-bot-綁定時序圖)
   - [3.4 BYOB 綁定時序圖](#34-byob-綁定時序圖)
   - [3.5 Gatekeeper 綁定處理邏輯](#35-gatekeeper-綁定處理邏輯)
   - [3.6 異常場景](#36-異常場景)
4. [BYOB 安全設計](#4-byob-安全設計)
   - [4.1 Token 驗證流程](#41-token-驗證流程)
   - [4.2 Token 儲存與加密](#42-token-儲存與加密)
   - [4.3 Webhook 生命週期管理](#43-webhook-生命週期管理)
   - [4.4 風險分析與緩解](#44-風險分析與緩解)
5. [等級調整：Bot 不遷移](#5-等級調整bot-不遷移)
6. [Gatekeeper 路由架構變更](#6-gatekeeper-路由架構變更)
7. [資料模型](#7-資料模型)
8. [共用 Bot vs BYOB 優缺點（面向使用者的說明）](#8-共用-bot-vs-byob-優缺點面向使用者的說明)
9. [現有文件影響清單](#9-現有文件影響清單)
10. [Phase 規劃](#10-phase-規劃)

---

## 1. 變更動機

原有策略（2026-02-28 基線）：

```
free  → 強制使用共用 Bot（shared）
plus  → 分配專屬 Bot（dedicated，從 Bot Pool 分配）
pro   → 分配專屬 Bot（dedicated）或自建 Bot
```

此策略引發三個結構性問題：

| 問題 | 影響 | 出處 |
|------|------|------|
| **等級調整需遷移 Bot** | `free`→`plus` 需從 shared 切換到 dedicated，使用者體驗斷裂（換 Bot、重新綁定、對話窗切換） | [審查報告 §2.2](../review/iClawAgent-review-report.md) |
| **需預建大量 Dedicated Bot Pool** | BotFather 無法程式化建立 Bot（手動 `/newbot`），每帳號限約 20 個；Pool 管理、水位監控、回收等營運成本高 | Telegram 方案 §Bot 池管理 (not included in this public snapshot) |
| **Bot 綁等級增加架構複雜度** | Gatekeeper 路由需區分 shared/dedicated 兩種模式；佈建流程分支多；配額計算與 Bot 模式耦合 | [系統設計 §2.2/§4.4](./archive/iClawAgent-system-design-feasibility.md) |

**重構核心思路**：Bot 是「通訊管道」，不是「產品功能」。等級應控制配額、模型、功能，而非通訊管道的品牌與身份。

---

## 2. 新 Bot 策略總覽

### 核心原則：Bot 選擇與等級完全脫鉤

```
所有等級（free / plus / pro）
  ├── 預設：使用平台共用 Bot（@example_shared_bot）→ 零設定，立即可用
  └── 可選：自建 Bot（BYOB）→ 自訂品牌，使用者自行在 BotFather 建立並貼回 Token
```

### 新舊策略比較

| 面向 | 舊策略（shared/dedicated） | 新策略（共用 + BYOB） |
|------|--------------------------|----------------------|
| `free` Bot | 共用（強制） | 共用（預設） |
| `plus` Bot | 專屬（從 Pool 分配） | 共用（預設）或 BYOB |
| `pro` Bot | 專屬（Pool 或自建） | 共用（預設）或 BYOB |
| **等級調整時 Bot 遷移** | **需要**（shared↔dedicated 切換） | **不需要**（Bot 不變） |
| Dedicated Bot Pool | 需要（預建 50-1000+ Bot） | **不需要** |
| BotFather 手動作業 | 大量（建立 Pool） | 極少（僅共用 Bot 1-3 個） |
| Gatekeeper 路由邏輯 | 雙模式（shared/dedicated 分支） | 統一（共用 Bot by telegramUserId；BYOB by botId） |
| 使用者品牌客製 | `plus`/`pro` 才有（且由平台命名） | **任何等級**都可自建（使用者完全控制名稱） |
| 營運複雜度 | 高（Pool 管理、水位監控、回收、命名） | 低（僅需維護 1-3 個共用 Bot） |

### 等級控制的範圍（與 Bot 無關）

| 控制項 | `free` | `plus` | `pro` |
|--------|------|------|-----|
| 每日對話次數 | 8 asks/day | 高額或無硬上限 | 更高 + 優先隊列 |
| LLM 模型 | 平台提供（GPT-4.1 nano） | BYOK | BYOK + 高級模型路由 |
| Skills 數量 | 基礎 | 進階 | 全部 |
| 通道數量 | 僅 Telegram | Telegram + WebChat | 多通道 |
| BYOB 支援 | ✅（同 `plus`/`pro`） | ✅ | ✅ |

---

## 3. Portal ↔ Telegram 帳號綁定（Deep Link）

### 3.1 問題回顧

使用者在 Portal（瀏覽器）註冊，系統在佈建完成時不知道其 Telegram User ID。Gatekeeper 路由需要 `telegramUserId` 來區分共用 Bot 上的不同使用者。

```
Portal 註冊 → 佈建完成 → Portal 顯示 Bot → 使用者到 Telegram 點 Start
                                                    │
                                    此時系統才首次看到 from.id
```

**解法**：Telegram 原生 Deep Link 機制。

### 3.2 Deep Link 綁定方案

```
https://t.me/{botUsername}?start={linkToken}
```

使用者點擊後，Telegram 自動發送 `/start {linkToken}`，系統藉此完成 Portal 帳號與 Telegram 身份的綁定。

**linkToken 特性：**

| 屬性 | 值 | 理由 |
|------|---|------|
| 格式 | 32 字元 URL-safe base64 | Telegram start parameter 限制 64 字元 |
| 使用次數 | 一次性（綁定後立即銷毀） | 防止連結被分享後被他人綁定 |
| TTL | 24 小時 | 給使用者足夠時間完成綁定 |
| 產生時機 | 佈建完成 / Portal 主動「重新取得連結」 | 支援首次綁定與重綁 |

### 3.3 共用 Bot 綁定時序圖

適用於所有使用預設共用 Bot 的使用者（不論 `free` / `plus` / `pro`）。

```mermaid
sequenceDiagram
    participant User
    participant Portal as iClawAgent Portal
    participant DB as Supabase DB
    participant TgApp as Telegram App
    participant TgAPI as Telegram API
    participant GK as Gatekeeper
    participant Redis as Upstash Redis

    Note over User,Redis: === Portal 佈建完成 ===

    Portal->>DB: INSERT telegram_link_tokens<br/>(linkToken, memberId, botType="platform",<br/>botUsername="example_shared_bot", expiresAt)
    Portal-->>User: 顯示「開始使用 AI 助理」<br/>+ 按鈕: t.me/example_shared_bot?start={linkToken}

    Note over User,Redis: === 使用者點擊 Deep Link ===

    User->>TgApp: 點擊 Deep Link
    TgApp->>TgAPI: /start {linkToken}
    TgAPI->>GK: POST /wh/example_shared_bot<br/>(Update: text="/start {linkToken}", from.id=987654321)

    GK->>GK: 偵測 /start 指令，提取 linkToken
    GK->>DB: 查詢 telegram_link_tokens WHERE token={linkToken}
    DB-->>GK: { memberId: "mbr_abc", botType: "platform" }

    GK->>Redis: HSET route:platform:987654321<br/>{ memberId: "mbr_abc", openclawEndpoint: "...", ... }
    GK->>DB: UPDATE members SET telegram_user_id=987654321
    GK->>DB: DELETE FROM telegram_link_tokens WHERE token={linkToken}

    GK->>TgAPI: sendMessage(chat_id,<br/>"✅ 綁定成功！我是你的 AI 助理，有什麼可以幫你的？")
    TgAPI-->>User: 收到歡迎訊息
```

### 3.4 BYOB 綁定時序圖

使用者選擇自建 Bot 時，先在 Portal 貼入 Token，系統驗證後設定 Webhook 並產生 Deep Link。

> 程式碼參考：BYOB 端點實作於 `packages/portal-api/src/routes/telegram.ts`（`POST/DELETE /telegram/byob`、`POST /telegram/link`：getMe + setWebhook 驗證、`encrypt()` 寫入 `member_telegram_bots.bot_token_enc`、Redis `byobtoken:` 與 `route:byob` 種子）；Deep Link 綁定流程於 `packages/gatekeeper/src/services/deep-link.ts`（`processDeepLink` 驗證 `telegram_link_tokens`、寫入 `members.telegram_user_id` + `telegram_bot_type`、寫路由 hash、呼叫 Orchestrator `/instances/:id/telegram-bind`、消費 token）。

```mermaid
sequenceDiagram
    participant User
    participant Portal as iClawAgent Portal
    participant API as Portal API
    participant DB as Supabase DB
    participant TgAPI as Telegram API
    participant TgApp as Telegram App
    participant GK as Gatekeeper
    participant Redis as Upstash Redis
    participant Machine as OpenClaw Machine

    Note over User,Machine: === Portal BYOB 設定 ===

    User->>Portal: 在「Bot 設定」頁面貼入自建 Bot Token
    Portal->>API: POST /api/user/telegram-bot<br/>{ botToken: "7123456:AAH..." }

    API->>TgAPI: GET /bot{token}/getMe
    TgAPI-->>API: { ok: true, result: { id: 12345, username: "my_custom_bot" } }
    Note over API: ✅ Token 有效，取得 botId 和 username

    API->>TgAPI: POST /bot{token}/setWebhook<br/>{ url: "https://gk.iclawagent.com/wh/my_custom_bot",<br/>  secret_token: generatedWebhookSecret }
    TgAPI-->>API: { ok: true }

    API->>DB: INSERT member_telegram_bots<br/>(memberId, bot_token_enc, botUsername,<br/>botId, webhookSecret, status="active")

    API->>Machine: config.patch<br/>{ channels: { telegram: { botToken: userBotToken } } }
    Machine->>Machine: Gateway restart (~2-3s)

    API->>Redis: HSET route:byob:my_custom_bot<br/>{ memberId, openclawEndpoint, webhookSecret, ... }

    API->>DB: INSERT telegram_link_tokens<br/>(linkToken, memberId, botType="byob",<br/>botUsername="my_custom_bot", expiresAt)

    API-->>Portal: { success: true, deepLink: "t.me/my_custom_bot?start={linkToken}" }
    Portal-->>User: 「Bot 設定完成！」<br/>+ 「開啟你的 Bot」按鈕<br/>t.me/my_custom_bot?start={linkToken}

    Note over User,Machine: === 使用者點擊 Deep Link ===

    User->>TgApp: 點擊 Deep Link
    TgApp->>TgAPI: /start {linkToken}
    TgAPI->>GK: POST /wh/my_custom_bot<br/>(Update: text="/start {linkToken}", from.id=987654321)

    GK->>GK: handleDeepLink
    GK->>DB: 查詢 linkToken → memberId
    GK->>Redis: HSET route:byob:my_custom_bot<br/>telegramUserId=987654321
    GK->>DB: UPDATE members SET telegram_user_id=987654321
    GK->>DB: DELETE linkToken

    GK->>TgAPI: sendMessage("✅ 綁定成功！")
    TgAPI-->>User: 收到歡迎訊息
```

### 3.5 Gatekeeper 綁定處理邏輯

> 程式碼參考：實際實作於 `packages/gatekeeper/src/routes/webhook.ts`。下方為示意（illustrative）版本，把 secret 驗證、deep-link、`resolveRoute`、轉發都寫在同一個 handler 內；真實程式碼將這些拆開：Webhook Secret 由 middleware `verifyWebhookSecret(botId, header)` 驗證、deep link 在 route resolution 之前由 `processDeepLink()` 攔截。轉發路徑亦非直連 OpenClaw——依 `AGENTS.md` invariant，Zeabur 上經 `buildOrchestratorUrl(/instances/:id/telegram-webhook)` exec 轉發，Fly 路徑則 POST 到 sidecar `/telegram-webhook`。

```typescript
app.post("/wh/:botId", async (c) => {
  const { botId } = c.req.param();
  const update = await c.req.json();

  // 0. 驗證 Webhook Secret（見 gatekeeper-security-hardening-design §2）
  const incomingSecret = c.req.header("X-Telegram-Bot-Api-Secret-Token");
  const expectedSecret = isPlatformBot(botId)
    ? env.PLATFORM_WEBHOOK_SECRET
    : await getByobWebhookSecret(botId);
  if (!incomingSecret || incomingSecret !== expectedSecret) {
    return c.json({ ok: false, error: "invalid_webhook_secret" }, 403);
  }

  const msg = update.message;
  const fromId = msg?.from?.id ?? update.callback_query?.from?.id;

  if (msg?.text?.startsWith("/start ")) {
    const linkToken = msg.text.slice(7).trim();
    if (linkToken) {
      return handleDeepLink(c, botId, fromId, msg.chat.id, linkToken);
    }
  }

  const route = await resolveRoute(botId, fromId);

  if (!route) {
    return sendUnboundMessage(c, botId, msg?.chat?.id ?? update.callback_query?.message?.chat?.id);
  }

  // 正常流程：配額檢查 → 轉發
  return processMessage(c, route, update);
});

async function resolveRoute(
  botId: string,
  telegramUserId: number,
): Promise<UserRoute | null> {
  // BYOB：botId 為使用者自建 Bot 的 username，1:1 對應
  const byobRoute = await redis.hgetall(`route:byob:${botId}`);
  if (byobRoute?.userId) {
    return byobRoute as UserRoute;
  }

  // 平台共用 Bot：以 telegramUserId 區分使用者
  const platformRoute = await redis.hgetall(`route:platform:${telegramUserId}`);
  if (platformRoute?.userId) {
    return platformRoute as UserRoute;
  }

  return null;
}
```

> 程式碼參考：實作的 `resolveRoute` 及其 Supabase fallback 位於 `packages/gatekeeper/src/services/routing.ts`，讀取 `members`/`member_telegram_bots`，使用 `REDIS_KEYS.routePlatform`/`routeByob`（定義於 `packages/shared/src/config.ts`），且 `UserRoute`/`RedisRouteHash` 以 `memberId` 為鍵（非 `userId`）。

**路由 Key 設計：**

| Bot 類型 | Redis Key | 查詢方式 | 說明 |
|---------|-----------|---------|------|
| 共用 Bot（platform） | `route:platform:{telegramUserId}` | 從 Update 的 `from.id` 查詢 | 多使用者共用同一 Bot，以 telegramUserId 區分 |
| 自建 Bot（byob） | `route:byob:{botUsername}` | 從 URL path 的 `botId` 查詢 | 1:1 對應，botUsername 即可定位 |

### 3.6 異常場景

| 場景 | 觸發條件 | 系統行為 | 使用者看到 |
|------|---------|---------|-----------|
| **Deep Link 過期** | linkToken 超過 24h TTL | 拒絕綁定 | 「此連結已失效。請到 Portal 重新取得連結。」 |
| **Deep Link 重複使用** | linkToken 已被消費 | 查無記錄 | 「此連結已失效。請到 Portal 重新取得連結。」 |
| **同帳號換 Telegram** | 新 Telegram 帳號點擊 Deep Link，但舊帳號已綁定 | 拒絕綁定 | 「此帳號已綁定其他 Telegram 帳號。請到 Portal 解除綁定後重試。」 |
| **未註冊者搜到共用 Bot** | 陌生人向共用 Bot 發訊息 | 查無路由 | 「歡迎！請先到 portal.iclawagent.com 註冊，完成後點擊 Portal 上的連結回來。」 |
| **未註冊者搜到 BYOB** | 陌生人向他人自建 Bot 發訊息 | 查到 BYOB route 但 `telegramUserId` 不匹配 | 「此 Bot 為私人使用。」 |
| **純 /start（無 payload）** | 使用者手動輸入 /start | 無 linkToken | 同「未綁定」引導訊息 |
| **BYOB Token 無效** | Portal 驗證失敗（getMe 錯誤） | 拒絕儲存 | Portal：「Bot Token 無效，請確認是否正確複製。」 |
| **BYOB Bot 已被其他服務 setWebhook** | setWebhook 成功但覆蓋了其他 webhook | setWebhook 前警告 | Portal：「此 Bot 目前已設定 Webhook 指向其他服務，繼續將會覆蓋。確定嗎？」 |
| **Portal 重新產生 Deep Link** | 使用者點「重新取得連結」 | 舊 token 作廢，產新 token | Portal 顯示新 Deep Link |

---

## 4. BYOB 安全設計

### 4.1 Token 驗證流程

使用者貼入 Bot Token 時，Portal API 執行以下驗證：

```typescript
async function validateAndSetupBYOB(
  userId: string,
  botToken: string,
): Promise<BYOBSetupResult> {
  // Step 1: 驗證 Token 有效性
  const getMeRes = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
  const getMe = await getMeRes.json();
  if (!getMe.ok) {
    throw new ValidationError("BOT_TOKEN_INVALID", "Bot Token 無效，請確認是否正確複製。");
  }

  const { id: botId, username: botUsername } = getMe.result;

  // Step 2: 檢查此 Bot 是否已被其他 iClawAgent 用戶使用
  const existing = await db
    .from("member_telegram_bots")
    .select("user_id")
    .eq("bot_id", botId)
    .eq("status", "active")
    .single();

  if (existing && existing.user_id !== userId) {
    throw new ValidationError("BOT_ALREADY_USED", "此 Bot 已被其他用戶使用。");
  }

  // Step 3: 檢查目前的 Webhook 狀態
  const webhookRes = await fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`);
  const webhookInfo = await webhookRes.json();
  const hasExistingWebhook = webhookInfo.result?.url && webhookInfo.result.url.length > 0;

  // Step 4: 產生 webhookSecret 並設定 Webhook
  const webhookSecret = crypto.randomBytes(32).toString("hex");
  const webhookUrl = `https://gk.iclawagent.com/wh/${botUsername}`;

  await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query", "edited_message"],
    }),
  });

  return {
    botId,
    botUsername,
    webhookSecret,
    webhookUrl,
    hadExistingWebhook: hasExistingWebhook,
  };
}
```

### 4.2 Token 儲存與加密

BYOB Token 與使用者的 LLM API Key 採用相同的加密策略（Envelope Encryption），參考 [金鑰與機密管理設計](./security-key-management.md)：

> 程式碼參考：Reply Proxy（`packages/gatekeeper/src/routes/reply-proxy.ts`）按需（by-need）從 Orchestrator 解析 BYOB Token，並以 Redis（`byobtoken:`）快取，印證 Gatekeeper 不在路由表中持久化 BYOB Token。下方 pseudo-code 中的 `https://api.telegram.org` 屬示意；實際所有 Telegram API base URL 皆透過 `telegramApiBase()`（`packages/shared/src/config.ts:320`，可由 `TELEGRAM_API_BASE` 覆寫的測試 seam）包裝。

```
Master Key (MK) → 加密 → Data Encryption Key (DEK, 每用戶一把) → 加密 → Bot Token
```

| 面向 | 策略 |
|------|------|
| 加密方式 | 以用戶 DEK 加密（AES-256-GCM），與 LLM API Key 和 OAuth Token 相同層級 |
| 儲存位置 | Supabase `member_telegram_bots.bot_token_enc` |
| 解密場景 | Orchestrator 佈建/設定 OpenClaw Machine 時解密並注入環境變數 |
| 存取控制 | Portal API 僅能寫入加密後的值；Gatekeeper **不持有** BYOB Token（路由不需要 token） |
| 輪替 | 使用者可在 Portal 更新 Token（BotFather `/token` 重生成後） |

**關鍵安全差異：Gatekeeper 如何存取 Bot Token？**

| Bot 類型 | Gatekeeper 持有 Token？ | Token 來源 | 用途 |
|---------|:---:|---------|------|
| 共用 Bot（platform） | ✅ | 環境變數（由 `getPlatformBotToken()` 讀取，見 `packages/gatekeeper/src/services/telegram.ts`；「Fly Secrets」為 Zeabur 方向下的歷史殘留） | 發送綁定引導訊息、配額耗盡回覆 |
| 自建 Bot（byob） | ❌ | Supabase（加密儲存，Orchestrator 注入 Machine） | Gatekeeper 不直接用；OpenClaw Machine 持有 |

但 Gatekeeper 在某些場景需要用 BYOB 的 Token 發送系統訊息（如配額耗盡提示、冷啟動等待訊息）。解法：

**方案 A（推薦）：Gatekeeper 維護 BYOB Token 快取**

Gatekeeper 在首次轉發訊息時，從路由表取得加密 Token 並快取於記憶體中。Token 只用於發送系統級訊息（非 Agent 回覆），且快取設 TTL（1 小時）。

```typescript
// Gatekeeper 系統訊息發送（共用 + BYOB 統一介面）
async function sendSystemMessage(
  route: UserRoute,
  chatId: number,
  text: string,
  replyMarkup?: InlineKeyboard,
): Promise<void> {
  const botToken = route.botType === "platform"
    ? getPlatformBotToken()  // env var（「Fly Secret」為歷史殘留）
    : await getBYOBToken(route.memberId);  // 按需解密 + 快取

  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, reply_markup: replyMarkup }),
  });
}
```

### 4.3 Webhook 生命週期管理

| 事件 | 操作 | 說明 |
|------|------|------|
| 使用者設定 BYOB | `setWebhook(url, secret_token, allowed_updates)` | 指向 Gatekeeper |
| 使用者更換 Token | `deleteWebhook`（舊）→ `setWebhook`（新）| 原子切換 |
| 使用者切回共用 Bot | `deleteWebhook` | 移除 BYOB webhook；共用 Bot 路由自動生效 |
| 使用者刪除帳號 | `deleteWebhook` | 清理 BYOB webhook |
| 使用者在 BotFather 撤銷 Token | Webhook 自動失效 | Gatekeeper 收不到 Update；Portal 顯示 Bot 離線 |

### 4.4 風險分析與緩解

| 風險 | 嚴重度 | 機率 | 緩解策略 |
|------|:---:|:---:|---------|
| **BYOB Token 洩漏** | 高 | 低 | Envelope Encryption 加密儲存；Gatekeeper 記憶體快取設 TTL；Token 不寫入日誌 |
| **使用者貼入他人 Bot Token** | 中 | 低 | `getMe` 驗證 + `getWebhookInfo` 提示已有 webhook；同一 botId 不可被兩個用戶綁定 |
| **BYOB Bot 被 Telegram 封禁** | 低 | 低 | 僅影響該使用者自己；不影響共用 Bot 或其他使用者 |
| **使用者停止維護自建 Bot** | 低 | 中 | Portal 定期檢查 Bot 可達性（`getMe`）；離線時提示使用者 |
| **共用 Bot 被封禁** | 高 | 低 | 維護 2-3 個備援共用 Bot；嚴格內容過濾；Phase 0-1 僅限 private chat |

---

## 5. 等級調整：Bot 不遷移

**這是新策略最大的簡化。** Bot 選擇與等級完全脫鉤，等級調整時只更新配額與功能，不觸及 Bot。

### `free` 調整為 `plus`/`pro`

```mermaid
sequenceDiagram
    participant User
    participant Portal
    participant Orch as Orchestrator
    participant Redis as Upstash Redis
    participant Machine as OpenClaw Machine

    Note over Portal: 管理員調整等級

    Portal->>Orch: upgradePlan(userId, "starter")

    Orch->>Redis: HSET quota:{userId}<br/>{ plan: "starter", dailyLimit: -1 }
    Orch->>Machine: config.patch<br/>{ quotaPlan: "starter", features: [...] }
    Machine->>Machine: Gateway restart (~2-3s)

    Orch-->>Portal: 調整完成
    Portal-->>User: 「等級已調整，新配額已生效。」

    Note over User: Bot 不變，Telegram 對話窗不變
    Note over User: 使用者繼續在同一 Bot 對話
```

### `plus`/`pro` 調整為 `free`

```mermaid
sequenceDiagram
    participant User
    participant Portal
    participant Orch as Orchestrator
    participant Redis as Upstash Redis
    participant Machine as OpenClaw Machine

    Note over Portal: 管理員調整等級

    Portal->>Orch: downgradePlan(userId, "free_trial")

    Orch->>Redis: HSET quota:{userId}<br/>{ plan: "free_trial", dailyLimit: 8 }
    Orch->>Machine: config.patch<br/>{ quotaPlan: "free_trial", features: [...] }
    Machine->>Machine: Gateway restart (~2-3s)

    Orch-->>Portal: 調整完成
    Portal-->>User: 「等級已變更為 free。每日 8 次對話。」

    Note over User: Bot 不變，BYOB 用戶繼續用自建 Bot
    Note over User: 共用 Bot 用戶繼續用共用 Bot
```

**與舊策略的比較：**

| | 舊策略（shared→dedicated 遷移） | 新策略（Bot 不遷移） |
|---|---|---|
| 等級調整需要的操作 | 分配/回收 Bot、setWebhook/deleteWebhook、config.patch、路由切換、Deep Link 重新綁定 | 僅 config.patch 更新配額 |
| 使用者感知 | 必須換 Bot、重新綁定、對話窗切換 | 完全無感，繼續在同一 Bot 對話 |
| 對話歷史 | Machine 不變但 Bot 對話窗切換（Telegram 端為不同聊天） | 完全保留在同一 Telegram 對話中 |
| 實作複雜度 | 高（佈建流程分支 + 遷移時序 + 舊 Bot 引導 + 變更通知） | 低（僅更新配額） |
| 失敗回滾 | 複雜（多步驟需逐一回滾） | 簡單（Redis + config.patch） |

---

## 6. Gatekeeper 路由架構變更

### 舊架構 vs 新架構

**舊架構（雙模式）：**

```
POST /wh/{botId}
  ├── botId 是 shared Bot？ → route:bot:{botId}:user:{fromId}
  └── botId 是 dedicated Bot？ → route:bot:{botId}
```

**新架構（統一模式）：**

```
POST /wh/{botId}
  ├── botId 是平台共用 Bot？ → route:platform:{fromId}
  └── botId 是 BYOB？ → route:byob:{botId}
```

### 路由查詢流程

```mermaid
flowchart TB
    Update["POST /wh/{botId}"] --> StartCheck{"/start 指令？"}

    StartCheck -->|"是（含 linkToken）"| DeepLink["handleDeepLink<br/>綁定 telegramUserId → userId"]
    StartCheck -->|"否"| RouteResolve["resolveRoute(botId, fromId)"]

    RouteResolve --> IsPlatform{"botId = 平台 Bot？"}
    IsPlatform -->|"是"| PlatformLookup["Redis: route:platform:{fromId}"]
    IsPlatform -->|"否"| BYOBLookup["Redis: route:byob:{botId}"]

    PlatformLookup --> Found{"找到路由？"}
    BYOBLookup --> Found

    Found -->|"否"| Unbound["回覆引導訊息<br/>（請到 Portal 註冊/綁定）"]
    Found -->|"是"| QuotaCheck["配額檢查"]
    QuotaCheck -->|"通過"| Forward["轉發到 OpenClaw<br/>（6PN 內網）"]
    QuotaCheck -->|"耗盡"| QuotaMsg["回覆配額耗盡訊息"]
```

### 路由表結構（簡化）

```typescript
// 實作見 packages/shared/src/types.ts（UserRoute / RedisRouteHash）
interface UserRoute {
  memberId: string;
  telegramUserId: number;
  botType: "platform" | "byob";
  botUsername: string;
  openclawEndpoint: string;
  openclawWebhookSecret: string;
  webhookSecret: string;
  plan: "free_trial" | "starter" | "pro";
  instanceId: string;
  provider: string;
  publicEndpoint: string | null;
}
```

相比舊結構，移除了 `botMode: "shared" | "dedicated"` 和 `botToken`（Gatekeeper 不再需要在路由表中存放 BYOB token，改為按需解密）。實作的 `UserRoute` 以 `memberId` 為鍵（非 `userId`），OpenClaw 端點欄位為 `openclawEndpoint`（非 `openclawWebhookUrl`），並另含 `webhookSecret`、`instanceId`、`provider`、`publicEndpoint`（見 `packages/gatekeeper/src/services/routing.ts` 的 `toUserRoute`/`cacheRoute`）。

---

## 7. 資料模型

### telegram_link_tokens（綁定用，與前版相同概念但簡化）

> 權威 schema 見 `supabase/migrations/00001_initial_schema.sql`；下方為示意版，實作以 `member_id` 參照 `members(id)`（`telegram_link_tokens` 為 Portal/member 網域表，非 backoffice `users` 表）。

```sql
CREATE TABLE telegram_link_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token VARCHAR(64) UNIQUE NOT NULL,
  member_id UUID NOT NULL REFERENCES members(id),
  bot_type VARCHAR(16) NOT NULL CHECK (bot_type IN ('platform', 'byob')),
  bot_username VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_link_tokens_token ON telegram_link_tokens(token);
CREATE INDEX idx_link_tokens_member ON telegram_link_tokens(member_id);
```

### member_telegram_bots（BYOB 專用）

> 權威 schema 見 `supabase/migrations/00001_initial_schema.sql`。實作的表名為 `member_telegram_bots`，以 `member_id` 為鍵，token 欄位為 `bot_token_enc`，並使用 `byob_status` enum（`active`/`disconnected`/`token_invalid`）與 TEXT 欄位（非 VARCHAR）。下方為示意版。

```sql
CREATE TYPE byob_status AS ENUM ('active', 'disconnected', 'token_invalid');

CREATE TABLE member_telegram_bots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  bot_id BIGINT NOT NULL,
  bot_username TEXT NOT NULL,
  bot_token_enc TEXT NOT NULL,
  webhook_secret TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  status byob_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_member_telegram_bots_member UNIQUE (member_id),
  CONSTRAINT uq_member_telegram_bots_bot    UNIQUE (bot_id)
);

CREATE INDEX idx_member_telegram_bots_username ON member_telegram_bots(bot_username);
```

**約束說明：**

- `UNIQUE (member_id)`：每個使用者最多一個 BYOB Bot
- `UNIQUE (bot_id)`：同一個 Bot 不可被多個使用者綁定

### members 表新增欄位

> 這些 Telegram 欄位定義在 `members` 表（Portal/member 網域），而非 backoffice 的 `users` 表（admin 帳號，無 Telegram 欄位）。deep-link 綁定與路由皆讀寫 `members`。實作直接在 `members` 表上定義 `telegram_user_id BIGINT UNIQUE` 與 `telegram_bot_type bot_type NOT NULL DEFAULT 'platform'`（見 `supabase/migrations/00001_initial_schema.sql`）。

```sql
ALTER TABLE members ADD COLUMN telegram_user_id BIGINT UNIQUE;
ALTER TABLE members ADD COLUMN telegram_bot_type bot_type NOT NULL DEFAULT 'platform';
-- bot_type enum: ('platform', 'byob')
```

### 移除的資料結構

舊策略的以下結構不再需要：

| 移除項目 | 原用途 |
|---------|--------|
| `telegram_bots` 表（Bot Pool） | 管理預建的 shared/dedicated Bot 池 |
| `telegram_routes` 表 | shared Bot 路由綁定 |
| `botMode: "shared" \| "dedicated"` 欄位 | 區分 Bot 模式 |
| `status: "available" \| "assigned" \| "disabled" \| "revoked"` | Pool 生命週期 |

> **注意**：平台共用 Bot（1-3 個）的 Token 從 Gatekeeper 環境變數讀取（`getPlatformBotToken()`），不需要資料庫管理。文中「Fly Secrets」字樣在 Zeabur 方向下視為歷史殘留。

---

## 8. 共用 Bot vs BYOB 優缺點（面向使用者的說明）

此比較可直接用於 Portal UI 的說明文案：

| | 🤖 平台共用 Bot（預設） | 🛠️ 自建 Bot（BYOB） |
|---|---|---|
| **設定難度** | 零設定，註冊後一鍵開始 | 需在 Telegram BotFather 建立 Bot（約 2 分鐘） |
| **Bot 名稱** | 統一為 `@example_shared_bot` | 完全自訂（如 `@MyPersonalAI_bot`） |
| **Bot 頭像** | 平台統一品牌 | 自行設定 |
| **隱私** | 其他人可搜尋到同一 Bot（但對話完全隔離，互不可見） | 只有你知道此 Bot 存在 |
| **穩定性** | 平台維護，99.5% 可用性目標 | 取決於你的 Token 管理（Token 洩漏需自行重新產生） |
| **切換** | 隨時可切換為 BYOB | 隨時可切回共用 Bot |
| **等級調整影響** | 無（Bot 不變） | 無（Bot 不變） |

**Portal UI 建議文案：**

> **選擇你的 Bot 模式**
>
> **推薦：使用 iClawAgent Bot**
> 最簡單的方式，註冊後立即可用。你的對話完全隔離，其他人無法看到。
>
> **進階：自建 Bot**
> 想要自訂 Bot 名稱和頭像？你可以在 Telegram 的 BotFather 建立自己的 Bot，只需約 2 分鐘。[查看教學]

---

## 9. 現有文件影響清單

以下列出所有需要配合修改的現有文件，依影響程度排序：

### 🔴 高影響（核心邏輯變更）

| 文件 | 需修改段落 | 修改內容摘要 |
|------|-----------|------------|
| **iClawAgent-system-design-feasibility.md** | §2.2 Gatekeeper Webhook 代理模式 | 路由表結構：移除 `botMode`，改為 `botType: platform \| byob` |
| | §4.4 Bot Pool 管理 | **整段重寫**：移除 shared/dedicated 雙池概念；改為「平台共用 Bot + BYOB 支援」 |
| | §5.3/§5.6 佈建 Pipeline | 移除 `botMode` 分支邏輯；佈建統一為共用 Bot；BYOB 為使用者後續自行設定 |
| | Gatekeeper 路由表 `UserRoute` | 移除 `botMode`、`botId`；新增 `botType`、`botUsername` |
| | Provision 程式碼 | 移除 dedicated Bot 分配邏輯；移除 `sharedBotId` 參數 |
| **telegram-integration-solution.md** | §Bot 池管理 | **整段重寫**：不再需要 dedicated Bot Pool；僅需 1-3 個平台共用 Bot |
| | §Gatekeeper 核心處理流程 | 路由查詢邏輯簡化；移除 shared/dedicated 分支 |
| | §分階段演進 | 移除 Bot Pool PoC、Bot Pool v1/v2 相關里程碑 |
| | §技術風險 | 移除「Bot Pool 耗盡」和「BotFather 單帳號 Bot 限制」風險 |
| **iClawAgent-c4-architecture.md** | Level 3: Orchestrator | 移除 Bot Pool Manager 元件；簡化 Provisioning Pipeline |
| | Level 3: Gatekeeper | Webhook Router 簡化；移除 shared/dedicated 分支描述 |
| | Provisioning 步驟表 | 移除「判斷 Bot 模式（shared/dedicated）並建立綁定」步驟 |

### 🟡 中影響（描述性更新）

| 文件 | 需修改段落 | 修改內容摘要 |
|------|-----------|------------|
| **telegram-integration-sequence-diagrams.md** | 規格基線描述 | 從「`free` 共用 Bot、`plus`/`pro` 專屬 Bot」改為「所有等級共用 Bot + 可選 BYOB」 |
| | Use Case 7（配額耗盡） | 移除「`free` 等級（預設 shared Bot）」描述，改為通用描述 |
| **user-journey-error-paths.md** | A5. Telegram Bot 綁定失敗 | 調整描述為 Deep Link 綁定失敗場景 |
| | D3. 等級調整即時性 | 簡化為「僅更新配額」，移除 Bot 遷移相關描述 |

### 🟢 低影響（措辭調整）

| 文件 | 需修改段落 | 修改內容摘要 |
|------|-----------|------------|
| **iClawAgent-review-report.md** | §2.2 表格 | 標記「用戶切換等級 Bot 遷移」問題已解決 |
| | §3.4 Shared Bot 安全邊界 | 仍需要（共用 Bot 安全邊界不變），但移除與 dedicated 的對比描述 |
| **archive-review.md** | P0-2 Bot 策略衝突 | 標記為「已重構」 |
| **security-key-management.md** | §1 機密列表 | 新增 BYOB Token 分類；調整 Telegram Bot Token 描述 |
| | §5.1 最小權限表 | 新增 Orchestrator 可存取 BYOB Token（加密解密） |
| **network-contract.md** | `/wh/{botId}` 說明 | 調整 `{botId}` 為「平台 Bot username 或 BYOB Bot username」 |
| **slo-sli-baseline.md** | 範例 bot_id | 更新為新命名規範 |
| **iClawAgent-cloud-docker-platform-comparison.md** | §Hybrid Bot 路由 | 調整路由描述 |

### 新增文件

| 文件 | 說明 |
|------|------|
| **本文件**（`telegram-binding-and-plan-migration.md`） | 新 Bot 策略、Deep Link 綁定、BYOB 安全設計、影響清單 |

### 可移除的設計

| 移除項目 | 原文件 | 理由 |
|---------|--------|------|
| `telegram_bots` 表 schema | `system-design-feasibility.md` | 不再需要 Bot Pool |
| Bot Pool Manager 元件 | `c4-architecture.md` | 不再需要 Pool 管理 |
| Dedicated Bot 原子分配 SQL | `telegram-solution.md` | 不再需要 dedicated Bot 分配 |
| Bot Pool 水位監控邏輯 | `telegram-solution.md`, `system-design-feasibility.md` | 不再需要 Pool 水位 |
| Bot 命名規則（`@example_0001_bot`） | `telegram-solution.md` | 不再需要批量命名 |
| Bot Pool 管理後台 UI | `system-design-feasibility.md` | 不再需要管理後台 |

---

## 10. Phase 規劃

| 項目 | Phase | 優先級 | 說明 |
|------|-------|:------:|------|
| **Deep Link 綁定機制** | 0 | 必要 | 技術驗證即需；否則無法測試共用 Bot |
| **telegram_link_tokens 資料表** | 1 | 必要 | Portal v1 依賴 |
| **Portal 顯示 Deep Link 按鈕** | 1 | 必要 | 取代「搜尋 @bot」文案 |
| **Gatekeeper /start 處理** | 1 | 必要 | 核心綁定邏輯 |
| **未綁定者引導訊息** | 1 | 必要 | 異常路徑 UX |
| **BYOB Token 驗證 + setWebhook** | 1 | 高 | BYOB 核心功能 |
| **member_telegram_bots 資料表** | 1 | 高 | BYOB 儲存 |
| **BYOB Token 加密（Envelope Encryption）** | 1 | 高 | 安全性 |
| **Portal BYOB 設定 UI** | 1 | 高 | 使用者自助設定 |
| **Portal BYOB 教學引導** | 1 | 中 | BotFather 建立步驟圖文教學 |
| **共用 Bot ↔ BYOB 切換** | 2 | 中 | 進階帳號管理 |
| **BYOB Bot 健康檢查** | 2 | 中 | 定期 `getMe` 驗證 Token 有效性 |
| **Portal 解除 Telegram 綁定 + 重綁** | 2 | 中 | 帳號管理 |
