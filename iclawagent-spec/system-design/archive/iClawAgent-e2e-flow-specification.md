# iClawAgent 端到端流程規範（E2E Flow Specification）

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 文件日期：2026-03-23  
> 狀態：Phase 0-1（Hooks API 架構）  
> 關聯：[網路契約](../network-contract.md)、[Telegram 時序圖](./telegram-integration-sequence-diagrams.md)、[系統設計可行性](./iClawAgent-system-design-feasibility.md)

---

## 1. 服務拓撲與端口表

### 1.1 全局服務清單

| 服務 | 部署位置 | 內部端口 | 外部端口 | 協議 | 用途 |
|------|---------|:-------:|:-------:|------|------|
| Portal Website | Cloudflare Pages | — | 443 | HTTPS | 會員前端 |
| Backoffice Website | Cloudflare Pages | — | 443 | HTTPS | 管理後台 |
| Portal API | Fly.io | 8080 | 443 | HTTPS | 會員業務邏輯 |
| Backoffice API | Fly.io | 8083 | 443 | HTTPS | 管理業務邏輯 |
| Orchestrator | Fly.io | 8081 | — | HTTP | 實例生命週期 |
| Gatekeeper | Fly.io | 8082 | 443 | HTTPS | Telegram Webhook 閘道 |
| OpenClaw Gateway | Fly.io Machine | 18789 | 443 | WSS/HTTP | AI Agent 引擎主端口 |
| Sidecar | Fly.io Machine | 8080 | — | HTTP | LLM Proxy + Admin API + Hooks 中繼 |
| Supabase | Supabase Cloud | — | 443 | HTTPS | PostgreSQL |
| Upstash Redis | Upstash Cloud | — | 443 | HTTPS | 配額 + 路由快取 |

### 1.2 OpenClaw Machine 內部端口

| 端口 | 進程 | 綁定 | IPv6 可達 | 用途 |
|:----:|------|------|:--------:|------|
| 18789 | Gateway | `0.0.0.0` (IPv4) | ❌ | Gateway 主介面：Hooks API、Control UI、WS RPC |
| 8080 | Sidecar | `::` (dual-stack) | ✅ | LLM Proxy、Admin API、Hooks Telegram 中繼 |

> **注意**：Port 8787（舊 Webhook 監聽器）已棄用。所有 Telegram 訊息改經 Hooks API 路徑。

### 1.3 6PN 內網定址

```
{machine_id}.vm.{app_name}.internal:{port}
```

| 通訊路徑 | 端口 | 可行性 |
|---------|:----:|:------:|
| Gatekeeper → Sidecar | 8080 | ✅ IPv6 dual-stack |
| Orchestrator → Sidecar | 8080 | ✅ IPv6 dual-stack |
| Sidecar → Gateway | 18789 | ✅ localhost (同 Machine) |

---

## 2. Flow 1: Instance Provisioning（實例建立）

### 2.1 時序圖

```mermaid
sequenceDiagram
    participant Portal as Portal API
    participant Orch as Orchestrator
    participant Fly as Fly Machines API
    participant SC as Sidecar :8080
    participant GW as Gateway :18789
    participant DB as Supabase
    participant Redis as Upstash Redis

    Portal->>Orch: POST /provision { memberId, region }
    Orch->>DB: Check existing instance (idempotency)
    Orch->>DB: Insert deep link token
    Orch->>Fly: Create Volume
    Orch->>DB: Read member_configs (llm_auth_mode, provider, model)
    Orch->>Fly: Create Machine (Gateway + Sidecar)
    Fly-->>Orch: Machine ID
    Orch->>Fly: Wait for "started" state (90s timeout)
    Orch->>Fly: Exec onboard (3 retries × 5s backoff)
    Note over Orch,GW: Gateway 需要約 6 分鐘完成冷啟動
    Orch->>SC: POST /admin/config-patch (3 retries × 5s backoff)
    Note over SC,GW: Sidecar relay → openclaw CLI → config.patch
    SC->>GW: config.patch via WS RPC (localhost)
    Orch->>SC: POST /admin/quota-sync
    Orch->>DB: Insert/Update instances row
    Orch->>Redis: Initialize quota counters
    alt llm_auth_mode == codex_oauth
        Orch->>Redis: Check pending codex tokens
        Orch->>SC: POST /admin/codex-oauth-tokens
    end
    Orch-->>Portal: { instanceId, status, internalEndpoint }
```

