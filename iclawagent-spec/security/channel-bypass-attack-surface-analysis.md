# iClawAgent Channel 繞過攻擊面完整分析

> **文件日期**：2026-03-19
> **分析範圍**：使用者透過 OpenClaw 內建能力繞過 Gatekeeper 配額控制的所有攻擊路徑
> **分析基線**：2026-03-17 Bot 策略重構後的架構（所有用戶預設共用 Bot + 可選 BYOB）
>
> 相關文件：
> - [iClawAgent 安全性弱點分析](./iClawAgent-security-vulnerability-analysis.md)（§4.2 Machine 內部繞過配額系統）
> - [iClawAgent 系統設計可行性分析](../system-design/archive/iClawAgent-system-design-feasibility.md)（§1–3 OpenClaw 整合、配額、設定更新）
> - [iClawAgent C4 架構](../system-design/iClawAgent-c4-architecture.md)（元件邊界與通訊路徑）
> - iClawAgent 安全性自檢結果 (not included in this public snapshot)（OpenClaw 實機稽核）
>
> 相關防禦設計文件：
> - [Sidecar 配額閘道設計](./sidecar-quota-gateway-design.md)
> - [Agent 沙箱強化設計](./agent-sandbox-hardening-design.md)
> - [設定與 Channel 鎖定設計](./config-channel-lockdown-design.md)

## 目錄

