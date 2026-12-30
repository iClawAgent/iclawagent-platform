# OpenAB (Open Agent Broker) 深度研究：iClawAgent 整合與優化分析

**日期**：2026-04-13  
**狀態**：Draft  
**範圍**：深入分析 OpenAB 專案的架構與能力，對照 iClawAgent 系統的 iclaw-openclaw 現有建置，找出可優化、可借鑑或可整合的部分。  
**來源專案**：`github.com/openabdev/openab` (Rust, MIT License)

---

## 目錄

1. [OpenAB 專案概述](#1-openab-專案概述)
2. [OpenAB 核心功能深度解析](#2-openab-核心功能深度解析)
3. [iClawAgent iclaw-openclaw 現況回顧](#3-iclawagent-iclaw-openclaw-現況回顧)
4. [功能對照矩陣](#4-功能對照矩陣)
5. [可借鑑優化項目](#5-可借鑑優化項目)
6. [可整合進 iClawAgent 的能力](#6-可整合進-iclawagent-的能力)
7. [架構差異與整合限制](#7-架構差異與整合限制)
8. [優先順序建議](#8-優先順序建議)
9. [結論](#9-結論)

---

## 1. OpenAB 專案概述

### 1.1 定位

OpenAB (Open Agent Broker) 是一個 **Rust** 開源專案，核心功能是將 **Discord** 作為前端介面，橋接到支援 **ACP (Agent Client Protocol)** 的 Coding CLI（如 Kiro、Claude Code、Codex、Gemini CLI）。使用者在 Discord 頻道中 @mention 機器人，OpenAB 即透過 ACP JSON-RPC over stdio 與子行程溝通，串流回應並即時編輯 Discord 訊息。

### 1.2 技術棧

| 項目 | 技術選型 |
|------|---------|
| 語言 | Rust 2021 edition |
| 非同步運行時 | Tokio (full features) |
| Discord SDK | Serenity (rustls) |
| HTTP Client | reqwest (rustls, multipart, JSON) |
| 設定格式 | TOML + `${ENV_VAR}` 展開 |
| 影像處理 | `image` crate (JPEG/PNG/GIF/WebP) |
| 日誌 | tracing + tracing-subscriber (JSON) |
| 部署 | Docker + Kubernetes (plain manifests + Helm OCI chart) |
| Registry | `ghcr.io/openabdev/openab` (含 `-claude`, `-codex`, `-gemini` 變體) |

### 1.3 專案結構

```
openab/
├── src/
│   ├── main.rs           # 入口：Tokio runtime, 設定載入, Discord Client
│   ├── config.rs          # TOML 設定模型 (Discord/Agent/Pool/Reactions/STT)
│   ├── discord.rs         # Serenity EventHandler：訊息處理、Thread、串流編輯
│   ├── acp/
│   │   ├── mod.rs         # 公開介面
│   │   ├── connection.rs  # AcpConnection：子行程 spawn、JSON-RPC 通訊
│   │   ├── pool.rs        # SessionPool：per-thread 連線池、idle cleanup
│   │   └── protocol.rs    # JSON-RPC 資料結構、AcpEvent 分類
│   ├── format.rs          # Unicode-safe 訊息分割 (Discord 2000 字元限制)
│   ├── reactions.rs       # 表情符號狀態反饋控制器 (debounce + stall 偵測)
│   ├── stt.rs             # 語音轉文字 (OpenAI-compatible API)
│   └── error_display.rs   # 使用者友善錯誤格式化
├── charts/openab/         # Helm chart (OCI 發佈)
├── k8s/                   # 原生 K8s manifests
├── docs/                  # 操作文件 (per-agent 指南、STT、Helm)
├── Dockerfile             # Kiro 預設 (Debian slim)
├── Dockerfile.claude      # Node 22 + claude-agent-acp
├── Dockerfile.codex       # Codex 變體
├── Dockerfile.gemini      # Gemini 變體
└── config.toml.example    # 設定範例
```

---

## 2. OpenAB 核心功能深度解析

### 2.1 ACP (Agent Client Protocol) 橋接

OpenAB 的核心價值在於其 **ACP JSON-RPC over stdio** 橋接層：

- **子行程管理**：透過 `tokio::process::Command` spawn ACP CLI，stdin/stdout 交換 JSON-RPC 訊息
- **協議流程**：`initialize` → `session/new` → `session/prompt` → 串流 notifications → response
- **權限自動回應**：收到 `session/request_permission` 時，自動挑選最寬鬆的選項（`allow_always` > `allow_once` > 其他非 reject），實現無人值守操作
- **多模態 Prompt**：支援 `ContentBlock::Text` 和 `ContentBlock::Image`（base64 編碼），可組合文字+圖片送入 Agent

**AcpEvent 分類**（來自 `protocol.rs`）：

| sessionUpdate 類型 | AcpEvent | 用途 |
|-------------------|----------|------|
| `agent_message_chunk` | `Text(String)` | Agent 回應文字串流 |
| `agent_thought_chunk` | `Thinking` | Agent 思考中 |
| `tool_call` | `ToolStart { id, title }` | 工具開始執行 |
| `tool_call_update` (completed/failed) | `ToolDone { id, title, status }` | 工具執行完成 |
| `plan` | `Status` | 計畫更新 |

### 2.2 Session Pool 機制

- 每個 Discord **thread ID** 對應一個 `AcpConnection`（一個持久化的 CLI 子行程）
- 最大 session 數上限可配置（預設 10）
- 超過 TTL（預設 24 小時）的 idle session 自動清理
- 子行程透過 `kill_on_drop` 自動回收
- 支援 session 過期後自動重建，並在 Discord 顯示 "Session expired, starting fresh..." 提示

### 2.3 Discord 互動能力

- **Thread 工作流**：首次 @mention 自動建立 thread，後續在 thread 中無需再 @mention
- **串流編輯**：每 1.5 秒更新一次 Discord 訊息內容（live editing），超過 1900 字元自動截斷顯示 "…"
- **長訊息分割**：最終回應在行邊界按 2000 Unicode 字元分割為多條訊息
- **頻道/使用者白名單**：`allowed_channels` + `allowed_users` ACL；被拒使用者收到 🚫 反應
- **Sender Context 注入**：將使用者身份結構化為 JSON (`openab.sender.v1` schema)，包裝在 `<sender_context>` XML 標籤中傳給 Agent

### 2.4 表情符號反饋系統 (StatusReactionController)

精細的 emoji 狀態指示機制：

| 狀態 | 預設 Emoji | 觸發條件 |
|------|-----------|---------|
| Queued | 👀 | 訊息被接收 |
| Thinking | 🤔 | Agent 思考中 / Tool 完成後 |
| Tool (generic) | 🔥 | 一般工具呼叫 |
| Coding | 👨‍💻 | exec/read/write/edit/bash/shell |
| Web | ⚡ | web_search/web_fetch/browser |
| Done | 🆗 + 隨機表情 (😊😎🫡🤓😏✌️💪🦾) | 成功回應 |
| Error | 😱 | 出錯 |
| Stall (soft) | 🥱 | 10 秒無更新 |
| Stall (hard) | 😨 | 30 秒無更新 |

特點：
- **Debounce**：700ms 防抖，避免快速切換工具時 emoji 閃爍
- **Stall 偵測**：自動偵測 Agent 卡住並更換 emoji 提示用戶
- **完成保持**：Done/Error emoji 分別保持 1.5s/2.5s 後自動清除
- 所有時間參數均可透過 TOML 配置

### 2.5 語音轉文字 (Speech-to-Text)

- 偵測 Discord 語音訊息（`audio/*` MIME type）
- 透過 OpenAI-compatible `/audio/transcriptions` API 轉譯
- 預設使用 Groq (`whisper-large-v3-turbo`)，也支援 OpenAI、本地 Whisper server
- 限制 25MB 音訊上限
- 轉譯結果以 `[Voice message transcript]: <text>` 格式注入 prompt

### 2.6 圖片處理管線

- 下載 Discord 附件，偵測 MIME type（content-type 或副檔名）
- 大圖自動縮放至最長邊 1200px（與 OpenClaw 的 `DEFAULT_IMAGE_MAX_DIMENSION_PX` 一致）
- 重新壓縮為 JPEG quality 75（GIF 保持原始以保留動畫）
- Base64 編碼後作為 ACP image content block 傳送
- 10MB 原始大小上限

### 2.7 多 Agent 部署 (Helm)

- Helm chart 支援 `agents.<name>` 多 Agent 配置
- 每個 Agent 獨立 Deployment + ConfigMap + Secret + PVC
- 支援不同 Agent image（Kiro/Claude/Codex/Gemini）
- 單一 Helm release 可管理多個 Agent 實例

### 2.8 錯誤處理與使用者體驗

- 分類錯誤為 startup/connection 類和 coded (JSON-RPC/HTTP) 類
- 使用者看到的是人類可讀的錯誤訊息（如 "Service Busy"、"Connection Lost"）
- Partial response + error 場景下同時顯示部分回應和錯誤訊息
- 工具呼叫 title 自動清理：多行指令折疊為 ` ; ` 分隔，backtick 替換為單引號

---

## 3. iClawAgent iclaw-openclaw 現況回顧

### 3.1 架構

iclaw-openclaw 是 iClawAgent 系統的**每會員執行實例**，採用複合映像架構：

- **OpenClaw Gateway** (port 18789) — WebSocket RPC、Control UI、Webhook 接收
- **iClaw Sidecar** (port 8080) — Bun + Hono，提供 LLM proxy、admin API、IPv6→IPv4 relay
- 部署在 Fly.io (multi-process per Machine) 或 Zeabur (單容器雙行程)

### 3.2 訊息通道

| 通道 | 路徑 |
|------|------|
| Telegram (Fly) | Gatekeeper → Sidecar :8080/telegram-webhook → Gateway :8787 |
| Telegram (Zeabur) | Gatekeeper → Orchestrator → exec curl → localhost:8787 |
| LLM | OpenClaw → localhost:8080/v1 (Sidecar proxy) → upstream API |
| Config | Orchestrator → Sidecar /admin/config-patch → openclaw CLI → Gateway WS |

### 3.3 現有限制 (已知)

- Gateway 僅綁定 IPv4，6PN (IPv6) 直連不可靠
- Zeabur 單公開端口限制，Telegram webhook 需 exec workaround
- 複合映像比原生大 300MB+，啟動較慢
- 上游 OpenClaw 版本追蹤有延遲
- Depot builder 依賴（原生 Fly builder 可能導致 gateway hang）

---

## 4. 功能對照矩陣

| 功能領域 | OpenAB | iClawAgent iclaw-openclaw | 差異分析 |
|---------|--------|--------------------------|---------|
| **前端介面** | Discord | Telegram (+ Control UI) | 不同平台；OpenAB 的 thread 工作流可借鑑 |
| **Agent 後端** | ACP CLI (Kiro/Claude/Codex/Gemini) 子行程 | OpenClaw Gateway (內建 LLM 對話) | OpenAB 透過標準協議解耦；OpenClaw 是一體化 |
| **通訊協議** | ACP JSON-RPC over stdio | WebSocket RPC + HTTP REST | OpenAB 更輕量；OpenClaw 功能更豐富 |
| **LLM 路由** | 委託給 ACP CLI | Sidecar proxy (quota + key 管理) | iClaw 的 proxy 模式更適合多租戶 |
| **串流回應** | 1.5s 輪詢編輯 Discord 訊息 | Gateway 原生串流 | 兩者都有串流，但機制不同 |
| **工具呼叫可視化** | Emoji 分類 + inline tool lines | 無 (Telegram 限制較多) | **OpenAB 明顯優於現況** |
| **Session 管理** | Per-thread pool (TTL + idle cleanup) | Per-member Machine (persistent) | 粒度不同：thread vs member |
| **語音輸入** | STT (Groq/OpenAI/local Whisper) | 無 | **OpenAB 獨有功能** |
| **圖片輸入** | 下載→縮放→壓縮→base64→ACP | OpenClaw Gateway 原生支援 | 類似能力 |
| **權限控制** | Discord channel/user ACL | Gatekeeper webhook secret + rate limit | 層級不同 |
| **Multi-agent** | Helm per-agent deploy | Orchestrator per-member provision | 概念類似但粒度不同 |
| **部署** | K8s + Helm OCI chart | Fly.io + Zeabur | 不同基礎設施 |
| **健康檢查** | `pgrep openab` (Docker) | Gateway /health + Sidecar /health | iClaw 更完善 |
| **Stall 偵測** | Emoji soft/hard stall timer | 無 | **OpenAB 獨有功能** |
| **錯誤體驗** | 人類可讀錯誤分類 + partial response | 基本錯誤回傳 | OpenAB 更細緻 |

---

## 5. 可借鑑優化項目

### 5.1 [P1] 工具呼叫可視化 — Telegram 狀態回饋

**OpenAB 做法**：`StatusReactionController` 用 emoji 即時反映 Agent 狀態（queued → thinking → tool → done/error），搭配 tool-themed 分類（coding/web/generic）和 stall 偵測。

**iClawAgent 優化方向**：

- 在 Telegram 回應中加入類似的 **工具執行狀態行**，顯示 `🔧 Running: read_file(src/main.ts)` → `✅ read_file` 的進度
- Gatekeeper 或 Sidecar 可解析 Gateway 的串流更新，抽取 tool call 資訊並格式化
- Telegram 雖然不支援 reaction，但可透過 **編輯訊息** 實現類似效果（先發 "..." 再不斷更新）
- Stall 偵測機制可直接移植：超過 10s/30s 無更新時修改訊息提示

**參考實作**：

```rust
// OpenAB 的 tool 分類邏輯（可轉為 TypeScript）
const CODING_TOKENS = ["exec", "process", "read", "write", "edit", "bash", "shell"];
const WEB_TOKENS = ["web_search", "web_fetch", "browser"];
```

### 5.2 [P1] Stall 偵測與 Agent 卡住告警

**OpenAB 做法**：三層 timer 機制 — debounce (700ms)、soft stall (10s)、hard stall (30s)。

**iClawAgent 優化方向**：

- Orchestrator 的 health monitor 可加入 **session-level stall detection**
- 超過設定時間無串流更新時，主動通知使用者（Telegram 訊息或 Portal 通知）
- 嚴重 stall 時可觸發自動 restart 或 session 回收

### 5.3 [P2] 使用者友善錯誤訊息

**OpenAB 做法**：`error_display.rs` 將原始錯誤碼/訊息轉換為人類可讀格式。

**iClawAgent 優化方向**：

- Gatekeeper 或 Sidecar 層可加入類似的錯誤分類與格式化
- 分離 startup、connection、rate-limit、auth、server 五類錯誤
- 為 Telegram 使用者提供友善的錯誤訊息而非原始技術細節
- partial response + error 同時顯示（使用者至少能看到部分結果）

### 5.4 [P2] Sender Context 結構化注入

**OpenAB 做法**：在 prompt 前注入 `<sender_context>` XML 結構，包含 sender_id、display_name、channel 資訊。

**iClawAgent 優化方向**：

- OpenClaw 的 Telegram extension 可能已有部分使用者資訊傳遞
- 可強化為結構化格式，讓 LLM 更好地理解對話情境
- 對 multi-member 場景特別有用：Agent 可據此調整回應風格

### 5.5 [P3] 工具呼叫 Title 清理

**OpenAB 做法**：`sanitize_title()` 將多行指令折疊為 ` ; ` 分隔，替換 backtick 避免破壞 Discord markdown。

**iClawAgent 優化方向**：

- Telegram 的 markdown 也有類似問題
- 可在 Sidecar 或 Gatekeeper 層加入 Telegram MarkdownV2 escape 處理
- 長指令截斷顯示

---

## 6. 可整合進 iClawAgent 的能力

### 6.1 [P1] 語音轉文字 (STT) 功能

**OpenAB 能力**：完整的 STT 管線 — 偵測音訊附件 → 下載 → 透過 OpenAI-compatible API 轉譯 → 注入 prompt。

**iClawAgent 整合方案**：

- **整合位置**：Sidecar 新增 STT 服務，或 Gatekeeper 層（Telegram 語音訊息處理）
- **實作方式**：
  1. Gatekeeper 收到 Telegram 語音訊息時，下載 .ogg 檔案
  2. 呼叫 Groq/OpenAI Whisper API 轉譯
  3. 將轉譯結果作為文字訊息轉發給 Gateway
- **配置**：新增 `stt` 區塊到 member 配置中（provider、api_key、model）
- **成本考量**：Groq 有免費額度；OpenAI ~$0.006/分鐘；也可用本地 Whisper server
- **Quota 整合**：STT 調用可納入現有 quota 系統

**效益**：使用者可在 Telegram 直接發送語音訊息與 AI Agent 互動，大幅降低行動裝置使用門檻。

### 6.2 [P2] ACP 協議支援 — Discord 通道擴充

**OpenAB 能力**：完整的 ACP JSON-RPC 橋接，支援 Kiro、Claude Code、Codex、Gemini CLI。

**iClawAgent 整合方案**：

- **場景**：iClawAgent 目前僅透過 OpenClaw Gateway 的內建 LLM 對話能力。若未來需支援 ACP-compatible Agent（如 Kiro CLI），可借鑑 OpenAB 的 ACP 模組
- **整合位置**：作為 Sidecar 的新模式 — 除了現有的 LLM proxy 模式外，新增 ACP subprocess 模式
- **限制**：需在容器映像中預裝 ACP CLI（增加映像大小），與現有 OpenClaw Gateway 的定位有衝突

**評估**：**低優先級**。OpenClaw 本身已是功能完整的 Agent 平台；加入 ACP 子行程模式會增加架構複雜度，且與 OpenClaw 的設計哲學不符。僅在使用者明確需要特定 ACP Agent（如 Kiro 的 AWS 深度整合）時才考慮。

### 6.3 [P2] Discord 通道支援

**OpenAB 能力**：成熟的 Discord bot 實作（Serenity SDK、thread 工作流、串流編輯、reactions）。

**iClawAgent 整合方案**：

- **場景**：部分使用者團隊以 Discord 為主要溝通工具，希望透過 Discord 與 OpenClaw 互動
- **實作方式**：
  1. 新增 Discord adapter 到 Gatekeeper（類似現有 Telegram webhook 處理）
  2. 或作為獨立微服務，與 Gatekeeper 同級
  3. Thread 工作流天然適合 per-conversation session 管理
- **可重用**：OpenAB 的 `format.rs`（訊息分割）、`reactions.rs`（狀態反饋）、`error_display.rs`（錯誤格式化）可直接移植或作為參考

**評估**：**中優先級**。取決於使用者需求；實作量中等，但需維護額外的 Discord Bot Token 和 ACL 管理。

### 6.4 [P3] 圖片處理優化

**OpenAB 能力**：下載 → Lanczos3 縮放 → JPEG 壓縮 → base64 編碼，GIF passthrough。

**iClawAgent 現況**：OpenClaw Gateway 原生支援圖片，但 Telegram 圖片走 webhook 路徑可能未經優化。

**優化方向**：

- 驗證 Telegram 圖片附件是否有被適當縮放/壓縮
- 若經由 Gatekeeper 轉發，可在該層加入圖片前處理
- 確保 GIF 動圖保持原始（不要轉 JPEG）

### 6.5 [P3] Session Pool 管理借鑑

**OpenAB 能力**：Per-thread session pool，TTL-based idle cleanup，max session cap。

**iClawAgent 現況**：Per-member machine，lifecycle 由 Orchestrator 管理。

**借鑑方向**：

- 對 Fly.io 的 `auto_stop`/`auto_start` 可借鑑 OpenAB 的 TTL 思路
- 在 Sidecar 層加入 per-conversation session 計數，供 quota 系統參考
- idle 偵測邏輯可用於判斷是否該 stop machine

---

## 7. 架構差異與整合限制

### 7.1 根本差異

| 面向 | OpenAB | iClawAgent |
|------|--------|-----------|
| **核心定位** | Discord ↔ ACP CLI 橋接器 | 多租戶 OpenClaw 託管平台 |
| **Agent 後端** | 任意 ACP CLI (子行程) | OpenClaw Gateway (固定) |
| **租戶模型** | 單一部署，多 channel | 每會員獨立 Machine/Container |
| **狀態持久化** | 無 (in-memory + Discord thread) | Volume (/data) + DB |
| **LLM 帳號** | 使用者自備 (env → CLI) | 平台管理 (Sidecar proxy + quota) |
| **部署規模** | 單 pod per agent | 百級 Machines per Fly app |

### 7.2 整合限制

1. **語言壁壘**：OpenAB 是 Rust，iClawAgent 是 TypeScript (Bun/Node)。無法直接複用程式碼，但架構設計和算法邏輯可完全移植。

2. **Discord SDK 差異**：OpenAB 使用 Serenity (Rust)；若 iClawAgent 加入 Discord 通道，需使用 discord.js 或類似 Node SDK。

3. **ACP vs OpenClaw RPC**：OpenAB 的 ACP 協議與 OpenClaw 的 WebSocket RPC 是不同的 Agent 通訊協議。兩者不互通，但概念相似（prompt → streaming events → response）。

4. **Container vs subprocess**：OpenAB 在同一容器內 spawn 子行程；iClawAgent 的 OpenClaw 是獨立 process 由 bootstrap script 管理。整合 ACP 模式需要重新設計 process 管理。

### 7.3 不建議整合的部分

- **OpenAB 整體作為 iClaw 元件**：架構差異太大，維護成本高
- **Helm chart 直接複用**：iClawAgent 有自己的部署模型（Fly Machines + Zeabur）
- **ACP 替代 OpenClaw**：OpenClaw 的 skill、plugin、MCP 生態系統是 ACP CLI 無法替代的

---

## 8. 優先順序建議

### 8.1 短期 (Sprint 可執行)

| 優先級 | 項目 | 預估工時 | 影響範圍 |
|--------|------|---------|---------|
| **P1** | Telegram 工具呼叫狀態可視化 | 3-5 天 | Gatekeeper / Sidecar |
| **P1** | Stall 偵測與告警機制 | 2-3 天 | Orchestrator health monitor |
| **P1** | 語音轉文字 (STT) 支援 | 5-8 天 | Gatekeeper + Sidecar + 配置 |

### 8.2 中期 (下個 Milestone)

| 優先級 | 項目 | 預估工時 | 影響範圍 |
|--------|------|---------|---------|
| **P2** | 使用者友善錯誤訊息系統 | 3-5 天 | Gatekeeper + Sidecar |
| **P2** | Sender Context 結構化 | 2-3 天 | Gatekeeper webhook |
| **P2** | Discord 通道初步支援 | 8-12 天 | 新服務或 Gatekeeper 擴展 |

### 8.3 長期 (評估)

| 優先級 | 項目 | 條件 |
|--------|------|------|
| **P3** | ACP Agent 模式 | 使用者明確需要特定 ACP Agent |
| **P3** | 圖片處理管線優化 | 確認現有 Telegram 圖片品質有問題 |
| **P3** | Session 計數/idle 指標 | Quota 系統需要 per-conversation 粒度 |

---

## 9. 結論

### 9.1 OpenAB 專案價值評估

OpenAB 是一個 **設計精良的 Discord ↔ Agent 橋接器**，其核心價值在於：

1. **UX 設計出色**：emoji 狀態反饋、stall 偵測、人類可讀錯誤、partial response 處理等，展現了對使用者體驗的深入思考
2. **ACP 協議實作完整**：JSON-RPC over stdio 的完整實作可作為參考
3. **STT 功能實用**：語音輸入是行動端用戶的重要需求
4. **工程品質高**：完善的單元測試、清晰的模組分離、Helm chart 支援

### 9.2 對 iClawAgent 的啟示

OpenAB 不適合作為整體元件直接整合進 iClawAgent（架構差異太大），但其 **設計理念和具體實作細節** 有多處值得借鑑：

- **最高價值**：STT 語音轉文字、工具執行可視化、stall 偵測 — 這三項可直接提升 iClawAgent 的使用者體驗
- **中等價值**：錯誤訊息格式化、sender context、Discord 通道支援 — 增強平台能力
- **參考價值**：ACP 協議設計、session pool 管理、圖片處理管線 — 可作為未來設計的參考

### 9.3 決策建議

1. **不整合 OpenAB 為子模組**：維護兩套語言棧的成本遠超收益
2. **移植 UX 設計模式**：重點移植 StatusReaction、StallDetection、ErrorDisplay 的設計到 TypeScript
3. **實作 STT**：這是最直接、最有使用者價值的新功能，可在 Gatekeeper 層實現
4. **保持觀察**：OpenAB 的 ACP 生態發展值得持續關注，特別是 ACP 協議是否成為業界標準