### 2.2 configPatchPayload 完整內容

```json
{
  "channels": {
    "telegram": {
      "enabled": true,
      "botToken": "{PLATFORM_BOT_TOKEN}",
      "dmPolicy": "allowlist",
      "allowFrom": ["{telegramUserId}"]
    },
    "slack": { "enabled": false },
    "discord": { "enabled": false },
    "whatsapp": { "enabled": false }
  },
  "hooks": {
    "token": "{hooksToken}",
    "enabled": true,
    "allowRequestSessionKey": true
  },
  "gateway": {
    "auth": { "token": "{gatewayToken}" }
  },
  "agents": {
    "defaults": { "model": "{provider}/{model}" }
  },
  "models": {
    "providers": {
      "anthropic": { "baseUrl": "http://localhost:8080/v1", "apiKey": "proxy-managed" },
      "openai": { "baseUrl": "http://localhost:8080/v1", "apiKey": "proxy-managed" },
      "google": { "baseUrl": "http://localhost:8080/v1", "apiKey": "proxy-managed" }
    }
  }
}
```

### 2.3 Token 生成與用途

| Token | 長度 | 用途 | 存儲位置 |
|-------|:----:|------|---------|
| gatewayToken | 64 hex | Gateway auth (WS RPC + Control UI) | instances.gateway_token, Machine env |
| hooksToken | 64 hex | Hooks API auth + Telegram webhook secret | instances.hooks_token, openclaw.json |
| sidecarAdminToken | 64 hex | Sidecar admin API auth | instances.sidecar_admin_token, Machine env |
| deepLinkToken | base64url | Telegram /start deep link | telegram_link_tokens table |

### 2.4 錯誤路徑

| 失敗點 | 處理方式 |
|--------|---------|
| DB 插入重複 member | 返回 `InstanceAlreadyExistsError` |
| Volume 建立失敗 | Rollback：刪除 deep link token |
| Machine 建立失敗 | Rollback：刪除 Volume + deep link token |
| Machine 啟動超時 | Rollback：銷毀 Machine + Volume |
| Onboard 失敗 | 非致命，繼續（3 次重試） |
| config.patch 失敗 | 非致命，繼續（3 次重試）；後續可手動觸發 |
| quota-sync 失敗 | 非致命，繼續 |

---

## 3. Flow 2: Telegram Bot Binding（Deep Link 綁定）

### 3.1 時序圖

```mermaid
sequenceDiagram
    participant User as Telegram User
    participant TG as Telegram API
    participant GK as Gatekeeper :8082
    participant DB as Supabase
    participant Redis as Upstash Redis
    participant SC as Sidecar :8080

    User->>TG: 點擊 Deep Link (t.me/Bot?start={token})
    TG->>GK: POST /wh/{botId} { text: "/start {token}" }
    GK->>GK: verifyWebhookSecret()
    GK->>GK: extractDeepLinkToken() → token
    GK->>DB: processDeepLink(token, telegramUserId)
    Note over GK,DB: 1. 驗證 token 有效性<br/>2. 更新 members.telegram_user_id<br/>3. 更新 allowFrom 配置<br/>4. 設定 Redis 路由快取
    alt 綁定成功
        GK->>User: "✅ 綁定成功！"
    else token 過期
        GK->>User: "此連結已失效"
    else 已綁定其他帳號
        GK->>User: "此帳號已綁定其他 Telegram 帳號"
    end
```

### 3.2 時序分析：先 Provision 還是先 Bind？

**場景 A：先 Provision，後 Bind（正常流程）**

1. Portal 觸發 Provision → Instance 建立完成
2. Portal 顯示 Deep Link
3. 用戶點擊 Deep Link → Gatekeeper 綁定 telegram_user_id
4. 綁定後消息正常路由

**場景 B：先 Bind，後 Provision（異常流程）**

1. 用戶在 Provision 完成前點擊 Deep Link
2. Deep Link 綁定 telegram_user_id（不需要 instance）
3. 後續消息因無 instance 而收到「找不到可用的 AI Instance」提示
4. Provision 完成後，消息正常路由

兩種場景都能正常運作，因為 Deep Link 處理只涉及 DB 更新，不依賴 instance 狀態。