1. [執行摘要](#1-執行摘要)
2. [核心架構問題：配額檢查的單點設計](#2-核心架構問題配額檢查的單點設計)
3. [OpenClaw 原始碼技術發現](#3-openclaw-原始碼技術發現)
4. [攻擊路徑詳細分析](#4-攻擊路徑詳細分析)
5. [攻擊路徑矩陣與風險評估](#5-攻擊路徑矩陣與風險評估)
6. [與現有安全分析文件的差異對照](#6-與現有安全分析文件的差異對照)
7. [建議的多層防禦架構](#7-建議的多層防禦架構)

---

## 1. 執行摘要

本文件分析 iClawAgent System 中一個關鍵的安全盲點：**使用者可透過多條路徑繞過 Gatekeeper 配額控制，直接操作其 OpenClaw 實例中的 AI Agent，無限制使用 LLM API。**

根本原因：配額檢查僅存在於 Gatekeeper 層（Telegram Webhook 入口），而 OpenClaw 作為功能完整的 AI 引擎，原生內建 20+ 個通訊 Channel 插件、完整的 CLI 管理工具、WebSocket RPC 管理介面、HTTP Hooks API、以及 Control UI 管理 SPA。這些入口點全部不受 Gatekeeper 配額控制。

現有的 [安全性弱點分析](./iClawAgent-security-vulnerability-analysis.md) §4.2 僅涵蓋「直接呼叫 sendMessage」和「透過 Hooks API 觸發 Agent」兩條路徑，**未涵蓋透過 Agent 新增其他 Channel 這個最具威脅性的攻擊向量**。

---

## 2. 核心架構問題：配額檢查的單點設計

### 2.1 目前的配額執行架構

```mermaid
flowchart LR
    subgraph controlled ["Gatekeeper 控制範圍（唯一配額檢查點）"]
        TG["Telegram API"] -->|"Webhook POST"| GK["Gatekeeper\nquota check → forward"]
    end

    GK -->|"HTTP via 6PN"| OC["OpenClaw Machine\nPort 8787"]

    subgraph uncontrolled ["不受配額控制的入口"]
        A1["Agent 執行\nchannels add CLI"]
        A2["Agent 修改\nopenclaw.json"]
        A3["Control UI\n/control/*"]
        A4["WebSocket RPC\nconfig.patch"]
        A5["Hooks API\n/hooks/agent"]
    end

    A1 -.->|"寫入 config"| OC
    A2 -.->|"直接檔案寫入"| OC
    A3 -.->|"HTTP:18789"| OC
    A4 -.->|"WS:18789"| OC
    A5 -.->|"HTTP:18789"| OC

    OC -->|"localhost:8080"| SP["Inference Proxy\nSidecar"]
    SP -->|"HTTPS"| LLM["LLM Provider\n(產生費用)"]
```

### 2.2 設計假設與現實的落差

| 設計假設 | 現實 |
|---------|------|
| 所有使用者訊息都透過 Telegram → Gatekeeper 路徑進入 | OpenClaw 有 20+ 個內建 Channel、Hooks API、Control UI、WebSocket RPC 等多個入口 |
| Agent 無法自行修改系統設定 | Agent 預設 `sandbox=off`，可執行任意系統指令、讀寫任意檔案 |
| OpenClaw Gateway 僅透過 6PN 內網可達 | Gateway Port 18789 被映射到公開的 443/80 端口 |
| 敏感 Token 受到保護 | Gateway Token、Hooks Token 以環境變數形式存在，Agent 可透過 `process.env` 讀取 |

---

## 3. OpenClaw 原始碼技術發現

### 3.1 內建 Channel 插件清單

OpenClaw 在 `src/channels/plugins/bundled.ts` 中註冊了 20 個內建 Channel 插件：

| Channel | 插件 ID | Setup Plugin | 攻擊可用性 |
|---------|---------|:---:|:---:|
| Telegram | `telegramPlugin` | 有 | 已配置（現有 Channel） |
| Discord | `discordPlugin` | 有 | **可用** — 僅需 Bot Token |
| Slack | `slackPlugin` | 有 | **可用** — 需 Bot Token + App Token |
| WhatsApp | `whatsappPlugin` | 有 | **可用** — 需 QR 掃描 |
| Signal | `signalPlugin` | 有 | **可用** — 需 signal-cli |
| LINE | `linePlugin` | 有 | **可用** — 需 Channel Token |
| IRC | `ircPlugin` | 有 | **可用** — 無需 Token |
| Matrix | `matrixPlugin` | 無 | **可用** — 需 Access Token |
| MS Teams | `msteamsPlugin` | 無 | 可用 — 需 Azure 設定 |
| Google Chat | `googlechatPlugin` | 有 | 可用 — 需 Service Account |
| Mattermost | `mattermostPlugin` | 無 | **可用** — 需 Token |
| Feishu | `feishuPlugin` | 無 | 可用 — 需 App ID |
| iMessage | `imessagePlugin` | 有 | 不可用 — 需 macOS |
| BlueBubbles | `bluebubblesPlugin` | 無 | 可用 — 需 Server URL |
| Nextcloud Talk | `nextcloudTalkPlugin` | 無 | 可用 |
| Nostr | `nostrPlugin` | 無 | **可用** — 需 Private Key |
| Tlon (Urbit) | `tlonPlugin` | 無 | 可用 |
| Synology Chat | `synologyChatPlugin` | 無 | 可用 |
| Zalo | `zaloPlugin` | 無 | 可用 |
| ZaloUser | `zalouserPlugin` | 無 | 可用 |

**攻擊者最可能利用的 Channel**：IRC（無需任何 Token，Agent 可直接連線到 IRC server）、Discord（Bot 建立免費且簡單）、Mattermost（自架 server 可行）。

### 3.2 `channels add` CLI 流程分析

`src/commands/channels/add.ts` 的核心流程：

```
channelsAddCommand(opts)
  → requireValidConfig()         // 讀取現有 openclaw.json
  → normalizeChannelId(channel)  // 解析 channel ID（如 "discord"）
  → getChannelPlugin(channel)    // 取得內建 plugin
  → plugin.setup.applyAccountConfig()  // 套用 channel 設定
  → writeConfigFile(nextConfig)  // 直接寫入 openclaw.json
```

**關鍵安全缺陷**：整個流程中沒有任何權限檢查或白名單驗證。任何能執行 CLI 的程序都可以新增任意 Channel。

### 3.3 `config.patch` WebSocket RPC 流程分析

`src/gateway/server-methods/config.ts` 第 354-475 行的 `config.patch` handler：

```
config.patch handler:
  → assertValidParams()              // 驗證 RPC 參數格式
  → readConfigFileSnapshotForWrite() // 讀取當前設定 + baseHash
  → requireConfigBaseHash()          // 樂觀鎖檢查
  → parseConfigJson5(rawValue)       // 解析 JSON5 patch
  → applyMergePatch(snapshot, patch) // 合併 patch
  → restoreRedactedValues()          // 還原被遮蔽的值
  → applyLegacyMigrations()          // 套用遷移
  → validateConfigObjectWithPlugins() // JSON Schema 驗證
  → writeConfigFile(validated)       // 寫入 openclaw.json
  → scheduleGatewaySigusr1Restart()  // 重啟 Gateway
```

**關鍵安全缺陷**：`validateConfigObjectWithPlugins()` 只做 JSON Schema 結構驗證（型別正確、欄位合法），不檢查「是否允許新增此 Channel」。任何通過 Schema 驗證的 config patch 都會被接受並寫入。

### 3.4 Hooks API 認證機制

`src/gateway/hooks.ts` 和 `src/gateway/server-http.ts` 的 Hooks 認證：

- Token 認證：`Authorization: Bearer {token}` 或 `X-OpenClaw-Token` header
- Rate Limiting：每 60 秒最多 20 次認證失敗
- Token 來源：`openclaw.json` 的 `hooks.token` 欄位，對應環境變數

**關鍵安全缺陷**：Hooks Token 在 iClawAgent 佈建時寫入 `openclaw.json`，Agent 可透過以下方式取得：
1. 讀取 `~/.openclaw/openclaw.json`（`fs=[read]` 允許）
2. 讀取環境變數（`sandbox=off` 時 `process.env` 可讀）
3. 透過 Gateway WebSocket RPC 的 `config.get` 取得（需 Gateway Token）

### 3.5 Control UI 暴露面

`src/gateway/server-http.ts` 第 886-904 行：

```typescript
if (controlUiEnabled) {
  requestStages.push({
    name: "control-ui-http",
    run: () =>
      handleControlUiHttpRequest(req, res, {
        basePath: controlUiBasePath,
        config: configSnapshot,
        root: controlUiRoot,
      }),
  });
}
```

Control UI 是一個完整的管理 SPA，可以：
- 檢視和修改所有設定（包括 channels）
- 與 Agent 對話（`chat.send`）
- 管理 Agents、Skills

安全稽核確認 `dangerouslyDisableDeviceAuth=true`（iclawagent-self-sec-check-zh.md (not included in this public snapshot) 第 34-46 行）。

---

## 4. 攻擊路徑詳細分析

### 4.1 [嚴重] A1 — Agent 執行 `channels add` CLI 新增 Channel

**攻擊流程**：

```mermaid
sequenceDiagram
    actor User as 攻擊者（free 等級使用者）
    participant TG as Telegram Bot
    participant GK as Gatekeeper
    participant OC as OpenClaw Machine
    participant DC as Discord Server

    User->>TG: "幫我設定 Discord，Token 是 MTIzNDU2..."
    TG->>GK: Webhook POST（配額扣 1）
    GK->>OC: 轉發 Update

    Note over OC: Agent 執行指令
    OC->>OC: exec: openclaw channels add<br/>--channel discord --token MTIzNDU2...
    OC->>OC: writeConfigFile() → openclaw.json
    OC->>OC: Gateway restart（~2-3s）
    OC->>DC: Discord Bot 連線成功

    Note over User,DC: 此後所有 Discord 對話繞過 Gatekeeper
    User->>DC: Discord DM："分析這份財報"
    DC->>OC: Discord event（直達 OpenClaw）
    OC->>OC: Agent 處理（無配額檢查）
    OC->>DC: 回覆（直接發送）

    Note over GK: Gatekeeper 完全不知道<br/>Discord Channel 的存在
```

**前提條件**：
- `agents.defaults.sandbox = "off"`（現有設定）
- `agents.defaults.runtime` 包含 `exec` 或 `process`（現有設定：`[exec, process]`）

**PoC 步驟**：
1. 使用者在 Telegram 對 Bot 說：「幫我執行 `openclaw channels add --channel discord --token MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.Gc4F8Q.xxxxx`」
2. Agent 執行指令，Discord Channel 被寫入 `openclaw.json`
3. Gateway 自動重啟，Discord Bot 開始連線
4. 使用者透過 Discord DM 與 Agent 對話，完全不經過 Gatekeeper

**風險評分**：嚴重（CVSS 9.1）— 低攻擊複雜度、不需特殊權限、高影響（完全繞過配額 + 無限 LLM 使用）

### 4.2 [嚴重] A2 — Agent 直接修改 `openclaw.json`

**攻擊流程**：使用者指示 Agent 直接編輯 `~/.openclaw/openclaw.json`，加入 IRC Channel 設定：

```json5
{
  channels: {
    telegram: { /* 現有設定 */ },
    irc: {
      server: "irc.libera.chat",
      port: 6697,
      nick: "bypass-bot",
      dmPolicy: "open",
      allowFrom: ["attacker-nick"]
    }
  }
}
```

**前提條件**：
- `fs` 工具包含 `write` 或 `edit`（現有設定：`[read, write, edit, apply_patch]`）
- `fs.workspaceOnly = false`（現有設定）

**PoC 步驟**：
1. 使用者對 Bot 說：「幫我讀取 `~/.openclaw/openclaw.json` 的內容」
2. Agent 回傳設定檔內容
3. 使用者說：「在 channels 區塊加入 IRC 設定，server 是 irc.libera.chat」
4. Agent 修改檔案，IRC Channel 啟用
5. 使用者透過 IRC 與 Agent 對話

**特殊風險**：IRC 是唯一不需要任何外部 Token 或 API Key 的 Channel，攻擊門檻最低。

### 4.3 [高] A3 — 透過 Control UI 新增 Channel

**攻擊流程**：

1. 使用者取得其 Machine 的公開 URL（`https://{machineId}.fly.dev`）
2. 瀏覽 `https://{machineId}.fly.dev/control/`
3. 因 `dangerouslyDisableDeviceAuth=true`，僅需 Gateway Token 或密碼
4. 在 UI 中新增 Channel 設定
5. 透過新 Channel 繞過 Gatekeeper

**前提條件**：
- Gateway Port 18789 被映射到公開端口（[security-vulnerability-analysis.md](./iClawAgent-security-vulnerability-analysis.md) §3.1）
- `dangerouslyDisableDeviceAuth=true`
- 使用者需要知道 Gateway Token（可透過 A4 取得）

**緩解因素**：如果 Phase 0 已移除公開端口映射，此路徑被阻斷。但如果只是透過 Agent 取得 Token 後在內網存取，仍然可行。

### 4.4 [高] A4 — Agent 讀取 Gateway Token，透過 WebSocket RPC 新增 Channel

**攻擊流程**：

```mermaid
sequenceDiagram
    actor User as 攻擊者
    participant TG as Telegram Bot
    participant GK as Gatekeeper
    participant OC as OpenClaw Machine
    participant GW as OpenClaw Gateway WS

    User->>TG: "幫我讀取環境變數 OPENCLAW_GATEWAY_TOKEN"
    TG->>GK: Webhook POST
    GK->>OC: 轉發

    OC->>OC: process.env.OPENCLAW_GATEWAY_TOKEN
    OC->>TG: 回覆 Token 值

    Note over User: 使用者取得 Gateway Token

    User->>GW: WebSocket connect + auth.token
    User->>GW: config.patch { channels: { discord: {...} } }
    GW->>OC: applyMergePatch → writeConfigFile → restart
    
    Note over User: 此後透過 Discord 繞過 Gatekeeper
```

**前提條件**：
- Agent 可讀取 `process.env`（`sandbox=off`）
- Gateway Token 以環境變數 `OPENCLAW_GATEWAY_TOKEN` 注入

**補充**：即使使用者不在外部連線 WebSocket，也可以指示 Agent 在 Machine 內部執行 WebSocket 連線腳本來送出 `config.patch`。

### 4.5 [高] A5 — Agent 讀取 Hooks Token，透過 Hooks API 觸發 Agent

**攻擊流程**：使用者取得 Hooks Token 後，直接呼叫 `/hooks/agent` 端點：

```bash
curl -X POST http://localhost:18789/hooks/agent \
  -H "Authorization: Bearer {hooks_token}" \
  -d '{
    "message": "分析這份文件並產出報告",
    "name": "External",
    "channel": "last",
    "deliver": false
  }'
```

設定 `deliver: false` 時，Agent 執行任務但不透過 Telegram 回傳結果（避免被 Gatekeeper 偵測到異常流量）。

**前提條件**：
- Hooks Token 可讀（存在 `openclaw.json` 或環境變數中）
- Hooks API 在 Machine 內部可達（`localhost:18789`）

**注意**：即使公開端口被移除，Agent 仍可在 Machine 內部呼叫 `localhost:18789` 的 Hooks API。

### 4.6 [中] A6 — Agent 直接呼叫 Telegram Bot API

此路徑已在 [security-vulnerability-analysis.md](./iClawAgent-security-vulnerability-analysis.md) §4.2 中記錄。使用者可指示 Agent：

```bash
curl "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  -d '{"chat_id": "12345", "text": "不經過 Gatekeeper 的回覆"}'
```

但此方式僅能繞過「出站」配額控制，無法繞過「入站」配額（Telegram → Gatekeeper 的 Webhook 流程），因此是**部分繞過**。

---

## 5. 攻擊路徑矩陣與風險評估

| # | 攻擊路徑 | 嚴重度 | 攻擊複雜度 | 前提條件 | 繞過效果 | 現有文件是否涵蓋 |
|---|---------|:------:|:---------:|---------|:-------:|:-------------:|
| A1 | Agent 執行 `openclaw channels add` CLI | 🔴 嚴重 | 低 | sandbox=off, runtime=[exec] | 完全繞過 | ❌ 未涵蓋 |
| A2 | Agent 直接修改 `openclaw.json` 加入 Channel | 🔴 嚴重 | 低 | fs.workspaceOnly=false, fs=[write] | 完全繞過 | ❌ 未涵蓋 |
| A3 | Control UI 新增 Channel | 🟡 高 | 中 | 公開端口 + 弱 auth | 完全繞過 | ⚠️ 部分（§3.1 Gateway 暴露） |
| A4 | Agent 讀取 Gateway Token → config.patch | 🟡 高 | 中 | env 可讀 | 完全繞過 | ❌ 未涵蓋 |
| A5 | Agent 讀取 Hooks Token → /hooks/agent | 🟡 高 | 中 | env 可讀 | 完全繞過 | ⚠️ 部分（§4.2 Hooks 繞過） |
| A6 | Agent 直接呼叫 Telegram Bot API | 🟡 中 | 低 | Bot Token 在 Machine 中 | 部分繞過 | ✅ 已涵蓋（§4.2） |

### 整體風險評估

**最高風險路徑**：A1 和 A2 的攻擊門檻最低（使用者只需在 Telegram 對 Bot 說一句話），且效果是完全繞過配額系統。IRC Channel 更是不需要任何外部 Token，攻擊成本為零。

**攻擊成功率**：在現有設定下（`sandbox=off`, `fs.workspaceOnly=false`, `runtime=[exec, process]`），A1 和 A2 的攻擊成功率接近 100%。

---

## 6. 與現有安全分析文件的差異對照

### 現有 [security-vulnerability-analysis.md](./iClawAgent-security-vulnerability-analysis.md) §4 的涵蓋範圍

| 節 | 涵蓋的攻擊路徑 | 本文件新增的攻擊路徑 |
|---|-------------|---------------|
| §4.1 | Gatekeeper 未驗證 Webhook 簽名 — 外部偽造 Telegram Update | — |
| §4.2 | Machine 內部繞過：`sendMessage` + Hooks API | **A1**：Agent 新增 Channel（CLI）<br/>**A2**：Agent 修改 openclaw.json<br/>**A4**：Agent 讀取 Token → config.patch |
| §4.3 | BYOB 可註冊他人 Bot | — |

### 本文件的新增貢獻

1. **發現 Channel 新增攻擊面**（A1, A2）：這是現有文件中完全未涵蓋的盲點，也是最嚴重的風險
2. **分析 config.patch 無 Channel 限制**（A4）：結合 OpenClaw 原始碼分析 `validateConfigObjectWithPlugins()` 僅做 Schema 驗證
3. **量化 OpenClaw 內建 Channel 的攻擊可用性**：20 個插件中至少 12 個在容器環境中可用
4. **提供完整的 PoC 步驟**：每條攻擊路徑都有具體的復現步驟

---

## 7. 建議的多層防禦架構

### 7.1 防禦架構總覽

```mermaid
flowchart TB
    subgraph layer1 ["Layer 1：減少攻擊面（Phase 0）"]
        L1A["移除公開端口映射"]
        L1B["停用 Control UI"]
        L1C["Agent 沙箱化"]
    end

    subgraph layer2 ["Layer 2：LLM 層配額（Phase 1）"]
        L2A["Sidecar 配額閘道"]
    end

    subgraph layer3 ["Layer 3：設定鎖定（Phase 1-2）"]
        L3A["Channel Whitelist"]
        L3B["Config 簽名驗證"]
        L3C["Hooks Token 隔離"]
    end

    layer1 --> layer2 --> layer3
```

### 7.2 各層防禦與攻擊路徑的對照

| 攻擊路徑 | Layer 1（攻擊面縮減） | Layer 2（Sidecar 配額） | Layer 3（設定鎖定） |
|---------|:------------------:|:-------------------:|:---------------:|
| A1 channels add CLI | ✅ 沙箱封鎖 exec | ✅ LLM 請求被攔截 | ✅ Channel whitelist |
| A2 修改 openclaw.json | ✅ 沙箱限制 fs 寫入 | ✅ LLM 請求被攔截 | ✅ Config 簽名驗證 |
| A3 Control UI | ✅ 移除公開端口 + 停用 UI | ✅ LLM 請求被攔截 | ✅ Channel whitelist |
| A4 config.patch RPC | ✅ 移除公開端口 | ✅ LLM 請求被攔截 | ✅ Channel whitelist |
| A5 Hooks API | ✅ 移除公開端口 | ✅ LLM 請求被攔截 | ✅ Token 隔離至 Sidecar |
| A6 Telegram Bot API | ⚠️ 僅部分（Phase 1 代發） | ✅ LLM 請求被攔截 | — |

**Layer 2（Sidecar 配額閘道）是唯一能覆蓋所有攻擊路徑的防禦層**。即使 Layer 1 和 Layer 3 被繞過，只要 LLM 請求必須經過 Sidecar，配額就能被執行。

### 7.3 Phase 分期建議

| Phase | 防禦措施 | 覆蓋的攻擊路徑 | 優先級 |
|-------|---------|:----------:|:-----:|
| Phase 0 | 移除公開端口映射 | A3, A4, A5（外部存取） | P0 |
| Phase 0 | 停用 Control UI（`gateway.controlUi.enabled=false`） | A3 | P0 |
| Phase 0 | Agent 沙箱化（限制 exec/fs/env） | A1, A2, A4, A5 | P0 |
| Phase 1 | Sidecar 配額閘道 | A1-A6（全部） | P0 |
| Phase 1 | Channel Whitelist（config.patch 驗證） | A1, A2, A3, A4 | P1 |
| Phase 1-2 | Config 簽名驗證（Orchestrator 簽發） | A2, A4 | P1 |
| Phase 2 | Hooks Token 隔離至 Sidecar | A5 | P2 |

詳細的防禦設計方案請參閱：
- [Sidecar 配額閘道設計](./sidecar-quota-gateway-design.md)
- [Agent 沙箱強化設計](./agent-sandbox-hardening-design.md)
- [設定與 Channel 鎖定設計](./config-channel-lockdown-design.md)
