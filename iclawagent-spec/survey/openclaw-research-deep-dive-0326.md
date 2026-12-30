# OpenClaw 深度研究報告：設定、擴充機制與 iClawAgent 整合分析

> **研究日期：** 2026-03-26
> **OpenClaw 原始碼版本：** `openclaw`
> **適用範圍：** 設定檔、Skill、MCP、Plugin、Gmail PubSub、LLM/Thinking 模型選擇、Multi Chat Channels、Sub-Agent、ACP Agents、安全性、其他重要設定

---

## 目錄

1. [OpenClaw 設定檔](#1-openclaw-設定檔)
2. [Skill 系統](#2-skill-系統)
3. [MCP 系統](#3-mcp-系統)
4. [Plugin 系統](#4-plugin-系統)
5. [Gmail PubSub 自動化](#5-gmail-pubsub-自動化)
6. [根據情境使用不同 LLM/Thinking](#6-根據情境使用不同-llmthinking)
7. [Multi Chat Channels 設置與應用](#7-multi-chat-channels-設置與應用)
8. [Sub-Agent 系統](#8-sub-agent-系統)
9. [ACP Agents 系統](#9-acp-agents-系統)
10. [安全性相關配置](#10-安全性相關配置)
11. [其他重要設定說明](#11-其他重要設定說明)

---

## 1. OpenClaw 設定檔

### 1.1 概述

OpenClaw 使用 **JSON5** 格式的單一設定檔作為主要配置來源，預設路徑為 `~/.openclaw/openclaw.json`。JSON5 支援註解與尾隨逗號，便於人工編輯。當檔案不存在時，Gateway 使用安全預設值啟動。

設定檔可透過以下方式管理：
- **互動式精靈**：`openclaw onboard` / `openclaw configure`
- **CLI 指令**：`openclaw config get/set/unset`
- **Control UI**：`http://127.0.0.1:18789` 的 Config 分頁
- **直接編輯**：手動修改 JSON5 檔案，Gateway 的 file watcher 自動偵測變更

設定載入流程：讀取 UTF-8 → JSON5 解析 → `$include` 遞迴合併（最深 10 層）→ `env` 區塊注入 process.env → `${VAR}` 環境變數替換 → Zod Schema 驗證 → 預設值套用 → 路徑正規化。

### 1.2 配置總表

| 檔案位置 | 參數名稱 | 功能 | 能強化 iClawAgent 的部分 | 能加入 iClawAgent 的應用方式 | 是否支援 Hot Reload |
|---------|---------|------|------------------------|---------------------------|-------------------|
| `~/.openclaw/openclaw.json` | `meta` | 記錄最後寫入版本與時間戳 | 版本追蹤 | orchestrator 讀取確認實例版本 | 是 (none/noop) |
| 同上 | `auth` | Gateway 認證設定 | 安全性管控 | sidecar 層設定 auth token 保護 API | **需重啟** |
| 同上 | `acp` | ACP (Agent Control Protocol) 橋接設定 | 外部 IDE 整合 | 未來支援 Cursor/VS Code 直連 | **需重啟** |
| 同上 | `env` | 環境變數注入（`vars`, `shellEnv`, `${VAR}` 替換） | API Key 管理 | portal-api 透過 config.patch 注入 LLM key | 是 (none/noop) |
| 同上 | `wizard` | onboard 精靈執行紀錄 | 佈建狀態追蹤 | orchestrator 確認 onboard 完成狀態 | 是 (none/noop) |
| 同上 | `diagnostics` | 診斷設定（stuck session 警告等） | 健康監控 | backoffice 讀取診斷指標 | 是 (none/noop) |
| 同上 | `logging` | 日誌等級與格式 | 除錯與監控 | 設定 production 級日誌 | 是 (none/noop) |
| 同上 | `cli` | CLI 行為設定 | — | — | 是 (none/noop) |
| 同上 | `update` | 自動更新策略（channel: stable/beta/dev） | 版本管理 | orchestrator 控制更新策略與時機 | 是 (none/noop) |
| 同上 | `browser` | 瀏覽器控制（Chrome MCP / Puppeteer） | Agent 工具擴充 | 提供會員瀏覽器自動化能力 | 是 (hot: restart-browser-control) |
| 同上 | `ui` | UI 外觀（seamColor, assistant name/avatar） | 品牌客製化 | portal 讓會員自訂 bot 名稱與頭像 | 是 (none/noop) |
| 同上 | `secrets` | Secret providers 設定（env/file/exec） | 金鑰安全管理 | sidecar 管理敏感資訊儲存 | 是 (none/noop) |
| 同上 | `skills` | Skill 載入、過濾、watcher、per-skill 設定 | 智慧擴充 | portal 讓會員管理自訂 skills | 是 (none/noop, watcher 獨立運作) |
| 同上 | `plugins` | Plugin 啟用/停用、allow/deny list、slots | 功能模組化 | orchestrator 控制啟用的 plugins | **需重啟** |
| 同上 | `models` | 自訂 provider、base URL、API key、別名 | LLM 供應商管理 | portal 讓會員設定自帶 API key | 是 (hot: restart-heartbeat) |
| 同上 | `nodeHost` | 遠端 macOS node 設定 | — | — | 是 (none/noop) |
| 同上 | `agents` | Agent 列表、預設模型、workspace、sandbox、heartbeat | 核心 AI 行為 | portal 設定 agent 參數 | 是 (agents.defaults.model/models: hot; 其他: none) |
| 同上 | `tools` | Agent 可用工具設定（web search, file ops 等） | 工具權限管控 | portal 控制可用工具範圍 | 是 (none/noop) |
| 同上 | `bindings` | Agent binding 映射 | 多 agent 路由 | 多 bot 場景分流 | 是 (none/noop) |
| 同上 | `broadcast` | 廣播訊息設定 | 主動推播 | 系統通知推播給會員 | 是 (none/noop) |
| 同上 | `audio` | 音訊處理設定 | 語音互動 | 語音訊息支援 | 是 (none/noop) |
| 同上 | `media` | 媒體檔案保留策略（filename, ttlHours） | 儲存管理 | Fly volume 清理策略 | 是 (none/noop) |
| 同上 | `messages` | 訊息格式、prefix、限制 | 訊息行為調整 | 自訂回覆風格 | 是 (none/noop) |
| 同上 | `commands` | 自訂斜線指令 | 使用者互動 | 會員自訂指令 | 是 (none/noop) |
| 同上 | `approvals` | 執行審批設定 | 安全控管 | 高風險操作需人工確認 | 是 (none/noop) |
| 同上 | `session` | Session scope、reset 策略、thread bindings | 對話管理 | 會員自訂 session 行為 | 是 (none/noop) |
| 同上 | `web` | WhatsApp Web 相關設定 | WhatsApp 整合 | WhatsApp 連線管理 | 是 (hot: restart WhatsApp channel) |
| 同上 | `channels` | 各聊天頻道設定（telegram, discord, slack, whatsapp 等） | 多頻道整合 | gatekeeper 路由 + 會員自選頻道 | 是 (hot: channel restart, 非 gateway restart) |
| 同上 | `cron` | 定時任務設定 | 自動化排程 | 定期摘要、提醒等 | 是 (hot: restart-cron) |
| 同上 | `hooks` | Webhook 設定（含 Gmail PubSub） | 事件驅動自動化 | Gmail 新信觸發 agent 行動 | 是 (hot: reload-hooks / restart-gmail-watcher) |
| 同上 | `discovery` | 服務發現設定 | 基礎設施 | — | **需重啟** |
| 同上 | `canvasHost` | Canvas UI 靜態資源伺服器 | UI 擴充 | — | **需重啟** |
| 同上 | `talk` | 語音通話設定 | 語音對話 | 會員語音互動功能 | 是 (none/noop) |
| 同上 | `gateway` | Gateway 伺服器設定（port, bind, TLS, auth, reload） | 基礎設施 | orchestrator 控制 port/bind/auth | **需重啟**（`gateway.reload` 與 `gateway.remote` 例外） |
| 同上 | `memory` | 記憶體後端設定（qmd, mcporter） | 長期記憶 | 會員 AI 長期記憶能力 | **需重啟** (未匹配規則，走預設 restart) |
| `~/.openclaw/.env` | — | 全域環境變數（不覆蓋已存在的 env） | API Key 注入 | .env 檔案管理 | 否（需重啟） |
| `.env` (CWD) | — | 工作目錄環境變數 | 開發用途 | — | 否（需重啟） |

### 1.3 Hot Reload 機制

Gateway 使用 **chokidar** 監控設定檔變更，透過 `gateway.reload` 控制行為：

| 模式 | 行為 |
|------|------|
| `hybrid`（預設） | 安全變更即時 hot-apply；需重啟的變更自動觸發 restart |
| `hot` | 僅 hot-apply 安全變更；需重啟時只記錄警告 |
| `restart` | 任何變更都觸發 Gateway 重啟 |
| `off` | 停用 file watcher，需手動重啟 |

```json5
{
  gateway: {
    reload: { mode: "hybrid", debounceMs: 300 },
  },
}
```

### 1.4 環境變數覆蓋

| 環境變數 | 功能 |
|---------|------|
| `OPENCLAW_CONFIG_PATH` | 指定設定檔路徑 |
| `OPENCLAW_STATE_DIR` | 指定狀態目錄（影響預設設定檔位置） |
| `OPENCLAW_HOME` | 指定 home 目錄 |
| `OPENCLAW_GATEWAY_PORT` | 覆蓋 Gateway 監聽 port |

**參考資料：**
- `openclaw/src/config/types.openclaw.ts` — 設定型別定義
- `openclaw/src/config/io.ts` — 設定載入流程
- `openclaw/src/gateway/config-reload.ts` — Hot Reload 實作
- `openclaw/src/gateway/config-reload-plan.ts` — Reload 規則定義
- `openclaw/docs/gateway/configuration.md` — 官方設定文件
- `openclaw/docs/gateway/configuration-reference.md` — 完整參數參考
- `openclaw/docs/.generated/config-baseline.jsonl` — 機器生成的完整參數清單（約 4700 行）

---

## 2. Skill 系統

### 2.1 功能簡介

OpenClaw Skills 是基於 **Agent Skills** 規範的擴充機制。每個 Skill 是一個包含 `SKILL.md` 的資料夾，檔案由 YAML frontmatter（name, description, metadata）與 Markdown 指令組成。Agent 在 system prompt 中接收格式化的 skills 清單，從而獲得特定工具、CLI 或工作流程的使用知識。

Skill 的載入遵循嚴格的優先序（後者覆蓋前者）：

1. `skills.load.extraDirs`（額外目錄，最低優先）
2. `<openclaw>/skills/`（bundled 內建 skills）
3. `~/.openclaw/skills/`（managed 透過 ClawHub 安裝）
4. `~/.agents/skills/`（個人 skills）
5. `<workspace>/.agents/skills/`（專案 skills）
6. `<workspace>/skills/`（工作區 skills，最高優先）

Plugin 也可以貢獻 skills（透過 `openclaw.plugin.json` 的 `skills` 欄位）。

**Gating 機制：** Skill 的 `metadata.openclaw` 支援條件過濾：
- `always`: 總是載入
- `requires.bins` / `anyBins`: 需要特定 CLI 工具
- `requires.env`: 需要特定環境變數
- `requires.config`: 需要特定設定值
- `os`: 限定作業系統
- `enabled: false`: 在 `skills.entries` 中停用

### 2.2 能強化 iClawAgent 的部分

- **個人化 AI 能力**：會員可安裝/管理 skills 來擴展 bot 功能（GitHub 整合、Slack 管理、摘要等）
- **ClawHub 技能市場**：`openclaw skills search|install|update` 支援市場化技能分發
- **Per-skill API Key**：每個 skill 可獨立設定 `apiKey`，適合付費服務整合

### 2.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| 預裝技能 | orchestrator provision 階段執行 `openclaw skills install` |
| 會員自助管理 | portal-web 介面呼叫 Gateway RPC `skills.list` / `skills.info` |
| 自訂工作區技能 | 將 SKILL.md 寫入 Fly volume 的 workspace/skills/ |
| 技能推薦 | 從 ClawHub 拉取推薦列表，portal 展示 |
| Per-skill 設定 | config.patch 寫入 `skills.entries.<name>.enabled/env/apiKey` |

### 2.4 設定範例

```json5
{
  skills: {
    allowBundled: ["github", "summarize", "mcporter"],
    load: {
      watch: true,
      watchDebounceMs: 250,
      extraDirs: ["~/my-skills"],
    },
    limits: {
      maxSkillsInPrompt: 50,
      maxSkillsPromptChars: 30000,
    },
    entries: {
      github: {
        enabled: true,
        env: { GITHUB_TOKEN: "ghp_xxx" },
      },
    },
  },
}
```

### 2.5 Hot Reload 支援

**是，預設啟用。**

- `skills.load.watch`（預設 `true`）啟動 chokidar watcher 監控所有 skill 目錄下的 `SKILL.md`
- 變更觸發 `bumpSkillsSnapshotVersion()`
- 下一個 agent turn 時 `ensureSkillSnapshot` 比對版本號，若已更新則重建 snapshot
- Debounce 預設 250ms（`skills.load.watchDebounceMs`）
- 設定檔中 `skills` 路徑變更分類為 `none`（不觸發 gateway restart 或 hot action），但 watcher 機制獨立運作

**參考資料：**
- `openclaw/skills/` — 內建 skills 目錄（github, slack, summarize, mcporter 等數十個）
- `openclaw/src/agents/skills/workspace.ts` — 載入、合併、snapshot 建構
- `openclaw/src/agents/skills/refresh.ts` — Watcher 與版本管理
- `openclaw/src/agents/skills/config.ts` — skills.entries 與 gating 邏輯
- `openclaw/src/auto-reply/reply/session-updates.ts` — ensureSkillSnapshot
- `openclaw/docs/tools/skills.md` — Skills 功能文件
- `openclaw/docs/tools/skills-config.md` — Skills 設定參考
- `openclaw/docs/tools/creating-skills.md` — 自訂 Skills 指南

---

## 3. MCP 系統

### 3.1 功能簡介

OpenClaw 對 MCP (Model Context Protocol) 採取 **橋接模式** 而非內建一級支援。官方方向是透過 **mcporter** 外部工具管理 MCP 伺服器，保持核心精簡。

目前 OpenClaw 中 MCP 的四個接觸面：

| 面向 | 說明 |
|------|------|
| **mcporter 橋接**（推薦） | 透過 mcporter CLI 管理外部 MCP servers，可獨立新增/變更 MCP servers 而不重啟 Gateway |
| **Chrome DevTools MCP** | 內建唯一的 stdio MCP client，用於瀏覽器自動化（`@modelcontextprotocol/sdk`） |
| **ACPX plugin mcpServers** | ACPX 擴充中可設定 `mcpServers`，注入到 ACP session 啟動流程 |
| **QMD 記憶體透過 mcporter** | 當 `memory.backend` 為 `qmd` 時，可選擇透過 mcporter daemon 執行搜尋 |

```
// VISION.md 摘錄
OpenClaw supports MCP through mcporter: https://github.com/steipete/mcporter
This keeps MCP integration flexible and decoupled from core runtime:
- add or change MCP servers without restarting the gateway
- keep core tool/context surface lean
- reduce MCP churn impact on core stability and security
```

### 3.2 能強化 iClawAgent 的部分

- **外部工具擴充**：MCP servers 可為 agent 提供額外工具（資料庫查詢、API 呼叫、檔案系統等）
- **瀏覽器自動化**：Chrome DevTools MCP 提供網頁瀏覽、截圖、互動能力
- **長期記憶**：QMD + mcporter 提供向量搜尋式記憶能力

### 3.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| 預設 MCP 工具 | 在 Fly machine 上預裝 mcporter + 常用 MCP servers |
| 會員自訂 MCP | portal 介面管理 mcporter 設定檔（mcporter 有獨立 config） |
| 瀏覽器功能 | browser 設定啟用 Chrome MCP，需安裝 Chromium |
| 記憶體後端 | 設定 `memory.qmd.mcporter.enabled: true` |

### 3.4 設定範例

**mcporter 使用（透過 skill）：**
OpenClaw 內建 `mcporter` skill，agent 可直接呼叫 mcporter CLI。

**QMD 記憶體設定：**
```json5
{
  memory: {
    backend: "qmd",
    qmd: {
      mcporter: {
        enabled: true,
        serverName: "qmd-memory",
        startDaemon: true,
      },
    },
  },
}
```

**ACPX MCP servers：**
```json5
{
  plugins: {
    entries: {
      acpx: {
        config: {
          mcpServers: {
            "my-server": {
              command: "node",
              args: ["path/to/server.js"],
              env: { API_KEY: "xxx" },
            },
          },
        },
      },
    },
  },
}
```

### 3.5 Hot Reload 支援

**部分支援，多數需重啟。**

| MCP 設定路徑 | Hot Reload 行為 |
|-------------|----------------|
| `plugins.entries.acpx.config.mcpServers` | **需 Gateway 重啟**（`plugins` 前綴 → restart） |
| `memory.qmd.mcporter` | **需 Gateway 重啟**（`memory` 未匹配規則 → 預設 restart） |
| `browser` | **Hot Reload**（restart-browser-control） |
| mcporter 自身設定檔 | **不受 OpenClaw 管控**（mcporter 獨立管理，可獨立變更） |

**參考資料：**
- `openclaw/VISION.md` — MCP 方向宣言
- `openclaw/src/browser/chrome-mcp.ts` — Chrome DevTools MCP client
- `openclaw/src/config/types.memory.ts` — QMD mcporter 設定型別
- `openclaw/extensions/acpx/src/runtime.ts` — ACPX MCP 注入邏輯
- `openclaw/skills/mcporter/SKILL.md` — mcporter 使用 skill
- `openclaw/docs/tools/browser.md` — 瀏覽器 MCP 文件

---

## 4. Plugin 系統

### 4.1 功能簡介

OpenClaw Plugins 是 **in-process TypeScript/JavaScript 模組**，與 Gateway 共享同一 Node.js 程序。每個 plugin 有一個 `openclaw.plugin.json` manifest 檔案定義 id、config schema、以及宣告提供的 channel/provider/kind。

Plugin 可以註冊以下功能：

| 能力 | 說明 |
|------|------|
| `registerChannel` | 聊天頻道（Telegram, Discord, Slack 等） |
| `registerProvider` | LLM 供應商（Ollama, vLLM, sglang 等） |
| `registerTool` | Agent 工具 |
| `registerHook` | 內部 hook（before_prompt_build, message_received 等） |
| `registerHttpRoute` | HTTP 路由 |
| `registerGatewayMethod` | Gateway RPC 方法 |
| `registerCli` | CLI 子命令 |
| `registerService` | 背景服務 |
| `registerCommand` | 斜線指令 |
| `registerContextEngine` | 上下文引擎 |

**內建 41+ 個 plugins**（位於 `extensions/` 目錄），涵蓋：
- **Channel plugins**：telegram, discord, slack, whatsapp, signal, imessage, bluebubbles, googlechat, msteams, matrix, mattermost, line, irc, nostr, feishu, synology-chat, tlon, twitch, nextcloud-talk, zalo, zalouser
- **Provider plugins**：ollama, vllm, sglang
- **Memory plugins**：memory-core, memory-lancedb
- **工具/功能 plugins**：diffs, open-prose, llm-task, thread-ownership, device-pair, phone-control, talk-voice, voice-call, diagnostics-otel, copilot-proxy, lobster, acpx

**Plugin 發現優先序（後者覆蓋前者）：**
1. `<openclaw>/extensions/`（bundled）
2. `~/.openclaw/extensions/`（global installed）
3. `<workspace>/.openclaw/extensions/`（workspace）
4. `plugins.load.paths`（config 明確指定）

### 4.2 能強化 iClawAgent 的部分

- **頻道擴展**：新增支援的聊天平台
- **LLM 供應商**：支援 Ollama 等本地模型、vLLM 等推論引擎
- **長期記憶**：memory-core / memory-lancedb 提供 agent 記憶能力
- **自訂工具**：註冊自訂 agent 工具
- **可觀測性**：diagnostics-otel 提供 OpenTelemetry 整合

### 4.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| 預設 plugin 啟用 | orchestrator provision 時設定 `plugins.entries.<id>.enabled` |
| 會員自選 plugin | portal 介面管理 `plugins.allow` / `plugins.entries` |
| Memory 啟用 | 設定 `plugins.slots.memory: "memory-core"` |
| Marketplace 安裝 | 支援 `plugin@marketplace` 格式安裝第三方 plugins |

### 4.4 設定範例

```json5
{
  plugins: {
    enabled: true,
    allow: ["telegram", "memory-core", "ollama"],
    slots: {
      memory: "memory-core",
    },
    entries: {
      telegram: { enabled: true },
      "memory-core": { enabled: true },
      ollama: {
        enabled: true,
        config: {},
      },
    },
  },
}
```

### 4.5 Hot Reload 支援

**否，需 Gateway 重啟。**

`plugins` 路徑在 `config-reload-plan.ts` 中被分類為 `restart`：

```typescript
{ prefix: "plugins", kind: "restart" },
```

- 任何 `plugins.*` 路徑的變更都會觸發 **完整 Gateway 重啟**（在 `hybrid` 模式下自動執行）
- Plugin 原始碼變更也需要重啟（無 jiti hot module replacement）
- 但個別 **channel plugin** 可透過 `reload.configPrefixes` 宣告 channel 設定路徑，使 `channels.<id>` 變更觸發 channel-level 重啟（不需要完整 gateway restart）

**參考資料：**
- `openclaw/extensions/` — 41+ 個 plugin 目錄
- `openclaw/src/plugins/loader.ts` — Plugin 載入機制
- `openclaw/src/plugins/discovery.ts` — Plugin 發現邏輯
- `openclaw/src/plugins/registry.ts` — Plugin 註冊 API
- `openclaw/src/plugins/types.ts` — OpenClawPluginApi 型別
- `openclaw/src/plugins/manifest.ts` — Manifest 解析
- `openclaw/docs/tools/plugin.md` — Plugin 官方文件
- `openclaw/docs/cli/plugins.md` — Plugin CLI 文件

---

## 5. Gmail PubSub 自動化

### 5.1 功能簡介

OpenClaw 透過 **webhooks + Google Cloud Pub/Sub + gogcli** 實現 Gmail 收信自動化。完整流程：

```
Gmail API watch → GCP Pub/Sub (push) → gog gmail watch serve (本地 HTTP)
    → POST 到 OpenClaw /hooks/gmail (帶 hooks auth token)
    → 觸發 agent 行動（摘要、回覆、轉發等）
```

**核心元件：**
- **gogcli (`gog`)**：Gmail API 客戶端，處理 Pub/Sub push 接收與 Gmail 內容抓取
- **Tailscale Funnel**：提供公開 HTTPS 端點（Pub/Sub push 需公開 URL）
- **OpenClaw hooks**：接收 webhook 後觸發 isolated agent session
- **Gmail Watcher**：Gateway 內建守護程式，自動啟動 `gog gmail watch serve` 並定期更新 watch 註冊

**功能特色：**
- 每封信件建立獨立 session（`hook:gmail:{{messages[0].id}}`）
- 支援指定 model/thinking 用於 Gmail 處理
- 支援 deliver 模式將處理結果轉發到指定頻道
- Gmail 內容自動包裝 external-content 安全邊界

### 5.2 能強化 iClawAgent 的部分

- **郵件自動化**：AI 自動讀取、摘要、分類新信件
- **主動通知**：重要信件即時推送到 Telegram
- **自動回覆**：根據內容自動草擬回覆

### 5.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| Gmail 整合 | 會員透過 portal 設定 Gmail OAuth + GCP Pub/Sub |
| 自動摘要推送 | hooks.mappings 設定 deliver + channel |
| 成本控制 | hooks.gmail.model 指定低成本模型 |
| 安全控管 | 保持 external-content 安全邊界預設開啟 |

### 5.4 設定範例

**基礎設定：**
```json5
{
  hooks: {
    enabled: true,
    token: "YOUR_HOOK_TOKEN",
    path: "/hooks",
    presets: ["gmail"],
    gmail: {
      account: "user@gmail.com",
      label: "INBOX",
      topic: "projects/my-project/topics/gog-gmail-watch",
      pushToken: "shared-secret-for-gog",
      model: "openai/gpt-5.2-mini",
      thinking: "off",
      serve: {
        bind: "127.0.0.1",
        port: 8788,
        path: "/gmail-pubsub",
      },
      tailscale: {
        mode: "funnel",
        path: "/gmail-pubsub",
      },
    },
  },
}
```

**進階映射（結果推送到頻道）：**
```json5
{
  hooks: {
    mappings: [
      {
        match: { path: "gmail" },
        action: "agent",
        wakeMode: "now",
        name: "Gmail",
        sessionKey: "hook:gmail:{{messages[0].id}}",
        messageTemplate: "New email from {{messages[0].from}}\nSubject: {{messages[0].subject}}\n{{messages[0].snippet}}\n{{messages[0].body}}",
        model: "openai/gpt-5.2-mini",
        deliver: true,
        channel: "last",
      },
    ],
  },
}
```

### 5.5 Hot Reload 支援

**是，支援 hot reload。**

| 設定路徑 | Hot Reload 行為 |
|---------|----------------|
| `hooks.gmail.*` | **Hot**：restart-gmail-watcher + reload-hooks（停止並重啟 gog serve 程序 + 重載 hook 設定） |
| `hooks.*`（非 gmail） | **Hot**：reload-hooks（重新計算 hook 路由/映射） |

注意：`hooks.gmail.*` 的任何變更（包含只改 `model`）都會觸發 Gmail watcher 完整重啟，因為 `hooks.gmail` 前綴匹配優先於 `hooks`。

**參考資料：**
- `openclaw/docs/automation/gmail-pubsub.md` — Gmail Pub/Sub 完整設定指南
- `openclaw/docs/automation/webhook.md` — Webhook 通用文件
- `openclaw/src/hooks/gmail-watcher.ts` — Gmail Watcher 實作
- `openclaw/src/hooks/gmail-watcher-lifecycle.ts` — Watcher 生命週期管理
- `openclaw/src/hooks/gmail.ts` — Gmail hook runtime config 解析
- `openclaw/src/hooks/gmail-ops.ts` — Gmail setup 操作
- `openclaw/src/gateway/hooks-mapping.ts` — Hook 路由映射
- `openclaw/src/gateway/server-reload-handlers.ts` — Hot reload handler
- `openclaw/docs/gateway/configuration-reference.md` — hooks.gmail 設定參考

---

## 6. 根據情境使用不同 LLM/Thinking

### 6.1 模型選擇層級

OpenClaw 支援多層級的模型選擇機制，從全域到特定情境逐層覆蓋：

```
全域預設 (agents.defaults.model)
  → Agent 層 (agents.list[].model)
    → Channel 層 (channels.modelByChannel)
      → Session 層 (使用者 /model 指令)
        → Hook 層 (hooks.mappings[].model / hooks.gmail.model)
          → Subagent 層 (agents.defaults.subagents.model)
```

### 6.2 詳細配置方式

#### 6.2.1 全域預設模型

```json5
{
  agents: {
    defaults: {
      model: {
        primary: "anthropic/claude-sonnet-4-5",
        fallbacks: ["openai/gpt-5.2", "openrouter/meta-llama/llama-3.3-70b-instruct"],
      },
      // 模型白名單 + 別名 + 參數
      models: {
        "anthropic/claude-sonnet-4-5": { alias: "Sonnet" },
        "openai/gpt-5.2": { alias: "GPT" },
        "openai/gpt-5.2-mini": { alias: "Mini" },
        "anthropic/claude-opus-4-6": {
          alias: "Opus",
          params: { thinking: "high" },
        },
      },
    },
  },
}
```

#### 6.2.2 Per-Agent 模型

```json5
{
  agents: {
    list: [
      {
        id: "main",
        model: {
          primary: "anthropic/claude-sonnet-4-5",
          fallbacks: ["openai/gpt-5.2"],
        },
      },
      {
        id: "coder",
        model: {
          primary: "anthropic/claude-opus-4-6",
        },
      },
    ],
  },
}
```

#### 6.2.3 Per-Channel 模型覆蓋

```json5
{
  channels: {
    modelByChannel: {
      anthropic: {
        "telegram:group:-100123456": "claude-sonnet-4-5",
        "discord:guild:channel:789": "claude-opus-4-6",
        "*": "claude-sonnet-4-5",
      },
      openai: {
        "whatsapp:direct:+15551234567": "gpt-5.2-mini",
      },
    },
  },
}
```

#### 6.2.4 Hook 專用模型

```json5
{
  hooks: {
    gmail: {
      model: "openrouter/meta-llama/llama-3.3-70b-instruct:free",
      thinking: "off",
    },
    mappings: [
      {
        match: { path: "custom-webhook" },
        action: "agent",
        model: "openai/gpt-5.2-mini",
        thinking: "low",
      },
    ],
  },
}
```

#### 6.2.5 Subagent 模型

```json5
{
  agents: {
    defaults: {
      subagents: {
        model: "openai/gpt-5.2-mini",
        thinking: "off",
      },
    },
  },
}
```

### 6.3 Thinking 等級

OpenClaw 支援以下 Thinking 等級（extended thinking / reasoning effort）：

| 等級 | 說明 |
|------|------|
| `off` | 關閉 extended thinking |
| `minimal` | 最少量 thinking |
| `low` | 低度 thinking |
| `medium` | 中度 thinking |
| `high` | 高度 thinking |
| `xhigh` | 極高度 thinking（特定 GPT 模型） |
| `adaptive` | 自適應（Claude 4.6 系列預設） |

**Thinking 預設解析順序：**
1. `agents.defaults.models["provider/model"].params.thinking`（per-model 設定）
2. `agents.defaults.thinkingDefault`（全域預設）
3. 模型自動偵測（Claude 4.6 → adaptive, catalog `reasoning: true` → low, 其他 → off）

**Reasoning（推理輸出可見性）：**
- `off`：不顯示推理過程
- `on`：顯示推理結果
- `stream`：串流顯示推理過程

### 6.4 自訂 Provider

```json5
{
  models: {
    providers: {
      "my-openai-proxy": {
        apiKey: "${CUSTOM_API_KEY}",
        baseUrl: "https://proxy.example.com/v1",
        api: "openai-completions",
      },
      ollama: {
        baseUrl: "http://localhost:11434",
      },
    },
  },
}
```

**支援的 API 類型：** `openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`, `github-copilot`, `bedrock-converse-stream`, `ollama` 等。

### 6.5 Hot Reload 支援

| 設定路徑 | Hot Reload 行為 |
|---------|----------------|
| `agents.defaults.model` | **Hot**：restart-heartbeat |
| `agents.defaults.models` | **Hot**：restart-heartbeat |
| `models` | **Hot**：restart-heartbeat |
| `agents.list[].model` | 無動作（none，下次 session 讀取新值） |
| `channels.modelByChannel` | **需 Gateway 重啟**（`channels` 未被頻道 plugin reload 規則覆蓋時走預設 restart） |
| `hooks.gmail.model` | **Hot**：restart-gmail-watcher |
| `hooks.mappings[].model` | **Hot**：reload-hooks |
| `agents.defaults.thinkingDefault` | 無動作（none，動態讀取） |

**參考資料：**
- `openclaw/src/agents/model-selection.ts` — 模型選擇核心邏輯
- `openclaw/src/auto-reply/reply/get-reply.ts` — 回覆時模型解析
- `openclaw/src/auto-reply/reply/model-selection.ts` — 回覆模型狀態
- `openclaw/src/auto-reply/thinking.ts` — Thinking 等級正規化
- `openclaw/src/config/types.models.ts` — 模型設定型別
- `openclaw/src/config/zod-schema.agent-defaults.ts` — Agent 預設 schema
- `openclaw/docs/concepts/models.md` — 模型選擇文件
- `openclaw/docs/concepts/model-providers.md` — Provider 詳細說明
- `openclaw/docs/concepts/model-failover.md` — 失敗轉移策略
- `openclaw/docs/gateway/configuration-reference.md` — Channel model overrides

---

## 7. Multi Chat Channels 設置與應用

### 7.1 通用架構

所有聊天頻道共用相同的 plugin 架構：
- 每個頻道是一個 `extensions/<id>/` 下的 plugin
- 透過 `api.registerChannel({ plugin })` 註冊
- 設定位於 `channels.<id>` 區塊
- DM 存取透過 `dmPolicy` 控制（`pairing` | `allowlist` | `open` | `disabled`）

### 7.2 Telegram

#### 設定方式

```json5
{
  channels: {
    telegram: {
      enabled: true,
      botToken: "123456:ABC-DEF...",  // 或 tokenFile: "/path/to/token"

      // DM 存取控制
      dmPolicy: "pairing",           // pairing | allowlist | open | disabled
      allowFrom: ["tg:123456789"],   // allowlist 模式需指定

      // 群組設定
      groups: {
        "-100123456": {
          requireMention: true,
          tools: ["web_search"],
          skills: ["summarize"],
        },
        "*": { requireMention: true },
      },

      // 串流與 UX
      streaming: true,
      textChunkLimit: 4000,
      replyToMode: "always",
      markdown: true,
      ackReaction: "👀",

      // Webhook 模式（替代長輪詢）
      webhookUrl: "https://bot.example.com/telegram",
      webhookSecret: "random-secret",

      // 進階
      historyLimit: 50,
      dmHistoryLimit: 100,
      heartbeat: { every: "30m" },
    },
  },
}
```

#### 所需憑證

| 憑證 | 來源 | 設定欄位 |
|------|------|---------|
| Bot Token | Telegram @BotFather | `channels.telegram.botToken` 或 `TELEGRAM_BOT_TOKEN` env |
| Webhook Secret | 自行生成 | `channels.telegram.webhookSecret` |

#### 多帳號支援

```json5
{
  channels: {
    telegram: {
      defaultAccount: "main",
      accounts: {
        main: { botToken: "token1" },
        secondary: { botToken: "token2", dmPolicy: "allowlist" },
      },
    },
  },
}
```

#### Hot Reload

**是（channel restart）：** `channels.telegram.*` 變更觸發 Telegram channel 停止並重啟（不需完整 Gateway restart）。

#### iClawAgent 應用

- **gatekeeper 路由**：gatekeeper 接收 Telegram webhook → 按會員路由到對應 Fly machine
- **深度連結綁定**：portal 產生 Telegram deep link 完成 bot 綁定
- **per-member bot token**：每位會員可使用自己的 bot（BYOB）

---

### 7.3 Discord

#### 設定方式

```json5
{
  channels: {
    discord: {
      enabled: true,
      token: "MTk...",              // Bot Token

      // DM 存取
      dm: {
        enabled: true,
        policy: "pairing",
        allowFrom: ["discord:123456"],
      },

      // Guild / Server 設定
      guilds: {
        "guild-id-123": {
          channels: {
            "channel-id-456": {
              requireMention: false,
              tools: ["web_search", "code_exec"],
            },
          },
          users: { "user-id-789": { allowDm: true } },
        },
      },

      // 串流與 UX
      streaming: true,
      textChunkLimit: 2000,
      maxLinesPerMessage: 40,
      replyToMode: "always",
      markdown: true,
      ackReaction: "👀",

      // Discord 特有功能
      intents: ["Guilds", "GuildMessages", "MessageContent", "DirectMessages"],
      slashCommand: { enabled: true, name: "openclaw" },
      threadBindings: { enabled: true },
      execApprovals: { enabled: true },

      // 狀態顯示
      activity: "Listening",
      status: "online",
      activityType: "listening",
    },
  },
}
```

#### 所需憑證

| 憑證 | 來源 | 設定欄位 |
|------|------|---------|
| Bot Token | Discord Developer Portal | `channels.discord.token` 或 `DISCORD_BOT_TOKEN` env |
| Privileged Intents | Portal 啟用 Message Content Intent | Discord Portal 設定 |

#### Hot Reload

**是（channel restart）：** `channels.discord.*` 變更觸發 Discord channel 停止並重啟。

#### iClawAgent 應用

- Portal 引導會員建立 Discord bot 並填入 token
- 支援多 guild/channel 的精細權限控制

---

### 7.4 Slack

#### 設定方式

```json5
{
  channels: {
    slack: {
      enabled: true,

      // 連線模式：socket（預設）或 http
      mode: "socket",

      // Socket Mode
      botToken: "xoxb-...",
      appToken: "xapp-...",

      // 或 HTTP Events API
      // mode: "http",
      // botToken: "xoxb-...",
      // signingSecret: "abc123...",
      // webhookPath: "/slack/events",

      // 可選 User Token（擴充功能如讀取歷史頻道）
      userToken: "xoxp-...",
      userTokenReadOnly: true,

      // DM 存取
      dm: { enabled: true, policy: "pairing" },

      // 頻道設定
      channels: {
        "C0123CHAN": {
          requireMention: true,
          tools: ["web_search"],
        },
      },

      // 串流與 UX
      streaming: true,
      nativeStreaming: false,
      textChunkLimit: 3000,
      replyToMode: "thread",
      markdown: true,
      ackReaction: "eyes",
      typingReaction: "hourglass_flowing_sand",

      // Slack 特有
      slashCommand: { enabled: true },
      thread: { autoThread: true },
    },
  },
}
```

#### 所需憑證

| 憑證 | 來源 | 設定欄位 |
|------|------|---------|
| Bot Token (`xoxb-`) | Slack API App | `channels.slack.botToken` 或 `SLACK_BOT_TOKEN` env |
| App Token (`xapp-`) | Socket Mode | `channels.slack.appToken` 或 `SLACK_APP_TOKEN` env |
| Signing Secret | HTTP 模式 | `channels.slack.signingSecret` |
| User Token (`xoxp-`) | 可選 | `channels.slack.userToken` |

#### 多帳號支援

```json5
{
  channels: {
    slack: {
      defaultAccount: "main",
      accounts: {
        main: { botToken: "xoxb-1", appToken: "xapp-1" },
        team2: { botToken: "xoxb-2", appToken: "xapp-2", webhookPath: "/slack/team2" },
      },
    },
  },
}
```

#### Hot Reload

**是（channel restart）：** `channels.slack.*` 變更觸發 Slack channel 停止並重啟。

#### iClawAgent 應用

- 會員透過 portal 完成 Slack App 安裝流程
- 支援 Socket Mode（無需公開 URL）或 HTTP 模式

---

### 7.5 WhatsApp

#### 設定方式

```json5
{
  channels: {
    whatsapp: {
      enabled: true,

      // DM 存取控制（使用 E.164 電話格式）
      dmPolicy: "pairing",
      allowFrom: ["+15551234567", "+15557654321"],

      // 群組設定
      groups: {
        "*": {
          requireMention: true,
          tools: ["web_search"],
        },
      },
      groupPolicy: "allowlist",
      groupAllowFrom: ["+15551234567"],

      // 訊息設定
      textChunkLimit: 4000,
      mediaMaxMb: 16,
      sendReadReceipts: true,
      debounceMs: 1500,
      markdown: true,
      ackReaction: { emoji: "👀", direct: true, group: false },

      // 自聊模式
      selfChatMode: "auto",

      // 多帳號
      defaultAccount: "main",
      accounts: {
        main: { enabled: true, name: "Main" },
      },
    },
  },
}
```

#### 所需憑證

| 憑證 | 來源 | 設定欄位 |
|------|------|---------|
| WhatsApp Session | QR 掃碼登入 | 自動儲存於 `authDir`（Baileys multi-file auth） |

WhatsApp **不使用靜態 API Token**，而是透過 `openclaw channels login --channel whatsapp` 掃描 QR code 建立 session。

#### 登入流程

```bash
openclaw channels login --channel whatsapp
# 或指定帳號
openclaw channels login --channel whatsapp --account secondary
```

#### Hot Reload

**特殊行為：**

| 設定路徑 | Hot Reload 行為 |
|---------|----------------|
| `channels.whatsapp.*` | **Noop**（不觸發 channel restart，runtime 動態讀取新設定值） |
| `web.*` | **Hot**：restart WhatsApp channel（停止並重啟） |

WhatsApp 的行為與其他 channel 不同：`channels.whatsapp` 的設定變更被分類為 noop，runtime 在下次處理訊息時動態讀取新值；而 `web.*` 的變更才觸發完整的 channel restart。

#### iClawAgent 應用

- **gatekeeper 已整合**：Telegram webhook 路由到 OpenClaw instance
- **QR 登入**：orchestrator / sidecar 提供 `web.login.start` / `web.login.wait` RPC
- **multi-account**：支援多個 WhatsApp 帳號

---

### 7.6 Hot Reload 總覽

| 頻道 | `channels.<id>.*` 變更 | 觸發行為 | 需要 Gateway 重啟？ |
|------|----------------------|---------|-------------------|
| Telegram | `channels.telegram.*` | Channel restart（停止/重啟） | 否 |
| Discord | `channels.discord.*` | Channel restart（停止/重啟） | 否 |
| Slack | `channels.slack.*` | Channel restart（停止/重啟） | 否 |
| WhatsApp | `channels.whatsapp.*` | Noop（動態讀取） | 否 |
| WhatsApp | `web.*` | Channel restart（停止/重啟） | 否 |

Channel plugin 透過 `reload.configPrefixes` 和 `reload.noopPrefixes` 宣告自己的 hot reload 行為，Gateway 的 `config-reload-plan.ts` 動態合併這些規則。

**參考資料：**
- `openclaw/docs/channels/telegram.md` — Telegram 設定文件
- `openclaw/docs/channels/discord.md` — Discord 設定文件
- `openclaw/docs/channels/slack.md` — Slack 設定文件
- `openclaw/docs/channels/whatsapp.md` — WhatsApp 設定文件
- `openclaw/docs/channels/pairing.md` — DM 配對機制
- `openclaw/docs/channels/groups.md` — 群組設定
- `openclaw/docs/channels/troubleshooting.md` — 疑難排解
- `openclaw/extensions/telegram/src/channel.ts` — Telegram plugin（reload 宣告）
- `openclaw/extensions/discord/src/channel.ts` — Discord plugin
- `openclaw/extensions/slack/src/channel.ts` — Slack plugin
- `openclaw/extensions/whatsapp/src/channel.ts` — WhatsApp plugin（reload 宣告）
- `openclaw/src/gateway/config-reload-plan.ts` — Reload 規則合併邏輯
- `openclaw/src/channels/plugins/types.plugin.ts` — ChannelPlugin 型別定義
- `openclaw/docs/gateway/configuration.md` — Hot Reload 模式說明

---

## 8. Sub-Agent 系統

### 8.1 功能簡介

Sub-Agent 是從正在執行的 agent 會話中衍生出的**子代 agent 執行單元**。每個 sub-agent 擁有獨立的 session，完成後將結果回報（announce）給發起者的聊天頻道。

**核心機制：**
- Agent 透過 **`sessions_spawn`** 工具發起 sub-agent
- 子 session key 格式：`agent:<agentId>:subagent:<uuid>`（巢狀時加更多 `:subagent:<uuid>` 層級）
- 執行使用專用的 process lane（`CommandLane.Subagent`），與主 agent 和 cron 隔離
- Plugin 可 hook 生命週期事件：`subagent_spawning`, `subagent_spawned`, `subagent_ended`, `subagent_delivery_target`
- Sub-agent registry 追蹤所有執行中的子代任務

**與主 Agent 的差異：**
- Sub-agent **不是**獨立的 channel bot，而是 Gateway 內部的執行單元
- 繼承父代的 delivery context（channel, account, thread/topic）用於回報結果
- 可指定不同的 `agentId` 進行跨 agent 衍生（需設定 `allowAgents`）
- 工具權限通常受限（非完整 session tools）

### 8.2 能強化 iClawAgent 的部分

- **任務分解**：複雜任務拆分為多個 sub-agent 並行處理
- **專業分工**：不同 agent 負責不同領域（程式碼、研究、寫作等）
- **成本控管**：sub-agent 可使用較便宜的模型（`agents.defaults.subagents.model`）
- **安全隔離**：sub-agent 可在沙盒中執行，降低風險

### 8.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| 任務並行處理 | 主 agent 透過 sessions_spawn 派發子任務 |
| 專業 agent 協作 | 設定多個 agents.list 項目，透過 allowAgents 允許跨 agent 衍生 |
| 成本最佳化 | subagents.model 設為低成本模型 |
| 深度限制 | subagents.maxSpawnDepth 防止無限遞迴 |
| 並發控制 | subagents.maxConcurrent 限制同時執行數 |

### 8.4 設定範例

```json5
{
  agents: {
    defaults: {
      subagents: {
        maxConcurrent: 3,
        maxSpawnDepth: 2,
        maxChildrenPerAgent: 5,
        archiveAfterMinutes: 60,
        model: "openai/gpt-5.2-mini",
        thinking: "off",
        runTimeoutSeconds: 300,
        announceTimeoutMs: 90000,
      },
    },
    list: [
      {
        id: "main",
        subagents: {
          allowAgents: ["researcher", "coder"],
          model: { primary: "openai/gpt-5.2-mini" },
        },
      },
      {
        id: "researcher",
        model: { primary: "anthropic/claude-sonnet-4-5" },
        workspace: "~/.openclaw/workspace-research",
      },
      {
        id: "coder",
        model: { primary: "anthropic/claude-opus-4-6" },
        workspace: "~/.openclaw/workspace-code",
        sandbox: { mode: "all" },
      },
    ],
  },
}
```

### 8.5 可掛載到不同 Channel Bot？

**Sub-agent 本身不是 channel bot，不能直接掛載到不同頻道。** 但是：

- Sub-agent 繼承父代的 **delivery context**（即在哪個 channel/thread 被發起，結果就回報到那裡）
- 跨 agent 衍生（`allowAgents`）讓 sub-agent 使用不同 agent 的 workspace 和設定
- 若需要不同頻道回應不同 agent，應使用 **`bindings`**（路由層級）而非 sub-agent

**正確的多 agent 多頻道做法是透過 `bindings`：**

```json5
{
  bindings: [
    {
      type: "route",
      agentId: "researcher",
      match: { channel: "telegram", peer: { kind: "group", id: "-100123456" } },
    },
    {
      type: "route",
      agentId: "coder",
      match: { channel: "discord", guildId: "guild-123", peer: { kind: "channel", id: "chan-456" } },
    },
  ],
}
```

路由解析優先序：peer → parentPeer（thread 繼承）→ guild+roles → guild → team → account → channel-wide → default agent。

### 8.6 Hot Reload 支援

| 設定路徑 | Hot Reload 行為 |
|---------|----------------|
| `agents.defaults.subagents.*` | **無動作**（`agents` 前綴 → none，但 runtime config snapshot 已更新，下次讀取生效） |
| `agents.list[].subagents.*` | **無動作**（同上） |
| `bindings` | **無動作**（none，路由 cache 以 config 物件為 key，新 snapshot 觸發新查詢） |
| Sub-agent lane 並發數 | **Hot Reload**：`applyHotReload` 中明確呼叫 `setCommandLaneConcurrency(CommandLane.Subagent, ...)` |

**參考資料：**
- `openclaw/src/agents/subagent-spawn.ts` — Sub-agent 衍生邏輯
- `openclaw/src/agents/subagent-registry.ts` — Sub-agent 執行追蹤
- `openclaw/src/agents/tools/sessions-spawn-tool.ts` — sessions_spawn 工具定義
- `openclaw/src/config/types.agents.ts` — AgentConfig 型別（含 subagents 欄位）
- `openclaw/src/config/types.agent-defaults.ts` — agents.defaults.subagents 型別
- `openclaw/src/routing/resolve-route.ts` — 多 agent 路由解析
- `openclaw/src/sessions/session-key-utils.ts` — Sub-agent session key 解析
- `openclaw/src/process/lanes.ts` — CommandLane.Subagent 並發控制
- `openclaw/src/gateway/server-reload-handlers.ts` — Hot reload 中更新 subagent lane
- `openclaw/docs/tools/subagents.md` — Sub-Agent 官方文件
- `openclaw/docs/concepts/multi-agent.md` — 多 Agent 路由與 bindings 說明

---

## 9. ACP Agents 系統

### 9.1 功能簡介

ACP（Agent Control Protocol）是 OpenClaw 中用於整合**外部 AI 程式碼助手**（如 Codex CLI、Claude Code、OpenCode、Gemini CLI 等）的協定框架。ACP 讓 OpenClaw Gateway 可以驅動這些外部 harness 作為「ACP session」，使用者透過聊天頻道即可操作真正的程式碼編輯工具。

**兩種 ACP 模式：**

| 模式 | 說明 |
|------|------|
| **Gateway-backed IDE 橋接** (`openclaw acp`) | OpenClaw 作為 ACP server（agent side），IDE（Zed 等）作為 client 連接。Gateway 透過 WebSocket 轉發請求。 |
| **In-Gateway ACP Runtime** | OpenClaw Gateway 內部驅動外部 harness（透過 ACPX plugin），session key 格式 `agent:<id>:acp:<suffix>`。使用者從聊天頻道觸發。 |

**ACP vs Sub-Agent 對比：**

| 維度 | ACP Session | Sub-Agent |
|------|------------|-----------|
| Runtime | 外部 ACP backend plugin（如 acpx） | 原生 OpenClaw sub-agent |
| Session Key | `agent:<id>:acp:...` | `agent:<id>:subagent:...` |
| 使用指令 | `/acp spawn\|cancel\|steer\|close\|status` | `/subagents ...` |
| 工具來源 | 外部 harness 自帶（file edit, shell 等） | OpenClaw 工具集 |
| 衍生方式 | `sessions_spawn` + `runtime: "acp"` | `sessions_spawn`（預設） |
| 沙盒限制 | 沙盒中的 requester **不能** spawn ACP session | 可以在沙盒中衍生 |

### 9.2 能強化 iClawAgent 的部分

- **真實程式碼編輯**：從 Telegram 即可觸發 Codex/Claude Code 進行程式碼修改
- **多 harness 整合**：不同任務使用不同的 AI 程式碼助手
- **持久性 session**：ACP session 可以 persistent 模式運行，保留上下文
- **MCP 擴充**：ACPX plugin 支援注入 MCP servers 到 ACP session

### 9.3 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| Telegram 觸發程式碼編輯 | 設定 ACP binding 將特定 thread/topic 路由到 ACP agent |
| 多 harness 切換 | 不同 agent 設定不同 `runtime.acp.agent`（codex, claude 等） |
| 自動化程式碼任務 | Cron/hook 觸發 ACP session 執行程式碼維護 |
| IDE 整合 | `openclaw acp` 讓 Zed/VS Code 透過 Gateway 使用 |

### 9.4 設定範例

**基礎 ACP 設定：**
```json5
{
  acp: {
    enabled: true,
    backend: "acpx",
    dispatch: { enabled: true },
    allowedAgents: ["main", "coder"],
    maxConcurrentSessions: 3,
    stream: {
      deliveryMode: "live",
      coalesceIdleMs: 300,
      maxChunkChars: 4000,
    },
    runtime: {
      ttlMinutes: 30,
    },
  },
  plugins: {
    entries: {
      acpx: {
        enabled: true,
        config: {
          command: "codex",
          permissionMode: "auto-edit",
          mcpServers: {
            "my-tools": {
              command: "node",
              args: ["path/to/mcp-server.js"],
            },
          },
        },
      },
    },
  },
}
```

**Per-Agent ACP Runtime 設定：**
```json5
{
  agents: {
    list: [
      {
        id: "coder",
        runtime: {
          type: "acp",
          acp: {
            agent: "codex",
            backend: "acpx",
            mode: "persistent",
            cwd: "/workspace/project",
          },
        },
      },
    ],
  },
}
```

### 9.5 可掛載到不同 Channel Bot？

**是的，透過 `bindings` 可以將 ACP agent 掛載到不同頻道和 bot。**

ACP 提供專用的 binding 類型 `type: "acp"`，可以：
- 將特定 Discord channel/thread 綁定到 ACP agent
- 將特定 Telegram peer/topic 綁定到 ACP agent
- 不同 account（不同 bot token）可以有不同的 ACP binding
- Thread-bound ACP session 可以讓 follow-up 訊息自動路由到同一個 ACP session

```json5
{
  bindings: [
    // Discord 特定 channel 使用 ACP
    {
      type: "acp",
      agentId: "coder",
      match: {
        channel: "discord",
        guildId: "guild-123",
        peer: { kind: "channel", id: "dev-channel-456" },
      },
      acp: {
        mode: "persistent",
        label: "Project Dev",
        cwd: "/workspace/my-project",
      },
    },
    // Telegram 特定 topic 使用 ACP
    {
      type: "acp",
      agentId: "coder",
      match: {
        channel: "telegram",
        peer: { kind: "group", id: "-100123456" },
      },
      acp: {
        mode: "oneshot",
        backend: "acpx",
      },
    },
    // 其他頻道走預設 agent
    {
      type: "route",
      agentId: "main",
      match: { channel: "telegram" },
    },
  ],
}
```

### 9.6 Hot Reload 支援

| 設定路徑 | Hot Reload 行為 |
|---------|----------------|
| `acp.*`（enabled, backend, dispatch, stream 等） | **需 Gateway 重啟**（`acp` 前綴未列入 reload rules，走預設 restart） |
| `plugins.entries.acpx.*` | **需 Gateway 重啟**（`plugins` → restart） |
| `agents.list[].runtime.acp.*` | **無動作**（`agents` → none，動態讀取新值） |
| `bindings`（含 ACP bindings） | **無動作**（`bindings` → none，動態讀取） |

**參考資料：**
- `openclaw/src/acp/server.ts` — ACP stdio 橋接（IDE 模式）
- `openclaw/src/acp/translator.ts` — ACP ↔ Gateway 轉譯器
- `openclaw/src/acp/runtime/types.ts` — AcpRuntime 契約（ensureSession, runTurn 等）
- `openclaw/src/acp/runtime/registry.ts` — ACP backend 註冊機制
- `openclaw/src/acp/policy.ts` — ACP 存取政策（enabled, allowedAgents）
- `openclaw/src/acp/control-plane/` — ACP session 生命週期管理
- `openclaw/src/config/types.acp.ts` — AcpConfig 型別定義
- `openclaw/src/config/types.agents.ts` — AgentRuntimeAcpConfig, AgentAcpBinding 型別
- `openclaw/extensions/acpx/` — ACPX plugin（Codex/Claude harness 驅動）
- `openclaw/src/auto-reply/reply/dispatch-acp.ts` — ACP turn dispatch
- `openclaw/docs/tools/acp-agents.md` — ACP Agents 官方文件
- `openclaw/docs/cli/acp.md` — ACP CLI 橋接文件

---

## 10. 安全性相關配置

### 10.1 功能簡介

OpenClaw 的安全模型基於**個人助理 / 單一操作者信任模型**，核心假設是 Gateway 由單一使用者操作。安全防護涵蓋以下層面：

```
頻道存取控制 (DM Policy / Group Policy)
  → 配對與白名單 (Pairing / Allowlist)
    → Session 隔離 (Session Scoping)
      → 工具權限 (Tool Profiles / Allow / Deny)
        → 執行審批 (Exec Approvals)
          → 沙盒隔離 (Docker Sandbox)
            → 外部內容安全 (External Content Safety)
              → 主機環境安全 (Host Env Sanitization)
```

### 10.2 安全配置總表

| 類別 | 設定路徑 | 功能 | 能強化 iClawAgent 的部分 | 能加入 iClawAgent 的應用方式 | Hot Reload |
|------|---------|------|------------------------|---------------------------|------------|
| **DM 存取** | `channels.<ch>.dmPolicy` | 控制 DM 存取策略 (pairing/allowlist/open/disabled) | 使用者身分驗證 | 預設 pairing，gatekeeper 層額外保護 | 是 (none) |
| **白名單** | `channels.<ch>.allowFrom` | 允許的發送者清單 | 存取控制 | portal 管理白名單 | 是 (none) |
| **群組政策** | `channels.<ch>.groupPolicy` | 群組存取控制 (open/disabled/allowlist) | 群組安全 | 設定預設 allowlist | 是 (none) |
| **配對機制** | 內建（pairing store） | 新使用者需輸入配對碼驗證 | 首次認證 | 自動化配對流程 | — |
| **Gateway 認證** | `gateway.auth.mode` | Gateway API 認證模式 (none/token/password/trusted-proxy) | API 安全 | 設定 token 模式保護 | **需重啟** |
| **Gateway Token** | `gateway.auth.token` | 認證 token | API 安全 | sidecar 管理 token | **需重啟** |
| **TLS** | `gateway.tls.*` | HTTPS 加密 | 傳輸安全 | 啟用 auto-generate 或憑證 | **需重啟** |
| **認證限速** | `gateway.auth.rateLimit` | 失敗嘗試鎖定 | 暴力破解防護 | 設定合理限速 | **需重啟** |
| **沙盒模式** | `agents.defaults.sandbox.mode` | Agent 沙盒隔離 (off/non-main/all) | 執行隔離 | 高風險操作啟用沙盒 | 是 (none) |
| **沙盒 Scope** | `agents.defaults.sandbox.scope` | 沙盒共用範圍 (session/agent/shared) | 資源管理 | per-session 最安全 | 是 (none) |
| **Docker 網路** | `agents.defaults.sandbox.docker.network` | 沙盒網路模式（預設 none） | 網路隔離 | 保持 none 除非需要 | 是 (none) |
| **工具 Profile** | `tools.profile` | 工具組合 (minimal/coding/messaging/full) | 功能限制 | 依場景選擇 profile | 是 (none) |
| **工具白名單** | `tools.allow` / `tools.deny` | 工具存取控制 | 精細權限 | 限制危險工具 | 是 (none) |
| **Exec 安全** | `tools.exec.security` | 執行策略 (deny/allowlist/full) | 指令執行安全 | 預設 allowlist | 是 (none) |
| **Exec 審問** | `tools.exec.ask` | 執行前詢問 (off/on-miss/always) | 使用者確認 | on-miss 平衡安全與體驗 | 是 (none) |
| **Exec Host** | `tools.exec.host` | 執行位置 (sandbox/gateway/node) | 隔離等級 | 優先 sandbox | 是 (none) |
| **審批轉發** | `approvals.exec.*` | 審批請求轉發到聊天頻道 | 遠端審批 | Telegram 接收審批請求 | 是 (none) |
| **FS 限制** | `tools.fs.workspaceOnly` | 檔案操作限制在 workspace | 檔案安全 | 啟用防止越權 | 是 (none) |
| **提權工具** | `tools.elevated.*` | Owner-only 進階指令 | 管理員功能 | 限制 allowFrom | 是 (none) |
| **Hook Token** | `hooks.token` | Webhook 認證 token | Webhook 安全 | 隨機強密碼 | 是 (hot) |
| **外部內容安全** | `hooks.gmail.allowUnsafeExternalContent` | Gmail 內容安全邊界 | 防注入攻擊 | 保持 false（預設） | 是 (hot) |
| **Session 隔離** | `session.dmScope` | Session 範圍 (main/per-peer/per-channel-peer 等) | 多用戶隔離 | per-channel-peer 最安全 | 是 (none) |
| **Secret 管理** | `secrets.providers` | 敏感資訊供應商 (env/file/exec) | 金鑰保護 | SecretRef + exec provider 整合 vault | 是 (none) |
| **日誌脫敏** | `logging.redactSensitive` | 日誌中遮蔽敏感資訊 | 資料保護 | 啟用防止 token 洩漏 | 是 (none) |
| **節點指令** | `gateway.nodes.allowCommands` / `denyCommands` | 節點可執行指令白名單 | 遠端節點安全 | 限制為必要指令 | **需重啟** |

### 10.3 危險設定旗標

OpenClaw 內建了危險設定偵測機制（`src/security/dangerous-config-flags.ts`），以下旗標一旦啟用會被安全審計標記：

| 旗標 | 風險說明 |
|------|---------|
| `gateway.controlUi.allowInsecureAuth=true` | 允許不安全的 UI 認證 |
| `gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback=true` | 允許 Host header 作為 Origin fallback（iClawAgent 因架構需要使用） |
| `gateway.controlUi.dangerouslyDisableDeviceAuth=true` | 停用裝置認證 |
| `hooks.gmail.allowUnsafeExternalContent=true` | 跳過 Gmail 內容安全包裝 |
| `hooks.mappings[N].allowUnsafeExternalContent=true` | 跳過特定 hook mapping 的安全包裝 |
| `tools.exec.applyPatch.workspaceOnly=false` | 允許 patch 操作超出 workspace |

### 10.4 主機環境安全

`src/infra/host-env-security-policy.json` 定義了環境變數過濾規則：
- **封鎖 key**：`NODE_OPTIONS`, `BASH_ENV` 等可能被利用的 loader 變數
- **封鎖前綴**：`LD_*`, `DYLD_*` 等動態連結器相關
- **覆蓋封鎖**：`HOME`, `EDITOR`, `GIT_CONFIG_*`, `NPM_CONFIG_*` 等不允許被 agent 覆蓋

### 10.5 安全審計

```bash
openclaw security audit          # 檢查安全設定
openclaw security audit --json   # JSON 格式輸出
openclaw security audit --fix    # 自動修復可修復的問題
```

### 10.6 能加入 iClawAgent 的應用方式

| 應用場景 | 實作方式 |
|---------|---------|
| 基礎安全基線 | 設定 `gateway.auth.mode: "token"`, DM pairing, workspace-only FS |
| CI/CD 安全檢查 | sidecar 定期執行 `openclaw security audit --json` |
| 多用戶隔離 | `session.dmScope: "per-channel-peer"`, sandbox mode |
| Secret 保護 | 使用 SecretRef + Fly secrets → env provider |
| 危險旗標監控 | backoffice 讀取安全審計結果 |

**參考資料：**
- `openclaw/SECURITY.md` — 安全模型說明
- `openclaw/src/security/dangerous-config-flags.ts` — 危險旗標偵測
- `openclaw/src/security/dm-policy-shared.ts` — DM 存取策略實作
- `openclaw/src/security/external-content.ts` — 外部內容安全包裝
- `openclaw/src/security/audit*.ts` — 安全審計實作
- `openclaw/src/infra/host-env-security-policy.json` — 主機環境安全策略
- `openclaw/src/config/types.approvals.ts` — 審批設定型別
- `openclaw/src/pairing/pairing-store.ts` — 配對機制實作
- `openclaw/docs/gateway/security/index.md` — 安全強化指南
- `openclaw/docs/security/THREAT-MODEL-ATLAS.md` — 威脅模型
- `openclaw/docs/cli/security.md` — 安全審計 CLI

---

## 11. 其他重要設定說明

### 11.1 Cron 定時任務

#### 功能簡介

Gateway 內建的排程器，可在指定時間觸發 agent 行動（提醒、摘要、維護任務等）。支援 cron 語法排程，執行結果可透過 announce 回傳到頻道或 webhook。

#### 設定範例

```json5
{
  cron: {
    enabled: true,
    maxConcurrentRuns: 2,
    retry: {
      maxAttempts: 3,
      backoffMs: [30000, 60000, 300000],
      retryOn: ["rate_limit", "network", "timeout"],
    },
    sessionRetention: "24h",
    failureAlert: {
      enabled: true,
      after: 2,
      mode: "announce",
    },
  },
}
```

透過 CLI 建立任務：
```bash
openclaw cron add "0 9 * * *" "每日新聞摘要" --model openai/gpt-5.2-mini
openclaw cron add "0 */2 * * *" "檢查郵件" --delivery announce --channel telegram
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 自動化排程（每日摘要、定期提醒） | portal 讓會員設定 cron 任務，orchestrator 透過 RPC 管理 | **是**（hot: restart-cron） |

---

### 11.2 Session 管理

#### 功能簡介

控制對話如何映射到 session key、何時重置、thread binding、以及 session store 維護。

#### 關鍵設定

```json5
{
  session: {
    dmScope: "per-channel-peer",
    threadBindings: {
      enabled: true,
      idleHours: 24,
      maxAgeHours: 0,
    },
    reset: {
      mode: "daily",
      atHour: 4,
      idleMinutes: 120,
    },
    maintenance: {
      mode: "enforce",
      pruneAfter: "30d",
      maxEntries: 1000,
      maxDiskBytes: "500mb",
    },
    typingMode: "streaming",
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 多用戶 session 隔離、自動重置 | portal 設定 session scope 和 reset 策略 | **是**（none，動態讀取） |

---

### 11.3 Memory 長期記憶

#### 功能簡介

兩種記憶體後端：
- **builtin**：SQLite/embedding 向量索引，支援 BM25 + 向量混合搜尋
- **qmd**：外部 QMD 工具，可透過 mcporter 長期運行

記憶體 plugin 透過 `plugins.slots.memory` 獨佔 slot 選擇。

#### 設定範例

```json5
{
  memory: {
    backend: "builtin",
    citations: "auto",
  },
  plugins: {
    slots: { memory: "memory-core" },
    entries: { "memory-core": { enabled: true } },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| AI 長期記憶、跨 session 知識保留 | 預設啟用 memory-core，volume 持久化 | **需重啟**（memory 未匹配規則） |

---

### 11.4 Heartbeat 心跳

#### 功能簡介

定期觸發主 session agent turn，讓 agent 執行 `HEARTBEAT.md` 檢查清單（收件匣、行事曆等）。若無重要內容，agent 回覆 `HEARTBEAT_OK` 以抑制通知。與 cron 的差異在於 heartbeat 是「感知型」（batched awareness），cron 是「精確時間型」。

#### 設定範例

```json5
{
  agents: {
    defaults: {
      heartbeat: {
        every: "2h",
        activeHours: "08:00-22:00",
        model: "openai/gpt-5.2-mini",
        target: "last",
        lightContext: true,
      },
    },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 定期感知（郵件、行事曆、待辦） | portal 讓會員設定心跳頻率和活躍時段 | **是**（hot: restart-heartbeat） |

---

### 11.5 Talk 語音

#### 功能簡介

TTS（文字轉語音）功能，支援多 provider（ElevenLabs 等），可設定語音、中斷行為、靜默超時。

#### 設定範例

```json5
{
  talk: {
    provider: "elevenlabs",
    providers: {
      elevenlabs: {
        voiceId: "voice-123",
        apiKey: "${ELEVENLABS_API_KEY}",
      },
    },
    interruptOnSpeech: true,
    silenceTimeoutMs: 3000,
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 語音回覆能力 | 會員設定語音 provider 和偏好 | **是**（none，動態讀取） |

---

### 11.6 Browser 瀏覽器控制

#### 功能簡介

CDP（Chrome DevTools Protocol）瀏覽器自動化，支援本地/遠端 Chrome、多 profile、SSRF 防護。

#### 設定範例

```json5
{
  browser: {
    enabled: true,
    headless: true,
    ssrfPolicy: {
      dangerouslyAllowPrivateNetwork: false,
      hostnameAllowlist: ["docs.example.com"],
    },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 網頁瀏覽、截圖、表單填寫 | Fly machine 安裝 Chromium + 設定 headless | **是**（hot: restart-browser-control） |

---

### 11.7 Discovery 服務發現

#### 功能簡介

透過 mDNS / DNS-SD 在區域網路廣播 Gateway 存在，讓 macOS/iOS app 和 node 自動發現。

#### 設定範例

```json5
{
  discovery: {
    mdns: { mode: "minimal" },
    wideArea: { enabled: false },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| LAN 裝置自動發現 | Fly 部署通常設 off/minimal | **需重啟** |

---

### 11.8 Broadcast 廣播

#### 功能簡介

兩種概念：
1. **路由廣播**（`broadcast`）：同一 inbound 訊息路由到多個 agent 處理（fan-out）
2. **訊息廣播**（`tools.message.broadcast`）：agent 工具可發送訊息到多個目標

```json5
{
  broadcast: {
    strategy: "parallel",
    "peer-id-123": ["agent-ops", "agent-research"],
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 多 agent 並行處理同一訊息 | 特定群組啟用多 agent 處理 | **需重啟**（broadcast 未匹配規則） |

---

### 11.9 Update 更新管理

#### 功能簡介

控制 OpenClaw 自動更新行為，包含更新頻道和自動套用策略。

```json5
{
  update: {
    channel: "stable",
    checkOnStart: true,
    auto: {
      enabled: false,
      stableDelayHours: 6,
      stableJitterHours: 12,
    },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 版本穩定性控管 | orchestrator 統一管理更新策略 | **需重啟** |

---

### 11.10 Exec 工具安全設定

#### 功能簡介

控制 agent 執行系統指令的策略、位置、審批流程。

```json5
{
  tools: {
    exec: {
      host: "sandbox",
      security: "allowlist",
      ask: "on-miss",
      timeoutSec: 120,
      safeBins: ["git", "node", "npm", "python3"],
      applyPatch: {
        enabled: true,
        workspaceOnly: true,
      },
    },
  },
}
```

| 能強化 iClawAgent 的部分 | 能加入的應用方式 | Hot Reload |
|------------------------|----------------|------------|
| 指令執行安全邊界 | 預設 allowlist + sandbox，高風險場景加 approval | **是**（none，動態讀取） |

**參考資料：**
- `openclaw/src/config/types.cron.ts` — Cron 設定型別
- `openclaw/src/config/types.base.ts` — SessionConfig 型別
- `openclaw/src/config/types.memory.ts` — Memory 設定型別
- `openclaw/src/config/types.agent-defaults.ts` — Heartbeat 設定
- `openclaw/src/config/types.gateway.ts` — Talk, Discovery, CanvasHost 設定
- `openclaw/src/config/types.browser.ts` — Browser 設定
- `openclaw/src/config/types.tools.ts` — Exec, FS, Elevated 等工具設定
- `openclaw/src/config/types.messages.ts` — Broadcast 設定
- `openclaw/docs/automation/cron-jobs.md` — Cron 官方文件
- `openclaw/docs/automation/cron-vs-heartbeat.md` — Cron vs Heartbeat 比較
- `openclaw/docs/gateway/heartbeat.md` — Heartbeat 文件
- `openclaw/docs/concepts/session.md` — Session 管理文件
- `openclaw/docs/gateway/sandboxing.md` — 沙盒指南
- `openclaw/docs/gateway/discovery.md` — 服務發現文件
