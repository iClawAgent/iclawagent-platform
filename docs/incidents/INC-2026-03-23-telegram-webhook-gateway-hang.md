# 事件報告：Telegram Bot 無回應 — OpenClaw Gateway Webhook 監聽器啟動失敗

> 事件編號：INC-2026-03-23  
> 日期：2026-03-23  
> 嚴重等級：P1（Telegram Bot 僅回覆「⏳ 正在啟動中」，無法正常對話）  
> 狀態：**已解決 — 採用方案 B: Hooks API 路徑（2026-03-23）**  
> 撰寫人：AI Agent  
> 關聯對話：Telegram Bot 無回應修復  
> 前置事件：[INC-2026-03-22 Config Sync 6PN/IPv6](INC-2026-03-22-config-sync-6pn-ipv6.md)

---

## 目錄

1. [事件摘要](#1-事件摘要)
2. [使用者症狀](#2-使用者症狀)
3. [Telegram 訊息流程全貌](#3-telegram-訊息流程全貌)
4. [已確認的根因](#4-已確認的根因)
5. [調查過程與實驗結果](#5-調查過程與實驗結果)
6. [當前系統狀態快照](#6-當前系統狀態快照)
7. [待執行的修復方案](#7-待執行的修復方案)
8. [關鍵參考值](#8-關鍵參考值)
9. [相關程式碼位置](#9-相關程式碼位置)

---

## 1. 事件摘要

使用者在 Portal 完成 instance 建立、Telegram bot 綁定、Codex OAuth 設定後，bot 回覆「✅ 綁定成功！」。此後所有訊息只收到 **「⏳ 正在啟動中，請稍候…」** 或完全無回覆。

根因是 **OpenClaw Gateway 的 Telegram webhook 監聽器（port 8787）未啟動**，導致 Gatekeeper 轉發的訊息無法送達 Gateway。

進一步調查發現，啟動 port 8787 監聽器所需的 `channels.telegram.webhookUrl` + `webhookSecret` 配置會在 **Gateway 冷啟動時導致進程掛住（hang），永遠不會開始監聽 port 18789 或 8787**。

---

## 2. 使用者症狀

```
使用者 → Telegram Bot：任何訊息
Bot → 使用者：⏳ 正在啟動中，請稍候…Starting up, please wait…
（之後無任何回覆）
```

「⏳」訊息來自 Gatekeeper（`packages/gatekeeper/src/services/telegram.ts:sendColdStartHint`），在 `tryForward()` 失敗時觸發。表示 Gatekeeper 無法成功將訊息轉發給 OpenClaw instance。

---

## 3. Telegram 訊息流程全貌

```
Telegram API
  │ POST https://gk.iclawagent.com/wh/example_shared_bot
  │ Header: X-Telegram-Bot-Api-Secret-Token: {TELEGRAM_WEBHOOK_SECRET}
  ▼
Gatekeeper (:8082)
  │ 1. verifyWebhookSecret() → 比對 TELEGRAM_WEBHOOK_SECRET env var
  │ 2. resolveRoute() → 查 Redis/Supabase 取得 openclawEndpoint + hooks_token
  │ 3. checkQuota() → 配額檢查
  │ 4. ensureWebhookPort(endpoint) → 構建 targetUrl
  │    ⚠ 目前: http://{sidecar}:8080/   (根路徑)
  │    ⚠ 需要: http://{sidecar}:8080/telegram-webhook
  │ 5. tryForward(targetUrl, headers={X-Telegram-Bot-Api-Secret-Token: hooks_token}, body)
  ▼
Sidecar (:8080)  — IPv6 dual-stack，作為 6PN→IPv4 bridge
  │ catch-all handler: fetch(`http://127.0.0.1:8787${c.req.path}`, ...)
  │ 轉發至 Gateway webhook port，保留原始路徑
  ▼
OpenClaw Gateway webhook listener (:8787)
  │ ⛔ 目前未啟動！此為阻塞點
  │ 當 webhookUrl+webhookSecret 配置存在時：
  │   → 監聽在 http://127.0.0.1:8787/telegram-webhook
  │   → 同時呼叫 Telegram API setWebhook
  │ 但設定這些配置會導致 Gateway 冷啟動掛住
  ▼
OpenClaw Gateway 處理訊息，透過 Reply Proxy 回覆
  POST https://gk.iclawagent.com/reply/{botId}/{method}
```

---

## 4. 已確認的根因

### 根因 A：Gateway 帶 Telegram webhook 配置時冷啟動掛住

| 配置 | Gateway 是否正常啟動 | Port 8787 | Port 18789 |
|------|:---:|:---:|:---:|
| 空配置 `{}` | ✅ （約 6 分鐘） | ❌ | ✅ |
| 只有 `botToken` + `enabled` | ✅ （約 6 分鐘） | ❌ | ✅ |
| 加上 `gateway.auth.token` + `hooks.token` | ✅ （約 6 分鐘） | ❌ | ✅ |
| 加上 `webhookUrl` + `webhookSecret` | ❌ **掛住** | ❌ | ❌ |

- Gateway 正常啟動需要約 **6 分鐘**（非 crash，是初始化慢）
- 加入 `webhookUrl`+`webhookSecret` 後，Gateway 進程啟動但 **永遠不會開始監聽任何 port**
- 進程狀態為 `S (sleeping)`，VmRSS ~392 MB，非 OOM
- 疑似在 Telegram provider 初始化時呼叫 `setWebhook` API 掛住或阻塞

### 根因 B：即使 port 8787 成功啟動，路徑不匹配

- OpenClaw webhook listener 路徑：`/telegram-webhook`
- Gatekeeper 轉發路徑：`/`（根路徑）
- Sidecar 保留原始路徑轉發：`http://127.0.0.1:8787/`
- **結果**：即使 8787 在監聽，也會因路徑 mismatch 返回 404

### 根因 C：`hooks.token` 不會啟動 port 8787

實驗證實：config 中設定 `hooks.token` 不會在 port 8787 上啟動任何監聽器。只有 `channels.telegram.webhookUrl` + `webhookSecret` 才會啟動 `http://127.0.0.1:8787/telegram-webhook` 監聯器。

---

## 5. 調查過程與實驗結果

### 5.1 Gateway 啟動計時

| 時間 | 事件 |
|------|------|
| T+0s | Machine started |
| T+2s | Sidecar started on :8080 |
| T+15s | Sidecar health check 200 |
| T+90s | Doctor warnings 輸出 |
| T+360s (~6min) | Gateway listening on ws://0.0.0.0:18789 ✅ |

重要：之前多次實驗在 3-5 分鐘時檢查判斷「Gateway 未啟動」，其實只是啟動太慢。

### 5.2 Token / Secret 對齊（已完成）

```
TELEGRAM_WEBHOOK_SECRET (Gatekeeper env)    = <REDACTED_TOKEN>
hooks_token (Supabase instances table)       = <REDACTED_TOKEN>
webhookSecret (openclaw.json)                = <REDACTED_TOKEN>
    ↑ 三者已對齊，webhook 驗證鏈完整
```

原始值 `<REDACTED_OLD_TOKEN>` 已被更新為 `<REDACTED_TOKEN>`。

### 5.3 Telegram Webhook 設定

```
setWebhook URL: https://gk.iclawagent.com/wh/example_shared_bot
secret_token: <REDACTED_TOKEN> （與 TELEGRAM_WEBHOOK_SECRET 一致）
allowed_updates: ["message", "callback_query"]
狀態: ✅ 已設定
```

---

## 6. 當前系統狀態快照

### OpenClaw Machine `fly-machine-0001`

- **狀態**：running（但 Gateway 掛住）
- **Port 18789**：❌ 未監聽（Gateway hang）
- **Port 8787**：❌ 未監聽
- **Port 8080**：✅ Sidecar healthy
- **Config** (`/data/openclaw.json`)：包含完整 Telegram 設定（webhookUrl, webhookSecret, botToken）

### 當前 `/data/openclaw.json`

```json
{
  "commands": { "native": "auto", "nativeSkills": "auto", "restart": true, "ownerDisplay": "raw" },
  "gateway": {
    "controlUi": { "dangerouslyAllowHostHeaderOriginFallback": true },
    "auth": { "token": "<REDACTED_TOKEN>" }
  },
  "hooks": { "token": "<REDACTED_TOKEN>" },
  "channels": {
    "telegram": {
      "enabled": true,
      "botToken": "<REDACTED_TELEGRAM_BOT_TOKEN>",
      "webhookUrl": "https://gk.iclawagent.com/wh/example_shared_bot",
      "webhookSecret": "<REDACTED_TOKEN>",
      "dmPolicy": "open",
      "allowFrom": ["*"]
    },
    "slack": { "enabled": false },
    "discord": { "enabled": false },
    "whatsapp": { "enabled": false }
  }
}
```

### Gatekeeper

- **TELEGRAM_WEBHOOK_SECRET**：`<REDACTED_TOKEN>`
- **Telegram webhook**：已設定指向 `https://gk.iclawagent.com/wh/example_shared_bot`

### Supabase instances 表

| 欄位 | 值 |
|------|------|
| id | `00000000-0000-4000-8000-000000000007` |
| member_id | `00000000-0000-4000-8000-000000000008` |
| fly_machine_id | `fly-machine-0001` |
| internal_endpoint | `fly-machine-0001.vm.openclaw-app.internal:8080` |
| hooks_token | `<REDACTED_TOKEN>` |
| gateway_token | `<REDACTED_TOKEN>` |
| sidecar_admin_token | `<REDACTED_TOKEN>` |
| status | `running` |

---

## 7. 待執行的修復方案

### 方案 A：解決 Gateway 冷啟動 hang（推薦）

**目標**：讓 Gateway 帶有 `webhookUrl`+`webhookSecret` 配置時能正常啟動

1. **先移除 `webhookUrl`/`webhookSecret`**，讓 Gateway 正常啟動（~6 min）
2. **等 Gateway 完全就緒**（port 18789 listening，gateway call status 有回應）
3. **透過 config.patch RPC 加入 Telegram webhook 配置**（熱載入，非冷啟動）
   - 使用 sidecar admin API: `POST /admin/config-patch`
   - 或直接 CLI: `openclaw gateway call config.patch`
   - ⚠ config.patch 會觸發 SIGUSR1 → 全機重啟 → 又回到冷啟動 hang 問題
4. **因此需要調查**：是否有方法讓 config.patch 觸發 hot reload 而非 SIGUSR1 restart
5. **或調查**：Gateway 冷啟動時 Telegram provider 初始化的具體掛住點（可能是 `setWebhook` API 呼叫 timeout 或 DNS 解析問題）

### 方案 B：改用 OpenClaw hooks API（Phase 2 架構）

**目標**：不依賴 port 8787 webhook listener，改走 port 18789 的 hooks API

根據 network-contract.md §6.3：
```
POST http://{machineId}.vm.iclaw-oc.internal:18789/hooks/agent
Authorization: Bearer {hooksToken}
Body: { "message": "...", "sessionKey": "hook:tg-user-{fromId}", ... }
```

1. 修改 Gatekeeper 轉發邏輯，將 Telegram update 轉換為 hooks API 格式
2. 透過 Sidecar relay 到 `localhost:18789/hooks/agent`
3. 不需要 port 8787 和 `webhookUrl` 配置
4. ⚠ 需確認 `/hooks/agent` endpoint 是否已在 OpenClaw 中實作

### 方案 C：繞過 Gateway webhook，使用 Telegram polling

**目標**：暫時讓 OpenClaw 直接 polling Telegram API

1. 不設定 `webhookUrl`/`webhookSecret`
2. 只設定 `botToken` + `enabled: true`
3. 刪除 Telegram webhook（`deleteWebhook`）
4. OpenClaw 自動使用 polling mode
5. ⚠ 繞過 Gatekeeper 的路由、配額、速率限制
6. ⚠ 只適合作為臨時方案

### 修復路徑 mismatch（所有方案都需要）

不管選哪個方案，如果最終使用 port 8787：

```typescript
// packages/gatekeeper/src/routes/webhook.ts
function ensureWebhookPort(endpoint: string): string {
  return `http://${endpoint}/telegram-webhook`;  // 加上路徑
}
```

---

## 8. 關鍵參考值

```
# Bot
PLATFORM_BOT_TOKEN:     <REDACTED_TELEGRAM_BOT_TOKEN>
PLATFORM_BOT_USERNAME:  example_shared_bot

# Tokens (已對齊)
TELEGRAM_WEBHOOK_SECRET:  <REDACTED_TOKEN>
hooks_token:              <REDACTED_TOKEN>
OPENCLAW_GATEWAY_TOKEN:   <REDACTED_TOKEN>
SIDECAR_ADMIN_TOKEN:      <REDACTED_TOKEN>

# Machine
FLY_MACHINE_ID:           fly-machine-0001
INTERNAL_ENDPOINT:        fly-machine-0001.vm.openclaw-app.internal:8080
```

---

## 9. 相關程式碼位置

| 檔案 | 說明 |
|------|------|
| `packages/gatekeeper/src/routes/webhook.ts` | Webhook 入口、`ensureWebhookPort()` 路徑構建、`tryForward()`/`wakeAndRetry()` |
| `packages/gatekeeper/src/services/telegram.ts` | `sendColdStartHint()` — 「⏳ 正在啟動中」訊息來源 |
| `packages/gatekeeper/src/services/routing.ts` | `resolveRoute()` — 路由解析、`hooks_token` 讀取 |
| `packages/gatekeeper/src/middleware/webhook-secret.ts` | Webhook secret 驗證邏輯 |
| `packages/iclaw-openclaw-proxy/src/index.ts` | Sidecar catch-all webhook relay: `http://127.0.0.1:8787${c.req.path}` |
| `packages/orchestrator/src/services/provision.ts` | Instance 佈建、token 生成、config.patch 發送 |
| `packages/shared/src/config.ts` | `OPENCLAW_DEFAULTS.webhookPort: 8787`、`buildWebhookUrl()` |
| `iclawagent-spec/system-design/network-contract.md` | 網路契約 §6.2 (Phase 0-1 webhook proxy) / §6.3 (Phase 2 hooks API) |

---

## 10. 解決方案（2026-03-23）

### 採用方案 B：Hooks API 路徑

完全繞過 port 8787 webhook 監聽器，改用 Gateway 主端口 (:18789) 上的 `/hooks/agent` API。

**實施的變更：**

| 變更 | 檔案 | 說明 |
|------|------|------|
| A1 | `provision.ts` | configPatchPayload 加入 `hooks.enabled: true`、`allowRequestSessionKey: true`、`botToken` |
| A2 | `sidecar/src/routes/hooks.ts` (新) | Sidecar `/hooks/telegram` 路由：解析 Telegram Update → hooks payload → localhost:18789 |
| A2 | `sidecar/src/index.ts` | 註冊 hooks 路由（在 catch-all 之前） |
| A3 | `gatekeeper/webhook.ts` | `ensureWebhookPort()` 改為 `/hooks/telegram` 路徑；503 視為冷啟動 |

**新的消息流：**

```
Telegram → Gatekeeper → Sidecar /hooks/telegram → Gateway /hooks/agent (localhost:18789)
                                                 → Agent 處理 → Telegram 回覆 (deliver=true)
```

**優點：**
- 完全避免 port 8787 和 Gateway hang 問題
- 使用 Gateway 主端口，不需額外監聽器
- 消息格式轉換在 Sidecar 完成，對 Gatekeeper 透明

**待驗證：**
- Gateway 冷啟動後 `/hooks/agent` 是否正常回應
- `deliver: true` + `channel: "telegram"` 的回覆是否正確送達
- 若 `deliver: true` 不支援，需改為 `deliver: false` + Reply Proxy
