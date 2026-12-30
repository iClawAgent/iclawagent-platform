# OpenClaw 新功能與變更研究報告

> **版本範圍：** `openclaw 2026.3.22-beta.1` → `2026.3.23` (含 Unreleased)
> **Release Notes：** <https://github.com/openclaw/openclaw/releases>
> **研究日期：** 2026-03-25
> **原始碼版本：** `openclaw` package.json `v2026.3.24`

---

## 目錄

1. [版本總覽](#1-版本總覽)
2. [功能變更總表](#2-功能變更總表)
3. [Breaking Changes 總表](#3-breaking-changes-總表)
4. [關鍵修復總表](#4-關鍵修復總表)
5. [iClawAgent 優化分析](#5-iclawagent-優化分析)
6. [原始碼來源與技術說明](#6-原始碼來源與技術說明)
7. [附錄：版本發行細節](#7-附錄版本發行細節)

---

## 1. 版本總覽

| 版本 | 類型 | 發佈狀態 | 主要方向 |
|------|------|---------|---------|
| `2026.3.22-beta.1` | Pre-release | npm beta tag | ClawHub 技能市場、Plugin SDK 重構、Sandbox 可插拔後端、瀏覽器多 Profile、GPT-5.4 預設模型、大量安全強化 |
| `2026.3.22` | Stable | npm latest | 同 beta.1，含完整 Breaking Changes + 397 條修復 |
| `2026.3.23` | Stable | npm latest | ModelStudio/Qwen DashScope、UI 整合、CSP 強化、Plugin 修復 |
| Unreleased | — | 開發中 | Cron/heartbeat 行為修正 |

---

## 2. 功能變更總表

### 2.1 核心平台功能

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 1 | **ClawHub 原生技能系統** | 新增 `openclaw skills search\|install\|update`，Gateway 支援 ClawHub 技能安裝/更新 | 統一技能市場，簡化技能發現與安裝流程 | ✅ 是 | `orchestrator/provision.ts`、`portal-api/config-sync.ts` | 可在 Provisioning 階段預裝技能，Portal 會員端可自助管理技能，提升個人化體驗 |
| 2 | **Marketplace 支援** | Claude Marketplace registry 解析、`plugin@marketplace` 安裝、上架與更新支援 | 擴展插件生態系，支援多市場來源 | ✅ 是 | `orchestrator/provision.ts` | 可在實例佈建時支援 Marketplace 插件自動安裝，擴大可用插件範圍 |
| 3 | **Plugin 聊天指令** | 新增 `/plugins`、`/plugin` 指令用於列出/啟用/停用插件 | 使用者可在聊天中直接管理插件 | ✅ 是 | `sidecar/hooks.ts`、Telegram 互動流程 | 會員可透過 Telegram 直接管理其實例插件，減少進入 Portal 的需求 |
| 4 | **GitHub main 安裝** | `openclaw update --tag main` 支援從 GitHub main 分支安裝 | 快速獲取最新開發版本 | ⚠️ 有限 | `orchestrator/provision.ts` | 測試環境可追蹤最新功能，加速驗證週期 |
| 5 | **Bundle 發現/安裝** | 支援 Codex、Claude、Cursor Bundle 發現/安裝，映射 Bundle Skills 至 OpenClaw Skills | 一鍵整合第三方 AI 工具生態 | ✅ 是 | `orchestrator/provision.ts`、`portal-api` | 可為會員提供一鍵安裝 Bundle 套件，豐富 AI 工具鏈 |
| 6 | **/btw 側邊提問** | `/btw` 指令提供快速無工具回答，不改變會話上下文 | 使用者可快速提問而不中斷當前工作流 | ✅ 是 | Telegram 用戶體驗 | 會員可在 Telegram 中快速查詢而不影響進行中的代理任務 |
| 7 | **可插拔 Sandbox 後端** | OpenShell 後端（`mirror` / `remote` 模式）+ SSH Sandbox 後端 | 不再僅依賴 Docker，支援 SSH 遠端沙盒 | ✅ 是 | `orchestrator/provision.ts`、實例架構 | Fly.io 實例可選用 OpenShell/SSH 沙盒取代 Docker-in-Docker，降低資源開銷與複雜度 |
| 8 | **瀏覽器多 Profile** | `browser.profiles.<name>.userDataDir` 支援附加 Brave、Edge 等 Chromium 瀏覽器 | 跨瀏覽器自動化支援 | ⬚ 否 | — | iClawAgent 為伺服器端服務，無瀏覽器操作需求 |
| 9 | **Bundle MCP 工具** | 啟用的 Bundle MCP Server 在嵌入式 Pi 中暴露可執行工具 | MCP 工具直通 Agent 執行 | ✅ 是 | `sidecar`、Agent 功能 | 可擴展會員實例的 MCP 工具能力，增加 AI 代理可調用的外部服務 |
| 10 | **Agent 預設 Timeout 提升** | 共享預設 Agent Timeout 從 `600s` 提升至 `48h` | 長時間 ACP/Agent Session 不再意外中斷 | ✅ 是 | 所有實例 | 會員的長時間任務不再因超時中斷，穩定性大幅提升 |

### 2.2 模型與供應商

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 11 | **預設模型 GPT-5.4** | OpenAI 預設模型切換至 `openai/gpt-5.4`，Codex 保持 `openai-codex/gpt-5.4` | 享用最新 OpenAI 模型能力 | ✅ 是 | `shared/config.ts`、`orchestrator/provision.ts` | 新會員實例自動使用 GPT-5.4，提升 AI 回覆品質 |
| 12 | **GPT-5.4-mini / nano** | 前向相容支援 `gpt-5.4-mini` 和 `gpt-5.4-nano` | 更多模型選擇，適應不同成本/性能需求 | ✅ 是 | `sidecar/proxy.ts`、`shared/config.ts` | 可提供 mini/nano 選項，降低推論成本 |
| 13 | **Anthropic Vertex AI** | 新增 `anthropic-vertex` Provider，Claude 走 Google Vertex AI | 企業級 GCP 整合，免直連 Anthropic | ✅ 是 | `sidecar/proxy.ts`、`shared/config.ts` | 可新增 Vertex AI 作為 LLM Provider 選項 |
| 14 | **Chutes Provider** | 內建 Chutes 供應商，支援 OAuth/API-key 認證及動態模型發現 | 更多模型供應商選擇 | ⚠️ 有限 | `shared/config.ts` | 可作為備用供應商選項 |
| 15 | **MiniMax M2.7** | MiniMax 預設升級至 M2.7，支援 `-highspeed` Fast Mode | 模型能力升級 + 快速模式 | ⚠️ 有限 | `shared/config.ts` | 可提供 MiniMax 選項 |
| 16 | **ModelStudio/Qwen DashScope** | 新增標準 DashScope 端點（中國 + 全球），重新命名為 `Qwen (Alibaba Cloud Model Studio)` | 中國市場支援，Pay-as-you-go 計費 | ✅ 是 | `sidecar/proxy.ts`、`shared/config.ts` | 可提供 Qwen 模型支援 |
| 17 | **Provider 插件化** | OpenRouter、GitHub Copilot、OpenAI Codex Provider 移至 Bundled Plugin | 供應商邏輯模組化，動態載入 | ✅ 是 | `orchestrator/provision.ts` | 可在佈建時動態選擇啟用的供應商插件，減少不必要載入 |
| 18 | **Per-Agent Thinking Defaults** | 每個 Agent 可設定 thinking/reasoning/fast 預設值 | 精細控制 Agent 推理行為 | ✅ 是 | `portal-api/config-sync.ts` | 會員可針對不同用途調整 Agent 推理模式，優化成本/品質平衡 |
| 19 | **xAI/Z.AI 模型更新** | Grok Catalog 同步、Z.AI GLM-5/4.5/4.6 系列更新 | 保持與上游模型生態同步 | ⚠️ 有限 | `shared/config.ts` | 擴展可選模型範圍 |

### 2.3 網頁搜尋工具

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 20 | **Exa 搜尋插件** | 內建 Exa 搜尋，支援日期篩選、搜尋模式選擇、內容擷取 | 高品質語義搜尋能力 | ✅ 是 | Agent 功能 | 會員 Agent 具備進階網頁搜尋，提升資訊擷取品質 |
| 21 | **Tavily 搜尋插件** | 內建 `tavily_search` 和 `tavily_extract` 工具 | 專業搜尋 + 內容擷取 | ✅ 是 | Agent 功能 | 同上 |
| 22 | **Firecrawl 搜尋插件** | `firecrawl_search` 和 `firecrawl_scrape` 工具，搭配 `web_fetch` 整合 | 深度網頁抓取能力 | ✅ 是 | Agent 功能 | 會員 Agent 可深度抓取網頁內容用於分析任務 |

### 2.4 Telegram / 頻道功能

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 23 | **Telegram autoTopicLabel** | DM 論壇 Topic 首次訊息自動以 LLM 生成標題重新命名 | 對話自動分類，提升可讀性 | ✅ 是 | Telegram 用戶體驗、`gatekeeper` | 會員 Telegram 對話自動獲得有意義的主題名稱，提升管理效率 |
| 24 | **Telegram 自訂 API 端點** | 每帳號支援自訂 Bot API endpoint（`apiRoot`） | 支援代理或自建 Telegram API | ✅ 是 | `gatekeeper/webhook.ts`、`orchestrator` | 支援中國等受限區域的 Telegram 代理部署 |
| 25 | **Telegram 靜默錯誤回覆** | `silentErrorReplies` 選項讓錯誤回覆靜默傳送 | 減少用戶干擾 | ✅ 是 | Telegram 用戶體驗 | 錯誤訊息不會打擾會員，提升使用體驗 |
| 26 | **Telegram Topic 編輯** | 新增 `topic-edit` 動作用於論壇 Topic 重命名和圖示更新 | Agent 可管理 Forum Topic | ✅ 是 | Agent 功能 | Agent 可自動整理 Telegram 對話結構 |
| 27 | **Feishu 互動卡片** | 結構化審批卡片、快捷動作啟動器、ACP 支援、Reasoning Stream | 飛書深度整合 | ⬚ 否 | — | iClawAgent 目前為 Telegram-first，飛書功能暫不適用 |
| 28 | **Matrix 機器人互通** | `allowBots` 政策允許 Matrix Bot 帳號互相對話 | 多 Bot 協作場景 | ⬚ 否 | — | iClawAgent 目前不支援 Matrix |
| 29 | **Compaction 通知** | 自動壓縮開始/結束時通知用戶 | 使用者知曉上下文壓縮正在進行 | ✅ 是 | Telegram 用戶體驗 | 會員了解何時發生壓縮，減少困惑 |

### 2.5 插件與擴展 API

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 30 | **Context Engine Plugin API** | `delegateCompactionToRuntime`、Model-aware `assemble()`、Transcript 維護重寫 | 第三方 Context Engine 可自訂壓縮和上下文組裝邏輯 | ✅ 是 | Agent 功能 | 可開發自訂 Context Engine 插件，針對 iClawAgent 場景優化上下文管理 |
| 31 | **Memory Plugin 系統提示** | 記憶插件可註冊自訂 System Prompt Section | 記憶內容更精準地注入模型 | ✅ 是 | Agent 功能 | 會員的長期記憶更有效地融入對話上下文 |
| 32 | **Plugin SDK Testing** | 公開 `openclaw/plugin-sdk/testing` 測試輔助工具 | 簡化插件開發測試 | ⚠️ 有限 | 開發流程 | 若開發自訂插件可加速測試 |
| 33 | **Plugin Binding 回調** | `onConversationBindingResolved(...)` 即時回調 | 插件可在綁定完成後立即反應 | ⚠️ 有限 | Agent 功能 | 特定場景下可提升互動響應性 |
| 34 | **Gateway 健康監控** | 可配置 stale-event 閾值、重啟限制、per-channel/per-account 覆寫 | 更精細的健康監控 | ✅ 是 | `orchestrator/health.ts` | 可依據會員實例特性調整健康檢查策略，減少不必要的重啟 |

### 2.6 UI / 控制面板

| # | 功能名稱 | 描述 | 帶來的好處 | 能否優化 iClawAgent | 優化的功能/模組 | 優化帶來的好處 |
|---|---------|------|-----------|-------------------|----------------|--------------|
| 35 | **Control UI 展開至 Canvas** | 助理聊天氣泡上新增展開至 Canvas 按鈕 | 長內容更好的閱讀體驗 | ⬚ 否 | — | 此為 Control UI 功能，iClawAgent 用戶主要透過 Telegram 互動 |
| 36 | **UI 圓角滑桿** | Appearance 設定可調整圓角弧度 | 個人化外觀 | ⬚ 否 | — | 同上 |
| 37 | **CSP SHA-256 Hash** | 對內嵌 `<script>` 計算 SHA-256 並納入 CSP 指令 | 安全性提升，防止 XSS | ⬚ 否 | — | 若未來提供 Web 控制面板可參考 |
| 38 | **Knot 主題改進** | 黑紅配色、WCAG 2.1 AA 對比度、配置圖示 | 無障礙與美觀 | ⬚ 否 | — | 同上 |

---

## 3. Breaking Changes 總表

| # | 變更名稱 | 描述 | 影響範圍 | 對 iClawAgent 的影響 | 需要的調整 |
|---|---------|------|---------|---------------------|-----------|
| B1 | **Plugin SDK 重構** | `openclaw/extension-api` 移除，改用 `openclaw/plugin-sdk/*` 子路徑 | 所有插件 | 🔴 高 — 若有自訂插件引用舊 API 需遷移 | 檢查 `orchestrator` config.patch 中的插件相關配置 |
| B2 | **ClawHub 優先** | `openclaw plugins install` 優先查 ClawHub，再 fallback npm | 插件安裝 | 🟡 中 — 插件安裝行為變更 | 更新 Provisioning 中的插件安裝指令 |
| B3 | **Chrome MCP Legacy 移除** | 移除 Chrome Extension relay、`driver: "extension"`、`browser.relayBindHost` | 瀏覽器功能 | 🟢 低 — iClawAgent 無瀏覽器操作 | 無需調整 |
| B4 | **Image Generation 標準化** | 移除 `nano-banana-pro`，統一使用 `image_generate` 工具 | 圖片生成 | 🟡 中 — 若會員使用圖片生成功能 | 更新預設 config 中的 `imageGenerationModel` |
| B5 | **Message Tool Discovery** | 要求 `describeMessageTool(...)` 取代舊適配器方法 | 頻道插件 | 🟢 低 — 使用內建 Telegram 插件 | 無需調整 |
| B6 | **Matrix 插件重寫** | 新 Matrix 插件使用 `matrix-js-sdk` | Matrix 頻道 | 🟢 低 — 不使用 Matrix | 無需調整 |
| B7 | **Legacy Env 移除** | `CLAWDBOT_*` / `MOLTBOT_*` 環境變數名稱移除 | 環境配置 | 🔴 高 — 檢查所有環境變數 | 確認 `orchestrator/provision.ts` 和 `fly.toml` 中使用 `OPENCLAW_*` 前綴 |
| B8 | **Legacy State Dir 移除** | `.moltbot` 狀態目錄和 `moltbot.json` 自動偵測移除 | 狀態管理 | 🟢 低 — 新部署已使用 `.openclaw` | 確認實例 volume 路徑正確 |
| B9 | **Exec Env Sandbox** | 封鎖 JVM/glibc/.NET 注入（`MAVEN_OPTS`、`GLIBC_TUNABLES` 等） | Exec 安全性 | ✅ 正面 — 安全性提升 | 無需調整，自動生效 |
| B10 | **Discord Carbon Reconcile** | Discord Slash Commands 預設使用 Carbon reconcile | Discord | 🟢 低 — 不使用 Discord | 無需調整 |
| B11 | **Voice-call Webhook 強化** | 預認證 body 限制降至 64KB/5s，限制並發 | Voice-call | 🟢 低 — 暫無語音通話功能 | 無需調整 |

---

## 4. 關鍵修復總表

### 4.1 啟動效能優化（高影響）

| # | 修復項目 | 描述 | 對 iClawAgent 的影響 |
|---|---------|------|---------------------|
| F1 | **Gateway 啟動預熱** | 啟動時預熱 Primary Model，重試一次暫態 Provider 遺漏 | ✅ 冷啟動時第一條訊息不再失敗（`Unknown model` 錯誤消除） |
| F2 | **Bundled Plugin 快速載入** | 從編譯後的 `dist/extensions` 載入，不再每次啟動重新編譯 TypeScript | ✅ WhatsApp 級別冷啟動從數十秒降至秒級 |
| F3 | **Lazy-load Channel Plugin** | Gateway 啟動僅載入已配置的 Channel Plugin | ✅ 減少 Telegram 實例啟動的無關載入（Discord 等） |
| F4 | **CLI 啟動 Lazy-load** | 啟動路徑延遲載入非必要模組 | ✅ RSS 記憶體佔用降低，受限主機啟動更快 |
| F5 | **Inbound Lazy-load** | 純文字訊息跳過 Media/Link 理解載入 | ✅ 普通文字回覆延遲降低 |
| F6 | **Model Catalog 快取** | 按 Config/Auth 狀態快取 `models.json` 就緒狀態 | ✅ 嵌入式 Runner 不再每次重新載入模型目錄 |

### 4.2 Codex OAuth / 認證修復

| # | 修復項目 | 描述 | 對 iClawAgent 的影響 |
|---|---------|------|---------------------|
| F7 | **Codex OAuth Proxy 修復** | Token 刷新前初始化 HTTP/HTTPS Proxy Dispatcher | ✅ Proxy 環境下 Codex OAuth Token 過期後可正常刷新 |
| F8 | **MiniMax OAuth Proxy 修復** | OAuth Preflight/Token Exchange 前初始化 Proxy | ✅ Proxy 環境下 MiniMax 登入流程恢復正常 |
| F9 | **Auth 回寫競態修復** | 阻止 Gateway 即時寫入覆蓋新儲存的認證資訊 | ✅ 令牌不再回退至過期值 |
| F10 | **VPS Remote Auth** | Codex 登入同時啟動遠端手動輸入競爭路徑 | ✅ VPS/無瀏覽器環境的 Codex 登入不再掛起 |

### 4.3 Telegram 相關修復

| # | 修復項目 | 描述 | 對 iClawAgent 的影響 |
|---|---------|------|---------------------|
| F11 | **Auto-reply Debounce** | 保持同聊天入站去抖順序，不遺漏後續訊息 | ✅ Telegram 訊息處理更可靠 |
| F12 | **IPv4 Sticky Fallback** | 跨 Polling 重啟保持 IPv4 Fallback 狀態 | ✅ IPv6 不穩定環境不再重複觸發超時 |
| F13 | **DM Topic Session Keys** | 命名帳號 DM Topic 路由統一 Session Key | ✅ `/status` 和線程恢復不再產生幽靈 Session |
| F14 | **Setup 預設 requireMention** | 新設定預設 `groups["*"].requireMention=true` | ✅ 新 Bot 在群組中預設需 @mention，減少噪音 |
| F15 | **Shutdown 清理** | 關機時中止卡住的 Telegram Polling，清理 per-cycle 監聽器 | ✅ SIGTERM 不再留下 Zombie Gateway 進程 |

### 4.4 Compaction 改進

| # | 修復項目 | 描述 | 對 iClawAgent 的影響 |
|---|---------|------|---------------------|
| F16 | **Compaction 後修復** | `session.compact()` 後重新執行 Transcript Repair | ✅ Anthropic 請求不再因孤立 `tool_result` 崩潰 |
| F17 | **Overflow Recovery** | 壓縮後仍超閾值時觸發溢出恢復 | ✅ 長工具迴圈不再硬性失敗 |
| F18 | **Compaction 超時處理** | 壓縮執行中延長 Run Deadline，超時時中止 SDK 壓縮 | ✅ 大型 Session 壓縮不再凍結 |
| F19 | **Memory Flush 去重** | Transcript-hash 去重跨 Retry 保持啟用 | ✅ `MEMORY.md` 不再出現重複條目 |

### 4.5 安全性強化

| # | 修復項目 | 描述 | 對 iClawAgent 的影響 |
|---|---------|------|---------------------|
| F20 | **Windows SMB 防護** | 封鎖遠端 `file://` URL 和 UNC 路徑 | ⬚ 不適用 — 實例為 Linux |
| F21 | **Exec Env Sandbox** | 封鎖 JVM/glibc/.NET 環境注入 | ✅ 實例 exec 環境更安全 |
| F22 | **SSRF Proxy Pinning** | 強化 explicit-proxy SSRF Pinning | ✅ 代理環境下更安全的出站請求 |
| F23 | **Device Pairing 強化** | 公開失敗保持通用，內部記錄拒絕原因 | ✅ 配對流程安全性提升 |
| F24 | **Exec Approval Unicode** | 在審批提示中轉義空白韓文填充碼位 | ✅ 防止視覺偽裝攻擊 |
| F25 | **Gateway Auth 強化** | Canvas 路由需認證，Agent Session Reset 需 Admin 範圍 | ✅ 匿名存取和非管理員重置被封鎖 |

---

## 5. iClawAgent 優化分析

### 5.1 優先級 P0：立即行動項目

| 優化項目 | 涉及 iClawAgent 模組 | 具體行動 | 預期效益 |
|---------|---------------------|---------|---------|
| **更新預設模型至 GPT-5.4** | `shared/config.ts` OPENCLAW_DEFAULTS、`orchestrator/provision.ts` config.patch | 將 `OPENCLAW_DEFAULTS.defaultModel` 更新為 `gpt-5.4`，同步更新 `buildModelPatchPayload` 預設值 | 新會員立即享受最新 GPT-5.4 模型，提升回覆品質 |
| **確認 Legacy Env 清理** | `orchestrator/provision.ts`、各 `fly.toml`、`.env.example` | 搜尋並確認所有環境變數使用 `OPENCLAW_*` 前綴，無殘留 `CLAWDBOT_*`/`MOLTBOT_*` | 避免升級後實例啟動失敗 |
| **Codex OAuth Proxy 適配** | `sidecar/codex-oauth.ts` | 確認 Token Refresh 路徑在 Fly 6PN 環境下正確初始化 Proxy Dispatcher | Codex OAuth 在生產環境穩定運作 |
| **Gateway 啟動優化驗證** | `orchestrator/health.ts`、冷啟動監控 | 驗證 v2026.3.22+ 實例冷啟動時間，調整 Gatekeeper `wakeAndRetry` 超時參數 | 冷啟動體驗提升，首條訊息回覆更快 |

### 5.2 優先級 P1：近期優化項目

| 優化項目 | 涉及 iClawAgent 模組 | 具體行動 | 預期效益 |
|---------|---------------------|---------|---------|
| **GPT-5.4-mini/nano 模型支援** | `shared/config.ts`、`portal-api/config-sync.ts` | 在設定中新增 mini/nano 模型選項 | 降低推論成本 |
| **Qwen/DashScope 供應商支援** | `shared/config.ts` LLM_PROVIDER_BASE_URLS、`sidecar/proxy.ts`、`portal-api` 會員設定 | 新增 Qwen Provider 至 `LLM_PROVIDER_BASE_URLS`，Portal 會員端增加 Qwen 選項 | 提供更多模型選擇 |
| **Anthropic Vertex AI 整合** | `shared/config.ts`、`sidecar/proxy.ts`、`orchestrator/provision.ts` | 新增 `anthropic-vertex` Provider 配置路徑，Sidecar Proxy 支援 Vertex AI 端點 | 支援 GCP 原生 Claude 存取 |
| **Telegram autoTopicLabel** | Gatekeeper/OpenClaw 配置 | 在 Provisioning config.patch 中啟用 `autoTopicLabel`，預設為會員開啟 | Telegram 對話自動命名，提升使用體驗 |
| **ClawHub 技能管理** | `portal-api`、Portal Web | Portal 會員端新增技能瀏覽/安裝介面，對接 ClawHub API | 會員可自助安裝技能，提升個人化能力 |
| **Per-Agent Thinking Config** | `portal-api/config-sync.ts`、Portal Web 設定頁 | 會員設定中暴露 thinking/reasoning/fast 模式選擇 | 會員可依任務調整推理模式，優化成本/品質 |

### 5.3 優先級 P2：遠期規劃

| 優化項目 | 涉及 iClawAgent 模組 | 具體行動 | 預期效益 |
|---------|---------------------|---------|---------|
| **OpenShell Sandbox 整合** | `orchestrator/provision.ts`、實例架構 | 評估以 OpenShell SSH Backend 取代現有 exec 沙盒方案 | 降低實例資源需求，支援更多並發 |
| **Web Search Plugin 組合** | Agent 功能 | 整合 Exa/Tavily/Firecrawl 搜尋工具 | 提供進階搜尋能力 |
| **Context Engine 自訂** | Agent 功能 | 開發 iClawAgent 專屬 Context Engine 插件，優化 Telegram 多輪對話壓縮 | 長對話品質提升，Token 使用更高效 |
| **Gateway 健康監控自訂** | `orchestrator/health.ts` | 利用 per-channel/per-account healthMonitor 覆寫，針對 Telegram 調優 | 減少不必要的實例重啟，提升穩定性 |
| **Bundle 套件支援** | `orchestrator/provision.ts`、Portal Web | 支援會員安裝 Codex/Claude Bundle 套件 | 擴展 AI 工具鏈 |

---

## 6. 原始碼來源與技術說明

### 6.1 ClawHub 技能系統

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/infra/clawhub.ts` | ClawHub HTTP 客戶端：技能搜尋/詳情/列表/下載 API |
| `openclaw/src/agents/skills-clawhub.ts` | 工作區安裝/更新：lockfile、來源追蹤、`installSkillFromClawHub` |
| `openclaw/src/cli/skills-cli.ts` | CLI 入口：`openclaw skills search\|install\|update` |
| `openclaw/src/gateway/server-methods/skills.ts` | Gateway RPC：技能安裝/更新的伺服端方法 |
| `openclaw/src/plugins/clawhub.ts` | ClawHub 插件解析（區分 skills vs plugins） |

**技術說明：**
- ClawHub API Base URL 預設為 `https://clawhub.ai`，支援自訂覆寫
- 技能包使用 Archive 格式下載並解壓，透過 `installPackageDir` 安裝至本地
- 版本相容性檢查 `pluginApiRange`、`builtWithOpenClawVersion`、`minGatewayVersion` 確保安裝安全
- Gateway 側支援透過 RPC 觸發技能安裝，為 Control UI 和遠端管理提供介面

### 6.2 Plugin SDK 重構

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/package.json` `exports` 區段 | 定義 `./plugin-sdk/*` 子路徑匯出 |
| `openclaw/src/plugin-sdk/index.ts` | Root SDK surface（刻意精簡） |
| `openclaw/src/plugin-sdk/core.ts` | Core 工具（KeyedAsyncQueue 等） |
| `openclaw/src/plugin-sdk/sandbox.ts` | Sandbox 類型 + 輔助函式 |
| `openclaw/src/plugin-sdk/testing.ts` | 插件測試輔助工具 |
| `openclaw/src/plugin-sdk/provider-setup.ts` | Provider 設定輔助 |

**技術說明：**
- 舊 `openclaw/extension-api` 入口完全移除，無相容性墊片（shim）
- 新架構使用窄子路徑（narrow subpaths）取代單一巨大匯出，例如：
  - `openclaw/plugin-sdk/core` — 核心基建
  - `openclaw/plugin-sdk/sandbox` — 沙盒操作
  - `openclaw/plugin-sdk/provider-setup` — Provider 設定
  - `openclaw/plugin-sdk/testing` — 測試工具
- Bundled Plugin 必須使用注入的 Runtime（如 `api.runtime.agent.runEmbeddedPiAgent`）進行宿主操作
- Runtime barrel 匯出已路由至公開的 `openclaw/plugin-sdk/*` 子路徑，封鎖跨套件的相對路徑逃逸

### 6.3 Gateway 啟動優化

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/gateway/server-startup.ts` | `prewarmConfiguredPrimaryModel` — 啟動預熱 |
| `openclaw/src/gateway/server-browser.ts` | 瀏覽器模組延遲載入 |
| `openclaw/src/gateway/server-plugins.ts` | 窄範圍插件載入（僅已配置的） |
| `openclaw/src/gateway/server.impl.ts` | 啟動編排主邏輯 |
| `openclaw/src/cli/run-main.ts` | CLI 啟動 lazy-load 路徑 |

**技術說明：**

**模型預熱（prewarmConfiguredPrimaryModel）：**
- 在 Channel 啟動前解析配置的 Primary Model
- 呼叫 `ensureOpenClawModelsJson` 確保 `models.json` 存在
- 呼叫 `resolveModelAsync` 並啟用 `retryTransientProviderRuntimeMiss` 重試機制
- 確保第一條 Telegram 訊息不會遇到 `Unknown model` 錯誤

**延遲載入策略：**
- 瀏覽器控制服務器使用動態 `import()` — 不使用時零成本
- Channel Plugin 僅載入已配置的（不再載入所有已安裝的）
- CLI Auth Choice 使用靜態路徑，僅未知選項才觸發完整 Provider 載入
- Inbound 訊息處理對純文字跳過 Media/Link 理解模組載入
- `models.json` 就緒狀態按 Config + Auth 檔案狀態快取

### 6.4 Codex OAuth 流程

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/plugins/provider-openai-codex-oauth.ts` | `loginOpenAICodexOAuth` — TLS 預檢、VPS 感知流程 |
| `openclaw/src/plugins/provider-openai-codex-oauth-tls.ts` | TLS 預檢輔助函式 |
| `openclaw/src/plugins/provider-oauth-flow.ts` | VPS 感知 OAuth Handler 建立 |
| `openclaw/src/infra/net/undici-global-dispatcher.js` | 全域 Undici Env Proxy Dispatcher |

**技術變更：**
- Token 刷新前現在會呼叫 `ensureGlobalUndiciEnvProxyDispatcher` 初始化 Proxy
- VPS/Remote 環境啟動遠端手動輸入競爭路徑（不再依賴 localhost callback）
- TLS 預檢偵測 CA Bundle 問題，提供修復指引

**iClawAgent 影響：** Sidecar 的 `codex-oauth.ts` 使用相同的 auth-profiles 格式（`openai-codex:default`），Token 刷新依賴上游同一套 OAuth 端點。

### 6.5 可插拔 Sandbox / OpenShell

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/agents/sandbox/backend.ts` | Sandbox Backend Registry：`registerSandboxBackend`、`getSandboxBackendFactory` |
| `openclaw/src/agents/sandbox/config.ts` | Sandbox 配置解析 |
| `openclaw/src/agents/sandbox/constants.ts` | 預設映像名稱 |
| `openclaw/extensions/openshell/src/backend.ts` | OpenShell Sandbox Backend Factory（SSH、mirror vs remote） |
| `openclaw/extensions/openshell/src/cli.ts` | OpenShell CLI（`sandbox ssh-config`） |
| `openclaw/extensions/openshell/src/fs-bridge.ts` | 本地 mirror FS bridge |

**技術說明：**
- Sandbox Backend 使用工廠模式註冊，支援 Docker、SSH、OpenShell 三種後端
- OpenShell 支援 `mirror`（本地同步）和 `remote`（純遠端）兩種工作區模式
- SSH Backend 支援 Secret-backed key、Certificate、`known_hosts` 輸入
- `sandbox list/recreate/prune` 命令現在是 Backend-aware 的

### 6.6 Context Engine 插件 API

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/context-engine/types.ts` | `AssembleResult`、`ContextEngine` 介面定義 |
| `openclaw/src/context-engine/registry.ts` | `registerContextEngine` — 引擎註冊與管理 |
| `openclaw/src/context-engine/delegate.ts` | `delegateCompactionToRuntime` — 委派壓縮至內建路徑 |
| `openclaw/src/plugin-sdk/index.ts` | 公開 SDK 重匯出 |
| `openclaw/src/agents/pi-embedded-runner/run/attempt.context-engine-helpers.ts` | `assembleAttemptContextEngine` — Run Loop 整合 |

**技術變更：**
- `assemble()` 現在接收 `modelId` 參數，允許插件依模型調整上下文格式
- `delegateCompactionToRuntime()` 提供給不擁有壓縮演算法的第三方引擎使用
- Transcript Maintenance Rewrites 支援引擎主動重寫歷史記錄
- Owner-aware Registration 防止插件偽造特權所有權或覆蓋核心引擎

### 6.7 ACP (Agent Conversation Protocol)

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/acp/server.ts` | `serveAcpGateway` — MCP-style stdio bridge |
| `openclaw/src/acp/translator.ts` | `AcpGatewayAgent` — ACP ↔ Gateway Client 翻譯層 |
| `openclaw/src/acp/control-plane/manager.ts` | Session/控制平面編排 |
| `openclaw/src/acp/client.ts` | ACP 客戶端 |
| `openclaw/extensions/acpx/` | ACP 擴展插件 |

**技術說明：**
- ACP 使用 `@agentclientprotocol/sdk` 建立 `AgentSideConnection`
- Translator 層將 ACP 請求/回應映射至 Gateway RPC
- ACPX 插件本地安裝路徑修復（`dist/extensions/acpx`），不再逃逸至父目錄
- 內部動作需 `admin` 範圍，Leaf Session 不能向不受控的子級發送訊息

### 6.8 /btw 側邊提問

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/src/auto-reply/reply/commands-btw.ts` | `/btw` 指令處理器 |
| `openclaw/src/auto-reply/reply/btw-command.ts` | `/btw` 文字解析、`isBtwRequestText` |
| `openclaw/src/auto-reply/commands-registry.data.ts` | 指令註冊（`btw`） |
| `openclaw/src/agents/btw.ts` | `runBtwSideQuestion` — 臨時側邊模型呼叫 |
| `openclaw/src/gateway/server-methods/chat.ts` | Chat 傳遞：`kind: "btw"` 側邊結果 |

**技術說明：**
- `/btw` 發出一個短暫的 Side Model Call，使用當前 Transcript Snapshot 作為上下文
- 回覆標記為 `kind: "btw"`，TUI 中可關閉（dismissible），外部頻道明確標記為 BTW 回覆
- 不改變 Session 未來上下文，不使用工具呼叫

### 6.9 Telegram 增強功能

**原始碼位置：**

| 檔案 | 用途 |
|------|------|
| `openclaw/extensions/telegram/src/bot-message-dispatch.ts` | autoTopicLabel 實作（DM Topic 首條訊息自動重命名） |
| `openclaw/src/config/types.telegram.ts` | `autoTopicLabel` 類型定義 |
| `openclaw/src/config/zod-schema.providers-core.ts` | `autoTopicLabel` Zod Schema |
| `openclaw/extensions/telegram/src/` | Telegram 頻道擴展主要原始碼 |

**autoTopicLabel 技術流程：**
1. 偵測到 DM Topic 的首次 Session 訊息
2. 擷取使用者訊息前 500 字元
3. 查詢 Direct Config → Account Config 的 `autoTopicLabel` 設定
4. 若啟用，呼叫 LLM 生成 Topic 標題
5. 使用 `editForumTopic` API 重命名 Topic
6. 全程 Fire-and-forget，不阻塞訊息處理

---

## 7. 附錄：版本發行細節

### 7.1 v2026.3.22-beta.1

- **類型：** Pre-release (npm beta tag)
- **標籤：** `v2026.3.22-beta.1`
- **Commit：** `d8d545b`
- **說明：** 無新 macOS App Build，macOS 資源保持在穩定版 `2026.3.22`，`appcast.xml` 未變更
- **Release Notes：** <https://github.com/openclaw/openclaw/releases/tag/v2026.3.22-beta.1>

### 7.2 v2026.3.22 (Stable)

- **涵蓋內容：** 同 beta.1 + 完整穩定版修復
- **Breaking Changes：** 17 項
- **New Features/Changes：** 75+ 項
- **Fixes：** 300+ 項
- **Contributors：** 90+ 位
- **Release Notes：** <https://github.com/openclaw/openclaw/releases/tag/v2026.3.22>

### 7.3 v2026.3.23 (Stable)

- **Changes：**
  - ModelStudio/Qwen DashScope 端點（中國 + 全球）
  - UI 整合：Button Primitives、Knot 主題、Config 圖示、WCAG 2.1 AA
  - CSP SHA-256 Hash for Inline Scripts
- **Fixes：**
  - Bundled Plugin Runtime Sidecars 修復（WhatsApp、Matrix 等）
  - CLI Channel Auth 自動選擇 + 強化
  - Auth/OpenAI Token 回寫競態修復
  - Control UI Operator Scope 修復
  - ClawHub 版本相容性檢查修復（`>=2026.3.22`）
  - Plugin Uninstall 支援 `clawhub:` Spec
  - Browser Chrome MCP 等待 Tab 可用
  - 多項 Agent、Mistral、Config、CLI 修復
- **Release Notes：** <https://github.com/openclaw/openclaw/releases/tag/v2026.3.23>

### 7.4 Unreleased (目前在 CHANGELOG.md 中)

- Agents/cron：壓制 cron 觸發的嵌入式 Run 的預設 heartbeat system prompt

---

> **文件維護：** 此研究文件基於 OpenClaw `v2026.3.22-beta.1` 至 `v2026.3.23` 的 Release Notes 和原始碼分析。隨著後續版本發佈，建議定期更新本文件。
