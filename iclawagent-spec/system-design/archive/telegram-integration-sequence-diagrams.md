# iClawAgent Telegram 用戶日常使用時序圖

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 本文件涵蓋用戶透過 Telegram 與 OpenClaw 互動的各種日常場景，列出所有相關服務元件。
> Phase 0-1 採用 Webhook 代理模式（Gatekeeper 透明轉發），Phase 2+ 採用全代理模式（Gatekeeper 控制雙向通訊）。
> 規格基線（2026-02-28，Bot 策略 2026-03-17 更新）：所有用戶預設共用 Bot + 可選 BYOB（自建 Bot）。皆使用 `/wh/{botId}`，由 Gatekeeper 做 user 路由。
>
> 相關文件：
> - [iClawAgent 系統設計可行性分析](./iClawAgent-system-design-feasibility.md)
> - iClawAgent Telegram 整合方案 (not included in this public snapshot)
> - iClawAgent 商業可行性分析 (not included in this public snapshot)

## 目錄

1. [Phase 0-1 Webhook 代理模式](#1-phase-0-1-webhook-代理模式)
   - [Use Case 1：發送文字訊息（基本對話）](#use-case-1發送文字訊息基本對話)
   - [Use Case 2：發送圖片（含 caption）](#use-case-2發送圖片含-caption)
   - [Use Case 3：傳送語音訊息（Voice → STT → Agent）](#use-case-3傳送語音訊息voice--stt--agent)
   - [Use Case 4：傳送檔案（Document）](#use-case-4傳送檔案document)
   - [Use Case 5：Agent 使用 Skills（Google Calendar 範例）](#use-case-5agent-使用-skillsgoogle-calendar-範例)
   - [Use Case 6：冷啟動喚醒（Machine 已休眠）](#use-case-6冷啟動喚醒machine-已休眠)
   - [Use Case 7：配額耗盡提示](#use-case-7配額耗盡提示)
   - [Use Case 8：Inline Button 互動（Callback Query）](#use-case-8inline-button-互動callback-query)
2. [Phase 2+ 全代理模式](#2-phase-2-全代理模式)
   - [Use Case 9：全代理模式 — 文字訊息](#use-case-9全代理模式--文字訊息)
   - [Use Case 10：全代理模式 — 媒體預處理（策略 B）](#use-case-10全代理模式--媒體預處理策略-b)
   - [Use Case 11：全代理模式 — 語音訊息預處理](#use-case-11全代理模式--語音訊息預處理)
   - [Use Case 12：多輪對話 + Session 上下文保持](#use-case-12多輪對話--session-上下文保持)
3. [Portal 設定觸發的即時更新](#3-portal-設定觸發的即時更新)
   - [Use Case 13：用戶透過 Portal 變更設定後繼續 Telegram 對話](#use-case-13用戶透過-portal-變更設定後繼續-telegram-對話)

---

## 1. Phase 0-1 Webhook 代理模式

### Use Case 1：發送文字訊息（基本對話）

最常見的使用場景，用戶發送文字訊息，Agent 回覆文字（適用平台共用 Bot 與 BYOB）。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider<br/>(Anthropic / OpenAI)

    User->>TgAPI: 發送文字「幫我查今天的行事曆」
    TgAPI->>GK: POST /wh/{botId}<br/>(Update JSON)

    Note over GK: 從 URL path 解析 botId
    GK->>Redis: HGETALL route:platform:{telegramUserId}
    Redis-->>GK: { userId, botMode, openclawWebhookUrl,<br/>webhookSecret, quotaPlan, ... }

    Note over GK: 提取 message.from.id
    GK->>Redis: HGETALL quota:{userId}
    Redis-->>GK: { dailyUsed: 3, dailyLimit: 8 }
    GK->>Redis: HINCRBY quota:{userId} dailyUsed 1

    GK->>OC: POST {machine}.vm.internal:8787<br/>(轉發完整 Update Body via 6PN)
    Note over GK,OC: Header: X-Telegram-Bot-Api-Secret-Token

    OC->>OC: grammY 解析 Update<br/>→ 觸發 Agent
    OC->>LLM: POST /v1/messages<br/>(system prompt + 對話歷史 + 用戶訊息)
    LLM-->>OC: AI 回覆文字

    OC->>TgAPI: sendMessage(chat_id, text, parse_mode: MarkdownV2)
    TgAPI->>User: 推送 AI 回覆
```

### Use Case 2：發送圖片（含 caption）

用戶傳送圖片請 Agent 分析，OpenClaw 透過 `getFile` 下載後使用 Vision 模型理解。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider<br/>(Vision Model)

    User->>TgAPI: 傳送圖片 + caption<br/>「這份報價單合理嗎？」
    TgAPI->>GK: POST /wh/{botId}<br/>(Update: photo[].file_id + caption)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true

    GK->>OC: 透明轉發完整 Update<br/>(photo[].file_id + caption via 6PN)

    OC->>OC: grammY 解析 Update<br/>偵測 message.photo[]
    OC->>TgAPI: getFile(file_id)<br/>(取最高解析度版本)
    TgAPI-->>OC: { file_path: "photos/file_42.jpg" }
    OC->>TgAPI: GET /file/bot{token}/{file_path}<br/>(下載圖片二進位)
    TgAPI-->>OC: binary image data

    OC->>OC: 將圖片轉為 base64<br/>組合 caption 作為用戶訊息
    OC->>LLM: POST /v1/messages<br/>(content: [image_base64, caption])
    LLM-->>OC: 圖片分析結果

    OC->>TgAPI: sendMessage(chat_id, 分析回覆)
    TgAPI->>User: 推送分析結果
```

### Use Case 3：傳送語音訊息（Voice → STT → Agent）

用戶發送語音訊息，OpenClaw 下載語音檔後透過 STT（Speech-to-Text）轉為文字再由 Agent 處理。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant STT as STT Service<br/>(Whisper / Deepgram)
    participant LLM as LLM Provider

    User->>TgAPI: 長按錄音發送語音訊息<br/>(duration: 8s, mime: audio/ogg)
    TgAPI->>GK: POST /wh/{botId}<br/>(Update: voice.file_id)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true

    GK->>OC: 透明轉發完整 Update (6PN)

    OC->>OC: grammY 解析 Update<br/>偵測 message.voice
    OC->>TgAPI: getFile(voice.file_id)
    TgAPI-->>OC: { file_path }
    OC->>TgAPI: GET /file/bot{token}/{file_path}
    TgAPI-->>OC: audio/ogg binary

    OC->>STT: 語音轉文字 (Opus OGG)
    STT-->>OC: 「明天下午三點幫我安排會議」

    OC->>LLM: POST /v1/messages<br/>(transcribed text + 對話歷史)
    LLM-->>OC: AI 回覆

    OC->>TgAPI: sendMessage(chat_id, 回覆文字)
    TgAPI->>User: 推送 AI 回覆
```

### Use Case 4：傳送檔案（Document）

用戶傳送文件檔案（PDF、Excel 等），Agent 下載後解析內容並回覆。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider

    User->>TgAPI: 傳送 PDF 檔案<br/>(report.pdf, 2.3MB)<br/>caption: 「幫我摘要這份報告」
    TgAPI->>GK: POST /wh/{botId}<br/>(Update: document.file_id + caption)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true

    GK->>OC: 透明轉發完整 Update (6PN)

    OC->>OC: grammY 解析 Update<br/>偵測 message.document
    OC->>TgAPI: getFile(document.file_id)
    TgAPI-->>OC: { file_path }
    OC->>TgAPI: GET /file/bot{token}/{file_path}
    TgAPI-->>OC: PDF binary (2.3MB)

    OC->>OC: 工具呼叫：解析 PDF<br/>提取文字內容
    OC->>LLM: POST /v1/messages<br/>(PDF 文字 + 「幫我摘要這份報告」)
    LLM-->>OC: 報告摘要

    OC->>TgAPI: sendMessage(chat_id, 摘要, parse_mode: MarkdownV2)
    TgAPI->>User: 推送報告摘要
```

### Use Case 5：Agent 使用 Skills（Google Calendar 範例）

Agent 在處理用戶請求時呼叫已安裝的 Skill（如 Google Calendar），進行多步驟工具呼叫。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider
    participant GCal as Google Calendar API

    User->>TgAPI: 「明天下午兩點到四點<br/>安排和 Alice 的會議」
    TgAPI->>GK: POST /wh/{botId} (Update)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true
    GK->>OC: 透明轉發 Update (6PN)

    OC->>OC: grammY 解析 → Agent
    OC->>LLM: POST /v1/messages (用戶訊息)
    LLM-->>OC: tool_use: google_calendar.check_availability<br/>{ date: "2026-02-28", start: "14:00", end: "16:00" }

    OC->>GCal: GET /calendars/primary/events<br/>(OAuth token, timeMin/timeMax)
    GCal-->>OC: { items: [] } (無衝突)

    OC->>LLM: tool_result: 時段可用，無衝突
    LLM-->>OC: tool_use: google_calendar.create_event<br/>{ title: "與 Alice 會議", start: "14:00", end: "16:00" }

    OC->>GCal: POST /calendars/primary/events<br/>(建立事件)
    GCal-->>OC: { id: "evt_xxx", htmlLink: "..." }

    OC->>LLM: tool_result: 事件已建立
    LLM-->>OC: 「已為你安排明天 14:00-16:00 與 Alice 的會議 ✅」

    OC->>TgAPI: sendMessage(chat_id, 確認訊息)
    TgAPI->>User: 推送確認結果
```

### Use Case 6：冷啟動喚醒（Machine 已休眠）

OpenClaw Machine 因閒置被 Fly.io auto stop，訊息到達時需喚醒。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant FlyProxy as Fly Proxy<br/>(auto start)
    participant OC as OpenClaw Machine<br/>(Fly.io, stopped)
    participant LLM as LLM Provider

    User->>TgAPI: 「早安，今天有什麼行程？」
    TgAPI->>GK: POST /wh/{botId} (Update)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true

    Note over GK: 偵測 Machine 狀態為 stopped
    GK->>TgAPI: sendMessage(chat_id,<br/>「⏳ 正在啟動你的 AI 助手，請稍候...」)
    TgAPI->>User: 推送等待提示

    GK->>FlyProxy: POST {machine}.vm.internal:8787<br/>(轉發 Update，觸發 auto start)
    FlyProxy->>OC: Boot Machine (~3-5s)
    Note over OC: Firecracker VM 啟動<br/>→ OpenClaw Gateway 初始化<br/>→ Telegram Webhook Server ready
    OC->>OC: 接收並處理 Update
    OC->>LLM: POST /v1/messages
    LLM-->>OC: 今日行程回覆

    OC->>TgAPI: sendMessage(chat_id, 行程回覆)
    TgAPI->>User: 推送 AI 回覆<br/>(距第一條訊息約 5-8 秒)
```

### Use Case 7：配額耗盡提示

用戶的每日配額已耗盡，Gatekeeper 提示等待隔日重置。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider

    User->>TgAPI: 「幫我翻譯這段文字」
    TgAPI->>GK: POST /wh/{botId} (Update)

    GK->>Redis: HGETALL route:platform:{telegramUserId}
    Redis-->>GK: route info
    GK->>Redis: EVALSHA quota_check_lua quota:{userId}
    Redis-->>GK: { allowed: false, reason: "daily_limit",<br/>dailyUsed: 8, dailyLimit: 8, plan: "free_trial" }

    Note over GK: dailyUsed >= dailyLimit<br/>→ 配額耗盡，不轉發

    GK->>TgAPI: sendMessage(chat_id,<br/>「今日 8 次對話額度已用完！<br/>⏰ 明天將重置額度。」,<br/>inline_keyboard: [<br/>["📊 查看用量", url: portal/usage]<br/>])
    TgAPI->>User: 推送配額耗盡提示<br/>+ 查看用量 Button

    Note over User: 隔日配額重置後

    User->>TgAPI: 「幫我翻譯這段文字」
    TgAPI->>GK: POST /wh/{botId} (Update)
    GK->>Redis: EVALSHA quota_check_lua quota:{userId}
    Redis-->>GK: { allowed: true,<br/>dailyUsed: 0, dailyLimit: 8 }

    GK->>OC: 轉發 Update (6PN)
    OC->>LLM: POST /v1/messages
    LLM-->>OC: 翻譯結果
    OC->>TgAPI: sendMessage(chat_id, 翻譯結果)
    TgAPI->>User: 推送翻譯結果
```

### Use Case 8：Inline Button 互動（Callback Query）

Agent 回覆結構化選項（Inline Buttons），用戶點擊按鈕觸發後續操作。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider
    participant GCal as Google Calendar API

    User->>TgAPI: 「今天下午有什麼會議？」
    TgAPI->>GK: POST /wh/{botId} (Update)
    GK->>Redis: 路由 + 配額 OK
    GK->>OC: 轉發 Update (6PN)

    OC->>LLM: POST /v1/messages
    LLM-->>OC: tool_use: google_calendar.list_events
    OC->>GCal: GET /calendars/primary/events
    GCal-->>OC: 2 events found
    OC->>LLM: tool_result: 找到 2 個會議
    LLM-->>OC: 回覆 + 建議操作

    OC->>TgAPI: sendMessage(chat_id,<br/>「今天下午有 2 個會議：<br/>1. 14:00 產品討論<br/>2. 16:00 週報會議」,<br/>inline_keyboard: [<br/>["📋 查看詳情", callback: "cal:detail:1"],<br/>["❌ 取消會議", callback: "cal:cancel"],<br/>["🔔 設定提醒", callback: "cal:remind"]<br/>])
    TgAPI->>User: 推送會議列表 + Inline Buttons

    Note over User: 用戶點擊「查看詳情」

    User->>TgAPI: Callback Query: "cal:detail:1"
    TgAPI->>GK: POST /wh/{botId}<br/>(callback_query)
    GK->>Redis: 路由 + 配額 OK
    GK->>OC: 透明轉發 Callback Query (6PN)

    OC->>OC: grammY 處理 callback_query
    OC->>GCal: GET /events/{eventId}
    GCal-->>OC: event detail
    OC->>TgAPI: answerCallbackQuery
    OC->>TgAPI: sendMessage(chat_id,<br/>「📋 產品討論\n時間：14:00-15:00\n地點：會議室 A\n參與者：Alice, Bob」)
    TgAPI->>User: 推送會議詳情
```

---

## 2. Phase 2+ 全代理模式

### Use Case 9：全代理模式 — 文字訊息

Gatekeeper 完全代理雙向通訊，透過 Hooks API 傳遞訊息給 OpenClaw（適用平台共用 Bot 與 BYOB）。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider

    User->>TgAPI: 「推薦我三本科幻小說」
    TgAPI->>GK: POST /wh/{botId}<br/>(Update JSON)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true, plan: "free",<br/>dailyUsed: 6, dailyLimit: 8

    Note over GK: 解析 Update，提取文字內容<br/>(不轉發原始 Update)

    GK->>OC: POST /hooks/agent (6PN)<br/>{ message: "推薦我三本科幻小說",<br/>  name: "TelegramUser",<br/>  sessionKey: "hook:tg-user-{fromId}",<br/>  deliver: false }
    Note over GK,OC: Header: Authorization: Bearer {hooksToken}

    OC->>OC: Hooks 接收 → Agent 觸發
    OC->>LLM: POST /v1/messages
    LLM-->>OC: 三本科幻小說推薦

    Note over GK,OC: Gatekeeper 透過 WebSocket<br/>訂閱 Agent 回覆
    OC-->>GK: WebSocket: agent reply<br/>(推薦內容文字)

    GK->>TgAPI: sendMessage(chat_id,<br/>推薦內容,<br/>parse_mode: MarkdownV2)
    TgAPI->>User: 推送推薦結果
```

### Use Case 10：全代理模式 — 媒體預處理（策略 B）

用戶傳送圖片，Gatekeeper 先下載並存入臨時儲存，再將 URL 透過 Hooks API 傳遞給 Agent。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant R2 as Temp Storage<br/>(Cloudflare R2)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant LLM as LLM Provider<br/>(Vision Model)

    User->>TgAPI: 傳送圖片 + caption<br/>「這道菜的熱量大概多少？」
    TgAPI->>GK: POST /wh/{botId}<br/>(Update: photo[].file_id + caption)

    GK->>Redis: 路由查詢 + 配額檢查
    Redis-->>GK: allowed: true

    Note over GK: 偵測含有 media (photo)<br/>→ 啟動媒體預處理流程

    GK->>TgAPI: getFile(photo[-1].file_id)<br/>(取最高解析度)
    TgAPI-->>GK: { file_path: "photos/file_42.jpg" }
    GK->>TgAPI: GET /file/bot{token}/{file_path}
    TgAPI-->>GK: image binary data

    GK->>R2: PUT media/image/{uuid}.jpg<br/>(TTL: 1 hour)
    R2-->>GK: https://media.iclawagent.com/media/image/{uuid}.jpg

    GK->>OC: POST /hooks/agent (6PN)<br/>{ message: "[image: https://media.iclawagent.com/...]\n這道菜的熱量大概多少？",<br/>  sessionKey: "hook:tg-user-{fromId}",<br/>  deliver: false }

    OC->>OC: Agent 識別 [image: url] 標記
    OC->>R2: GET image URL<br/>(下載圖片)
    R2-->>OC: image binary

    OC->>LLM: POST /v1/messages<br/>(content: [image_base64, 用戶問題])
    LLM-->>OC: 熱量分析結果

    OC-->>GK: WebSocket: agent reply

    GK->>TgAPI: sendMessage(chat_id,<br/>熱量分析結果)
    TgAPI->>User: 推送分析結果
```

### Use Case 11：全代理模式 — 語音訊息預處理

全代理模式下語音訊息的處理流程，Gatekeeper 下載語音檔存入 R2 後交由 Agent 處理。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant R2 as Temp Storage<br/>(Cloudflare R2)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant STT as STT Service<br/>(Whisper / Deepgram)
    participant LLM as LLM Provider

    User->>TgAPI: 長按錄音發送語音<br/>(12s, audio/ogg)
    TgAPI->>GK: POST /wh/{botId}<br/>(Update: voice.file_id, duration: 12)

    GK->>Redis: 路由 + 配額 OK

    GK->>TgAPI: getFile(voice.file_id)
    TgAPI-->>GK: { file_path }
    GK->>TgAPI: GET /file/bot{token}/{file_path}
    TgAPI-->>GK: audio/ogg binary

    GK->>R2: PUT media/audio/{uuid}.ogg (TTL: 1h)
    R2-->>GK: audio URL

    GK->>OC: POST /hooks/agent (6PN)<br/>{ message: "[voice: {url} duration=12s]",<br/>  sessionKey: "hook:tg-user-{fromId}",<br/>  deliver: false }

    OC->>OC: Agent 識別 [voice: url] 標記
    OC->>R2: GET audio URL
    R2-->>OC: audio binary
    OC->>STT: 語音轉文字
    STT-->>OC: 轉寫文字

    OC->>LLM: POST /v1/messages<br/>(轉寫文字 + 對話歷史)
    LLM-->>OC: AI 回覆

    OC-->>GK: WebSocket: agent reply

    GK->>TgAPI: sendMessage(chat_id, 回覆)
    TgAPI->>User: 推送回覆
```

### Use Case 12：多輪對話 + Session 上下文保持

展示跨多次互動的 Session 保持機制，Agent 可參考之前的對話歷史進行連貫回答。

```mermaid
sequenceDiagram
    participant User as 用戶<br/>(Telegram App)
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper<br/>(Hono on Fly.io)
    participant Redis as Quota Store<br/>(Upstash Redis)
    participant OC as OpenClaw Machine<br/>(Fly.io, 6PN)
    participant Session as Session Store<br/>(OpenClaw 內建)
    participant LLM as LLM Provider

    Note over User,LLM: === 第一輪對話 ===

    User->>TgAPI: 「幫我用 Python 寫一個排序演算法」
    TgAPI->>GK: POST /wh/{botId}
    GK->>Redis: 路由 + 配額 OK
    GK->>OC: 轉發 Update (6PN)

    OC->>Session: 載入 session(key: tg:{chatId})
    Session-->>OC: { history: [] }
    OC->>LLM: POST /v1/messages<br/>(system prompt + 用戶訊息)
    LLM-->>OC: Python quicksort 實作
    OC->>Session: 儲存對話歷史<br/>(user msg + assistant reply)

    OC->>TgAPI: sendMessage(chat_id, code block)
    TgAPI->>User: 推送程式碼

    Note over User,LLM: === 第二輪對話（同一 Session） ===

    User->>TgAPI: 「改成用 merge sort」
    TgAPI->>GK: POST /wh/{botId}
    GK->>Redis: 路由 + 配額 OK
    GK->>OC: 轉發 Update (6PN)

    OC->>Session: 載入 session(key: tg:{chatId})
    Session-->>OC: { history: [<br/>  user: "寫排序演算法",<br/>  assistant: "quicksort 實作...",<br/>] }
    OC->>LLM: POST /v1/messages<br/>(歷史 + 「改成用 merge sort」)
    Note over LLM: LLM 理解上下文：<br/>用戶要改寫之前的排序演算法
    LLM-->>OC: Python merge sort 實作
    OC->>Session: 追加歷史紀錄

    OC->>TgAPI: sendMessage(chat_id, 修改後的程式碼)
    TgAPI->>User: 推送 merge sort 程式碼

    Note over User,LLM: === 第三輪對話 ===

    User->>TgAPI: 「比較兩者的時間複雜度」
    TgAPI->>GK: POST /wh/{botId}
    GK->>Redis: 路由 + 配額 OK
    GK->>OC: 轉發 Update (6PN)

    OC->>Session: 載入 session (含前兩輪對話)
    OC->>LLM: POST /v1/messages<br/>(完整歷史 + 「比較兩者時間複雜度」)
    LLM-->>OC: quicksort vs merge sort 比較

    OC->>TgAPI: sendMessage(chat_id, 比較分析)
    TgAPI->>User: 推送比較結果
```

---

## 3. Portal 設定觸發的即時更新

### Use Case 13：用戶透過 Portal 變更設定後繼續 Telegram 對話

展示 Portal 設定變更如何即時同步到 OpenClaw 實例，影響後續 Telegram 對話。

```mermaid
sequenceDiagram
    participant User as 用戶
    participant Browser as 瀏覽器<br/>(Portal)
    participant API as Portal API<br/>(Hono)
    participant DB as Supabase DB
    participant OC_WS as OpenClaw Gateway<br/>(WebSocket RPC)
    participant TGApp as Telegram App
    participant TgAPI as Telegram API Server
    participant GK as Gatekeeper
    participant OC as OpenClaw Machine
    participant LLM_New as 新 LLM Provider<br/>(e.g. GPT-4o)

    Note over User,LLM_New: === Portal 設定變更 ===

    User->>Browser: 在 Portal 將 Model<br/>從 Claude Sonnet 切換為 GPT-4o
    Browser->>API: PATCH /api/user/config<br/>{ preferredModel: "gpt-4o" }
    API->>DB: UPDATE user_configs SET preferredModel = 'gpt-4o'
    API->>OC_WS: WebSocket connect (auth.token)
    OC_WS-->>API: connect.ok
    API->>OC_WS: config.patch<br/>{ raw: '{"agents":{"defaults":{"model":"gpt-4o"}}}' }
    OC_WS->>OC_WS: applyMergePatch → writeConfig → restart
    OC_WS-->>API: { ok: true }
    API-->>Browser: 設定更新成功
    Browser-->>User: ✅ Model 已切換為 GPT-4o

    Note over User,LLM_New: === 回到 Telegram 繼續對話 ===
    Note over OC: Gateway restart 完成 (~2-3s)

    User->>TGApp: 開啟 Telegram
    TGApp->>TgAPI: 「用新的 model 回答：<br/>量子計算的原理是什麼？」
    TgAPI->>GK: POST /wh/{botId}
    GK->>OC: 轉發 Update (6PN)

    OC->>OC: Agent 載入新設定<br/>model: gpt-4o
    OC->>LLM_New: POST /v1/chat/completions<br/>(OpenAI API)
    LLM_New-->>OC: GPT-4o 回覆

    OC->>TgAPI: sendMessage(chat_id, 回覆)
    TgAPI->>TGApp: 推送回覆
    TGApp->>User: 收到 GPT-4o 的回覆
```