---

## 4. Flow 3: Telegram 消息處理（Hooks API 路徑）

### 4.1 時序圖

```mermaid
sequenceDiagram
    participant User as Telegram User
    participant TG as Telegram API
    participant GK as Gatekeeper :8082
    participant SC as Sidecar :8080
    participant GW as Gateway :18789

    User->>TG: 發送文字訊息
    TG->>GK: POST /wh/{botId}<br/>X-Telegram-Bot-Api-Secret-Token: {hooksToken}
    GK->>GK: 1. verifyWebhookSecret()
    GK->>GK: 2. resolveRoute() → endpoint + hooksToken
    GK->>GK: 3. checkQuota()
    GK->>GK: 4. memberRateLimit()
    GK->>SC: POST http://{endpoint}/hooks/telegram<br/>X-Telegram-Bot-Api-Secret-Token: {hooksToken}<br/>Body: Telegram Update JSON

    SC->>SC: 驗證 secret token
    SC->>SC: 解析 Update → text, fromId, firstName
    SC->>GW: POST http://127.0.0.1:18789/hooks/agent<br/>Authorization: Bearer {hooksToken}<br/>Body: { message, sessionKey, name, deliver: true }

    GW->>GW: Agent 處理消息
    GW->>TG: 透過 Telegram channel 回覆<br/>(使用 botToken 直接呼叫 API)
    GW-->>SC: 200 OK
    SC-->>GK: 200 OK
    GK-->>TG: 200 { ok: true }
```

### 4.2 hooks/agent Payload 格式

```json
{
  "message": "{Telegram message text}",
  "sessionKey": "hook:tg-user-{fromId}",
  "name": "{from.first_name}",
  "channel": "telegram",
  "deliver": true
}
```

| 欄位 | 說明 |
|------|------|
| message | Telegram Update 中的 message.text 或 callback_query.data |
| sessionKey | 每個 Telegram 用戶獨立的 session，格式 `hook:tg-user-{userId}` |
| name | 用戶的 first_name，用於 Agent 顯示 |
| channel | `"telegram"` — Agent 使用 Telegram channel 回覆 |
| deliver | `true` — Agent 處理完成後自動透過 Telegram channel 發送回覆 |

### 4.3 回覆路徑

使用 `deliver: true` 時，OpenClaw Gateway 在 Agent 處理完成後：

1. 透過 `channels.telegram.botToken` 呼叫 Telegram Bot API
2. 使用 `sendMessage` 發送回覆到對應的 chatId
3. chatId 來自 sessionKey 中的 userId（私聊中 chatId == userId）

### 4.4 冷啟動處理

| 步驟 | 說明 |
|------|------|
| 1. Gatekeeper → Sidecar | tryForward 嘗試轉發（58s 超時） |
| 2. Sidecar 不可達 | Gatekeeper 發送「⏳ 正在啟動中」提示 |
| 3. Sidecar 可達但 Gateway 未就緒 | Sidecar 返回 503，Gatekeeper 視為冷啟動 |
| 4. wakeAndRetry | 喚醒 Machine + 3 次重試（3s/5s/10s 間隔） |
| 5. 仍失敗 | 日誌記錄，Telegram 會自動重試 Update |

### 4.5 被攔截的特殊命令

| 命令 | 處理點 | 說明 |
|------|--------|------|
| `/start {token}` | Gatekeeper（Deep Link） | 帳號綁定流程 |
| `/connect_openai` | Gatekeeper（Device Code） | Codex OAuth 流程 |
| 其他 `/` 命令 | Gateway Agent | 正常轉發到 Agent |

---

## 5. Flow 4: Codex OAuth（Device Code 授權）

### 5.1 時序圖

