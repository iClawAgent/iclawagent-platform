# Hermes Agent 整合至 iClawAgent 系統可行性分析

**日期**：2026-04-13  
**狀態**：Draft  
**範圍**：深度分析 Nous Research 的 Hermes Agent，評估是否適合作為 `iclaw-hermes` 整合進 iClawAgent 系統（與現有 `iclaw-openclaw` 並行），或從中提取功能強化現有架構。

---

## 目錄

1. [Hermes Agent 概覽](#1-hermes-agent-概覽)
2. [技術架構深度分析](#2-技術架構深度分析)
3. [Hermes vs OpenClaw 功能比較](#3-hermes-vs-openclaw-功能比較)
4. [整合方案評估](#4-整合方案評估)
5. [方案 A：完整並行 iclaw-hermes](#5-方案-a完整並行-iclaw-hermes)
6. [方案 B：功能提取到現有架構](#6-方案-b功能提取到現有架構)
7. [方案 C：不建議整合的論點](#7-方案-c不建議整合的論點)
8. [整合效益分析](#8-整合效益分析)
9. [整合缺點與風險](#9-整合缺點與風險)
10. [對 iClawAgent 現有架構的影響](#10-對-iclawagent-現有架構的影響)
11. [結論與建議](#11-結論與建議)

---

## 1. Hermes Agent 概覽

### 1.1 項目基本資訊

| 項目 | 說明 |
|------|------|
| 名稱 | Hermes Agent |
| 開發者 | [Nous Research](https://nousresearch.com/)（Hermes、Nomos、Psyche 模型的開發團隊） |
| GitHub | [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) |
| Stars | ~70,000+ |
| 授權 | MIT |
| 語言 | Python 3.11 |
| Docker 映像 | `nousresearch/hermes-agent:latest`（~2.4 GB 壓縮） |
| Zeabur 模板 | [K9XL7P](https://zeabur.com/templates/K9XL7P)（2026-04-03 發布，382 次部署） |
| 官方文件 | [hermes-agent.nousresearch.com](https://hermes-agent.nousresearch.com/docs/) |

### 1.2 核心定位

Hermes Agent 定位為「會自我進化的 AI Agent」——它不僅是聊天機器人，而是具備**學習迴圈**機制的自主代理。其核心口號是「The agent that grows with you」。

與 OpenClaw 的定位差異：
- **OpenClaw**：強大的個人 AI 工作台與訊息中樞，適合快速處理各類一次性任務
- **Hermes Agent**：具備自我進化能力的數位分身，適合需要重複執行任務、希望 AI 持續優化表現的進階使用者

### 1.3 核心特色

1. **自我學習迴圈（Learning Loop）**：完成任務後自動提取成功的推理模式為可重用 Skill，後續自動調用並優化
2. **四層記憶體系統**：Prompt Memory（MEMORY.md + USER.md）→ Session Search（SQLite FTS5）→ Skills（程序性記憶）→ Honcho（用戶畫像建模）
3. **47 個內建工具**：terminal、browser、web search、code execution、delegate subagent 等
4. **15+ 通訊平台**：Telegram、Discord、Slack、WhatsApp、Signal、Matrix、Mattermost、Email、SMS、DingTalk、飛書、WeCom、微信、BlueBubbles、Home Assistant
5. **6 種 Terminal 後端**：Local、Docker、SSH、Daytona、Modal、Singularity
6. **OpenAI 相容 API**：暴露 `/v1/chat/completions` 端點，可連接 NextChat、Open WebUI 等前端
7. **MCP 支援**：可連接 MCP Server 擴展工具能力
8. **Skills Hub 生態系**：支援 agentskills.io、ClawHub、LobeHub、skills.sh 等多個 Skills 市集
9. **語音模式**：CLI 麥克風輸入、Telegram/Discord 語音回覆、Discord 語音頻道對話
10. **排程自動化**：內建 Cron 排程器

---

## 2. 技術架構深度分析

### 2.1 技術棧

| 層面 | Hermes Agent | iclaw-openclaw |
|------|-------------|----------------|
| 核心語言 | **Python 3.11** | **Node.js 22** (OpenClaw) + **Bun/TypeScript** (Sidecar) |
| 套件管理 | uv + pip | pnpm + npm |
| 狀態儲存 | **SQLite + FTS5** | **JSON 檔案**（`/data/openclaw.json`）|
| API 格式 | OpenAI Chat Completions API | WebSocket Gateway + REST |
| 配置格式 | `config.yaml` + `.env` | `config.json5` + 環境變數 |
| 訊息閘道 | 內建 Gateway（單一 process） | OpenClaw Gateway + Sidecar |
| LLM 路由 | 直接呼叫 Provider API | Sidecar Proxy（credential isolation）|
| 記憶系統 | MEMORY.md + USER.md + SQLite FTS5 | OpenClaw workspace MEMORY.md |
| 瀏覽器自動化 | Playwright（內建，需 2GB+ RAM） | 外掛 Browser 模板 |
| Web 搜尋 | 內建（Exa / Firecrawl / DuckDuckGo fallback） | 依 OpenClaw 工具鏈 |

### 2.2 Hermes Agent 架構圖

```
┌──────────────────────────────────────────────────────────────┐
│                     Entry Points                              │
│  CLI (cli.py)    Gateway (run.py)    ACP    API Server       │
└──────┬──────────────┬──────────────────┬─────────────────────┘
       │              │                  │
       ▼              ▼                  ▼
┌──────────────────────────────────────────────────────────────┐
│                   AIAgent (run_agent.py)                       │
│  ┌──────────┐  ┌──────────────┐  ┌────────────┐              │
│  │ Prompt    │  │ Provider     │  │ Tool       │              │
│  │ Builder   │  │ Resolution   │  │ Dispatch   │              │
│  │           │  │ (18+ 供應商) │  │ (47 tools) │              │
│  └─────┬────┘  └──────┬───────┘  └─────┬──────┘              │
│        │              │                │                      │
│  ┌─────┴────┐  ┌──────┴───────┐  ┌─────┴──────┐              │
│  │Compress  │  │ 3 API Modes  │  │ Registry   │              │
│  │& Cache   │  │ chat_compl.  │  │ + Toolsets  │              │
│  │          │  │ codex_resp.  │  │            │              │
│  │          │  │ anthropic    │  │            │              │
│  └──────────┘  └──────────────┘  └────────────┘              │
└──────────────────────────────────────────────────────────────┘
       │                                    │
       ▼                                    ▼
┌──────────────┐              ┌──────────────────────┐
│ SQLite + FTS5│              │ Tool Backends         │
│ Session DB   │              │ Terminal (6 backends) │
│              │              │ Browser (Playwright)  │
│              │              │ MCP (dynamic)         │
└──────────────┘              └──────────────────────┘
```

### 2.3 Hermes 核心代碼規模

| 模組 | 行數 | 說明 |
|------|------|------|
| `run_agent.py` | ~9,200 行 | 核心對話迴圈 |
| `cli.py` | ~8,500 行 | 互動式終端 UI |
| `gateway/run.py` | ~7,500 行 | 訊息平台閘道 |
| `hermes_cli/main.py` | ~5,500 行 | CLI 子命令 |
| `hermes_cli/setup.py` | ~3,100 行 | 設定精靈 |
| `tools/mcp_tool.py` | ~2,200 行 | MCP 客戶端 |
| 測試 | ~3,000+ 個 | pytest 測試套件 |

### 2.4 部署模式

Hermes 在 Zeabur 上的部署模式：
- **單一容器**，以 Gateway 模式運行
- 啟動 HTTP API Server（OpenAI 相容）
- 不在本地跑 LLM——透過 HTTP 呼叫外部 Provider
- RAM 最低 1 GB，建議 2-4 GB
- 首次部署因映像大（~2.4 GB）需數分鐘

### 2.5 Hermes 通訊平台接入方式

Hermes 有自己的 Gateway 進程，內建所有平台 Adapter：

```
Telegram ──→ ┌───────────────────────┐
Discord  ──→ │  Hermes Gateway       │ ──→ AIAgent ──→ LLM Provider
Slack    ──→ │  (gateway/run.py)     │
WhatsApp ──→ │  15+ Platform Adapters│
Signal   ──→ └───────────────────────┘
```

每個平台有獨立的 Adapter（`gateway/platforms/`目錄），Gateway 處理：
- 訊息路由到 per-chat Session
- 用戶授權（allowlist + DM pairing）
- Slash command 分發
- Cron 排程 tick
- 語音訊息

---

## 3. Hermes vs OpenClaw 功能比較

### 3.1 功能矩陣

| 功能 | Hermes Agent | OpenClaw | 勝出 |
|------|-------------|----------|------|
| **自我學習 Skill 生成** | ✅ 自動從任務經驗提取 | ❌ 無 | Hermes |
| **四層記憶系統** | ✅ MEMORY.md + USER.md + FTS5 + Honcho | △ MEMORY.md（單層） | Hermes |
| **Context Compression** | ✅ 自動摘要壓縮 + Prompt Caching | △ 基礎 | Hermes |
| **Session Search** | ✅ SQLite FTS5 跨會話搜尋 | ❌ 無 | Hermes |
| **Skills Hub 生態** | ✅ agentskills.io + ClawHub + LobeHub + skills.sh | ✅ ClawHub | Hermes |
| **通訊平台數量** | 15+（含 Matrix、飛書、WeCom、微信、SMS、Email、Home Assistant） | 8+（Telegram、Discord、Slack、WhatsApp、LINE、Signal、Google Chat） | Hermes |
| **LINE 支援** | ❌ | ✅ 原生支援 | OpenClaw |
| **Google Chat 支援** | ❌ | ✅ | OpenClaw |
| **Control UI** | ❌ 無原生 UI（需外接 NextChat/Open WebUI） | ✅ 內建 Web Control UI | OpenClaw |
| **WebSocket Gateway** | ❌ HTTP API 模式 | ✅ 原生 WebSocket | OpenClaw |
| **macOS/iOS/Android 原生 App** | ❌ | ✅ | OpenClaw |
| **Plugin 系統** | ✅ 3 種發現源 | ✅ 原生 plugin SDK | 持平 |
| **MCP 支援** | ✅ | ✅ | 持平 |
| **語音模式** | ✅ CLI + 多平台 TTS | ✅ Talk 模式 | 持平 |
| **排程自動化** | ✅ First-class cron | ✅ Heartbeat/Cron | 持平 |
| **Terminal 後端** | ✅ 6 種（Local/Docker/SSH/Daytona/Modal/Singularity） | ❌ 本地 | Hermes |
| **程式碼執行沙箱** | ✅ execute_code（多種後端） | △ ACPX Runtime | Hermes |
| **Subagent 委派** | ✅ delegate_tool | ✅ Bindings/Sub-agents | 持平 |
| **RL 訓練整合** | ✅ Atropos + 軌跡匯出 | ❌ | Hermes |
| **ACP IDE 整合** | ✅ VS Code/Zed/JetBrains | ❌ | Hermes |
| **映像大小** | ~2.4 GB（壓縮） | ~1.5 GB（基底 + Sidecar） | OpenClaw |
| **最低資源需求** | 1 GB RAM | 2 GB RAM | Hermes |
| **成熟度/穩定性** | 中（v0.8.0，快速迭代中） | 高（穩定每週發版） | OpenClaw |

### 3.2 記憶系統差異（關鍵差異化）

**Hermes 四層記憶體系**：

| 層次 | 機制 | 容量 | 說明 |
|------|------|------|------|
| L0: Prompt Memory | `MEMORY.md`（2,200 chars）+ `USER.md`（1,375 chars）| ~1,300 tokens | Session 開始時注入 system prompt |
| L1: Session Search | SQLite FTS5 全文檢索 | 無限制 | 跨會話搜尋，Gemini Flash 摘要 |
| L2: Skills | Markdown SKILL.md | 漸進式載入 | 程序性記憶，自動建立/改進 |
| L3: User Modeling | Honcho（可選） | 外部服務 | 辯證式用戶畫像建模 |

**OpenClaw 記憶系統**：

| 機制 | 說明 |
|------|------|
| `MEMORY.md` | 工作區記憶，手動管理 |
| workspace 檔案 | 記憶與工作空間合一 |
| Config 持久化 | JSON 配置檔 |

Hermes 在記憶系統上有顯著的架構優勢——特別是自動 Skill 生成和跨會話搜尋。

### 3.3 安全模型差異

| 面向 | Hermes | OpenClaw |
|------|--------|----------|
| 危險指令偵測 | ✅ 內建（`approval.py`）| ✅ Exec approval |
| 用戶授權 | Allowlist + DM Pairing | Gateway Token + Device Auth |
| Container 隔離 | 多後端（Docker/SSH/Modal）| 單一容器 |
| API Key 管理 | 直接存放在 `.env` | Sidecar credential isolation |
| Memory 安全掃描 | ✅ 注入/竊取偵測 | ❌ |

---

## 4. 整合方案評估

### 4.1 三種方案概覽

| 方案 | 說明 | 複雜度 | 收益 |
|------|------|--------|------|
| A: 完整並行 `iclaw-hermes` | 與 `iclaw-openclaw` 並行的第二個 AI Agent 產品線 | 極高 | 高 |
| B: 功能提取 | 從 Hermes 汲取設計靈感，強化 iClawAgent 現有功能 | 中 | 中 |
| C: 不整合 | 維持現有架構，專注 OpenClaw 生態優化 | 低 | — |

---

## 5. 方案 A：完整並行 iclaw-hermes

### 5.1 架構藍圖

```
                    ┌──────────┐
                    │ Portal   │  會員選擇 Agent 引擎類型
                    │ Web      │  ┌─ openclaw
                    └────┬─────┘  └─ hermes
                         │
                    ┌────┴─────┐
                    │ Portal   │  instances 表新增 engine_type 欄位
                    │ API      │
                    └────┬─────┘
                         │
                    ┌────┴──────┐
                    │Orchestrat.│  依 engine_type 選擇 Provisioner 模板
                    └────┬──────┘
                    ┌────┴──────────────┐
          ┌─────────┴───┐    ┌─────────┴───────┐
          │iclaw-openclaw│    │iclaw-hermes      │
          │(Node.js)     │    │(Python)          │
          │Gateway:18789 │    │API Server:8080   │
          │Sidecar:8080  │    │Hermes-Sidecar:?  │
          │Volume:/data  │    │Volume:/data      │
          └──────────────┘    └──────────────────┘
```

### 5.2 需要新增/修改的系統元件

#### 5.2.1 資料庫 Schema

```sql
-- instances 表新增欄位
ALTER TABLE instances ADD COLUMN engine_type TEXT NOT NULL DEFAULT 'openclaw';
-- 可選值: 'openclaw' | 'hermes'

-- member_configs 可能需新增 hermes 特有配置
ALTER TABLE member_configs ADD COLUMN hermes_config JSONB;
```

#### 5.2.2 Docker 映像建置

需建立 `Dockerfile.hermes-sidecar`（類似 `Dockerfile.openclaw-sidecar`）：

```dockerfile
FROM nousresearch/hermes-agent:latest
# 安裝 Bun + Sidecar（如需 LLM Proxy / Quota）
# 挑戰：Hermes 基底是 Python，Sidecar 需要 Bun runtime
```

**關鍵問題**：Hermes Agent 已有自己的 LLM Provider 路由邏輯，直接呼叫外部 API。iClawAgent Sidecar 的 LLM Proxy 角色（credential isolation + quota）需要特殊適配。

#### 5.2.3 Sidecar 相容性

| Sidecar 功能 | OpenClaw 適配方式 | Hermes 適配難度 |
|-------------|------------------|----------------|
| LLM Proxy（`/v1/*`） | OpenClaw `OPENCLAW_LLM_BASE_URL=localhost:8080/v1` | **高** — Hermes 有自己的 `runtime_provider.py`，需要讓它走 Sidecar proxy |
| Config Patch（`/admin/config-patch`） | CLI `openclaw config set` | **高** — Hermes 用 `config.yaml`，需要不同的 patch 邏輯 |
| Webhook 轉發 | Gatekeeper → Sidecar → OpenClaw `:8787` | **不適用** — Hermes 有自己的 Gateway 處理 Telegram |
| Health Check | `GET /health` | **低** — Hermes 有 `/health` 端點 |
| Quota Sync | Sidecar quota middleware | **中** — 需攔截 Hermes 的 LLM 呼叫 |
| Key Rotation | `/admin/rotate-key` | **中** — 需修改 Hermes `.env` 並重啟/reload |

#### 5.2.4 Gatekeeper 適配

**核心衝突**：iClawAgent 的 Gatekeeper 是唯一的 Telegram 公開入口，所有 webhook 經 Gatekeeper 路由到會員實例。但 Hermes 有自己的 Gateway 進程直接與 Telegram Bot API 溝通（polling 或 webhook）。

兩種解法：

**解法 1：保持 Gatekeeper 統一入口**（推薦但複雜）
```
Telegram → Gatekeeper → iclaw-hermes Sidecar → Hermes Gateway webhook 端點
```
- 需要 Hermes 支援 webhook 模式接收（目前已支援 `gateway/platforms/telegram.py`）
- 但 Hermes 的 Telegram adapter 預設使用 long polling，需確認 webhook 模式的穩定性
- 需要禁用 Hermes 自己的 Telegram Bot Token 管理，由 iClawAgent 統一管控

**解法 2：Hermes 自管 Telegram**
```
Telegram → Hermes Gateway (long polling) 直連
```
- 每個 Hermes 實例直接持有 Bot Token
- Gatekeeper 不管 Hermes 實例的 Telegram 流量
- 繞過 iClawAgent 的 quota/rate-limit/deep-link 機制
- ⚠️ **破壞 iClawAgent 架構不變量**：「Telegram 公開入口必須在 Gatekeeper」

#### 5.2.5 Orchestrator 擴展

```typescript
// provision.ts 需要新增
interface ProvisionParams {
  engineType: 'openclaw' | 'hermes';
  // ...existing fields
}

// 依 engineType 選擇不同的：
// - Docker image
// - Process 配置（OpenClaw 雙 process vs Hermes 單 process + sidecar）
// - Port mapping
// - Health check 端點
// - Config patch 邏輯
// - Bootstrap 指令
```

#### 5.2.6 packages/shared 擴展

```typescript
// config.ts 需要新增
export const HERMES_DEFAULTS = {
  apiPort: 8080,
  stateDir: "/data",
  guestCpuKind: "shared" as const,
  guestCpus: 1,
  guestMemoryMb: 1024, // Hermes 最低 1GB
  volumeSizeGb: 1,
  volumeMountPath: "/data",
  flyAppName: "iclaw-hermes",
  defaultRegion: "iad",
} as const;

// types.ts 需要新增
export type EngineType = 'openclaw' | 'hermes';
```

### 5.3 方案 A 工時估算

| 工作項目 | 預估天數 | 風險 |
|---------|---------|------|
| DB schema + migration | 1-2 天 | 低 |
| Dockerfile.hermes-sidecar 建置 | 3-5 天 | 高（Python + Bun 混合環境） |
| Hermes Sidecar 適配（LLM Proxy + Config） | 5-7 天 | 極高 |
| Orchestrator engine_type 路由 | 3-4 天 | 中 |
| Gatekeeper Hermes 適配 | 3-5 天 | 高 |
| Portal API / Portal Web UI | 3-4 天 | 低 |
| Backoffice 監控適配 | 2-3 天 | 低 |
| 整合測試 + E2E | 5-7 天 | 高 |
| **合計** | **25-37 天** | **極高** |

---

## 6. 方案 B：功能提取到現有架構

不整合 Hermes 作為獨立引擎，而是將其優秀的設計理念融入 iClawAgent 現有系統。

### 6.1 可提取的功能

#### 6.1.1 自動 Skill 生成機制

**概念**：當 AI Agent 完成複雜任務（5+ tool calls），自動將成功路徑提取為可重用 Skill。

**在 iClawAgent 的實現方式**：
- 利用 OpenClaw 原生的 Skills/Workspace 機制
- 透過 Sidecar 或 OpenClaw Plugin 觸發 Skill 自動生成
- 不需要引入 Hermes 代碼

**工時**：5-8 天

#### 6.1.2 跨會話記憶搜尋

**概念**：SQLite FTS5 全文檢索過去的對話，LLM 摘要後回傳。

**在 iClawAgent 的實現方式**：
- 在 Sidecar 中加入 SQLite session logger
- 攔截 OpenClaw 對話流，建立 FTS5 索引
- 提供 `/admin/session-search` 端點

**工時**：4-6 天

#### 6.1.3 用戶畫像建模（USER.md）

**概念**：自動學習用戶偏好、溝通風格、工作習慣。

**在 iClawAgent 的實現方式**：
- 在 OpenClaw workspace 中自動維護 USER.md
- 透過 OpenClaw 原生 Memory 工具管理
- 配合 Sidecar 的 config-patch 注入初始配置

**工時**：2-3 天

#### 6.1.4 Skills Hub 整合

**概念**：連接外部 Skills 市集（agentskills.io、skills.sh）安裝/更新 Skills。

**在 iClawAgent 的實現方式**：
- 利用 OpenClaw 已有的 ClawHub 整合
- 在 Portal Web 新增 Skills 市集瀏覽/安裝 UI
- Sidecar 提供 Skills 同步端點

**工時**：5-7 天

### 6.2 方案 B 工時估算

| 工作項目 | 預估天數 | 風險 |
|---------|---------|------|
| 自動 Skill 生成 | 5-8 天 | 中 |
| 跨會話記憶搜尋 | 4-6 天 | 低 |
| USER.md 自動學習 | 2-3 天 | 低 |
| Skills Hub 整合 | 5-7 天 | 中 |
| **合計** | **16-24 天** | **中** |

---

## 7. 方案 C：不建議整合的論點

### 7.1 技術棧根本衝突

Hermes Agent 是 **Python** 生態，iClawAgent 全棧是 **TypeScript/Bun/Node.js**。

- 維護兩套完全不同的技術棧會大幅增加團隊負擔
- Python 的 `uv` + `pip` 與 TypeScript 的 `pnpm` + `bun` 完全不同的依賴管理
- Docker 映像體積倍增（Python 映像 + Node.js 映像）
- 無法共用 Sidecar 代碼（Bun/TypeScript）

### 7.2 架構衝突不可調和

iClawAgent 的核心架構假設是：
1. **Gatekeeper 是唯一 Telegram 入口** — Hermes 有自己的 Gateway
2. **Sidecar 控制 LLM 路由和 API Key** — Hermes 有自己的 Provider 路由
3. **Orchestrator 透過 Sidecar config-patch 管理配置** — Hermes 用 `config.yaml`

這三個不變量全部需要特殊適配，而非簡單的「換個引擎」。

### 7.3 OpenClaw 生態足夠強大

OpenClaw 近期快速發展，已具備或即將具備：
- Multi-agent（bindings / sub-agents / A2A 協議）
- 影片/音樂生成工具
- ComfyUI workflow 插件
- 12 語言在地化
- Memory Dreaming（實驗性背景記憶晉升）— 類似 Hermes 的自我學習
- Gateway OpenAI 相容 API — 類似 Hermes 的 API 端點

### 7.4 Hermes 穩定性風險

- 目前仍為 **v0.8.0**，快速迭代中
- GitHub 70K+ stars 但 forks 數據不明
- Zeabur 模板僅 382 次部署（對比 OpenClaw 38,318 次）
- Nous Research 主業是模型訓練，Agent 產品線的長期維護力度未知

### 7.5 會員認知負擔

「讓會員同時擁有兩個 AI agent bot」帶來的問題：
- 何時該用 OpenClaw？何時該用 Hermes？
- 兩個 bot 的記憶不互通
- 兩個 bot 的配置管理完全不同
- 客服/文件複雜度倍增

---

## 8. 整合效益分析

### 8.1 若執行方案 A（完整並行）

| 效益 | 說明 | 權重 |
|------|------|------|
| 備選引擎 | 若 OpenClaw 方向偏離，有備用選項 | 低 |

### 8.2 若執行方案 B（功能提取）

| 效益 | 說明 | 權重 |
|------|------|------|
| 快速提升智能程度 | 自動 Skill 生成 + 跨會話搜尋大幅提升 Agent 能力 | 高 |
| 最小代價最大收益 | 不需引入新技術棧即可獲得 Hermes 核心價值 | 高 |
| 維護成本可控 | 所有新功能都在現有 TypeScript 生態內 | 高 |
| 用戶體驗一致 | 不增加用戶認知負擔 | 高 |

---

## 9. 整合缺點與風險

### 9.1 方案 A 的風險

| 風險 | 嚴重度 | 說明 |
|------|--------|------|
| 雙技術棧維護成本 | 🔴 極高 | Python + TypeScript 雙線維護 |
| Sidecar 適配失敗 | 🔴 極高 | Hermes Provider 路由與 Sidecar Proxy 可能無法良好共存 |
| 架構不變量被破壞 | 🔴 極高 | Gatekeeper 統一入口、credential isolation 等核心假設受威脅 |
| 映像體積爆炸 | 🟡 中 | Python 映像 + Bun Sidecar 可能超過 3 GB |
| Hermes 上游變更 | 🟡 中 | 上游快速迭代可能頻繁破壞適配層 |
| 會員困惑 | 🟡 中 | 兩個 bot 的 UX 差異大 |

### 9.2 方案 B 的風險

| 風險 | 嚴重度 | 說明 |
|------|--------|------|
| 功能實現偏差 | 🟡 中 | 自行實現可能無法達到 Hermes 同等品質 |
| OpenClaw 上游相容性 | 🟡 中 | 自訂 Skill/Memory 可能與 OpenClaw 更新衝突 |
| 工時估算不準 | 🟢 低 | 需求明確，風險相對可控 |

---

## 10. 對 iClawAgent 現有架構的影響

### 10.1 方案 A 影響範圍

| 元件 | 影響程度 | 說明 |
|------|---------|------|
| `packages/shared` | 🟡 中度 | 新增 `HERMES_DEFAULTS`、`EngineType` 類型 |
| `orchestrator` | 🔴 重大 | Provisioner 需支援雙引擎、完全不同的 bootstrap 流程 |
| `gatekeeper` | 🔴 重大 | 需判斷目標實例引擎類型，不同的轉發邏輯 |
| `sidecar` | 🔴 重大 | 需要一個全新的 Hermes 版 Sidecar 或大幅重構 |
| `portal-api` | 🟡 中度 | 新增引擎選擇邏輯 |
| `backoffice-api` | 🟡 中度 | 監控/管理需支援兩種引擎 |
| `portal-web` | 🟡 中度 | UI 新增引擎選擇 |
| `backoffice-web` | 🟡 中度 | 管理介面適配 |
| DB Schema | 🟡 中度 | `instances`、`member_configs` 新增欄位 |
| CI/CD | 🟡 中度 | 新增 Hermes 映像建置流程 |
| 文件 | 🟡 中度 | 所有操作文件需區分兩種引擎 |

### 10.2 方案 B 影響範圍

| 元件 | 影響程度 | 說明 |
|------|---------|------|
| `sidecar` | 🟡 中度 | 新增 session logger、skill 生成觸發 |
| `orchestrator` | 🟢 低度 | 可能需新增 config 初始化 |
| `packages/shared` | 🟢 低度 | 新增相關常數 |
| 其他元件 | 🟢 低度 | 無重大變動 |

---

## 11. 結論與建議

### 11.1 綜合評分

| 方案 | 技術可行性 | 商業價值 | 維護成本 | 風險 | 推薦指數 |
|------|-----------|---------|---------|------|---------|
| A: 完整並行 | ⭐⭐ | ⭐⭐⭐ | ⭐ | ⭐ | ⭐⭐ |
| B: 功能提取 | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| C: 不整合 | — | ⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐ |

### 11.2 最終建議

**推薦方案 B：功能提取**，理由如下：

1. **技術棧一致性**：不引入 Python 生態，所有新功能在現有 TypeScript/Bun 體系內實現
2. **架構不變量保全**：Gatekeeper 統一入口、Sidecar credential isolation、Orchestrator config-patch 全部維持不變
3. **最佳 ROI**：16-24 天的工時投入，獲得 Hermes 最有價值的三個功能（自動 Skill 生成、跨會話搜尋、用戶畫像）
4. **用戶體驗統一**：會員只需管理一個 bot，不增加認知負擔

**不建議方案 A** 的核心原因：
- Python/TypeScript 雙技術棧的維護成本與團隊規模不匹配
- Hermes 自帶 Gateway 與 iClawAgent Gatekeeper 架構根本衝突
- Hermes v0.8.0 仍不穩定，作為生產引擎風險太高
- Zeabur 上 Hermes 僅 382 部署（vs OpenClaw 38,318），社群驗證不足

### 11.3 後續行動建議

若團隊同意方案 B，建議的執行順序：

| 優先級 | 功能 | 工時 | 前置依賴 |
|--------|------|------|---------|
| P0 | 用戶畫像 USER.md 自動學習 | 2-3 天 | 無 |
| P1 | 跨會話記憶搜尋 | 4-6 天 | 無 |
| P2 | 自動 Skill 生成 | 5-8 天 | P1 完成 |
| P3 | Skills Hub 整合 | 5-7 天 | P2 完成 |

### 11.4 持續追蹤項目

- 監控 Hermes Agent 的版本演進（特別是 v1.0 穩定版發布時間）
- 追蹤 OpenClaw 的 Memory Dreaming 功能成熟度（若上游已實現，P0-P2 可能不需要自行開發）
- 觀察 Hermes 社群成長與 Zeabur 部署量變化
- 若 Hermes 達到 v1.0 且 iClawAgent 有多引擎需求時，可重新評估方案 A

---

## 附錄

### A. 參考資料

- [Hermes Agent GitHub](https://github.com/NousResearch/hermes-agent)
- [Hermes Agent 官方文件](https://hermes-agent.nousresearch.com/docs/)
- [Zeabur Hermes Agent 模板](https://zeabur.com/templates/K9XL7P)
- [Zeabur OpenClaw 模板 (VTZ4FX)](https://zeabur.com/zh-TW/templates/VTZ4FX)
- [Hermes vs OpenClaw 差異分析（知乎）](https://zhuanlan.zhihu.com/p/2026310080262357049)

### B. 相關 iClawAgent 文件

- `iclawagent-spec/survey/iclaw-openclaw-zeabur-optimization-analysis.md` — Zeabur OpenClaw 優化分析
- `iclawagent-spec/survey/nemoclaw-comparision.md` — NemoClaw 整合計劃（同為多引擎方案參考）
- `iclawagent-spec/survey/openclaw-research-multi-agent-building-0325.md` — OpenClaw 多 Agent 研究
- `iclawagent-spec/system-design/iClawAgent-c4-architecture.md` — C4 架構圖
- `iclawagent-spec/system-design/network-contract.md` — 網路合約

### C. Hermes Agent 版本歷程

| 版本 | 日期 | 重要變更 |
|------|------|---------|
| v0.8.0 | 2026-04 | 當前最新版，Skills Hub 整合、15+ 平台 |
| — | — | 快速迭代中，尚未達 v1.0 |
