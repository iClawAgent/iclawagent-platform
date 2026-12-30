# iClawAgent 系統設計可行性分析

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 本文件基於 iClawAgent-business-analysis.md (not included in this public snapshot) 需求文件，針對五大技術主題進行深度可行性分析，並按 Phase 0–3 分階段闡述實現方案。

> 規格基線（2026-02-28，Bot 策略 2026-03-17 更新）：`Fly.io` 為 Runtime 主線；Bot 策略為「所有用戶預設共用 Bot + 可選 BYOB（自建 Bot）」，與配額等級（`free` / `plus` / `pro`，由管理員指定）脫鉤。
>
> 2026-03-20 更新：架構重構 — 前端遷移至 Cloudflare Pages（Portal Website `www.iclawagent.com` + Backoffice Website `bo.iclawagent.com`）；後端拆分為 Portal API（`api.iclawagent.com`）與 Backoffice API（`bo-api.iclawagent.com`）兩個獨立 Fly.io 容器；資料庫設計區分 Portal 域（`members` 表）與 Backoffice 域（`users` 表）。

## 目錄

1. [Topic 1: OpenClaw 整合](#topic-1-openclaw-整合)
2. [Topic 2: Telegram Gatekeeper 中介層](#topic-2-telegram-gatekeeper-中介層)
3. [Topic 3: 資料與用戶設定更新](#topic-3-資料與用戶設定更新)
4. [Topic 4: 多實例管理與 Web Portal](#topic-4-多實例管理與-web-portal)
5. [Topic 5: 自動化佈建 OpenClaw + Bot](#topic-5-自動化佈建-openclaw--bot)
6. [分階段實施策略](#分階段實施策略)
7. [技術風險與緩解](#技術風險與緩解)
8. [結論](#結論)

> **C4 架構圖**：本文件的系統架構以 C4 Model 三層圖（System Context → Container → Component）呈現，詳見 [iClawAgent C4 架構圖](../iClawAgent-c4-architecture.md)。

---

## Topic 1: OpenClaw 整合

**可行性結論：完全可行。OpenClaw 原生具備 WebSocket RPC、HTTP Hooks、Telegram 通道與 Docker 容器化能力，可直接作為 per-user AI 引擎。**

### 1.1 Gateway WebSocket 協議（主要管理介面）

OpenClaw Gateway 提供 WebSocket-based 的 RPC 協議，是遠端管理實例的主要介面。

**連線認證流程：**

```mermaid
sequenceDiagram
    participant Client as Orchestrator/Portal
    participant GW as OpenClaw Gateway

    Client->>GW: WebSocket connect ws://host:18789
    GW-->>Client: connect.challenge (nonce)
    Client->>GW: connect (auth.token + challengeResponse)
    GW-->>Client: connect.ok
    Client->>GW: RPC request (method + params)
    GW-->>Client: RPC response
```

**RPC 訊息格式：**

```json
{
  "type": "request",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "method": "config.get",
  "params": {}
}
```

**可用管理方法一覽：**

| 分類 | 方法 | 用途 |
|------|------|------|
| Config | `config.get` | 讀取當前設定（含 schema） |
| Config | `config.patch` | Merge-patch 部分更新，觸發 restart |
| Config | `config.apply` | 全量套用設定，觸發 restart |
| Config | `config.set` | 替換整份設定（需 baseHash） |
| Config | `config.schema` | 取得設定的 JSON Schema |
| Sessions | `sessions.list` | 列出所有 session |
| Sessions | `sessions.patch` | 修改 session（model、thinkingLevel 等） |
| Sessions | `sessions.reset` | 重置 session（清除對話歷史） |
| Sessions | `sessions.delete` | 刪除 session |
| Skills | `skills.status` | 查詢 Skills 狀態與可用性 |
| Skills | `skills.install` | 安裝指定 Skill |
| Skills | `skills.update` | 更新 Skill 設定（enabled、apiKey、env） |
| Agents | `agents.list` | 列出所有 Agent |
| Agents | `agents.create` | 建立新 Agent |
| Agents | `agents.update` | 更新 Agent 設定 |
| Agents | `agents.delete` | 刪除 Agent |
| Channels | `channels.status` | 查詢通道連線狀態 |
| Health | `health` | 健康檢查 |
| Control | `chat.send` | 發送訊息給 Agent |

**認證方式：**

- **Token 認證**：`connect.auth.token`（推薦用於自動化場景）
- **Password 認證**：`connect.auth.password`
- **本地連線**：loopback 位址免認證
- 預設埠號：`18789`

> 原始碼參考：`openclaw/src/gateway/server-methods/config.ts`、`openclaw/src/gateway/protocol/schema/config.ts`

### 1.2 Gateway HTTP API（Hooks 與外部整合）

除了 WebSocket，Gateway 也提供 HTTP API 用於外部系統整合。

**主要端點：**

| 路徑 | 認證 | 用途 |
|------|------|------|
| `POST /hooks/wake` | `hooks.token` | 喚醒 Agent（文字觸發） |
| `POST /hooks/agent` | `hooks.token` | 外部觸發 Agent 執行任務 |
| `POST /hooks/<mapping>` | `hooks.token` | 自訂 Hook mapping |
| `/api/openai/*` | Gateway auth | OpenAI-compatible Chat Completions |
| `/api/channels/*` | Gateway auth | 通道 Plugin HTTP routes |
| `/api/tools/invoke` | Gateway auth | 工具呼叫 |
| `/control/*` | Gateway auth | Control UI（SPA） |

**Hooks `/hooks/agent` 請求範例：**

```bash
curl -X POST http://host:18789/hooks/agent \
  -H "Authorization: Bearer <hooks.token>" \
  -H "Content-Type: application/json" \
  -d '{
    "message": "幫我查看今天的行事曆",
    "name": "iClawAgent",
    "channel": "telegram",
    "to": "123456789",
    "deliver": true
  }'
```

**Hooks 設定（openclaw.json）：**

```json5
{
  hooks: {
    enabled: true,
    token: "your-hooks-token",
    path: "/hooks",
    maxBodyBytes: 262144,
    allowedAgentIds: ["*"],
    allowRequestSessionKey: true,
    allowedSessionKeyPrefixes: ["hook:"]
  }
}
```

> 原始碼參考：`openclaw/src/gateway/hooks.ts`、`openclaw/src/gateway/server-http.ts`

### 1.3 Telegram 通道（原生支援）

OpenClaw 已原生整合 Telegram 通道，使用 grammY 框架，支援 Long Polling 與 Webhook 兩種運作模式。

**Bot Token 解析優先順序：**

1. Per-account `tokenFile` — `channels.telegram.accounts.<accountId>.tokenFile`
2. Per-account `botToken` — `channels.telegram.accounts.<accountId>.botToken`
3. Default `tokenFile` — `channels.telegram.tokenFile`
4. Default `botToken` — `channels.telegram.botToken`
5. 環境變數 — `TELEGRAM_BOT_TOKEN`（僅 default account）

**DM 存取策略：**

| 策略 | 說明 |
|------|------|
| `pairing`（預設） | 未知發送者取得 pairing code，owner 需核准 |
| `allowlist` | 僅允許 `allowFrom` 中的用戶 |
| `open` | 允許所有 DM（需 `allowFrom: ["*"]`） |
| `disabled` | 忽略所有 DM |

**Webhook 模式設定：**

```json5
{
  channels: {
    telegram: {
      botToken: "123456:ABC-DEF...",
      webhookUrl: "https://gatekeeper.example.com/wh/user-001",
      webhookSecret: "random-secret-string",
      webhookHost: "0.0.0.0",
      webhookPort: 8787,
      dmPolicy: "open",
      allowFrom: ["*"]
    }
  }
}
```

iClawAgent 架構中，Webhook 模式是必要選擇：

- **Long Polling**：每個實例持續輪詢 Telegram API，資源消耗大，且無法在中間插入 Gatekeeper
- **Webhook**：Telegram 主動推送 Update 到指定 URL，可將 URL 指向 Gatekeeper 實現攔截

> 原始碼參考：`openclaw/src/telegram/monitor.ts`、`openclaw/src/telegram/webhook.ts`、`openclaw/src/config/types.telegram.ts`

### 1.4 Fly.io Machines 部署

> 平台選型分析詳見 [iClawAgent-cloud-docker-platform-comparison.md](../../survey/archive/iClawAgent-cloud-docker-platform-comparison.md)

iClawAgent 採用 **Fly.io Machines** 作為 Per-User OpenClaw 實例的運行平台。每個用戶對應一個 Fly Machine（Firecracker Micro VM）+ 一個 Fly Volume。

**Fly Machine 配置：**

```json
{
  "config": {
    "image": "registry.fly.io/iclaw-openclaw:v1.0",
    "env": {
      "HOME": "/home/node",
      "OPENCLAW_GATEWAY_TOKEN": "${gatewayToken}",
      "TELEGRAM_BOT_TOKEN": "${botToken}"
    },
    "mounts": [
      {
        "volume": "${volumeId}",
        "path": "/home/node/.openclaw"
      }
    ],
    "guest": {
      "cpu_kind": "shared",
      "cpus": 1,
      "memory_mb": 512
    },
    "auto_destroy": false,
    "restart": { "policy": "on-failure" }
  }
}
```

> ⚠️ **Phase 1 不映射公開端口**：OpenClaw Gateway 僅透過 6PN 內網（`{machine}.vm.{app}.internal:18789`）可達，不對外暴露。詳見 [安全性弱點分析 §3.1](../../security/iClawAgent-security-vulnerability-analysis.md)。

**關鍵環境變數：**

主容器（OpenClaw）：

| 變數 | 用途 | 預設值 |
|------|------|--------|
| `OPENCLAW_GATEWAY_TOKEN` | Gateway 認證 Token | Orchestrator 生成 |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot Token | 由 Bot 策略決定（shared 或 dedicated） |

> LLM API Key 不再注入主容器環境變數，由 Inference Proxy Sidecar 管理（見 §3.11）。OpenClaw 的 `baseUrl` 統一指向 `http://localhost:8080/v1`，`apiKey` 設為 `proxy-managed`。

Inference Proxy Sidecar：

| 變數 | 用途 | 預設值 |
|------|------|--------|
| `LLM_API_KEY` | 真實 LLM API Key（BYOK / Codex OAuth token） | 用戶填入或 OAuth token |
| `LLM_UPSTREAM_URL` | LLM Provider 上游端點 | 依 Provider 自動設定 |
| `LISTEN_PORT` | Sidecar 監聽 port | `8080` |
| `ADMIN_TOKEN` | `/admin/rotate-key` 驗證 token | Orchestrator 生成 |

**Per-User 實例隔離模式：**

每個用戶一個 Fly Multi-Container Machine（Firecracker Micro VM），包含主容器 + Inference Proxy Sidecar（見 §3.11），各自擁有獨立的：
- Fly Volume（NVMe SSD，掛載至 `/data`；`OPENCLAW_STATE_DIR=/data/.openclaw` 指向 volume，含 config + workspace + installed skills）
- Gateway Token
- Telegram Bot Token（shared 或 dedicated）
- Sidecar 管理的 LLM API Key（credential isolation，主容器不可存取）
- 自動分配的 Fly Proxy endpoint（`{app}.fly.dev`）
- WireGuard 6PN Private Network 互通

**auto stop/start（休眠/喚醒）：**

Fly.io 原生支援 Machine 的自動停止與啟動，透過 `fly.toml` 或 Machines API 設定：
- `auto_stop_machines: "stop"` — 閒置後自動停止，僅收 Volume 儲存費
- `auto_start_machines: true` — 收到請求時自動啟動（冷啟動 ~3-5 秒）

> 原始碼參考：`openclaw/docker-compose.yml`、`openclaw/docker-setup.sh`（Base Image 建置基礎）

---

## Topic 2: Telegram Gatekeeper 中介層

> 完整的 Telegram 整合方案（含多媒體處理策略、Bot 池管理、各階段演進細節）詳見 iClawAgent Telegram 整合方案 (not included in this public snapshot)。

**可行性結論：可行且必要。作為 Quota、Routing 的控制閘道，建議分兩階段實施：Phase 0-1 採用 Webhook 代理模式，Phase 2+ 升級為全代理模式。**

### 2.1 為什麼需要 Gatekeeper

在 iClawAgent 架構中，Telegram 訊息不應直接到達 OpenClaw 實例，原因：

1. **存取狀態檢查**：管理員撤銷存取後攔截訊息，無需喚醒已銷毀的 Machine
2. **配額控制**：`free` 等級用戶每日 8 asks 限額
3. **用戶路由**：根據 Telegram User ID 找到對應的 OpenClaw 實例
4. **防濫用**：Rate limiting、黑名單管理
5. **集中監控**：統一收集所有用戶的使用量指標

### 2.2 架構方案 A — Webhook 代理模式（推薦 Phase 0-1）

```mermaid
flowchart LR
    TgAPI["Telegram API Server"] -->|"POST webhook update"| GK["Gatekeeper (Fly.io)"]
    GK -->|"check quota"| QuotaDB["Quota Store<br/>(Upstash Redis)"]
    GK -->|"forward via 6PN internal"| OC["User OpenClaw<br/>Machine (Fly.io)"]
    OC -->|"sendMessage via Bot API"| TgAPI
```

**運作原理：**

1. 平台共用 Bot 在初始化時預先設定 `setWebhook` 指向 Gatekeeper；BYOB（使用者自建 Bot）在 Portal 設定時由系統呼叫 `setWebhook`
2. Telegram 送出 Update 到 Gatekeeper（`https://gk.iclawagent.com/wh/{botId}`）
3. Gatekeeper 從 URL path 的 `botId` 判斷是平台 Bot 或 BYOB，並從 Update 中提取 `from.id`（Telegram User ID）
4. 查詢路由表取得對應的 OpenClaw Machine 內網 endpoint
5. 檢查用戶配額
6. 若配額充足：透過 Fly 6PN 內網轉發完整 Update Body 到 OpenClaw 的 webhook endpoint
7. OpenClaw 處理後直接透過 Telegram Bot API 回覆用戶

> Gatekeeper 與 OpenClaw Machine 均部署在 Fly.io，透過 6PN WireGuard 內網通訊（`{machine}.vm.{app}.internal`），延遲 < 1ms 且無 egress 費用。若 Machine 處於 stopped 狀態，Fly Proxy 會自動觸發 auto start。

**Gatekeeper 路由表結構：**

```typescript
interface UserRoute {
  userId: string;
  telegramUserId: number;
  botType: "platform" | "byob";  // 平台共用 Bot 或使用者自建 Bot (BYOB)
  botUsername: string;
  openclawWebhookUrl: string;    // e.g. "http://{machine-id}.vm.iclaw-openclaw.internal:8787/hooks/telegram"
  openclawWebhookSecret: string;
  quotaPlan: "free_trial" | "starter" | "pro";
  trialExpiresAt: Date | null;  // 存取到期時間（無到期為 null）
  dailyQuotaLimit: number;
  dailyQuotaUsed: number;
  quotaResetAt: Date;
}
```

> **Bot 策略（2026-03-17 更新）**：Bot 選擇與配額等級完全脫鉤。所有用戶預設使用平台共用 Bot，任何等級均可選擇自建 Bot（BYOB）。詳見 [Telegram Bot 策略重構](../telegram-binding-and-plan-migration.md)。

**Webhook URL 設計：**

```
https://gk.iclawagent.com/wh/{botId}
```

Gatekeeper 從 URL path 中的 `botId` 判斷 Bot 類型：若為平台 Bot username 則以 `from.id` 查路由（`route:platform:{telegramUserId}`）；若為 BYOB Bot username 則直接查路由（`route:byob:{botId}`）。

**OpenClaw 端 Webhook 配置：**

OpenClaw 的 Telegram webhook 模式（`src/telegram/webhook.ts`）啟動一個 HTTP server 接收 Telegram Update。Gatekeeper 轉發 Update 時需附帶正確的 `X-Telegram-Bot-Api-Secret-Token` header（即 `webhookSecret`）。

**優點：**

- OpenClaw 原生 webhook 機制不需修改
- Gatekeeper 只做前置攔截，實現簡單
- OpenClaw 保有完整的 Telegram 互動能力（streaming、media、reactions 等）

**缺點：**

- 回覆不經過 Gatekeeper，無法監控 OpenClaw 的回覆內容

### 2.3 架構方案 B — 全代理模式（推薦 Phase 2+）

```mermaid
flowchart LR
    TgAPI["Telegram API Server"] -->|"POST webhook"| GK["Gatekeeper (Fly.io)"]
    GK -->|"POST /hooks/agent<br/>(6PN internal)"| OC["User OpenClaw<br/>Machine (Fly.io)"]
    OC -->|"reply via WS<br/>(6PN internal)"| GK
    GK -->|"sendMessage"| TgAPI
```

**運作原理：**

1. Gatekeeper 接收 Telegram Update
2. 解析訊息內容，透過 OpenClaw Hooks API（`POST /hooks/agent`）觸發 Agent
3. OpenClaw 處理完畢後，回覆透過以下方式之一回傳給 Gatekeeper：
   - **Hooks deliver 機制**：設定 `deliver: false`，Agent 結果寫入 session，Gatekeeper 透過 WebSocket `chat.history` 取得
   - **WebSocket 訂閱**：Gatekeeper 與 OpenClaw 建立 WebSocket 連線，監聽 `chat.send` 回應
4. Gatekeeper 收到回覆後，自行呼叫 Telegram Bot API `sendMessage`

**Hooks Agent 請求：**

```json
{
  "message": "用戶的原始訊息文字",
  "name": "TelegramUser",
  "sessionKey": "hook:tg-user-123456",
  "deliver": false,
  "channel": "telegram",
  "to": "123456789"
}
```

**優點：**

- 完全控制雙向流量
- 可在回覆後附加 inline button
- 可修改回覆格式（如加入品牌 prefix）
- 完整的使用量監控

**缺點：**

- 需要更多開發工作
- 需處理 streaming、media（圖片/影片/檔案）、reactions 等複雜場景
- Gatekeeper 與 OpenClaw 之間需維護 WebSocket 長連線

### 2.4 技術實現要點

**Gatekeeper 技術選型：**

| 階段 | 技術 | 理由 |
|------|------|------|
| Phase 0-1 | Hono on Fly.io | 與 OpenClaw Machines 同平台，透過 6PN 內網通訊（零延遲、零 egress）；Upstash Redis 做 Quota |
| Phase 2+ | Hono on Fly.io（多 Region） | 多 Region 部署降低 Telegram Webhook 延遲；WebSocket 長連線支援全代理模式 |

> **為什麼不用 Cloudflare Workers？** Gatekeeper 需要轉發 Webhook 到 OpenClaw Machine。若 Gatekeeper 在 Cloudflare、OpenClaw 在 Fly.io，每次請求都走公網（增加延遲 + egress 費用）。部署在同一個 Fly.io 平台，Gatekeeper 可透過 `{machine-id}.vm.{app}.internal:18789` 直接走 6PN 內網轉發，延遲 < 1ms 且無 egress 費用。

**Quota 服務設計（Upstash Redis）：**

```typescript
interface QuotaCheck {
  userId: string;
  plan: "free_trial" | "starter" | "pro";
  trialExpiresAt: number;  // Unix timestamp（無到期為 0）
  dailyLimit: number;
  dailyUsed: number;
  resetAt: number; // Unix timestamp
}

async function checkQuota(userId: string): Promise<
  | { allowed: true; remaining: number }
  | { allowed: false; reason: "trial_expired" | "daily_limit" }
> {
  const quota = await redis.hgetall(`quota:${userId}`);

  // Step 1: 檢查試用是否到期
  const trialExpiry = Number(quota.trialExpiresAt);
  if (trialExpiry > 0 && Date.now() > trialExpiry * 1000) {
    return { allowed: false, reason: "trial_expired" };
  }

  // Step 2: 檢查每日配額
  const used = Number(quota.dailyUsed);
  const limit = Number(quota.dailyLimit);

  if (used < limit) {
    await redis.hincrby(`quota:${userId}`, "dailyUsed", 1);
    return { allowed: true, remaining: limit - used - 1 };
  }

  return { allowed: false, reason: "daily_limit" };
}
```

**每日額度耗盡時的 Telegram 回應：**

```json
{
  "text": "今日 8 次對話額度已用完！明天將重置額度。",
  "reply_markup": {
    "inline_keyboard": [[
      { "text": "📊 查看用量", "url": "https://www.iclawagent.com/usage" }
    ]]
  }
}
```

---

## Topic 3: 資料與用戶設定更新

**可行性結論：完全可行。OpenClaw 的 `config.patch` WebSocket RPC 支援 runtime 動態更新任何設定，搭配 `skills.update` 和 `sessions.patch` 可覆蓋所有用戶設定需求。**

### 3.1 設定更新機制總覽

| 機制 | 適用場景 | 觸發 Restart | 說明 |
|------|---------|:---:|------|
| `config.patch` (WebSocket) | Runtime 動態更新 | 是 | Merge-patch 語意，支援 `baseHash` 樂觀鎖 |
| `config.set` (WebSocket) | 全量替換 | 是 | 需 `baseHash`，適合大規模重設 |
| `config.apply` (WebSocket) | 全量套用 | 是 | 等同 config.set，支援 `sessionKey` 回傳 |
| `writeConfigFile()` (容器內) | 啟動前預配置 | 否 | 直接寫入 `~/.openclaw/openclaw.json` |
| 環境變數 | 容器啟動注入 | 否 | Config 中 `${ENV_VAR}` 語法自動替換 |
| `skills.update` (WebSocket) | Skill 設定變更 | 否 | 更新 `skills.entries[key]`，寫入 config |
| `sessions.patch` (WebSocket) | Session 偏好變更 | 否 | 更新 session 的 model、thinking 等 |

### 3.2 需要管理的關鍵設定項

| 設定項 | Config 路徑 | 環境變數替代 | 說明 |
|--------|------------|:---:|------|
| LLM API Key（Anthropic） | `models.providers.anthropic.apiKey` | `ANTHROPIC_API_KEY` | 用戶的 BYOK (Bring Your Own Key) |
| LLM API Key（OpenAI） | `models.providers.openai.apiKey` | `OPENAI_API_KEY` | BYOK 或 Codex OAuth token（Portal 自動管理） |
| LLM API Key（MiniMax） | `models.providers.minimax.apiKey` + `baseUrl` | `MINIMAX_API_KEY` | BYOK；baseUrl 設為 `https://api.minimax.io/v1`（OpenAI-compatible）或 `https://api.minimax.io/anthropic`（Anthropic-compatible） |
| LLM API Key（OpenRouter） | `models.providers.openrouter.apiKey` | — | 聚合閘道，一把 key 存取多種模型 |
| OpenAI Codex OAuth Token | `models.providers.openai.apiKey`（動態注入） | `OPENAI_API_KEY` | 透過 OpenAI Codex OAuth 流程取得，Portal 自動管理 refresh token 續期（詳見 [3.8 節](#38-oauth-based-llm-認證openai-codex-oauth)） |
| Telegram Bot Token | `channels.telegram.botToken` | `TELEGRAM_BOT_TOKEN` | 由 Bot 策略決定（`free`=shared token；`plus`/`pro`=dedicated token） |
| Telegram Webhook | `channels.telegram.webhookUrl`、`webhookSecret` | — | 指向 Gatekeeper URL |
| Google OAuth Token | `~/.openclaw/credentials/oauth.json` | — | OAuth 2.0 access/refresh token |
| Skills 啟用狀態 | `skills.entries[skillKey].enabled` | — | 啟用/停用特定 Skill |
| Skills API Key | `skills.entries[skillKey].apiKey` | — | Skill 專用 API Key |
| Agent Model | `agents.defaults.model` | — | 預設 LLM model |
| Agent Thinking | `agents.defaults.thinking` | — | Thinking mode (off/brief/verbose) |
| 語言/時區 | Agent system prompt 或 session 設定 | — | 用戶偏好 |

### 3.3 `config.patch` 操作流程

`config.patch` 是最常用的動態更新機制，以下是完整的操作流程：

```mermaid
sequenceDiagram
    participant Portal as iClawAgent Portal
    participant GW as OpenClaw Gateway (WS)
    participant Config as openclaw.json

    Portal->>GW: WebSocket connect (auth.token)
    GW-->>Portal: connect.ok

    Portal->>GW: config.get {}
    GW-->>Portal: { config: {...}, baseHash: "abc123" }

    Portal->>GW: config.patch { raw: '{"agents":{"defaults":{"model":"claude-sonnet-4-20250514"}}}', baseHash: "abc123" }
    GW->>GW: applyMergePatch(currentConfig, patch)
    GW->>GW: validateConfigObjectWithPlugins(merged)
    GW->>Config: writeConfigFile(merged)
    GW->>GW: scheduleGatewaySigusr1Restart()
    GW-->>Portal: { ok: true }
    Note over GW: Gateway restart ~2-3s
    GW-->>Portal: reconnect needed
```

**`config.patch` 參數 Schema：**

```typescript
{
  raw: string;            // Patch 物件的 JSON5 字串
  baseHash?: string;      // 樂觀鎖（來自上次 config.get）
  sessionKey?: string;    // restart 後回傳 delivery info
  note?: string;          // 備註
  restartDelayMs?: number; // restart 延遲（毫秒）
}
```

**重要注意事項：**

- `config.patch` 使用 merge-patch 語意（非 JSON Patch），設值為 `null` 表示刪除該欄位
- 每次 `config.patch` 都會觸發 Gateway restart（約 2-3 秒中斷）
- 建議批次更新：將多個設定變更合併為一次 `config.patch`
- `baseHash` 用於防止並行更新衝突（樂觀鎖）

### 3.4 常見設定更新範例

**更新 LLM API Key（Anthropic）：**

```json5
// config.patch raw:
{
  models: {
    providers: {
      anthropic: {
        apiKey: "sk-ant-new-key-here"
      }
    }
  }
}
```

**更新 LLM API Key（所有 Provider）：**

> ⚠️ **API Key 更新一律透過 Sidecar `/admin/rotate-key` 端點（零停機），不再使用 `config.patch`。**
> 主容器的 `openclaw.json` 中 `apiKey` 固定為 `"proxy-managed"`，所有 LLM API Key 僅存於 Sidecar 環境中。
> 
> ```bash
> # Orchestrator 透過 6PN 內網呼叫 Sidecar
> curl -X POST http://{machineId}.vm.{app}.internal:8080/admin/rotate-key \
>   -H "X-Admin-Token: ${ADMIN_TOKEN}" \
>   -H "Content-Type: application/json" \
>   -d '{"apiKey": "new-api-key", "upstreamUrl": "https://api.anthropic.com/v1"}'
> ```
> 
> 詳見 [Sidecar 配額閘道設計](../../security/sidecar-quota-gateway-design.md) 及 [Gatekeeper 安全強化設計 §3](../../security/gatekeeper-security-hardening-design.md)。

**MiniMax 整合說明**：MiniMax 支援 OpenAI SDK 相容端點（`https://api.minimax.io/v1`）和 Anthropic SDK 相容端點（`https://api.minimax.io/anthropic`）。在 OpenClaw 中建議使用 OpenAI-compatible 模式，透過 Sidecar `/admin/rotate-key` 設定 `upstreamUrl` 即可接入，無需額外 provider plugin。

**更新 Telegram Webhook URL：**

```json5
// config.patch raw:
{
  channels: {
    telegram: {
      webhookUrl: "https://gk.iclawagent.com/wh/bot-042",
      webhookSecret: "new-secret"
    }
  }
}
```

**更新 Agent 預設 Model：**

```json5
// config.patch raw:
{
  agents: {
    defaults: {
      model: "gpt-4o"
    }
  }
}
```

### 3.5 Skills 管理

Skills 可透過專屬 WebSocket 方法管理，不觸發 Gateway restart：

**安裝 Skill：**

```json
{
  "method": "skills.install",
  "params": {
    "name": "gog",
    "installId": "install-001"
  }
}
```

**更新 Skill 設定：**

```json
{
  "method": "skills.update",
  "params": {
    "skillKey": "gog",
    "enabled": true,
    "apiKey": "google-api-key",
    "env": {
      "GOOGLE_CLIENT_ID": "...",
      "GOOGLE_CLIENT_SECRET": "..."
    }
  }
}
```

**查詢 Skill 狀態：**

```json
{
  "method": "skills.status",
  "params": {}
}
// 回應包含：config, eligibility, bins (required binaries)
```

### 3.6 Session 管理

Session 管理不觸發 Gateway restart，可即時生效：

```json
// 列出 sessions
{ "method": "sessions.list", "params": { "includeGlobal": true } }

// 修改 session（如切換 model）
{ "method": "sessions.patch", "params": { "key": "tg:123456", "model": "claude-sonnet-4-20250514", "thinkingLevel": "brief" } }

// 重置 session（清除對話歷史）
{ "method": "sessions.reset", "params": { "key": "tg:123456", "reason": "reset" } }
```

### 3.7 Portal → OpenClaw 設定同步策略

```mermaid
flowchart TB
    subgraph portalActions ["Portal 用戶操作"]
        ChangeModel["切換 Model"]
        ChangeKey["更新 API Key"]
        CodexOAuth["OpenAI Codex OAuth 授權/續期"]
        ChangeMiniMax["設定 MiniMax Provider"]
        ToggleSkill["啟用/停用 Skill"]
        ResetChat["重置對話"]
    end

    subgraph syncLayer ["同步層"]
        ConfigPatch["config.patch (WS)"]
        SkillsUpdate["skills.update (WS)"]
        SessionsPatch["sessions.patch (WS)"]
        SessionsReset["sessions.reset (WS)"]
    end

    subgraph openclaw ["OpenClaw Instance"]
        ConfigFile["openclaw.json"]
        SkillsEngine["Skills Engine"]
        SessionStore["Session Store"]
    end

    ChangeModel --> ConfigPatch
    ChangeKey --> ConfigPatch
    CodexOAuth --> ConfigPatch
    ChangeMiniMax --> ConfigPatch
    ToggleSkill --> SkillsUpdate
    ResetChat --> SessionsReset

    ConfigPatch -->|"write + restart"| ConfigFile
    SkillsUpdate -->|"write config"| SkillsEngine
    SessionsPatch -->|"update store"| SessionStore
    SessionsReset -->|"archive + new ID"| SessionStore
```

### 3.8 OAuth-based LLM 認證（OpenAI Codex OAuth）

除了傳統的 API Key（BYOK）模式，iClawAgent 也支援透過 **OpenAI Codex OAuth** 讓用戶以瀏覽器登入 OpenAI 帳號取得 access token，免去手動管理 API Key 的麻煩。

**認證流程：**

```mermaid
sequenceDiagram
    participant User as 用戶瀏覽器
    participant Portal as iClawAgent Portal
    participant OpenAI as auth.openai.com
    participant Orch as Orchestrator
    participant OC as OpenClaw Instance

    User->>Portal: 1. 選擇「以 OpenAI 帳號登入」
    Portal->>User: 2. 重導至 OpenAI OAuth 授權頁面
    User->>OpenAI: 3. 登入 OpenAI 帳號並授權
    OpenAI->>Portal: 4. 回傳 authorization_code（PKCE flow）
    Portal->>OpenAI: 5. 以 code 交換 access_token + refresh_token
    OpenAI-->>Portal: 6. { access_token, refresh_token, expires_in }
    Portal->>Portal: 7. AES-256 加密儲存 refresh_token 至 member_configs
    Portal->>Orch: 8. PATCH /instances/{id}/config（注入 access_token 為 OPENAI_API_KEY）
    Orch->>OC: 9. config.patch → models.providers.openai.apiKey = access_token
    OC-->>Orch: 10. ok（Gateway restart）
    Portal-->>User: 11. OpenAI 連結成功
```

**關鍵設計要點：**

| 項目 | 說明 |
|------|------|
| **OAuth 端點** | `https://auth.openai.com/authorize`（PKCE Authorization Code Flow） |
| **Token 端點** | `https://auth.openai.com/oauth/token` |
| **Callback URL** | `https://api.iclawagent.com/auth/openai/callback` |
| **Token 儲存** | refresh_token → `member_configs.openaiOAuthRefreshToken`（AES-256 加密）；access_token → `member_configs.openaiOAuthAccessToken`（快取） |
| **Token 續期** | Portal 背景排程（cron）檢查 `openaiOAuthExpiresAt`，提前 5 分鐘自動以 refresh_token 換發新 access_token，並透過 Orchestrator `config.patch` 同步至 OpenClaw |
| **Token 注入** | access_token 注入至 Inference Proxy Sidecar（見 §3.11）。Portal cron 換發後透過 Orchestrator 呼叫 Sidecar `/admin/rotate-key` 端點零停機熱更新，主容器不接觸 token |
| **失敗處理** | refresh_token 失效 → Portal 發送 Telegram 通知用戶重新授權；access_token 過期但 refresh 尚未完成 → Sidecar 持有舊 token 繼續服務至真正過期 → Gatekeeper 可攔截 401 並提示 |

**Token 續期排程（概念）：**

```typescript
async function refreshOpenAITokens(): Promise<void> {
  const soonExpiring = await db.query(`
    SELECT * FROM member_configs
    WHERE llmAuthMode = 'codex_oauth'
      AND openaiOAuthExpiresAt < NOW() + INTERVAL '5 minutes'
      AND openaiOAuthRefreshToken IS NOT NULL
  `);

  for (const config of soonExpiring) {
    try {
      const { access_token, refresh_token, expires_in } = await fetch(
        "https://auth.openai.com/oauth/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: decrypt(config.openaiOAuthRefreshToken),
            client_id: OPENAI_OAUTH_CLIENT_ID,
          }),
        },
      ).then((r) => r.json());

      await db.update("member_configs", config.memberId, {
        openaiOAuthAccessToken: encrypt(access_token),
        openaiOAuthRefreshToken: refresh_token ? encrypt(refresh_token) : config.openaiOAuthRefreshToken,
        openaiOAuthExpiresAt: new Date(Date.now() + expires_in * 1000),
      });

      await orchestrator.rotateSidecarKey(config.memberId, {
        apiKey: access_token,
      });
    } catch (err) {
      await notifyMemberViaBot(config.memberId, "OpenAI 授權已過期，請至 Portal 重新連結帳號。");
    }
  }
}
```

**與 API Key 模式的比較：**

| 比較項目 | API Key（BYOK） | Codex OAuth |
|----------|-----------------|-------------|
| 用戶操作 | 手動從 OpenAI 後台複製 API Key | 瀏覽器登入 OpenAI 帳號一鍵授權 |
| Token 有效期 | 永久（直到用戶撤銷） | access_token 有限期限，需自動續期 |
| 安全性 | 用戶需自行保管 Key | OAuth 標準流程，Portal 管理 token 生命週期 |
| 開發複雜度 | 低 | 中（需 OAuth flow + token 續期排程 + 失敗通知） |
| 用戶體驗 | 一般（需了解 API Key 概念） | 優（類似「以 Google 登入」） |
| 地區限制 | 無 | 部分地區可能受 OpenAI OAuth 端點限制 |
| 推薦階段 | Phase 1 | Phase 1（與 API Key 並行提供） |

### 3.9 MiniMax 整合說明

MiniMax 是中國大陸的 AI 模型供應商，提供與 OpenAI SDK 和 Anthropic SDK 相容的 API 端點，在 iClawAgent 中透過覆寫 base URL 整合，無需額外 provider plugin。

**MiniMax 相容端點：**

| SDK 模式 | Base URL | 說明 |
|----------|----------|------|
| OpenAI-compatible（推薦） | `https://api.minimax.io/v1` | 使用 OpenAI SDK 格式呼叫 MiniMax 模型 |
| Anthropic-compatible | `https://api.minimax.io/anthropic` | 使用 Anthropic SDK 格式呼叫 MiniMax 模型 |

**在 OpenClaw 中的整合方式：**

MiniMax 不需要獨立的 provider plugin，而是透過 OpenAI provider 的 `baseUrl` 覆寫實現：

```json5
// openclaw.json config.patch:
{
  models: {
    providers: {
      openai: {
        apiKey: "minimax-api-key-here",
        baseUrl: "https://api.minimax.io/v1"
      }
    }
  },
  agents: {
    defaults: {
      model: "MiniMax-M1"  // 或其他 MiniMax 模型名稱
    }
  }
}
```

**支援的 MiniMax 模型（參考）：**

| 模型 | 類型 | 說明 |
|------|------|------|
| `MiniMax-M1` | 文字生成 | 旗艦通用模型 |
| `MiniMax-Text-01` | 文字生成 | 高效文字模型 |
| `abab6.5s-chat` | 對話 | 對話最佳化模型 |

> MiniMax 也支援語音、影像、影片等多模態 API，但 iClawAgent Phase 1 僅整合文字生成 API。多模態能力可在 Phase 2+ 透過 Skills 擴展。

### 3.10 NVIDIA NIM 整合說明

NVIDIA NIM（NVIDIA Inference Microservices）提供 Nemotron 系列模型，API 格式為 OpenAI-compatible（`openai-completions`），整合方式與 §3.9 MiniMax 完全一致：透過 `baseUrl` 覆寫指向 Sidecar Proxy（見 §3.11），無需額外 provider plugin。

> NVIDIA NIM 模型清單、定價參考、API 相容性分析等詳見 [NemoClaw 研究文件](../../survey/nemoclaw-research.md)。

### 3.11 Inference Proxy Sidecar（Phase 1 內建）

iClawAgent 在 Phase 1 即採用 **Inference Proxy Sidecar** 實現 LLM API Key 的 credential isolation。設計靈感來自 NVIDIA NemoClaw/OpenShell 的 Privacy Router 架構（API Key 永遠不進入主容器），以 Fly.io Multi-Container Machine 實現等價的安全隔離。詳見 [NemoClaw 研究文件 §2-3](../../survey/nemoclaw-research.md#2-openshell-privacy-router-分析)。

**架構概覽：**

每個 Per-User Machine 從單容器升級為 Fly.io Multi-Container Machine，包含：

- **Container 1: OpenClaw**（主容器）— `iclaw-openclaw` image，`baseUrl` 統一指向 `localhost:8080`
- **Container 2: Inference Proxy**（Sidecar）— `iclaw-inference-proxy` image，credential injection + upstream routing

```mermaid
flowchart TB
    subgraph flyMachine ["Fly.io Machine（Per-User VM）"]
        subgraph mainContainer ["Container 1: OpenClaw"]
            OC["OpenClaw Gateway :18789"]
            OCConfig["openclaw.json:<br/>baseUrl = http://localhost:8080/v1<br/>apiKey = proxy-managed"]
        end

        subgraph sidecarContainer ["Container 2: Inference Proxy Sidecar"]
            Proxy["Hono HTTP Proxy :8080"]
            KeyStore["LLM_API_KEY + ADMIN_TOKEN<br/>(env, 僅此容器可存取)"]
        end

        OC -->|"推論請求<br/>localhost:8080"| Proxy
    end

    subgraph providers ["LLM Providers"]
        Anthropic["Anthropic"]
        OpenAI["OpenAI"]
        NIM["NVIDIA NIM"]
        MiniMax["MiniMax"]
        OpenRouter["OpenRouter"]
    end

    Proxy -->|"注入 API Key + 轉發"| providers
```

**Sidecar Proxy 端點：**

| 端點 | 方法 | 說明 |
|------|------|------|
| `/v1/*` | ALL | Reverse proxy — 剝除主容器的 `Authorization` header，注入真實 `Bearer <API_KEY>`，轉發到 `LLM_UPSTREAM_URL` |
| `/admin/rotate-key` | POST | 管理端點 — Orchestrator 透過 6PN 內網呼叫，`X-Admin-Token` 驗證，in-memory 熱更新 `apiKey` 和/或 `upstreamUrl` |
| `/health` | GET | 健康檢查 — 主容器 `depends_on: { condition: "healthy" }` |

**多 Provider 路由說明：**

Sidecar 的 `/v1/*` proxy 統一以 OpenAI-compatible 格式處理所有 LLM 請求。不同 Provider 的路由透過 `LLM_UPSTREAM_URL` 環境變數或 `/admin/rotate-key` 的 `upstreamUrl` 參數切換：

| Provider | Upstream URL | API 格式 | 說明 |
|----------|-------------|---------|------|
| Anthropic | `https://api.anthropic.com` | OpenAI-compatible（OpenClaw 內部轉換） | OpenClaw 的 Anthropic provider 已內建 OpenAI adapter |
| OpenAI | `https://api.openai.com` | 原生 `/v1/chat/completions` | 直接相容 |
| MiniMax | `https://api.minimax.io/v1` | OpenAI-compatible | 無需額外 adapter |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | OpenAI-compatible | 無需額外 adapter |
| OpenRouter | `https://openrouter.ai/api/v1` | OpenAI-compatible | 無需額外 adapter |

> **注意**：Anthropic SDK 原生使用 `/v1/messages` 格式，但 OpenClaw 內部已透過 provider adapter 將其轉為 OpenAI-compatible 格式再發出請求。Sidecar 無需做格式轉換，僅做 credential injection + quota check + upstream routing。若 OpenClaw 未來需直接使用 Anthropic 原生格式，Sidecar 可新增 `/v1/messages` 路由端點（Phase 2 評估）。

**Credential Isolation 邊界：**

| 認證類型 | 隔離方式 | 說明 |
|----------|----------|------|
| LLM API Key（所有 Provider） | Sidecar 完全隔離 | 主容器完全無法存取 |
| Codex OAuth access_token | Sidecar 完全隔離 | `/admin/rotate-key` 零停機輪替（見 §3.8 更新） |
| Telegram Bot Token | Gatekeeper Reply Proxy 隔離 | Phase 1 Platform Bot 走 Reply Proxy，主容器不持有 Token（見 [Gatekeeper 安全強化設計 §3](../../security/gatekeeper-security-hardening-design.md)） |
| Google OAuth token | DEK 加密 + Volume | gog Skill 直接讀取 `oauth.json`，不經過 Sidecar |

**Fly.io Multi-Container Machine 配置：**

```json
{
  "config": {
    "containers": [
      {
        "name": "openclaw",
        "image": "registry.fly.io/iclaw-openclaw:v1.0",
        "env": {
          "HOME": "/home/node",
          "OPENCLAW_GATEWAY_TOKEN": "${gatewayToken}"
        },
        "mounts": [{ "volume": "${volumeId}", "path": "/home/node/.openclaw" }],
        "depends_on": {
          "inference-proxy": { "condition": "healthy" }
        }
      },
      {
        "name": "inference-proxy",
        "image": "registry.fly.io/iclaw-inference-proxy:v1.0",
        "env": {
          "LLM_API_KEY": "${llmApiKey}",
          "LLM_UPSTREAM_URL": "${llmUpstreamUrl}",
          "LISTEN_PORT": "8080",
          "ADMIN_TOKEN": "${adminToken}"
        },
        "checks": {
          "health": { "type": "http", "port": 8080, "path": "/health" }
        }
      }
    ]
  }
}
```

**`/admin/rotate-key` 設計要點：**

| 項目 | 說明 |
|------|------|
| **用途** | Codex OAuth access_token 每 ~55 分鐘過期，Portal cron 換發後透過此端點零停機注入新 token |
| **驗證** | `X-Admin-Token` header，ADMIN_TOKEN 僅存於 Sidecar 環境變數，主容器不知道 |
| **呼叫方** | Orchestrator 透過 Fly.io 6PN 內網（`[fdaa::]`），不經公網 |
| **可更新項目** | `apiKey`（token 輪替）、`upstreamUrl`（Provider 切換），in-memory 即時生效 |

---

## Topic 4: 多實例管理與 Portal / Backoffice

**可行性結論：需要建構 Orchestrator + Portal API + Backoffice API 三個核心服務來管理 N 個 OpenClaw 實例。架構可行，但是整個系統中開發量最大的部分。**

### 4.1 整體架構

```mermaid
flowchart TB
    subgraph userDevices ["用戶裝置"]
        MemberBrowser["會員瀏覽器"]
        AdminBrowser["管理員瀏覽器"]
        TGUser["Telegram"]
    end

    subgraph cfPages ["Cloudflare Pages"]
        PortalWeb["Portal Website\n(www.iclawagent.com)"]
        BackofficeWeb["Backoffice Website\n(bo.iclawagent.com)"]
    end

    subgraph portalApiLayer ["Portal API (Fly.io)"]
        PortalAPI["Portal API (Hono)"]
        Auth["Auth (Supabase Auth)"]
    end

    subgraph backofficeApiLayer ["Backoffice API (Fly.io)"]
        BackofficeAPI["Backoffice API (Hono)"]
        BOAuth["Admin Auth (Supabase Auth)"]
    end

    subgraph dbLayer ["Database"]
        DB["Supabase PostgreSQL\n(members, users, instances,\nmember_configs, quotas)"]
    end

    subgraph orchLayer ["Orchestrator Service"]
        OrcAPI["Orchestrator API"]
        FlyAPI["Fly Machines API"]
        HealthCheck["Health Monitor"]
        BotPool["Bot Pool Manager"]
    end

    subgraph gatekeeperLayer ["Gatekeeper Layer (Fly.io)"]
        GK["Telegram Gatekeeper"]
        QuotaStore["Quota Store (Upstash Redis)"]
    end

    subgraph flyMachines ["Fly.io Per-User Machines"]
        OC1["Member-A Machine\n(auto stop/start)"]
        OC2["Member-B Machine\n(auto stop/start)"]
        OCN["Member-N Machine\n(auto stop/start)"]
    end

    subgraph flyVolumes ["Fly.io Volumes"]
        V1["Member-A Volume"]
        V2["Member-B Volume"]
        VN["Member-N Volume"]
    end

    MemberBrowser --> PortalWeb
    AdminBrowser --> BackofficeWeb
    TGUser --> GK
    PortalWeb --> PortalAPI
    BackofficeWeb --> BackofficeAPI
    PortalAPI --> DB
    PortalAPI --> Auth
    PortalAPI --> OrcAPI
    BackofficeAPI --> DB
    BackofficeAPI --> BOAuth
    BackofficeAPI --> OrcAPI
    OrcAPI --> FlyAPI
    OrcAPI --> HealthCheck
    OrcAPI --> BotPool
    GK --> QuotaStore
    GK --> OC1
    GK --> OC2
    GK --> OCN
    FlyAPI --> OC1
    FlyAPI --> OC2
    FlyAPI --> OCN
    OC1 --- V1
    OC2 --- V2
    OCN --- VN
```

### 4.2 資料模型

> **2026-03-20 更新**：資料庫設計區分三域 — **Portal 域**（`members` 表系列，會員端資料）、**Backoffice 域**（`users` 表，管理員帳號）、**共用域**（`instances` 表，兩端共用）。

#### Portal 域（Member-centric）

**`members` — 會員帳號（Portal 端用戶）**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | UUID | 主鍵 |
| `email` | string | 登入 email |
| `supabaseAuthId` | string | Supabase Auth user ID（`auth.users.id`） |
| `plan` | enum | `free_trial` / `starter` / `pro` / `enterprise` |
| `trialExpiresAt` | timestamp (nullable) | 存取到期時間（`free_trial` 等級必填，其他等級為 null） |
| `createdAt` | timestamp | 建立時間 |

**`member_telegram_bots` — 會員自建 Bot（BYOB）**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | UUID | 主鍵 |
| `memberId` | UUID | FK → members（UNIQUE） |
| `botId` | BIGINT | Telegram Bot ID（UNIQUE） |
| `botUsername` | string | Bot 的 @username |
| `botTokenEncrypted` | string (encrypted) | 以會員 DEK 加密的 Bot Token |
| `webhookSecret` | string | Gatekeeper 驗證用 |
| `webhookUrl` | string | 當前 Webhook URL |
| `status` | enum | `active` / `disconnected` / `token_invalid` |
| `createdAt` | timestamp | 建立時間 |
| `updatedAt` | timestamp | 更新時間 |

> **Bot 策略變更（2026-03-17）**：原 `telegram_bots`（Bot Pool）表已移除。平台共用 Bot（1-3 個）的 Token 存放於 Fly Secrets，不需要資料庫管理。詳見 [Telegram Bot 策略重構](../telegram-binding-and-plan-migration.md)。

**`quotas` — 用量配額**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `memberId` | UUID | FK → members |
| `dailyUsed` | integer | 今日已使用次數 |
| `dailyLimit` | integer | 每日上限（`free`: 8，`plus`/`pro`: 依等級） |
| `bonusAsks` | integer | 額外次數（Phase 1 預設為 0） |
| `totalUsed` | bigint | 歷史總使用次數 |
| `resetAt` | timestamp | 下次重置時間 |

**`member_configs` — 會員偏好（Portal 端副本）**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `memberId` | UUID | FK → members |
| `llmProvider` | string | `anthropic` / `openai` / `openrouter` / `minimax` |
| `llmAuthMode` | string | `api_key` / `codex_oauth`（預設 `api_key`；僅 `openai` provider 可選 `codex_oauth`） |
| `llmApiKey` | string (encrypted, nullable) | LLM API Key（`api_key` 模式使用） |
| `llmBaseUrl` | string (nullable) | 自訂 base URL（MiniMax: `https://api.minimax.io/v1`） |
| `openaiOAuthRefreshToken` | string (encrypted, nullable) | OpenAI Codex OAuth refresh token（`codex_oauth` 模式使用） |
| `openaiOAuthAccessToken` | string (encrypted, nullable) | OpenAI Codex OAuth access token（快取，過期自動換發） |
| `openaiOAuthExpiresAt` | timestamp (nullable) | Access token 到期時間 |
| `googleOAuthToken` | string (encrypted) | Google OAuth refresh token |
| `preferredModel` | string | 偏好 model |
| `preferredLanguage` | string | 偏好語言 |
| `timezone` | string | 時區 |

#### Backoffice 域（User-centric）

**`users` — 管理員帳號（Backoffice 端用戶）**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | UUID | 主鍵 |
| `email` | string | 登入 email |
| `supabaseAuthId` | string | Supabase Auth user ID（`auth.users.id`） |
| `role` | enum | `admin` / `super_admin` |
| `displayName` | string | 顯示名稱 |
| `status` | enum | `active` / `disabled` |
| `createdAt` | timestamp | 建立時間 |

#### 共用域

**`instances` — OpenClaw 實例（Fly.io Machine）**

| 欄位 | 類型 | 說明 |
|------|------|------|
| `id` | UUID | 主鍵 |
| `memberId` | UUID | FK → members |
| `flyMachineId` | string | Fly Machine ID |
| `flyAppName` | string | Fly App name（如 `iclaw-oc-{memberId}`） |
| `flyVolumeId` | string | Fly Volume ID |
| `region` | string | Fly.io Region（如 `iad`、`nrt`） |
| `status` | enum | `provisioning` / `running` / `stopped` / `error` / `destroyed` |
| `endpoint` | string | Fly Proxy endpoint（如 `https://{app}.fly.dev`） |
| `internalEndpoint` | string | 6PN 內網（如 `{app}.internal:18789`） |
| `gatewayToken` | string (encrypted) | Gateway auth token |
| `hooksToken` | string (encrypted) | Hooks auth token |
| `imageVersion` | string | OpenClaw Docker image tag |
| `createdAt` | timestamp | 建立時間 |
| `lastHealthAt` | timestamp | 最後健康檢查時間 |

### 4.3 Orchestrator 核心功能

Orchestrator 是介於 Portal API / Backoffice API 和 Fly Machines API 之間的編排層，負責 OpenClaw 實例的全生命週期管理。Portal API 透過 Orchestrator 執行佈建與設定同步；Backoffice API 透過 Orchestrator 執行監控與管理操作。

**Orchestrator API 設計（RESTful）：**

| 端點 | 方法 | 說明 | 對應 Fly Machines API |
|------|------|------|---------------------|
| `/instances` | POST | 佈建新實例 | `POST /apps/{app}/machines` + Volume |
| `/instances/:id` | GET | 取得實例狀態 | `GET /apps/{app}/machines/{id}` |
| `/instances/:id` | DELETE | 銷毀實例 | `DELETE /apps/{app}/machines/{id}` |
| `/instances/:id/stop` | POST | 停止實例 | `POST /apps/{app}/machines/{id}/stop` |
| `/instances/:id/start` | POST | 啟動實例 | `POST /apps/{app}/machines/{id}/start` |
| `/instances/:id/upgrade` | POST | 升級實例 image | `POST /apps/{app}/machines/{id}` (update) |
| `/instances/:id/config` | PATCH | 透過 WS RPC 更新 OpenClaw 設定 | — (直接 WebSocket 至 Machine) |
| `/instances/:id/health` | GET | 取得健康狀態 | Fly health checks |
| `/telegram/byob` | POST | 設定 BYOB Bot（驗證 Token + setWebhook） | — |
| `/telegram/byob` | DELETE | 移除 BYOB Bot（deleteWebhook） | — |

**生命週期操作（Fly Machines API）：**

| 操作 | 說明 | Fly Machines API |
|------|------|-----------------|
| **Provision** | 建立新實例 | Create Volume → Create Machine（含 config）→ health check → setWebhook/verifyWebhook |
| **Destroy** | 銷毀實例 | Stop Machine → backup Volume → Delete Machine → Delete Volume → 回收 Bot |
| **Stop** | 停止（節省資源） | `POST /machines/{id}/stop`（保留 Volume，僅收儲存費） |
| **Start** | 啟動 | `POST /machines/{id}/start` → health check → 確認 webhook |
| **Upgrade** | 升級版本 | Update Machine config（新 image tag）→ Machine restart |
| **Monitor** | 健康監控 | Fly 內建 HTTP/TCP checks + WebSocket `health` RPC |

> Fly.io 原生 auto stop/start 可處理大部分 Stop/Start 場景，Orchestrator 僅需處理手動管理和異常情況。

**健康監控策略：**

```typescript
async function monitorInstance(instance: Instance): Promise<HealthStatus> {
  const flyApiBase = "https://api.machines.dev/v1";
  const headers = { Authorization: `Bearer ${FLY_API_TOKEN}` };

  const machineRes = await fetch(
    `${flyApiBase}/apps/${instance.flyAppName}/machines/${instance.flyMachineId}`,
    { headers },
  );
  const machine = await machineRes.json();

  if (machine.state === "stopped" || machine.state === "suspended") {
    return { status: "stopped" };
  }

  if (machine.state !== "started") {
    return { status: "unhealthy", error: `unexpected state: ${machine.state}` };
  }

  try {
    // 使用 6PN 內網連線，不經公網
    const ws = new WebSocket(`ws://${instance.flyMachineId}.vm.iclaw-openclaw.internal:18789`);
    const result = await wsRpc(ws, "health", {});
    return { status: "healthy", latencyMs: result.latencyMs };
  } catch (err) {
    return { status: "unhealthy", error: err.message };
  }
}
```

### 4.4 Telegram Bot 策略

> **2026-03-17 更新**：Bot 策略從「`free` 共用 / `plus`、`pro` 專屬」重構為「所有用戶預設共用 Bot + 可選 BYOB」，Bot 選擇與配額等級完全脫鉤。完整設計詳見 [Telegram Bot 策略重構](../telegram-binding-and-plan-migration.md)。

**核心策略：**

```
所有等級（free / plus / pro）
  ├── 預設：平台共用 Bot（@example_shared_bot）→ 零設定，立即可用
  └── 可選：自建 Bot（BYOB）→ 使用者在 BotFather 建立，貼 Token 到 Portal
```

**帳號綁定**：使用 Telegram Deep Link（`t.me/bot?start={token}`）完成 Portal 帳號與 Telegram 身份的綁定。

**平台共用 Bot 管理：**

- 僅需 1-3 個平台共用 Bot（由管理員透過 BotFather 手動建立）
- Token 存放於 Fly Secrets（Gatekeeper 環境變數），不需要資料庫管理
- Gatekeeper 以 `telegramUserId` 路由到各自的 OpenClaw 實例

**BYOB 管理：**

- 使用者在 Portal 貼入 Token → 系統呼叫 `getMe` 驗證 → `setWebhook` 指向 Gatekeeper → 加密儲存
- BYOB Token 以會員 DEK 加密儲存於 `member_telegram_bots` 表（與 LLM API Key 同等加密層級）
- 使用者刪除帳號或切回共用 Bot 時，系統呼叫 `deleteWebhook` 並清理記錄

### 4.5 Web Management Portal 功能規劃

**用戶端功能：**

| 功能 | Phase | 說明 |
|------|-------|------|
| 註冊/登入 | 1 | Supabase Auth OAuth（Google、GitHub） |
| LLM API Key 設定 | 1 | 加密儲存，透過 config.patch 同步 |
| Google OAuth 授權 | 1 | OAuth 2.0 flow，token 注入實例 |
| Telegram Bot 連結 | 1 | 顯示 Deep Link 按鈕（共用 Bot）；BYOB 設定頁面 |
| 偏好設定（model、語言、時區） | 1 | 透過 config.patch 同步 |
| 使用量儀表板 | 2 | 每日/月度使用量圖表 |
| Skills 管理 | **1** | Skills 搜尋（瀏覽器直連 ClawHub）、安裝/移除、狀態查詢、啟用/停用/設定、依賴安裝（含 fallback parser）。詳見 [Skills Portal 設計](./openclaw-skills-portal-design.md) |
| Session 管理 | 2 | 列出/重置對話 |

**管理員後台功能：**

| 功能 | Phase | 說明 |
|------|-------|------|
| BYOB Bot 監控 | 2 | 查看用戶自建 Bot 狀態 |
| 實例監控儀表板 | 2 | 狀態、健康、資源用量 |
| 用量統計 | 2 | 用戶使用量、成本 |
| 告警管理 | 2 | 設定/查看告警 |
| 用戶管理 | 2 | 查看/停用用戶、調整等級 |
| 系統設定 | 3 | 全域設定 |

---

## Topic 5: 自動化佈建 OpenClaw + Bot

**可行性結論：完全可行。OpenClaw 支援 non-interactive onboarding CLI 模式，可透過 Docker API + CLI 實現全自動佈建。Telegram Bot 採「預設共用 Bot + 可選 BYOB」策略，無需大規模預建。**

### 5.1 Telegram Bot 策略對佈建的影響

- 預設使用平台共用 Bot：佈建時**不需要分配或注入 Bot Token**，僅需建立 Gatekeeper 路由
- 使用者選擇 BYOB 時：由使用者在 Portal 自行貼入 Token，系統驗證後設定 Webhook
- 平台僅需維護 1-3 個共用 Bot（管理員手動透過 BotFather 建立），不需要 Bot Pool

### 5.2 OpenClaw Non-Interactive Onboarding

OpenClaw CLI 提供 `--non-interactive` 模式，可完全無人值守完成初始化。

**初始化指令：**

```bash
openclaw onboard --non-interactive --accept-risk \
  --flow quickstart \
  --workspace /home/node/.openclaw/workspace \
  --auth-choice anthropic --anthropic-api-key $USER_API_KEY \
  --gateway-bind lan --gateway-auth token --gateway-token $GW_TOKEN \
  --skip-channels --skip-skills --no-install-daemon --skip-ui
```

**新增 Telegram 通道：**

```bash
openclaw channels add --channel telegram --token $BOT_TOKEN
```

**可用 CLI Flag：**

| Flag | 說明 |
|------|------|
| `--non-interactive` | 無互動模式 |
| `--accept-risk` | 跳過安全確認（`--non-interactive` 必需） |
| `--flow quickstart` | 快速設定流程 |
| `--workspace <dir>` | Agent 工作區目錄 |
| `--auth-choice <provider>` | LLM 供應商（anthropic/openai/mistral/skip）；MiniMax 使用 `skip` 後以 `config.patch` 注入 |
| `--anthropic-api-key <key>` | Anthropic API Key |
| `--openai-api-key <key>` | OpenAI API Key（亦可注入 Codex OAuth access token） |
| `--gateway-bind <mode>` | Gateway 綁定模式（loopback/lan/auto） |
| `--gateway-auth <mode>` | 認證模式（token/password） |
| `--gateway-token <token>` | Gateway Token |
| `--gateway-port <port>` | Gateway Port |
| `--skip-channels` | 跳過通道設定 |
| `--skip-skills` | 跳過 Skills 安裝 |
| `--no-install-daemon` | 不安裝 daemon |
| `--skip-ui` | 跳過 UI 啟動 |
| `--skip-health` | 跳過健康檢查 |
| `--json` | JSON 格式輸出 |

> 原始碼：`openclaw/src/commands/onboard-non-interactive/local.ts` — `runNonInteractiveOnboardingLocal()`

### 5.3 方案 A — Fly Machines API + CLI Onboard（推薦 Phase 0-1）

透過 Fly Machines API 建立 Machine + Volume，再以 `exec` 執行 OpenClaw CLI 完成初始化。

```mermaid
sequenceDiagram
    participant Portal
    participant Orch as Orchestrator
    participant FlyAPI as Fly Machines API
    participant Machine as User Machine
    participant Volume as Fly Volume
    participant TgAPI as Telegram API

    Portal->>Orch: provision(userId, llmApiKey, botMode, preferences)

    Note over Orch,FlyAPI: Step 1: 建立 Volume
    Orch->>FlyAPI: POST /apps/{app}/volumes (1GB, region=iad)
    FlyAPI-->>Orch: volumeId

    Note over Orch,Machine: Step 2: 建立 Machine
    Orch->>FlyAPI: POST /apps/{app}/machines (image, env, volume mount)
    FlyAPI->>Machine: Boot Machine
    Machine->>Volume: Mount /home/node/.openclaw

    Note over Orch,Machine: Step 3: Non-interactive onboard
    Orch->>FlyAPI: POST /apps/{app}/machines/{id}/exec (openclaw onboard ...)
    Machine->>Machine: generate openclaw.json + identity

    Note over Orch,Machine: Step 4: 若 botMode=dedicated 注入 Telegram Bot
    Orch->>FlyAPI: POST /apps/{app}/machines/{id}/exec (openclaw channels add ... )
    Machine->>Machine: write channels.telegram config（dedicated）

    Note over Orch,Machine: Step 5: Restart + Health check
    Orch->>FlyAPI: POST /apps/{app}/machines/{id}/restart
    Machine-->>Orch: health check pass

    Note over Orch,TgAPI: Step 6: 設定/驗證 Webhook
    Orch->>TgAPI: dedicated: setWebhook；shared: verify existing webhook
    TgAPI-->>Orch: ok

    Orch-->>Portal: instance ready (endpoint, botMode, botHandle)
```

**Orchestrator 佈建程式碼（概念）：**

```typescript
const FLY_API = "https://api.machines.dev/v1";
const FLY_TOKEN = process.env.FLY_API_TOKEN;
const FLY_APP = "iclaw-openclaw";

function buildSidecarEnvVars(params: {
  llmProvider: string;
  llmApiKey: string;
  llmBaseUrl?: string;
}): Record<string, string> {
  const upstreamMap: Record<string, string> = {
    anthropic: "https://api.anthropic.com",
    openai: "https://api.openai.com",
    "nvidia-nim": "https://integrate.api.nvidia.com",
    minimax: params.llmBaseUrl ?? "https://api.minimax.io",
    openrouter: "https://openrouter.ai/api",
  };
  return {
    LLM_API_KEY: params.llmApiKey,
    LLM_UPSTREAM_URL: upstreamMap[params.llmProvider] ?? "https://api.openai.com",
    LISTEN_PORT: "8080",
    ADMIN_TOKEN: crypto.randomUUID(),
  };
}

async function provisionInstance(params: {
  userId: string;
  llmProvider: "anthropic" | "openai" | "openrouter" | "minimax" | "nvidia-nim";
  llmAuthMode: "api_key" | "codex_oauth";
  llmApiKey: string;       // API Key 或 Codex OAuth access token
  llmBaseUrl?: string;     // MiniMax: "https://api.minimax.io/v1"
  preferences: UserPreferences;
}): Promise<ProvisionResult> {
  const gatewayToken = crypto.randomBytes(32).toString("hex");
  const hooksToken = crypto.randomBytes(32).toString("hex");
  const webhookSecret = crypto.randomBytes(16).toString("hex");
  const region = params.preferences.region || "iad";
  const headers = {
    Authorization: `Bearer ${FLY_TOKEN}`,
    "Content-Type": "application/json",
  };

  // Step 1: Create Volume
  const volRes = await fetch(`${FLY_API}/apps/${FLY_APP}/volumes`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: `vol-${params.memberId}`,
      region,
      size_gb: 1,
      encrypted: true,
    }),
  });
  const volume = await volRes.json();

  // Step 2: Create Multi-Container Machine（主容器 + Inference Proxy Sidecar，見 §3.11）
  const sidecarEnv = buildSidecarEnvVars(params);
  const machineRes = await fetch(`${FLY_API}/apps/${FLY_APP}/machines`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: `oc-${params.memberId}`,
      region,
      config: {
        containers: [
          {
            name: "openclaw",
            image: "registry.fly.io/iclaw-openclaw:v1.0",
            env: {
              HOME: "/home/node",
              OPENCLAW_GATEWAY_TOKEN: gatewayToken,
              TELEGRAM_BOT_TOKEN: PLATFORM_BOT_TOKEN,
            },
            mounts: [{ volume: volume.id, path: "/home/node/.openclaw" }],
            depends_on: { "inference-proxy": { condition: "healthy" } },
          },
          {
            name: "inference-proxy",
            image: "registry.fly.io/iclaw-inference-proxy:v1.0",
            env: sidecarEnv,
            checks: { health: { type: "http", port: 8080, path: "/health" } },
          },
        ],
        services: [{
          ports: [
            { port: 443, handlers: ["tls", "http"] },
            { port: 80, handlers: ["http"] },
          ],
          internal_port: 18789,
          protocol: "tcp",
          checks: [{ type: "http", port: 18789, path: "/health", interval: "30s", timeout: "5s" }],
        }],
        guest: { cpu_kind: "shared", cpus: 1, memory_mb: 512 },
        auto_destroy: false,
        restart: { policy: "on-failure" },
      },
    }),
  });
  const machine = await machineRes.json();

  // Step 3: Wait for Machine to start
  await waitForMachineState(FLY_APP, machine.id, "started");

  // Step 4: Exec onboard + channels add
  // MiniMax 和 Codex OAuth 模式使用 --auth-choice skip，後續以 config.patch 注入
  const cliProvider = params.llmProvider === "minimax" ? "skip" : params.llmProvider;
  const authFlags = cliProvider === "skip"
    ? ["--auth-choice", "skip"]
    : ["--auth-choice", cliProvider, `--${cliProvider}-api-key`, params.llmApiKey];
  await flyExec(FLY_APP, machine.id, [
    "node", "dist/index.js", "onboard",
    "--non-interactive", "--accept-risk", "--flow", "quickstart",
    ...authFlags,
    "--gateway-bind", "lan", "--gateway-auth", "token",
    "--gateway-token", gatewayToken,
    "--skip-channels", "--skip-skills", "--no-install-daemon", "--skip-ui",
  ]);
  await flyExec(FLY_APP, machine.id, [
    "node", "dist/index.js", "channels", "add",
    "--channel", "telegram", "--token", PLATFORM_BOT_TOKEN,
  ]);

  // Step 5: Restart Machine
  await fetch(`${FLY_API}/apps/${FLY_APP}/machines/${machine.id}/restart`, {
    method: "POST", headers,
  });
  await waitForMachineState(FLY_APP, machine.id, "started");

  // Step 6: 建立 Gatekeeper 路由（共用 Bot 模式，telegramUserId 於 Deep Link 綁定時填入）

  // Step 7: Config patch — 所有 Provider 統一透過 Sidecar（§3.11），baseUrl 指向 localhost:8080
  const endpoint = `${machine.id}.vm.${FLY_APP}.internal:18789`;
  const configPatch: Record<string, unknown> = {
    channels: { telegram: { webhookUrl, webhookSecret } },
    hooks: { enabled: true, token: hooksToken, allowedAgentIds: ["*"] },
    models: {
      providers: {
        openai: {
          baseUrl: "http://localhost:8080/v1",
          apiKey: "proxy-managed",
        },
      },
    },
  };
  await wsRpcConfigPatch(endpoint, gatewayToken, configPatch);

  // Step 8: 記錄 sidecar admin token（供後續 /admin/rotate-key 使用）
  await db.update("instances", params.memberId, {
    sidecarAdminToken: encrypt(sidecarEnv.ADMIN_TOKEN),
  });

  return {
    flyMachineId: machine.id,
    flyAppName: FLY_APP,
    flyVolumeId: volume.id,
    region,
    endpoint: `https://${FLY_APP}.fly.dev`,
    internalEndpoint: endpoint,
    gatewayToken,
    hooksToken,
    botUsername: params.botUsername ?? params.sharedBotId ?? "shared",
  };
}
```

**估計佈建時間：**

| 步驟 | 預估時間 |
|------|---------|
| Create Volume | ~1s |
| Create Machine + Boot | ~5s |
| Wait for started | ~2s |
| Exec onboard | ~3s |
| Exec channels add | ~1s |
| Restart Machine | ~3s |
| Set/Verify Telegram webhook | ~0.5s |
| Config patch | ~1s |
| **合計** | **~16-17s** |

### 5.4 方案 B — Fly Machines API + Pre-rendered Config（推薦 Phase 2+）

Orchestrator 預先生成完整的 `openclaw.json` + identity + workspace 檔案，透過 Fly Machine 的 `init` 機制注入，跳過 CLI onboard。

```mermaid
sequenceDiagram
    participant Portal
    participant Orch as Orchestrator
    participant FlyAPI as Fly Machines API
    participant Machine as User Machine
    participant Volume as Fly Volume
    participant TgAPI as Telegram API

    Portal->>Orch: provision(userId, llmApiKey, botMode, botToken, preferences)

    Note over Orch: Step 1: 生成所有配置檔
    Orch->>Orch: render openclaw.json from template
    Orch->>Orch: generate Ed25519 identity keypair
    Orch->>Orch: create workspace scaffold

    Note over Orch,FlyAPI: Step 2: 建立 Volume + 寫入預配置
    Orch->>FlyAPI: Create Volume
    Orch->>FlyAPI: Create init Machine (write config to Volume)
    Orch->>FlyAPI: Destroy init Machine

    Note over Orch,Machine: Step 3: 建立正式 Machine（已有完整 config）
    Orch->>FlyAPI: Create Machine (mount pre-configured Volume)
    FlyAPI->>Machine: Boot → Gateway starts immediately
    Machine-->>Orch: health check pass

    Note over Orch,TgAPI: Step 4: 設定/驗證 Webhook
    Orch->>TgAPI: dedicated: setWebhook；shared: verify existing webhook
    TgAPI-->>Orch: ok

    Orch-->>Portal: instance ready
```

**Config 模板（JSON5）：**

```json5
{
  gateway: {
    mode: "local",
    port: 18789,
    bind: "lan",
    auth: {
      mode: "token",
      token: "${OPENCLAW_GATEWAY_TOKEN}"
    }
  },
  agents: {
    defaults: {
      workspace: "/home/node/.openclaw/workspace",
      model: "{{preferredModel}}",
      thinking: "brief"
    }
  },
  channels: {
    telegram: {
      botToken: "${TELEGRAM_BOT_TOKEN}", // shared 或 dedicated token
      dmPolicy: "open",
      allowFrom: ["*"],
      webhookUrl: "{{gatekeeperWebhookUrl}}",
      webhookSecret: "{{webhookSecret}}",
      webhookHost: "0.0.0.0",
      webhookPort: 8787
    }
  },
  hooks: {
    enabled: true,
    token: "{{hooksToken}}",
    allowedAgentIds: ["*"],
    allowRequestSessionKey: true,
    allowedSessionKeyPrefixes: ["hook:"]
  },
  skills: {
    allowBundled: true
  },
  wizard: {
    lastRunAt: "{{timestamp}}",
    lastRunVersion: "{{openclawVersion}}",
    lastRunCommand: "provisioned-by-orchestrator",
    lastRunMode: "local"
  }
}
```

**估計佈建時間（方案 B）：**

| 步驟 | 預估時間 |
|------|---------|
| 生成 config + identity + workspace | ~0.5s |
| Create Volume | ~1s |
| Init Machine (write config) + destroy | ~4s |
| Create Machine (pre-configured) | ~5s |
| Health check | ~2s |
| Set webhook | ~0.5s |
| **合計** | **~13s** |

### 5.5 方案比較

| 比較項目 | 方案 A (Fly + CLI Onboard) | 方案 B (Fly + Pre-rendered Config) |
|---------|---------------------------|-----------------------------------|
| 開發複雜度 | 低（利用現有 CLI） | 中（需理解 config schema、identity 生成） |
| 佈建時間 | ~16-17s | ~13s |
| 對 OpenClaw 版本依賴 | 高（CLI flag 可能變動） | 低（config schema 較穩定） |
| 彈性 | 低（受 CLI flag 限制） | 高（完全控制 config 內容） |
| 維護成本 | 低 | 中（需追蹤 config schema 變更） |
| 推薦階段 | Phase 0-1 | Phase 2+ |

### 5.6 端到端佈建 Pipeline

從用戶在 Portal 完成註冊到可以使用 Telegram Bot 的完整流程：

```mermaid
sequenceDiagram
    participant User
    participant Portal as iClawAgent Portal
    participant Orch as Orchestrator
    participant FlyAPI as Fly Machines API
    participant Machine as OpenClaw Machine
    participant TgAPI as Telegram API

    User->>Portal: 1. 註冊帳號（Supabase Auth OAuth）
    User->>Portal: 2. 填入 LLM API Key
    User->>Portal: 3. Google OAuth 授權
    Portal->>Orch: 4. provision(userId, config)
    Orch->>FlyAPI: 5. Create Volume + Create Machine
    FlyAPI->>Machine: 6. Machine 啟動
    Orch->>Machine: 7. onboard + channels add (方案A) 或 pre-config (方案B)
    Machine-->>Orch: 8. health check pass
    Orch-->>Portal: 9. instance ready + 產生 Deep Link token
    Portal-->>User: 10. 顯示「開始使用 AI 助理」按鈕<br/>t.me/example_shared_bot?start={linkToken}

    User->>TgAPI: 11. 點擊 Deep Link
    TgAPI->>Machine: 12. /start {linkToken}（經 Gatekeeper 綁定 telegramUserId）
    Note over Machine: Gatekeeper 完成帳號綁定後轉發訊息
    Machine->>Machine: 13. Agent 處理
    Machine->>TgAPI: 14. 回覆
    TgAPI-->>User: 15. 收到 AI 回覆
```

### 5.7 佈建失敗回滾

每個佈建步驟需要對應的回滾操作，確保失敗時不留殘留 Fly 資源：

| 步驟 | 失敗時回滾操作 |
|------|--------------|
| Create Volume | `DELETE /apps/{app}/volumes/{id}` |
| Create Machine | `DELETE /apps/{app}/machines/{id}` |
| Exec onboard / config write | Stop + Delete Machine，Delete Volume |
| Health check（超時） | 重試 3 次，仍失敗則 Stop Machine，標記 `error` |
| 產生 Deep Link token | 刪除 `telegram_link_tokens` 記錄 |

```typescript
async function provisionWithRollback(params: ProvisionParams): Promise<ProvisionResult> {
  const rollbackStack: (() => Promise<void>)[] = [];

  try {
    const volume = await createFlyVolume(FLY_APP, params.region);
    rollbackStack.push(() => deleteFlyVolume(FLY_APP, volume.id));

    const machine = await createFlyMachine(FLY_APP, { volume, ...params });
    rollbackStack.push(() => deleteFlyMachine(FLY_APP, machine.id));

    await waitForMachineState(FLY_APP, machine.id, "started");
    await runOnboard(FLY_APP, machine.id, params);
    await restartMachine(FLY_APP, machine.id);
    await waitForMachineState(FLY_APP, machine.id, "started");

    const linkToken = await createDeepLinkToken(params.memberId);
    rollbackStack.push(() => deleteDeepLinkToken(linkToken));

    rollbackStack.length = 0;
    return { success: true, machine, volume, linkToken };
  } catch (err) {
    for (const rollback of rollbackStack.reverse()) {
      try { await rollback(); } catch { /* log but continue */ }
    }
    throw err;
  }
}
```

---

## 分階段實施策略

> 平台選型分析詳見 [iClawAgent-cloud-docker-platform-comparison.md](../../survey/archive/iClawAgent-cloud-docker-platform-comparison.md)

### Phase 0：技術驗證（2-4 週）

**目標：在 Fly.io 上驗證核心技術假設。**

| 驗證項目 | 具體做法 | 通過標準 |
|---------|---------|---------|
| Fly Machine 部署 | 用 Fly Machines API 部署單一 OpenClaw 實例 | Gateway 正常啟動，可透過 WebSocket 連線 |
| Fly Volume 掛載 | 確認 config/workspace 持久化跨 Machine 重啟 | 重啟後資料完整保留 |
| auto stop/start | 設定 `auto_stop_machines`，驗證休眠/喚醒延遲 | 停止後僅收 Volume 費；請求到達時 ~3-5s 喚醒 |
| WebSocket RPC | 用 wscat 呼叫 `config.patch` | 設定成功更新且 Gateway 正常 restart |
| Telegram Webhook | 設定 `webhookUrl` 指向 Gatekeeper → Fly Machine | 訊息正常收發 |
| Gatekeeper PoC | Fly.io 上部署 Hono 服務攔截 webhook 並轉發 | Update 成功轉發到 OpenClaw webhook |
| Non-interactive Onboard | Fly exec 執行 `openclaw onboard --non-interactive` | 完整自動化初始化成功 |
| Provisioning 腳本 | Node.js 呼叫 Fly Machines API | 從零到可用 Bot 全自動（~16s 內） |
| MiniMax 端點整合 | 以 OpenAI-compatible baseUrl 呼叫 MiniMax API | MiniMax 模型正常回應 |
| OpenAI Codex OAuth | 實作 OAuth PKCE flow 取得 token 並注入 OpenClaw | 以 OAuth token 成功呼叫 OpenAI API |

### Phase 1：MVP 上線（1-2 個月）

**目標：最小可行產品，驗證核心流程。**

- **Portal v1**
  - 註冊/登入（Supabase Auth）
  - LLM 認證設定（支援 Anthropic / OpenAI / OpenRouter / MiniMax API Key，及 OpenAI Codex OAuth）
  - Google OAuth 授權
  - Telegram Bot 連結顯示
  - OpenAI Codex OAuth token 自動續期排程

- **Orchestrator v1**
  - 基於 Fly Machines API 的佈建/銷毀/停止/啟動（方案 A）
  - Fly 內建健康檢查 + WebSocket `health` RPC
  - auto stop/start 啟用（閒置用戶自動休眠）

- **Gatekeeper v1（Fly.io）**
  - Webhook 代理模式
  - Quota 檢查（Upstash Redis）
  - 用戶路由
  - 每日額度耗盡回應（inline keyboard）

- **Telegram Bot**
  - 平台共用 Bot（1-3 個）+ Deep Link 綁定
  - BYOB 支援（Portal UI + Token 驗證 + setWebhook）

### Phase 2：強化（2-3 個月）

**目標：系統硬化，提升用戶體驗。**

- **Gatekeeper v2**
  - 全代理模式（雙向控制）
  - 更細粒度的 Rate Limiting

- **Orchestrator v2**
  - 升級至 Pre-rendered Config 模式（方案 B）
  - 多 Region 部署（Fly.io 35+ Regions）
  - Fly Metrics 整合資源監控
  - Volume 備份至 R2/S3

- **Portal v2**
  - 管理員後台
  - 實例監控儀表板
  - 用量統計/圖表
  - BYOB Bot 健康檢查
  - ~~Skills 管理介面~~（已提前至 Phase 1，詳見 [Skills Portal 設計](./openclaw-skills-portal-design.md)）
  - WebChat/PWA 備用通道

- **備援方案驗證**
  - Hetzner Cloud + Docker 方案 PoC（降低供應商風險）

### Phase 3：規模化（持續）

**目標：大規模運營能力。**

- Fly.io 多 Region 自動就近部署
- Hetzner + Kubernetes 作為大量 `free` 等級用戶的低成本備援
- 灰度部署（Fly Machine image tag 漸進更新）
- Skills Marketplace 進階功能（評分、評論、推薦；Phase 1 已實作基礎搜尋/安裝/管理）
- 進階監控（Grafana Cloud + Fly Metrics）

---

## 技術風險與緩解

| 風險 | 嚴重度 | 發生機率 | 緩解策略 |
|------|:---:|:---:|------|
| **OpenClaw config.patch 觸發 Gateway restart** | 中 | 高 | 批次更新多個設定為一次 patch；排程非尖峰時段執行；利用 `restartDelayMs` 控制延遲 |
| **BYOB Token 安全** | 中 | 低 | 以用戶 DEK 加密儲存（Envelope Encryption）；Gatekeeper 記憶體快取設 TTL；Token 不寫入日誌 |
| **共用 Bot 被封禁** | 高 | 低 | 維護 2-3 個備援共用 Bot；嚴格限制 private chat；內容過濾 |
| **OpenClaw 上游 Breaking Changes** | 中 | 中 | 鎖定 Docker image tag；fork 維護；持續追蹤 upstream changelog |
| **OpenClaw CLI 介面變更** | 中 | 中 | Phase 2 升級為方案 B (Pre-rendered Config) 不依賴 CLI flag；固定 image tag |
| **Secret 管理** | 高 | 低 | AES-256 加密儲存 API Key 和 Token；Fly.io Secrets 或 HashiCorp Vault；最小權限原則 |
| **佈建失敗殘留 Fly 資源** | 中 | 中 | 每步驟加入 rollback handler（Delete Machine/Volume）；定期清理 orphan 資源 |
| **Fly.io auto stop/start 冷啟動延遲** | 中 | 高 | 預期 ~3-5 秒；Gatekeeper 返回「正在喚醒」提示訊息；高頻用戶可設定 `min_machines_running: 1` |
| **Fly.io 平台穩定性** | 中 | 中 | Fly.io 偶有穩定性波動（社群反饋）；Phase 2 驗證 Hetzner Docker 備援；關鍵監控告警 |
| **Fly Volume 單 Region 綁定** | 中 | 低 | Volume 不跨 Region 複製；定期備份至 R2/S3；用戶 Region 選定後不輕易遷移 |
| **Telegram Webhook 延遲/失敗** | 中 | 低 | Telegram 自動重試（最多 24 小時）；Gatekeeper 健康檢查；Fly.io 多 Region 降低延遲 |
| **Google OAuth Token 過期** | 中 | 高 | 使用 refresh token 自動換發；Portal 監控 token 有效性；過期時通知用戶重新授權 |
| **OpenAI Codex OAuth Token 過期/失效** | 中 | 高 | Portal 背景排程提前 5 分鐘自動換發 access_token；refresh_token 失效時透過 Telegram Bot 通知用戶重新授權；同時保留 API Key fallback 選項 |
| **OpenAI Codex OAuth 地區限制** | 中 | 中 | 部分地區 `auth.openai.com` 可能受限（403 錯誤）；提供 API Key 作為替代方案；Portal 顯示明確錯誤提示引導用戶切換認證模式 |
| **MiniMax API 穩定性** | 低 | 中 | MiniMax 透過 OpenAI-compatible 端點整合，切換成本低；用戶可隨時改用其他 provider |

---

## 結論

基於本文件的技術可行性分析，iClawAgent 系統設計的五大主題均為**技術可行**：

1. **OpenClaw 整合**：OpenClaw 提供完整的 WebSocket RPC、HTTP Hooks、原生 Telegram 支援和 Docker 容器化，完全滿足 per-user AI 引擎的需求。

2. **Telegram Gatekeeper 中介層**：以 Webhook 代理模式快速上線（Phase 0-1），全代理模式逐步升級（Phase 2+），實現每日配額控制和用戶路由。

3. **資料與設定更新**：`config.patch` WebSocket RPC 搭配 `skills.update` 和 `sessions.patch`，可覆蓋所有動態設定更新需求。

4. **多實例管理**：Orchestrator + Portal 架構透過 **Fly Machines API** 管理 N 個獨立的 OpenClaw 實例，搭配「預設共用 Bot + 可選 BYOB」策略簡化 Telegram Bot 管理。Fly.io 原生 auto stop/start 大幅簡化休眠/喚醒機制。

5. **自動化佈建**：Fly Machines API + CLI Onboard 方案（Phase 0-1）到 Pre-rendered Config 方案（Phase 2+）的漸進式演進，可在 13-17 秒內完成從零到可用的全自動佈建。

**Runtime 平台決策**：採用 Fly.io Machines 作為 Per-User OpenClaw 實例的運行平台（詳見 [雲端 Docker 平台比較分析](../../survey/archive/iClawAgent-cloud-docker-platform-comparison.md)）。Phase 2 同步驗證 Hetzner + Docker 備援方案。

**建議的優先開發順序**：Phase 0 技術驗證（Fly.io）→ Phase 1 MVP（聚焦 Portal + Orchestrator + Gatekeeper 最小功能集）→ Phase 2 系統硬化 + 備援方案 → Phase 3 規模化。

> **C4 系統架構圖**：本文件的系統架構以 C4 Model 三層圖呈現（Level 1 System Context → Level 2 Container → Level 3 Component），涵蓋 Orchestrator、Gatekeeper、Portal API 三大核心服務的內部元件拆解，詳見 [iClawAgent C4 架構圖](../iClawAgent-c4-architecture.md)。

> **Telegram 用戶日常使用時序圖**：涵蓋文字、圖片、語音、檔案、Skills 呼叫、冷啟動喚醒、配額管理、Inline Button 互動、全代理模式、多輪對話、Portal 設定同步等 13 個完整場景，詳見 [iClawAgent Telegram 時序圖](./telegram-integration-sequence-diagrams.md)。