```mermaid
sequenceDiagram
    participant User as 用戶
    participant TG as Telegram
    participant GK as Gatekeeper
    participant Portal as Portal API
    participant OAI as OpenAI Auth
    participant DB as Supabase
    participant Redis as Redis
    participant SC as Sidecar
    participant GW as Gateway

    User->>TG: /connect_openai
    TG->>GK: POST /wh/{botId}
    GK->>GK: 攔截 /connect_openai
    GK->>Portal: POST /members/me/codex-oauth/device-start
    Portal->>OAI: POST /authorize/device (device code request)
    OAI-->>Portal: { device_auth_id, user_code }
    Portal->>Redis: 存儲 session (TTL)
    Portal-->>GK: { userCode, verificationUrl }
    GK->>User: 顯示 user code + 驗證連結

    User->>OAI: 在瀏覽器中輸入 code 並授權

    loop 每 5 秒輪詢
        GK->>Portal: GET /members/me/codex-oauth/device-poll
        Portal->>OAI: POST /device/token (poll)
        alt 授權待定
            OAI-->>Portal: 403/404
            Portal-->>GK: { status: "pending" }
        else 授權完成
            OAI-->>Portal: { authorization_code, code_verifier }
            Portal->>OAI: POST /oauth/token (PKCE exchange)
            OAI-->>Portal: { access_token, refresh_token }
            Portal->>DB: UPDATE member_configs SET llm_auth_mode = 'codex_oauth'
            Portal->>SC: syncAuthModeChange (with retry)
            Portal->>Redis: Store pending tokens (7d TTL)
            Portal->>SC: syncCodexOAuthTokens (with retry)
            Portal->>SC: syncModelChange (with retry)
            Portal-->>GK: { status: "completed" }
            GK->>User: "✅ OpenAI 已連接！"
        end
    end
```

### 5.2 Sync 完成後的配置狀態

| 配置項 | 更新路徑 | 說明 |
|--------|---------|------|
| member_configs.llm_auth_mode | DB 直接寫入 | 設為 `codex_oauth` |
| Sidecar auth mode | syncAuthModeChange → Orchestrator → Sidecar | Sidecar 切換到 codex_oauth 模式 |
| Sidecar OAuth tokens | syncCodexOAuthTokens → Orchestrator → Sidecar | 存儲 access/refresh token |
| Gateway default model | syncModelChange → config.patch | 更新 agents.defaults.model |
| Redis pending tokens | 兜底機制 | Instance 重啟時從 Redis 恢復 |

---

## 6. 配置更新時機總表

| 事件 | 更新的配置 | 路徑 | 重試 |
|------|-----------|------|:----:|
| Instance Provisioning | 完整 configPatchPayload | Orch → Sidecar → CLI → Gateway | 3× |
| Telegram Deep Link 綁定 | members.telegram_user_id, allowFrom | DB + config.patch | — |
| Portal 變更 LLM Provider | Sidecar upstream URL + Gateway model | Portal → config-sync → Orch → Sidecar | 3× |
| Portal 變更 LLM Model | Gateway agents.defaults.model | Portal → config-sync → Orch → Gateway | 3× |
| Portal 旋轉 API Key | Sidecar LLM API key | Portal → config-sync → Orch → Sidecar | 3× |
| Portal 變更 Auth Mode | Sidecar auth mode | Portal → config-sync → Orch → Sidecar | 3× |
| Codex OAuth 完成 | DB auth mode + Sidecar tokens + model | Portal → DB + config-sync (3 ops) | 3× |
| Quota 變更 | Sidecar quota + Redis counters | Portal → config-sync → Orch → Sidecar | — |

---

## 7. 已知限制與路線圖

### 7.1 當前已知限制

| 限制 | 影響 | 優先級 |
|------|------|:------:|
| Gateway 冷啟動約 6 分鐘 | 用戶首次發消息需等待較長時間 | P2 |
| botToken 直接存在 Instance 中 | 安全隔離不完整，所有 Instance 共享同一 bot token | P3 |
| Port 8787 webhook 路徑已棄用 | 舊代碼中仍有引用（`buildWebhookUrl`），需清理 | P3 |
| Sidecar catch-all 仍指向 8787 | 保留作為後備，但實際不會被觸發（hooks 路由優先） | P4 |

### 7.2 Phase 2 路線圖

| 改進 | 說明 |
|------|------|
| Reply Proxy | 透過 Gatekeeper 代理 Telegram API 呼叫，移除 Instance 中的 botToken |
| 全代理模式 | Gatekeeper 控制雙向通訊，支援內容審核 |
| Config Reconciliation | Orchestrator 定期對比 DB 配置與 Sidecar 實際狀態 |
| Gateway 啟動優化 | 分析 6 分鐘冷啟動原因，評估預熱策略 |
| BYOB（Bring Your Own Bot） | 用戶自建 Bot 的完整支援 |
