# iClawAgent OpenClaw Skills Portal 設計文件

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 本文件描述如何在 iClawAgent Portal 上實現 OpenClaw Skills 搜尋、安裝與管理功能，使會員能透過 Web UI 一鍵操作技能。
>
> 基線日期：2026-03-28
> **2026-03-28 更新**：根據 ClawHub REST API 實際驗證結果，重新設計架構 — 搜尋改為直接呼叫 ClawHub REST API（不經過 Sidecar），安裝/狀態/管理維持 Sidecar 中繼模式。詳見 [openclaw-skill-query-methods-survey.md](../../survey/openclaw-skill-query-methods-survey.md) §5.6 驗證結果。
> **2026-03-29 更新**：CORS 驗證確認 ClawHub API 回傳 `Access-Control-Allow-Origin: *`，搜尋/詳情改為 **Portal-web 瀏覽器端直連 ClawHub**（不經 Portal-api），徹底解決共用出口 IP 的 rate limit 瓶頸。Rate Limit 數值修正為 180 req/min（原誤載為 120）。詳見 [clawhub-api-verification-report.md](../../survey/clawhub-api-verification-report.md) §2.11 CORS 驗證。

## 目錄

1. [背景與目標](#1-背景與目標)
2. [OpenClaw Skills 機制分析](#2-openclaw-skills-機制分析)
3. [整合架構設計](#3-整合架構設計)
4. [資料流與時序圖](#4-資料流與時序圖)
5. [各層實作設計](#5-各層實作設計)
6. [Portal UI 設計](#6-portal-ui-設計)
7. [安全性考量](#7-安全性考量)
8. [可行性分析：即時狀態與管理](#8-可行性分析即時狀態與管理)
9. [Phase 分期](#9-phase-分期)
10. [技術風險與緩解](#10-技術風險與緩解)

---

## 1. 背景與目標

### 1.1 現況

iClawAgent 為每位會員在 Fly.io 上佈建一台獨立的 OpenClaw 實例（Fly Machine），每台機器上運行：

- **OpenClaw Gateway**：AI Agent 核心引擎，綁定 IPv4 `0.0.0.0:18789`
- **Sidecar**：Bun+Hono HTTP 服務，綁定 dual-stack `[::]:8080`，負責 LLM proxy、admin API、webhook relay

目前平台已透過 Sidecar 中繼模式實現 config 管理（`config.get`/`config.patch`）、Codex OAuth 啟用、quota 同步等功能。但 **Skills 管理尚未整合到 Portal**，會員無法從 Web UI 搜尋、安裝或管理技能。

### 1.2 Phase 1 目標

| 功能 | 說明 |
|------|------|
| 搜尋技能 | 會員在 Portal 上輸入關鍵字，即時查詢 ClawHub 技能庫，結果不儲存在 iClawAgent 系統 |
| 一鍵安裝 | 選擇技能後一鍵安裝，使用官方 `openclaw skills install` 指令 |
| 安裝回饋 | 安裝完成後顯示成功訊息或錯誤資訊 |

### 1.3 Phase 1 待分析可行性

| 功能 | 說明 |
|------|------|
| 查詢技能狀態 | 會員即時查詢自己實例上已安裝技能的狀態（eligible/missing/disabled） |
| 管理技能 | 會員在 Portal 上啟用/停用技能、設定 API Key 和環境變數 |

---

## 2. OpenClaw Skills 機制分析

### 2.1 技能系統概觀

OpenClaw 的技能（Skill）是一個包含 `SKILL.md` 的資料夾，遵循 [AgentSkills](https://agentskills.io/) 規範。`SKILL.md` 以 YAML frontmatter 定義 metadata，正文為 AI Agent 的使用指示。

```
skills/
├── image-lab/
│   └── SKILL.md        # frontmatter + instructions
├── gemini/
│   └── SKILL.md
└── summarize/
    ├── SKILL.md
    └── config.json     # optional supporting files
```

### 2.2 技能載入優先級（高覆蓋低）

```
<workspace>/skills               ← 最高優先（workspace skills）
<workspace>/.agents/skills       ← project agent skills
~/.agents/skills                 ← personal agent skills
~/.openclaw/skills               ← managed/local skills
bundled skills                   ← 隨 OpenClaw 安裝包附帶
skills.load.extraDirs            ← 最低優先
```

在 iClawAgent 架構中：

> **設計決策（C-2）**：`openclaw skills install` 預設安裝到 rootfs 上的
> `~/.openclaw/workspace/skills/`，image upgrade 後會遺失。為確保持久化，
> 部署時透過環境變數 `OPENCLAW_STATE_DIR=/data` 將整個 state 目錄
> 指向 Fly Volume 掛載點，使 workspace、managed skills、openclaw.json 全部持久化。
> Container 啟動時 bootstrap 會初始化 `/data/openclaw.json`（見 `bootstrap-cmd.ts`）
> 並清除預設路徑 `rm -rf ~/.openclaw`。

- `OPENCLAW_STATE_DIR` 設為 `/data`（即 Fly Volume 掛載點，對應 `OPENCLAW_DEFAULTS.stateDir`）
- `<workspace>` 實際路徑為 `/data/workspace`
- `~/.openclaw/skills`（managed skills）實際路徑為 `/data/skills`
- `openclaw.json` 實際路徑為 `/data/openclaw.json`
- bundled skills 在 OpenClaw image 中（`/app/skills`），不可修改，不受 image upgrade 影響

### 2.3 技能閘控（Gating）

OpenClaw 在載入時根據 `metadata.openclaw` 過濾技能：

| 閘控條件 | 說明 |
|----------|------|
| `requires.bins` | 所有列出的 binary 必須存在於 `PATH` |
| `requires.anyBins` | 至少一個 binary 存在 |
| `requires.env` | 環境變數必須存在或透過 config 提供 |
| `requires.config` | `openclaw.json` 中指定路徑必須為 truthy |
| `os` | 限定作業系統（`darwin`/`linux`/`win32`） |
| `skills.entries.<name>.enabled` | config 中明確設為 `false` 則停用 |

### 2.4 三種技能操作

> 這是設計中最重要的區分，混淆會導致錯誤的 API 呼叫。

| 操作 | 說明 | 執行方式 |
|------|------|----------|
| **內容安裝**（Content Install） | 從 ClawHub 下載技能資料夾到 `<workspace>/skills/` | CLI: `openclaw skills install <slug>` |
| **內容移除**（Content Remove） | 刪除 `<workspace>/skills/<slug>/` 資料夾 | Sidecar: `rm -rf` skill 目錄（CLI 無 uninstall 指令） |
| **依賴安裝**（Dependency Install） | 為已存在的技能安裝系統依賴 | 第一順位：Gateway RPC `skills.install { name, installId }`；第二順位（fallback）：解析 SKILL.md 自訂安裝指令 |

典型流程：先「內容安裝」取得技能檔案，若技能有未滿足的 binary 依賴，再「依賴安裝」。不再需要的技能可「內容移除」。

> **設計決策（H-1）**：依賴安裝採兩階段 fallback 策略：
>
> 1. **第一順位 — Gateway RPC**：使用 OpenClaw 原生 `skills.install` 執行標準 installer（brew/npm/go/uv/download/apt）。
> 2. **第二順位 — Fallback Parser**：若 Gateway 無 install options 或安裝失敗，Sidecar 解析 SKILL.md
>    的非標準 metadata namespace 與 `## Installation` 段落，推斷安裝指令後逐一執行。
>    不在已知命令白名單內的指令**仍然執行，但標記 warning**。
> 3. 所有 install / remove / dep-install 操作均寫入 `skill_install_logs` DB 表，
>    fallback parser 執行細節記錄於獨立 `fallback_detail` JSONB 欄位，供事後審計。
>
> 參考實作：skill-dep-fallback-parser.mjs (not included in this public snapshot)

### 2.5 OpenClaw Gateway RPC 技能方法

來源：`openclaw/src/gateway/server-methods/skills.ts`

| 方法 | 權限範圍 | 參數 | 用途 |
|------|----------|------|------|
| `skills.status` | `operator.read` | `{ agentId? }` | 回傳完整技能狀態報告（含 eligibility、missing、install options） |
| `skills.bins` | `node` | `{}` | 回傳所有技能需要的 binary 清單 |
| `skills.install` | `operator.admin` | `{ name, installId, timeoutMs? }` | 執行技能的依賴安裝器（brew/npm/go/uv/download） |
| `skills.update` | `operator.admin` | `{ skillKey, enabled?, apiKey?, env? }` | 更新技能 config（啟用/停用、API Key、環境變數），寫入 `openclaw.json` |

### 2.6 OpenClaw CLI 技能指令

來源：`openclaw/src/cli/skills-cli.ts` + 官方文件 `docs.openclaw.ai/tools/clawhub`

**已存在於本地原始碼的子指令：**

| 指令 | 用途 |
|------|------|
| `openclaw skills list [--json] [--eligible]` | 列出所有可用技能 |
| `openclaw skills info <name> [--json]` | 顯示單一技能詳細資訊 |
| `openclaw skills check [--json]` | 檢查技能就緒狀態 |

**官方文件記載的原生指令（用於 ClawHub 整合）：**

| 指令 | 用途 |
|------|------|
| `openclaw skills search "query"` | 搜尋 ClawHub 技能庫 |
| `openclaw skills install <slug>` | 從 ClawHub 安裝技能到 workspace |
| `openclaw skills update --all` | 更新所有已安裝技能 |

> **注意**：`search`/`install`/`update` 在本地 OpenClaw 原始碼中尚未出現完整實作，但官方文件已正式記載。需確保部署的 OpenClaw 版本包含這些指令，或以 `clawhub` CLI 作為備援。

### 2.7 ClawHub 備援方案

若 OpenClaw 版本不支援 `openclaw skills search/install`，可改用 `clawhub` CLI：

| openclaw 指令 | clawhub 備援 |
|---------------|-------------|
| `openclaw skills search "query"` | `clawhub search "query" --limit 20` |
| `openclaw skills install <slug>` | `clawhub install <slug>` |
| `openclaw skills update --all` | `clawhub update --all` |

`clawhub` CLI 安裝：`npm i -g clawhub`（可在 Dockerfile 或 provision 時預裝）。

### 2.8 技能設定檔結構

`~/.openclaw/openclaw.json` 中的 skills 區段：

```json5
{
  skills: {
    allowBundled: ["gemini", "peekaboo"],
    load: {
      extraDirs: [],
      watch: true,
      watchDebounceMs: 250
    },
    install: {
      preferBrew: true,
      nodeManager: "npm"
    },
    entries: {
      "image-lab": {
        enabled: true,
        apiKey: "sk-...",
        env: { "GEMINI_API_KEY": "..." }
      },
      "sag": { enabled: false }
    }
  }
}
```

TypeScript 型別定義（`openclaw/src/config/types.skills.ts`）：

```typescript
type SkillConfig = {
  enabled?: boolean;
  apiKey?: SecretInput;
  env?: Record<string, string>;
  config?: Record<string, unknown>;
};

type SkillsConfig = {
  allowBundled?: string[];
  load?: SkillsLoadConfig;
  install?: SkillsInstallConfig;
  limits?: SkillsLimitsConfig;
  entries?: Record<string, SkillConfig>;
};
```

---

## 3. 整合架構設計

> **2026-03-28 架構更新**：根據 ClawHub REST API 實際驗證結果，搜尋操作改為直接呼叫 ClawHub REST API，不經過 Sidecar/Orchestrator。其餘操作（安裝/狀態/管理）維持原有 Sidecar 中繼模式。
> **2026-03-29 架構更新**：CORS 驗證確認 `Access-Control-Allow-Origin: *`，搜尋/詳情改為 **Portal-web 瀏覽器端直連 ClawHub REST API**，不經過 Portal-api。每位會員的瀏覽器各自承擔 rate limit（180 req/min per IP），徹底解決共用出口 IP 的瓶頸。

### 3.1 現有 iClawAgent 呼叫鏈（config-patch 範本）

```
Portal-web ──(JWT)──► Portal-api ──(Token)──► Orchestrator ──(6PN+AdminToken)──► Sidecar ──(CLI)──► Gateway
```

每一層的責任：

| 層級 | 認證方式 | 責任 |
|------|----------|------|
| **Portal-web** | Supabase JWT | 前端 UI、API 呼叫 |
| **Portal-api** | 驗證 JWT → 取得 member context | 解析會員身份、查找 instance、委派 orchestrator |
| **Orchestrator** | Bearer Token (ORCHESTRATOR_INTERNAL_TOKEN) | 查詢 instance DB、路由到正確 Sidecar |
| **Sidecar** | X-Admin-Token | IPv6→IPv4 橋接、`execFile` 執行 openclaw CLI |
| **Gateway RPC** | gateway.auth.token (WS RPC) | 執行實際技能操作 |

### 3.2 Skills 整合架構圖（修訂版）

```mermaid
flowchart TB
    subgraph portalWeb ["Portal-web (Cloudflare Pages)"]
        SkillsPage["Skills 管理頁面"]
        SearchBar["搜尋列"]
        SkillCards["技能卡片列表"]
        ClawHubClient["clawhub-client.ts"]
        InstallBtn["安裝按鈕"]
        ToggleSwitch["啟用/停用開關"]
    end

    subgraph portalApi ["Portal-api (Fly.io)"]
        SkillsRouter["/skills/* Router"]
        AuthMW["authMiddleware"]
        RateLimiter["rateLimiter"]
        OrcClient["orchestrator-client"]
    end

    subgraph orchestrator ["Orchestrator (Fly.io)"]
        InstSkills["/instances/:id/skills/* Routes"]
        SidecarClient["sidecar client"]
        InstanceDB["instances DB lookup"]
    end

    subgraph flyMachine ["Fly Machine (Per-Member)"]
        subgraph sidecarBox ["Sidecar (:8080)"]
            AdminSkills["/admin/skills/* Routes"]
            SkillsRPC["gateway-rpc.ts（擴展）"]
        end
        subgraph gatewayBox ["OpenClaw Gateway (:18789)"]
            SkillsHandler["skills handlers"]
            ConfigFile["openclaw.json"]
            SkillsDirs["skills/ directories"]
        end
        FlyVolume["/data (Fly Volume)"]
        FlyVolume -.->|"OPENCLAW_STATE_DIR=/data"| ConfigFile
        FlyVolume -.->|"workspace/skills/"| SkillsDirs
    end

    subgraph external ["External"]
        ClawHub["ClawHub Registry API"]
    end

    SearchBar -->|"搜尋/詳情（瀏覽器直連）"| ClawHubClient
    ClawHubClient -->|"HTTPS GET（CORS: *）"| ClawHub

    InstallBtn --> AuthMW
    ToggleSwitch --> AuthMW
    AuthMW --> RateLimiter
    RateLimiter --> SkillsRouter

    SkillsRouter -->|"安裝/狀態/管理"| OrcClient
    OrcClient -->|"HTTP + Token"| InstSkills
    InstSkills --> InstanceDB
    InstSkills --> SidecarClient
    SidecarClient -->|"6PN + AdminToken"| AdminSkills
    AdminSkills --> SkillsRPC

    SkillsRPC -->|"execFile: openclaw skills install"| SkillsDirs
    SkillsRPC -->|"gateway call: skills.status"| SkillsHandler
    SkillsRPC -->|"gateway call: skills.update"| ConfigFile
    SkillsRPC -->|"gateway call: skills.install"| SkillsHandler
```

### 3.3 操作分類與三種執行路徑

根據 API 驗證結果及 CORS 驗證（`Access-Control-Allow-Origin: *`），操作分為**三種路徑**：

**路徑 A — Portal-web 瀏覽器直連 ClawHub REST API**（搜尋、Skill 詳情、安全掃描）

```
Portal-web（瀏覽器） → fetch("https://clawhub.ai/api/v1/search?q=...") → JSON
Portal-web（瀏覽器） → fetch("https://clawhub.ai/api/v1/skills/{slug}") → JSON
```

優勢：
- **不需要 Instance 運行**：會員即使未啟動 AI 實例也能搜尋技能
- **延遲最低**：1 hop（Portal-web → ClawHub），無需經過任何後端服務
- **Rate Limit 去中心化**：每位會員的瀏覽器有獨立 IP，各自享有 180 req/min 額度，不再共用 Portal-api 出口 IP
- **更可靠**：不依賴 Portal-api、CLI 版本、Sidecar 或 Gateway
- **符合 Phase 1 需求**：搜尋不儲存在 iClawAgent 系統
- **CORS 已驗證**：ClawHub API 回傳 `Access-Control-Allow-Origin: *`，允許任何網域的瀏覽器直接呼叫

取捨：
- 無法使用伺服器端快取（Redis TTL）減少重複查詢
- 無法未來升級為 ClawHub 認證 token（900 req/min），因 token 不可暴露在瀏覽器
- 搜尋行為不經過 Portal-api，無法做伺服器端審計/記錄

**路徑 B — Sidecar CLI / 檔案操作**（內容安裝、內容移除）

```
安裝：Sidecar → execFile("openclaw", ["skills", "install", slug]) → stdout
移除：Sidecar → rm -rf <workspace>/skills/<slug>/
```

必須經過 Sidecar：操作目標是 Fly VM 上的 workspace/skills/ 目錄。

**路徑 C — Sidecar Gateway RPC 中繼**（狀態查詢、設定更新、依賴安裝）

```
Sidecar → execFile("openclaw", ["gateway", "call", "skills.*", ...]) → WS RPC → Gateway
```

必須經過 Gateway：需要 Gateway 載入 config 和 skill entries 才能回應。

**路徑 D — Sidecar Fallback Parser 執行**（非標準技能的依賴安裝）

```
Sidecar → 讀取 SKILL.md → 解析 metadata + ## Installation → execFile 逐一執行推斷出的安裝指令
```

當路徑 C 的 Gateway RPC 無 install options 或失敗時，自動 fallback 到此路徑。

| 操作 | 路徑 | 執行位置 | 執行方式 | 需 Instance 運行 | 超時 |
|------|------|---------|---------|:---:|------|
| **搜尋** | A | Portal-web（瀏覽器） | `fetch ClawHub /api/v1/search` | 否 | 10s |
| **Skill 詳情** | A | Portal-web（瀏覽器） | `fetch ClawHub /api/v1/skills/{slug}` | 否 | 10s |
| **安全掃描** | A | Portal-web（瀏覽器） | `fetch ClawHub /api/v1/skills/{slug}/scan` | 否 | 10s |
| 內容安裝 | B | Sidecar | `openclaw skills install <slug>` | 是 | 120s |
| 內容移除 | B | Sidecar | `rm -rf <workspace>/skills/<slug>/` | 是 | 30s |
| 狀態查詢 | C | Sidecar→Gateway | RPC `skills.status {}` | 是 | 35s |
| 設定更新 | C | Sidecar→Gateway | RPC `skills.update {skillKey, ...}` | 是 | 35s |
| 依賴安裝 | C→D | Sidecar→Gateway | RPC `skills.install`；失敗時 fallback 解析 SKILL.md | 是 | 120s |

### 3.4 ClawHub REST API 回傳資料與 Portal 需求對照

> 根據 [API 實際驗證](../../survey/openclaw-skill-query-methods-survey.md#562-well-known-端點--正常)

**搜尋回傳 (`/api/v1/search`)：**

| 欄位 | 型別 | 是否可用 | Portal UI 用途 |
|------|------|:---:|------|
| `score` | number | 有 | 搜尋排序 |
| `slug` | string | 有 | 技能唯一識別、安裝用 |
| `displayName` | string | 有 | 技能名稱顯示 |
| `summary` | string | 有 | 技能說明文字 |
| `version` | string? | **始終 null** | 需從 detail API 取得 |
| `updatedAt` | number | 有 | 時間戳顯示 |

**Skill 詳情回傳 (`/api/v1/skills/{slug}`)：**

| 欄位 | 型別 | Portal UI 用途 |
|------|------|------|
| `skill.stats.downloads` | number | 下載數標籤 |
| `skill.stats.stars` | number | 收藏數標籤 |
| `skill.stats.installsCurrent` | number | 當前安裝數 |
| `skill.tags` | object | 版本標籤 |
| `latestVersion.version` | string | 版本號顯示 |
| `latestVersion.changelog` | string | 更新日誌 |
| `owner.handle` | string | 作者名稱 |
| `owner.image` | string | 作者頭像 |
| `metadata.os` | string[]? | OS 限制標記 |
| `moderation` | object? | 審核狀態標記 |

**結論**：搜尋 API 提供足夠的基本資訊用於卡片展示。若需顯示 downloads/stars/author，可在瀏覽器端對搜尋結果的 slug 並行呼叫 detail API（**推薦採用此方式**，因為 detail 回傳豐富資料，且每位會員各自承擔 rate limit）。

### 3.5 Skill Listing API 不可用的因應

驗證發現 `/api/v1/skills` 端點（browse/listing）回傳空陣列。因此：

- **不實作「瀏覽所有技能」功能**
- **搜尋為唯一的 Skill 發現方式**
- Portal UI 以搜尋列為主入口，不提供分類瀏覽
- 若未來 listing API 恢復，可補充「熱門技能」、「最新技能」等區塊

---

## 4. 資料流與時序圖

### 4.1 搜尋技能流程（修訂版 — 瀏覽器直連 ClawHub REST API）

> **2026-03-29 修訂**：搜尋從 Portal-api 中繼改為 Portal-web 瀏覽器直連 ClawHub，不經過任何後端服務。

```mermaid
sequenceDiagram
    participant User as 會員
    participant PW as Portal-web（瀏覽器）
    participant CH as ClawHub REST API

    User->>PW: 輸入搜尋關鍵字 "calendar"
    PW->>CH: GET /api/v1/search?q=calendar&limit=10&nonSuspiciousOnly=true
    CH-->>PW: { results: [{ slug, displayName, summary, score, updatedAt }] }

    PW->>PW: 顯示搜尋結果卡片（基本資訊）

    par 對每個 slug 取得詳情（瀏覽器端並行，CORS: *）
        PW->>CH: GET /api/v1/skills/lark-calendar
        CH-->>PW: { skill: { stats, tags }, latestVersion, owner, moderation }
        PW->>CH: GET /api/v1/skills/macos-calendar
        CH-->>PW: { skill: { stats, tags }, latestVersion, owner, moderation }
    end

    PW->>PW: 合併搜尋結果 + 詳情資料（enrichSearchResults）
    PW-->>User: 更新技能卡片列表（補充 downloads, stars, author）
```

**關鍵設計決策**：
- 搜尋結果不儲存在 iClawAgent 系統，每次皆即時查詢
- **不需要 Instance 運行**即可搜尋，大幅改善使用體驗
- **不經過 Portal-api**：瀏覽器直連 ClawHub，CORS 已驗證（`Access-Control-Allow-Origin: *`）
- **Rate Limit 去中心化**：每位會員的瀏覽器 IP 各自承擔 180 req/min，不再共用伺服器出口 IP
- 搜尋結果可先顯示基本資訊（displayName + summary），detail enrichment 以漸進式載入呈現
- **請求取消**（H-4）：每次新搜尋透過 `AbortController` 取消前一批未完成的 search + detail 請求
- **併發控制**（H-4）：detail enrichment 限制最多 5 個併發（`DETAIL_CONCURRENCY`），避免瞬間觸發 rate limit
- **429 回饋**（H-4）：`enrichSearchResults` 回傳 `meta.rateLimited`，UI 顯示「部分資料暫時無法載入」提示；解析 `Retry-After` header 供退避策略參考

### 4.2 安裝技能流程

```mermaid
sequenceDiagram
    participant User as 會員
    participant PW as Portal-web
    participant PA as Portal-api
    participant OC as Orchestrator
    participant SC as Sidecar
    participant CLI as openclaw CLI
    participant CH as ClawHub
    participant GW as Gateway

    User->>PW: 點擊「安裝」按鈕
    PW->>PW: 顯示 loading spinner
    PW->>PA: POST /skills/install { slug: "my-calendar" }
    PA->>OC: POST /instances/:id/skills/install { slug }
    OC->>SC: POST /admin/skills/install { slug } (6PN)

    Note over SC,CH: Phase A — 內容安裝
    SC->>CLI: execFile("openclaw", ["skills", "install", "my-calendar"])
    CLI->>CH: 下載技能 bundle
    CH-->>CLI: 技能檔案
    CLI->>CLI: 解壓至 workspace/skills/my-calendar/
    CLI-->>SC: exit code 0 + stdout（human-readable text）
    SC->>SC: 根據 exit code 組裝 SkillContentInstallResponse

    SC-->>OC: HTTP 200 { ok: true, message: "..." }
    OC-->>PA: HTTP 200 { ok: true, message: "..." }
    PA-->>PW: HTTP 200 { ok: true, message: "..." }
    PW-->>User: Toast「技能安裝完成」

    Note over User,GW: （可選）Phase B — 依賴安裝
    User->>PW: 查看技能狀態 → missing bins
    PW->>PA: POST /skills/my-calendar/dep-install { installId: "brew" }
    PA->>OC: POST /instances/:id/skills/dep-install
    OC->>SC: POST /admin/skills/dep-install (6PN)
    SC->>CLI: gateway call skills.install --params '{"name":"my-calendar","installId":"brew"}'
    CLI->>GW: WS RPC skills.install
    GW->>GW: brew install my-calendar-formula
    GW-->>CLI: { ok: true }
    CLI-->>SC: stdout JSON
    SC-->>OC: HTTP 200
    OC-->>PA: HTTP 200
    PA-->>PW: HTTP 200
    PW-->>User: Toast「依賴安裝完成」
```

### 4.3 技能狀態查詢流程

```mermaid
sequenceDiagram
    participant User as 會員
    participant PW as Portal-web
    participant PA as Portal-api
    participant OC as Orchestrator
    participant SC as Sidecar
    participant GW as Gateway

    User->>PW: 進入 Skills 頁面
    PW->>PA: GET /skills/status
    PA->>OC: GET /instances/:id/skills/status
    OC->>SC: GET /admin/skills/status (6PN)
    SC->>SC: execFile("openclaw", ["gateway", "call", "skills.status", "--json", ...])
    SC->>GW: WS RPC skills.status
    GW->>GW: loadConfig + buildWorkspaceSkillStatus
    GW-->>SC: SkillStatusReport
    SC-->>OC: HTTP 200 { skills: [...] }
    OC-->>PA: HTTP 200
    PA-->>PW: HTTP 200
    PW-->>User: 顯示已安裝技能列表（含狀態標籤）
```

### 4.4 啟用/停用技能流程

```mermaid
sequenceDiagram
    participant User as 會員
    participant PW as Portal-web
    participant PA as Portal-api
    participant OC as Orchestrator
    participant SC as Sidecar
    participant GW as Gateway

    User->>PW: 切換 "gemini" 技能開關 → enabled: false
    PW->>PA: PATCH /skills/gemini { enabled: false }
    PA->>OC: PATCH /instances/:id/skills/update { skillKey: "gemini", enabled: false }
    OC->>SC: PATCH /admin/skills/update (6PN)
    SC->>SC: execFile("openclaw", ["gateway", "call", "skills.update", "--params", ...])
    SC->>GW: WS RPC skills.update { skillKey: "gemini", enabled: false }
    GW->>GW: 更新 openclaw.json skills.entries.gemini.enabled = false
    GW-->>SC: { ok: true, skillKey: "gemini" }
    SC-->>OC: HTTP 200
    OC-->>PA: HTTP 200
    PA-->>PW: HTTP 200
    PW-->>User: 開關狀態更新、Toast 確認
```

### 4.5 移除技能流程

```mermaid
sequenceDiagram
    participant User as 會員
    participant PW as Portal-web
    participant PA as Portal-api
    participant OC as Orchestrator
    participant SC as Sidecar

    User->>PW: 點擊「移除」按鈕（確認對話框）
    PW->>PA: DELETE /skills/my-calendar
    PA->>PA: resolveInstance(memberId)
    PA->>OC: DELETE /instances/:id/skills/uninstall { slug: "my-calendar" }
    OC->>SC: DELETE /admin/skills/uninstall { slug: "my-calendar" } (6PN)

    SC->>SC: 驗證 slug 格式 + 解析目標路徑
    SC->>SC: rm -rf <workspace>/skills/my-calendar/
    SC-->>OC: HTTP 200 { ok: true, message: "Skill removed" }
    OC-->>PA: HTTP 200
    PA->>PA: 寫入 skill_install_logs（action: content_remove）
    PA-->>PW: HTTP 200
    PW-->>User: Toast「技能已移除」+ 刷新技能列表
```

---

## 5. 各層實作設計

### 5.1 Shared 型別定義

> **2026-03-29 修訂**：ClawHub API 搜尋/詳情/掃描型別移至 Portal-web 層（§5.6），因為瀏覽器直連 ClawHub 不經過後端。Shared 只保留後端各層共用的型別（安裝/狀態/管理）。

檔案：`packages/shared/src/types.ts`

```typescript
// ── Skills Content Install (ClawHub) ───────────
// 設計決策（C-1）：openclaw skills install 不支援 --json flag，
// Sidecar 以 CLI exit code 判斷成敗，stdout/stderr 作為 human-readable message，
// 由 Sidecar 組裝結構化 response，不依賴 CLI 的 JSON 輸出。
export type SkillContentInstallRequest = {
  slug: string;
};

export type SkillContentInstallResponse = {
  ok: boolean;
  message: string;
  method: "cli_install";
};

// ── Skills Content Remove ──────────────────────
export type SkillContentRemoveRequest = {
  slug: string;
};

export type SkillContentRemoveResponse = {
  ok: boolean;
  message: string;
};

// ── Skills Status ──────────────────────────────
export type SkillStatusEntry = {
  name: string;
  description: string;
  eligible: boolean;
  enabled: boolean;
  source: string;
  missing?: {
    bins?: string[];
    env?: string[];
    config?: string[];
  };
  install?: {
    id: string;
    label: string;
    kind: string;
  }[];
};

export type SkillStatusResponse = {
  workspaceDir: string;
  skills: SkillStatusEntry[];
};

// ── Skills Update (config) ─────────────────────
export type SkillUpdateRequest = {
  skillKey: string;
  enabled?: boolean;
  apiKey?: string;
  env?: Record<string, string>;
};

export type SkillUpdateResponse = {
  ok: boolean;
  skillKey: string;
};

// ── Skills Dependency Install ──────────────────
// 設計決策（H-1）：第一順位 Gateway RPC，第二順位 fallback parser。
// method 欄位標示實際使用的安裝路徑，fallbackDetail 記錄 parser 執行細節。
export type SkillDepInstallRequest = {
  name: string;
  installId: string;
  timeoutMs?: number;
};

export type SkillDepInstallResponse = {
  ok: boolean;
  message: string;
  method: "gateway_rpc" | "fallback_parser";
  warnings?: string[];
  fallbackDetail?: {
    source: "metadata" | "installation_section";
    parsedCommands: string[];
    warnings: string[];
    executionResults: { cmd: string; status: "ok" | "fail"; error?: string }[];
  };
};

// ── Skill Install Log（Portal-api 寫入 DB）─────
export type SkillInstallLogEntry = {
  memberId: string;
  instanceId: string;
  slug: string;
  skillKey?: string;
  action: "content_install" | "content_remove" | "dep_install";
  method: "cli_install" | "gateway_rpc" | "fallback_parser";
  fallbackDetail?: SkillDepInstallResponse["fallbackDetail"];
  status: "success" | "failed";
  message?: string;
  errorCode?: string;
};
```

### 5.2 ~~Portal-api ClawHub Client~~（已移除）

> **2026-03-29 架構變更**：搜尋/詳情/掃描已改為 Portal-web 瀏覽器直連 ClawHub REST API（§5.6）。Portal-api **不再需要** `clawhub-client.ts`，不再有 `/skills/search` 或 `/skills/detail` 路由。

### 5.3 Sidecar 層（路徑 B/C/D — 安裝/移除/狀態/管理）

> 搜尋已移至 Portal-web 瀏覽器直連，Sidecar 只負責需要在 VM 上執行的操作。

#### 5.3.1 擴展 `services/gateway-rpc.ts`

> **2026-03-29 修訂**：不新建 `skills-rpc.ts`，改為擴展現有的 `gateway-rpc.ts`，避免重複 `resolveGatewayArgs()`、`readGatewayTokenFromConfig()` 等共用邏輯。

在現有 `gateway-rpc.ts` 末尾新增 skills 相關函式：

```typescript
// packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts（新增部分）

// ── 路徑 B：CLI 直接執行（內容安裝）──
// 設計決策（C-1）：CLI 不支援 --json，以 exit code 為主判斷成敗，
// stdout 作為 human-readable message。若需判斷「已安裝」等特殊狀態，
// 應在呼叫 install 前透過 skills.status（路徑 C）前置查詢。

export async function installSkillFromClawHub(
  slug: string,
): Promise<SkillContentInstallResponse> {
  const args = ["skills", "install", slug];
  const env = { ...process.env, OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir };
  try {
    const result = await execFileAsync(OPENCLAW_BIN, args, { timeout: 120_000, env });
    return { ok: true, message: result.stdout.trim() || "Skill installed", method: "cli_install" as const };
  } catch (err: unknown) {
    const stderr = (err as { stderr?: string }).stderr?.trim() ?? "";
    throw new Error(stderr || "skills_install_failed");
  }
}

// ── 路徑 B：內容移除 ──

export async function removeSkillFromWorkspace(
  slug: string,
): Promise<SkillContentRemoveResponse> {
  const stateDir = OPENCLAW_DEFAULTS.stateDir; // /data（C-2）
  const skillDir = path.join(stateDir, "workspace", "skills", slug);
  const resolved = path.resolve(skillDir);
  const allowedRoot = path.resolve(stateDir, "workspace", "skills");
  if (!resolved.startsWith(allowedRoot + "/")) {
    throw new Error("invalid_skill_path: path traversal detected");
  }
  await fs.rm(resolved, { recursive: true, force: true });
  return { ok: true, message: `Skill "${slug}" removed` };
}

// ── 路徑 C：Gateway RPC 中繼 ──
// 設計決策（H-2）：沿用現有 relayConfigPatch() 的模式：
//   - token 解析：readGatewayTokenFromConfig() → env → param
//   - baseArgs：["--url", wsUrl, "--token", token, "--json", "--timeout", ...]
//   - 不引入 resolveGatewayArgs() 等不存在的 helper

function buildGatewayBaseArgs(timeoutMs: number): string[] {
  const wsUrl = `ws://127.0.0.1:${OPENCLAW_DEFAULTS.gatewayPort}`;
  const token = readGatewayTokenFromConfig() || process.env.OPENCLAW_GATEWAY_TOKEN;
  if (!token) throw new Error("No gateway token available");
  return ["--url", wsUrl, "--token", token, "--json", "--timeout", String(timeoutMs)];
}

export async function getSkillsStatus() {
  const timeout = 35_000;
  const baseArgs = buildGatewayBaseArgs(timeout);
  const env = { ...process.env, OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir };
  const result = await execFileAsync(
    OPENCLAW_BIN,
    ["gateway", "call", "skills.status", ...baseArgs],
    { timeout: timeout + 5_000, env },
  );
  return JSON.parse(result.stdout);
}

export async function updateSkill(params: {
  skillKey: string; enabled?: boolean; apiKey?: string; env?: Record<string, string>;
}) {
  const timeout = 35_000;
  const baseArgs = buildGatewayBaseArgs(timeout);
  const env = { ...process.env, OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir };
  const result = await execFileAsync(
    OPENCLAW_BIN,
    ["gateway", "call", "skills.update", "--params", JSON.stringify(params), ...baseArgs],
    { timeout: timeout + 5_000, env },
  );
  return JSON.parse(result.stdout);
}

export async function installSkillDependency(params: {
  name: string; installId: string; timeoutMs?: number;
}): Promise<SkillDepInstallResponse> {
  const timeout = params.timeoutMs ?? 120_000;
  const baseArgs = buildGatewayBaseArgs(timeout);
  const env = { ...process.env, OPENCLAW_STATE_DIR: OPENCLAW_DEFAULTS.stateDir };
  const result = await execFileAsync(
    OPENCLAW_BIN,
    ["gateway", "call", "skills.install", "--params", JSON.stringify(params), ...baseArgs],
    { timeout: timeout + 5_000, env },
  );
  return { ...JSON.parse(result.stdout), method: "gateway_rpc" };
}

// ── 路徑 D：Fallback Parser 依賴安裝 ──
// 設計決策（H-1）：當 Gateway RPC 無 install options 或失敗時，
// 解析 SKILL.md 的非標準 metadata + ## Installation 段落，推斷安裝指令。
// 不在已知白名單的命令仍然執行，但標記 warning。
// 參考實作：skill-dep-fallback-parser.mjs

const KNOWN_CMD_PREFIXES = [
  "apt-get", "apt", "brew", "npm", "npx", "go", "uv", "pip", "pip3", "curl", "wget",
];

export async function installSkillDependencyFallback(
  skillKey: string,
): Promise<SkillDepInstallResponse> {
  const stateDir = OPENCLAW_DEFAULTS.stateDir;
  const skillMdPath = path.join(stateDir, "workspace", "skills", skillKey, "SKILL.md");
  const content = await fs.readFile(skillMdPath, "utf-8");

  // Layer 1: metadata namespace parsing + Layer 2: ## Installation section
  const { commands, source } = parseFallbackInstallCommands(content);
  if (commands.length === 0) {
    return { ok: false, message: "No install commands found in SKILL.md", method: "fallback_parser" };
  }

  const warnings: string[] = [];
  const executionResults: { cmd: string; status: "ok" | "fail"; error?: string }[] = [];

  // 三階段執行順序（參考 PoC）：apt → pkg managers → post-install
  const sorted = sortByExecutionPhase(commands);
  for (const cmd of sorted) {
    const isKnown = KNOWN_CMD_PREFIXES.some((p) => cmd.startsWith(p));
    if (!isKnown) warnings.push(`Command not in whitelist: ${cmd}`);

    try {
      await execFileAsync("/bin/sh", ["-c", cmd], { timeout: 300_000 });
      executionResults.push({ cmd, status: "ok" });
    } catch (err: unknown) {
      const error = (err as { stderr?: string }).stderr?.trim() ?? "";
      executionResults.push({ cmd, status: "fail", error });
    }
  }

  const allOk = executionResults.every((r) => r.status === "ok");
  return {
    ok: allOk,
    message: allOk ? "Dependencies installed via fallback" : "Some commands failed",
    method: "fallback_parser",
    warnings: warnings.length > 0 ? warnings : undefined,
    fallbackDetail: { source, parsedCommands: commands, warnings, executionResults },
  };
}
```

#### 5.3.2 擴展 `routes/admin.ts`

新增 5 個端點，沿用現有 admin route 的錯誤處理模式：

```typescript
// ── Skills 安裝（ClawHub 內容）──
adminRouter.post("/admin/skills/install", async (c) => {
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug) return c.json({ error: "slug is required" }, 400);
  try {
    const result = await installSkillFromClawHub(slug);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "skills_install_failed";
    return c.json({ error: message }, 502);
  }
});

// ── Skills 移除 ──
adminRouter.delete("/admin/skills/uninstall", async (c) => {
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug) return c.json({ error: "slug is required" }, 400);
  try {
    const result = await removeSkillFromWorkspace(slug);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "skills_remove_failed";
    return c.json({ error: message }, 502);
  }
});

// ── Skills 狀態查詢 ──
adminRouter.get("/admin/skills/status", async (c) => { ... });

// ── Skills 設定更新 ──
adminRouter.patch("/admin/skills/update", async (c) => { ... });

// ── Skills 依賴安裝（Gateway RPC + fallback parser）──
adminRouter.post("/admin/skills/dep-install", async (c) => {
  const { name, installId, timeoutMs } = await c.req.json();
  try {
    const result = await installSkillDependency({ name, installId, timeoutMs });
    return c.json(result);
  } catch {
    // Gateway RPC 無 install options 或失敗 → fallback parser
    const fallbackResult = await installSkillDependencyFallback(name);
    return c.json(fallbackResult);
  }
});
```

### 5.4 Orchestrator 層（安裝/狀態/管理，不含搜尋）

> 搜尋已改為 Portal-web 瀏覽器直連 ClawHub，不經過 Portal-api/Orchestrator。

#### 5.4.1 擴展 Sidecar Client

檔案：`packages/orchestrator/src/clients/sidecar.ts`

沿用現有的 `adminHeaders` + `buildSidecarUrl` + `AbortSignal.timeout` 模式：

```typescript
export async function skillsInstall(
  machineId: string, sidecarAdminToken: string,
  slug: string, appName?: string
): Promise<unknown> {
  const base = buildSidecarUrl(machineId, appName);
  const res = await fetch(`${base}/admin/skills/install`, {
    method: "POST",
    headers: adminHeaders(sidecarAdminToken),
    body: JSON.stringify({ slug }),
    signal: AbortSignal.timeout(130_000),
  });
  if (!res.ok) throw new Error(`sidecar skills-install: ${res.status} ${await res.text()}`);
  return res.json();
}

// skillsStatus, skillsUpdate, skillsDepInstall 同模式
```

#### 5.4.2 擴展 Instance Routes

檔案：`packages/orchestrator/src/routes/instances.ts`

沿用「查找 instance → 確認 running → 委派 sidecar」的模式，**不含搜尋端點**：

```typescript
// POST   /instances/:id/skills/install
// DELETE /instances/:id/skills/uninstall
// GET    /instances/:id/skills/status
// PATCH  /instances/:id/skills/update
// POST   /instances/:id/skills/dep-install
```

每個端點的模式：

```typescript
instanceRouter.post("/instances/:id/skills/install", async (c) => {
  const id = c.req.param("id");
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug) return c.json({ error: "slug is required" }, 400);

  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;
  if (instance.status !== "running") return c.json({ error: "instance_not_running" }, 409);

  try {
    const result = await sidecarClient.skillsInstall(
      instance.fly_machine_id, instance.sidecar_admin_token,
      slug, instance.fly_app_name
    );
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "skills_install_failed" }, 500);
  }
});
```

### 5.5 Portal-api 層

#### 5.5.1 擴展 Orchestrator Client（安裝/狀態/管理）

檔案：`packages/portal-api/src/services/orchestrator-client.ts`

```typescript
// 搜尋已移至 Portal-web 瀏覽器直連 ClawHub，不經過後端

export async function skillsInstall(instanceId: string, slug: string) {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/install`,
    { method: "POST", body: JSON.stringify({ slug }) },
    135_000
  );
}

export async function skillsUninstall(instanceId: string, slug: string) {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/uninstall`,
    { method: "DELETE", body: JSON.stringify({ slug }) },
    35_000
  );
}

export async function skillsStatus(instanceId: string) {
  return orchestratorFetch(`/instances/${instanceId}/skills/status`, undefined, 40_000);
}

export async function skillsUpdate(instanceId: string, params: SkillUpdateRequest) {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/update`,
    { method: "PATCH", body: JSON.stringify(params) }
  );
}

export async function skillsDepInstall(instanceId: string, params: SkillDepInstallRequest) {
  return orchestratorFetch(
    `/instances/${instanceId}/skills/dep-install`,
    { method: "POST", body: JSON.stringify(params) },
    135_000
  );
}
```

#### 5.5.2 新增 Skills Router（安裝/移除/狀態/管理 + Install Log）

> **2026-03-29 修訂**：搜尋/詳情已移至 Portal-web 瀏覽器直連 ClawHub。Portal-api 的 Skills Router **只處理需要後端鏈路的操作**。
> 所有寫操作完成後（不論成敗）寫入 `skill_install_logs`，由 Portal-api 負責（持有 member context）。

檔案：`packages/portal-api/src/routes/skills.ts`

```typescript
import * as orchestratorClient from "../services/orchestrator-client.js";
import type { SkillInstallLogEntry } from "@iclawagent/shared";

export const skillsRouter = new Hono();

// 解析會員的 running instance
// DB 有 UNIQUE(member_id) 限制，每位會員最多一個 instance
async function resolveInstance(memberId: string) {
  const instances = await orchestratorClient.listInstances(memberId);
  const running = instances.find(i => i.status === "running");
  if (!running) throw new Error("no_running_instance");
  return running;
}

// 寫入 skill install log（不論成敗都記錄）
async function writeInstallLog(entry: SkillInstallLogEntry) {
  const db = getSupabase();
  await db.from("skill_install_logs").insert({
    member_id: entry.memberId,
    instance_id: entry.instanceId,
    slug: entry.slug,
    skill_key: entry.skillKey,
    action: entry.action,
    method: entry.method,
    fallback_detail: entry.fallbackDetail ?? null,
    status: entry.status,
    message: entry.message,
    error_code: entry.errorCode,
  });
}

// ── 內容安裝 ──
skillsRouter.post("/skills/install", async (c) => {
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || slug.length > 128) {
    return c.json({ error: "invalid_slug" }, 400);
  }
  const member = c.var.user;
  try {
    const instance = await resolveInstance(member.id);
    const result = await orchestratorClient.skillsInstall(instance.id, slug);
    await writeInstallLog({
      memberId: member.id, instanceId: instance.id, slug,
      action: "content_install", method: "cli_install", status: "success", message: result.message,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === "no_running_instance") {
      return c.json({ error: "no_running_instance", message: "請先啟動您的 AI 實例" }, 409);
    }
    const message = err instanceof Error ? err.message : "install_failed";
    // log 失敗不阻擋回應
    writeInstallLog({
      memberId: member.id, instanceId: "", slug,
      action: "content_install", method: "cli_install", status: "failed", errorCode: message,
    }).catch(() => {});
    return c.json({ error: message }, 500);
  }
});

// ── 內容移除 ──
skillsRouter.delete("/skills/:slug", async (c) => {
  const slug = c.req.param("slug");
  const member = c.var.user;
  try {
    const instance = await resolveInstance(member.id);
    const result = await orchestratorClient.skillsUninstall(instance.id, slug);
    await writeInstallLog({
      memberId: member.id, instanceId: instance.id, slug,
      action: "content_remove", method: "cli_install", status: "success",
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof Error && err.message === "no_running_instance") {
      return c.json({ error: "no_running_instance", message: "請先啟動您的 AI 實例" }, 409);
    }
    const message = err instanceof Error ? err.message : "remove_failed";
    return c.json({ error: message }, 500);
  }
});

skillsRouter.get("/skills/status", async (c) => { ... });
skillsRouter.patch("/skills/:skillKey", async (c) => { ... });

// ── 依賴安裝（結果含 method + fallbackDetail，寫入 log）──
skillsRouter.post("/skills/:skillKey/dep-install", async (c) => {
  const skillKey = c.req.param("skillKey");
  const { installId } = await c.req.json();
  const member = c.var.user;
  try {
    const instance = await resolveInstance(member.id);
    const result = await orchestratorClient.skillsDepInstall(instance.id, { name: skillKey, installId });
    await writeInstallLog({
      memberId: member.id, instanceId: instance.id, slug: skillKey, skillKey,
      action: "dep_install", method: result.method, status: result.ok ? "success" : "failed",
      message: result.message, fallbackDetail: result.fallbackDetail,
    });
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "dep_install_failed";
    return c.json({ error: message }, 500);
  }
});
```

在 `packages/portal-api/src/index.ts` 中註冊（沿用現有逐條 `app.use()` 模式）：

> **設計決策（H-3）**：現有 `index.ts` 是逐條 `app.use("/path/*", authMiddleware, rateLimiter)`，
> 不是 `protectedPaths` 陣列模式。新增 skills 路由必須沿用同樣方式，避免漏掛 middleware。

```typescript
// 在現有 authenticated routes 區塊中加入：
app.use("/skills/*", authMiddleware, rateLimiter);

// 在現有 app.route 區塊中加入：
app.route("/", skillsRouter);
```

#### 5.5.3 skill_install_logs DB Table

> 設計決策（H-1）：所有 install / remove / dep-install 操作均記錄到獨立表格，
> fallback parser 執行細節以 JSONB 獨立欄位保存，供事後審計與問題排查。

```sql
CREATE TABLE skill_install_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id       UUID NOT NULL REFERENCES members(id),
  instance_id     UUID NOT NULL REFERENCES instances(id),
  slug            TEXT NOT NULL,
  skill_key       TEXT,
  action          TEXT NOT NULL,       -- 'content_install' | 'content_remove' | 'dep_install'
  method          TEXT NOT NULL,       -- 'cli_install' | 'gateway_rpc' | 'fallback_parser'
  fallback_detail JSONB,              -- null if not fallback
  status          TEXT NOT NULL,       -- 'success' | 'failed'
  message         TEXT,
  error_code      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_skill_install_logs_member   ON skill_install_logs(member_id);
CREATE INDEX idx_skill_install_logs_instance ON skill_install_logs(instance_id);
CREATE INDEX idx_skill_install_logs_slug     ON skill_install_logs(slug);
```

`fallback_detail` JSONB 範例：

```json
{
  "source": "installation_section",
  "parsedCommands": ["apt-get install -y chromium", "npx agent-browser install"],
  "warnings": ["Command not in whitelist: npx agent-browser install"],
  "executionResults": [
    { "cmd": "apt-get install -y chromium", "status": "ok" },
    { "cmd": "npx agent-browser install", "status": "ok" }
  ]
}
```

### 5.6 Portal-web 層

> **2026-03-29 重大修訂**：Portal-web 成為搜尋/詳情/掃描的直接執行者（瀏覽器 → ClawHub），不經過 Portal-api。ClawHub 相關型別和 client 邏輯從 Portal-api/Shared 移至此層。

#### 5.6.1 ClawHub 型別定義（Portal-web 本地）

檔案：`apps/portal-web/src/types/clawhub.ts`

```typescript
// ── ClawHub REST API 回傳結構（搜尋、詳情、掃描）──

export type ClawHubSearchResult = {
  score: number;
  slug: string;
  displayName: string | null;
  summary: string | null;
  version: string | null;
  updatedAt: number | null;
};

export type ClawHubSkillDetail = {
  skill: {
    slug: string;
    displayName: string;
    summary: string | null;
    tags: Record<string, string>;
    stats: {
      comments: number;
      downloads: number;
      installsAllTime: number;
      installsCurrent: number;
      stars: number;
      versions: number;
    };
    createdAt: number;
    updatedAt: number;
  };
  latestVersion: {
    version: string;
    createdAt: number;
    changelog: string;
    license: string | null;
  } | null;
  metadata: {
    os?: string[];
    systems?: string[] | null;
  } | null;
  owner: {
    userId?: string;
    handle: string | null;
    displayName: string | null;
    image: string | null;
  } | null;
  moderation: {
    isSuspicious: boolean;
    isMalwareBlocked: boolean;
    verdict: "clean" | "suspicious" | "malicious";
  } | null;
};

export type ClawHubScanResult = {
  skill: { slug: string; displayName: string };
  version: { version: string; createdAt: number; changelogSource: string };
  moderation: null | { isSuspicious: boolean; isMalwareBlocked: boolean };
  security: {
    status: "clean" | "suspicious" | "malicious" | "pending" | "error";
    hasWarnings: boolean;
    checkedAt: number;
    model: string;
    hasScanResult: boolean;
    sha256hash: string;
    virustotalUrl: string;
    scanners: {
      vt: {
        status: string;
        verdict: string;
        normalizedStatus: "clean" | "suspicious" | "malicious";
        analysis: string;
        source: string;
        checkedAt: number;
      };
      llm: {
        status: string;
        verdict: string;
        normalizedStatus: "clean" | "suspicious" | "malicious";
        confidence: "low" | "medium" | "high";
        summary: string;
        dimensions: Array<{
          name: string;
          label: string;
          rating: "ok" | "note" | "concern";
          detail: string;
        }>;
        guidance: string;
        findings: unknown;
        model: string;
        checkedAt: number;
      };
    };
  };
};

export type SkillSearchEntry = {
  slug: string;
  displayName: string;
  summary: string;
  score: number;
  updatedAt: number;
  version?: string;
  downloads?: number;
  stars?: number;
  installsCurrent?: number;
  author?: string;
  authorImage?: string;
  os?: string[];
  securityVerdict?: "clean" | "suspicious" | "malicious";
};
```

#### 5.6.2 ClawHub Client（瀏覽器直連）

檔案：`apps/portal-web/src/lib/clawhub-client.ts`

```typescript
import type {
  ClawHubSearchResult, ClawHubSkillDetail, ClawHubScanResult, SkillSearchEntry,
} from "@/types/clawhub";

const CLAWHUB_API = "https://clawhub.ai";
const FETCH_TIMEOUT_MS = 10_000;
const DETAIL_CONCURRENCY = 5; // 最多同時 5 個 detail request

// 設計決策（H-4）：
// 1. searchSkills / enrichSearchResults 接受外部 AbortSignal，新搜尋到來時取消前一批
// 2. detail 請求限制併發數（DETAIL_CONCURRENCY），避免瞬間打滿 rate limit
// 3. 429 / timeout 時標記到 enrichment 結果，UI 可區分「資料本來沒有」vs「被限流」

export class ClawHubRateLimitError extends Error {
  retryAfter?: number;
  constructor(status: number, retryAfter?: number) {
    super(`ClawHub rate limited: ${status}`);
    this.retryAfter = retryAfter;
  }
}

async function clawHubFetch(url: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("Retry-After")) || undefined;
    throw new ClawHubRateLimitError(429, retryAfter);
  }
  return res;
}

export async function searchSkills(query: string, limit = 10, signal?: AbortSignal) {
  const url = new URL("/api/v1/search", CLAWHUB_API);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("nonSuspiciousOnly", "true");
  const res = await clawHubFetch(url.toString(), signal);
  if (!res.ok) throw new Error(`ClawHub search failed: ${res.status}`);
  return res.json() as Promise<{ results: ClawHubSearchResult[] }>;
}

export async function getSkillDetail(slug: string, signal?: AbortSignal) {
  const res = await clawHubFetch(
    `${CLAWHUB_API}/api/v1/skills/${encodeURIComponent(slug)}`, signal,
  );
  if (!res.ok) throw new Error(`ClawHub detail failed: ${res.status}`);
  return res.json() as Promise<ClawHubSkillDetail>;
}

export async function getSkillScan(slug: string, signal?: AbortSignal) {
  const res = await clawHubFetch(
    `${CLAWHUB_API}/api/v1/skills/${encodeURIComponent(slug)}/scan`, signal,
  );
  if (!res.ok) return null;
  return res.json() as Promise<ClawHubScanResult>;
}

// 併發控制 helper：最多 concurrency 個同時執行
async function mapWithConcurrency<T, R>(
  items: T[], concurrency: number, fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const batchResults = await Promise.allSettled(batch.map(fn));
    results.push(...batchResults);
  }
  return results;
}

export type EnrichmentMeta = { rateLimited: boolean; retryAfterSec?: number };

export async function enrichSearchResults(
  results: ClawHubSearchResult[],
  signal?: AbortSignal,
): Promise<{ entries: SkillSearchEntry[]; meta: EnrichmentMeta }> {
  const valid = results.filter((r) => r.slug);
  let rateLimited = false;
  let retryAfterSec: number | undefined;

  const details = await mapWithConcurrency(valid, DETAIL_CONCURRENCY, async (r) => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return getSkillDetail(r.slug, signal);
  });

  const entries = valid.map((r, i) => {
    const settled = details[i];
    const detail = settled?.status === "fulfilled" ? settled.value : null;
    if (settled?.status === "rejected" && settled.reason instanceof ClawHubRateLimitError) {
      rateLimited = true;
      retryAfterSec = settled.reason.retryAfter;
    }
    return {
      slug: r.slug,
      displayName: r.displayName ?? r.slug,
      summary: r.summary ?? "",
      score: r.score,
      updatedAt: r.updatedAt ?? 0,
      version: detail?.latestVersion?.version,
      downloads: detail?.skill.stats.downloads,
      stars: detail?.skill.stats.stars,
      installsCurrent: detail?.skill.stats.installsCurrent,
      author: detail?.owner?.handle ?? undefined,
      authorImage: detail?.owner?.image ?? undefined,
      os: detail?.metadata?.os ?? undefined,
      securityVerdict: detail?.moderation?.verdict ?? undefined,
    };
  });

  return { entries, meta: { rateLimited, retryAfterSec } };
}
```

#### 5.6.3 Portal API Client（安裝/移除/狀態/管理 — 經 Portal-api 後端）

> **2026-03-29 修訂**：沿用現有 `api.ts` 的命名空間物件模式，在 `api` 物件中新增 `skills` 命名空間。搜尋不在此處——搜尋直接用 `clawhub-client.ts`。

檔案：`apps/portal-web/src/lib/api.ts`（擴展現有 `api` 物件）

```typescript
import type {
  SkillContentInstallResponse, SkillContentRemoveResponse,
  SkillStatusResponse, SkillUpdateRequest, SkillDepInstallResponse,
} from "@iclawagent/shared";

// 在現有 api 物件中新增 skills 命名空間
export const api = {
  // ... 現有的 auth, members, instances, checkout, subscription, telegram ...

  skills: {
    install: async (slug: string): Promise<SkillContentInstallResponse> => {
      return request("/skills/install", { method: "POST", body: JSON.stringify({ slug }) });
    },
    remove: async (slug: string): Promise<SkillContentRemoveResponse> => {
      return request(`/skills/${encodeURIComponent(slug)}`, { method: "DELETE" });
    },
    getStatus: async (): Promise<SkillStatusResponse> => {
      return request("/skills/status");
    },
    update: async (skillKey: string, params: Partial<SkillUpdateRequest>): Promise<void> => {
      await request(`/skills/${encodeURIComponent(skillKey)}`, {
        method: "PATCH", body: JSON.stringify(params),
      });
    },
    installDep: async (skillKey: string, installId: string): Promise<SkillDepInstallResponse> => {
      return request(`/skills/${encodeURIComponent(skillKey)}/dep-install`, {
        method: "POST", body: JSON.stringify({ installId }),
      });
    },
  },
};
```

---

## 6. Portal UI 設計

### 6.1 頁面結構

新增 Dashboard 子頁面 `/dashboard/skills`，加入 sidebar 導覽。

```
(dashboard)/
├── dashboard/page.tsx
├── settings/page.tsx
├── telegram/page.tsx
└── skills/page.tsx          ← 新增
```

### 6.2 Skills 頁面 UI 區塊

```
┌─────────────────────────────────────────────────────┐
│  Skills 管理                                          │
├─────────────────────────────────────────────────────┤
│                                                       │
│  ┌─── 搜尋 ClawHub ──────────────────────────────┐  │
│  │  🔍 [搜尋技能...                        ] [搜尋] │  │
│  │                                                 │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐       │  │
│  │  │ calendar │ │ weather  │ │ reminder │       │  │
│  │  │ 日曆管理  │ │ 天氣查詢  │ │ 提醒設定  │       │  │
│  │  │ ⭐ 1.2k  │ │ ⭐ 890   │ │ ⭐ 450   │       │  │
│  │  │ [安裝]   │ │ [安裝]   │ │ [安裝]   │       │  │
│  │  └──────────┘ └──────────┘ └──────────┘       │  │
│  └─────────────────────────────────────────────────┘  │
│                                                       │
│  ┌─── 已安裝技能 ────────────────────────────────┐  │
│  │                                                 │  │
│  │  gemini           ♊️  [Ready]     [●] 啟用     │  │
│  │  image-lab        🎨  [Ready]     [●] 啟用     │  │
│  │  summarize        📝  [Missing]   [○] 停用     │  │
│  │    └─ 缺少: summarize binary                   │  │
│  │    └─ [安裝依賴 (brew)]                        │  │
│  │  peekaboo         👀  [Ready]     [●] 啟用     │  │
│  │                                                 │  │
│  └─────────────────────────────────────────────────┘  │
│                                                       │
└─────────────────────────────────────────────────────┘
```

### 6.3 UI 互動設計

| 操作 | 觸發 | 行為 |
|------|------|------|
| 搜尋 | 輸入 300ms debounce 或點擊搜尋 | 呼叫 search API，顯示結果卡片 |
| 安裝 | 點擊安裝按鈕 | 按鈕變為 spinner + "安裝中..."，完成後 toast 通知 |
| 啟用/停用 | 切換 toggle switch | 樂觀更新 UI，呼叫 update API，失敗時 rollback |
| 安裝依賴 | 點擊「安裝依賴」按鈕 | 同安裝流程，完成後刷新狀態 |

### 6.4 載入狀態

```
進入 Skills 頁面
  ├── 載入已安裝技能狀態 (GET /skills/status)
  │     ├── 成功 → 顯示已安裝技能列表
  │     └── 失敗 → 顯示錯誤訊息 + 重試按鈕
  └── Instance 未運行 → 顯示提示「請先啟動您的 AI 實例」
```

---

## 7. 安全性考量

### 7.1 認證鏈完整性

每一層皆有獨立認證，攻擊者無法繞過中間層：

**搜尋路徑（路徑 A）：**
```
Portal-web（瀏覽器） → [匿名 HTTPS, CORS: *] → ClawHub REST API
```

> 搜尋路徑不經過任何 iClawAgent 後端服務，不涉及會員資料或 instance 存取。ClawHub API 為公開唯讀，無需認證。

**安裝/管理路徑（路徑 B/C）：**
```
Portal-web  → [Supabase JWT]       → Portal-api
Portal-api  → [ORCHESTRATOR_TOKEN] → Orchestrator
Orchestrator → [X-Admin-Token]     → Sidecar
Sidecar     → [gateway.auth.token] → Gateway RPC
```

### 7.2 技能安全風險

| 風險 | 說明 | 緩解措施 |
|------|------|----------|
| **惡意技能** | ClawHub 為公開 registry，任何人可上傳技能 | OpenClaw 內建 `skill-scanner.ts` 在安裝時掃描危險 code patterns（`collectSkillInstallScanWarnings`），並在 UI 顯示警告 |
| **環境變數洩漏** | `skills.entries.*.env` 注入的 API Key 可能被惡意技能讀取 | 環境變數僅在 agent run 期間注入，結束後恢復；Secret 不進入 prompt |
| **任意命令執行** | 依賴安裝可能執行 `brew install` / `npm install -g`；container 以 root 運行（C-3），影響範圍較大 | Gateway `skills.install` 只允許預定義的 installer kind 白名單（brew/npm/go/uv/download/apt），不接受任意命令；Fly.io microVM isolation 限制爆炸半徑 |
| **Slug 注入** | 攻擊者可能在 slug 中注入 shell 特殊字元 | Sidecar 使用 `execFile`（非 `exec`），不經過 shell 解析，天然防止 command injection |
| **DoS 攻擊** | 大量安裝請求消耗 VM 資源 | Portal-api 有 `rateLimiter`；安裝操作有 timeout（120s） |
| **SKILL.md 大小攻擊** | 超大 SKILL.md 消耗記憶體 | OpenClaw `skills.limits.maxSkillFileBytes` 控制 |
| **路徑穿越** | 技能目錄可能嘗試 symlink escape | OpenClaw 的 skill discovery 檢查 `realpath` 必須在 configured root 內 |

### 7.3 ClawHub API 存取風險

> **2026-03-29 修訂**：搜尋改為瀏覽器直連後，rate limit 風險大幅降低。匿名額度修正為 180 req/min（實測確認，原誤載為 120）。

| 風險 | 說明 | 緩解措施 |
|------|------|----------|
| **Rate Limit（瀏覽器端）** | 匿名 180 req/min per IP，但每位會員各自承擔 | 風險極低：每次搜尋 = 1 search + N detail（N ≈ 10）= 11 req，單一會員要連續搜尋 16 次/min 才會觸發。瀏覽器端加入 300ms debounce 即可充分緩解 |
| **ClawHub API 服務中斷** | 搜尋功能不可用 | 1. UI 顯示友善錯誤提示「ClawHub 暫時無法連線」 2. `Promise.allSettled` 處理 detail enrichment，部分失敗不影響搜尋結果顯示 |
| **Detail API 並行請求過多** | 搜尋 10 筆 → 10 個並行 detail 請求 | 1. 搜尋結果先顯示基本資訊（displayName + summary），detail 資料漸進式載入 2. 每位會員獨立 IP，不影響其他會員 |
| **中間人攻擊** | 瀏覽器 → ClawHub 的 HTTPS 連線被劫持 | 瀏覽器原生 TLS 驗證；ClawHub 使用 Cloudflare CDN + HSTS |
| **無法使用認證 token** | 瀏覽器直連無法攜帶伺服器端 API token | 匿名 180 req/min per IP 已足夠。若未來需要認證額度（900/min），可改回 Portal-api 中繼模式 |

### 7.4 Portal 層防護

- **Rate limiting**：安裝/狀態/管理的 `/skills/*` 端點套用 `rateLimiter`（搜尋不經 Portal-api，不受此限）
- **Instance 歸屬**：Portal-api 只允許會員操作自己的 instance（安裝/管理路徑）
- **狀態檢查**：Orchestrator 確認 `instance.status === "running"` 才轉發（安裝/管理路徑）
- **搜尋無需認證**：搜尋路徑完全在瀏覽器端完成，不經過 Portal-api，不存取 instance 或會員資料

**Input Validation Matrix（H-5）**：

> 以下規則在 Portal-web（前端防呆）與 Portal-api（後端強制）兩層重複驗證。
> Sidecar 層做格式層防護（slug / skillKey 不含 `/` 或 `..`），不重複業務驗證。

| 欄位 | 規則 | 最大長度 | 驗證層 |
|------|------|---------|--------|
| `slug` | `/^[a-z0-9][a-z0-9-]*$/` | 128 | Portal-web, Portal-api, Sidecar |
| `query` | 非空白、trimmed | 200 | Portal-web（前端 debounce 前過濾） |
| `skillKey` | `/^[a-z0-9][a-z0-9._-]*$/`（允許 `.` 和 `_`，因技能名可含這些字元） | 128 | Portal-api, Sidecar |
| `installId` | 限定 enum：`"brew" \| "npm" \| "go" \| "uv" \| "download" \| "apt" \| "pip"` | — | Portal-api, Sidecar |
| `env` key | `/^[A-Z_][A-Z0-9_]*$/` | 64 | Portal-api |
| `env` value | 非空字串 | 4096 | Portal-api |
| `apiKey` | 非空字串 | 512 | Portal-api |
| `enabled` | `boolean` strict | — | Portal-api |

### 7.5 Sidecar 層防護

- **X-Admin-Token 驗證**：所有 `/admin/*` 端點需正確 token
- **execFile 非 shell**：`execFile` 直接 spawn process，不經 shell，防止注入
- **超時控制**：每個操作有明確 timeout，防止 hang

---

## 8. 可行性分析：即時狀態與管理

### 8.1 即時查詢技能狀態 — 可行

**結論：完全可行。**

依據：
- `skills.status` Gateway RPC 已存在，權限為 `operator.read`
- 回傳完整 `SkillStatusReport`，包含每個技能的 `eligible`、`enabled`、`missing` 資訊
- Sidecar relay 模式（`openclaw gateway call`）已在 `config.get`/`config.patch` 驗證過
- 延遲約 1-3 秒（Gateway WS 連線 + skill scanning）

**限制**：
- Instance 必須處於 `running` 狀態
- 結果反映 Gateway 載入時的 snapshot，若技能剛安裝可能需等 watcher refresh

### 8.2 啟用/停用技能 — 可行

**結論：完全可行。**

依據：
- `skills.update` Gateway RPC 已存在，權限為 `operator.admin`
- 支援 `enabled: boolean`、`apiKey: string`、`env: Record<string, string>`
- 修改直接寫入 `openclaw.json`，下次 agent turn 生效
- Skills watcher 啟用時可 mid-session refresh

**限制**：
- 修改不會影響當前進行中的 agent turn，下一輪才生效
- `apiKey` 的 SecretInput 格式需 Portal UI 適當處理

### 8.3 安裝依賴 — 可行

> **設計決策（C-3）**：Composite image（`Dockerfile.openclaw-sidecar`）改為 `USER root` 運行。
>
> 原設計誤稱「容器內通常以 root 運行」，但實際 Dockerfile 為 `USER node`（non-root），
> 導致需要 root 的 installer（apt-get 等）無法執行。經評估後決定改為 root，理由：
>
> 1. **威脅模型以資料保護為主**：攻擊者若已能在 container 內執行程式碼，root 與 non-root
>    可存取的敏感資料（API keys、gateway token、workspace）完全相同，non-root 不提供額外防護。
> 2. **Fly.io microVM 為真正的安全邊界**：Fly Machine 跑在 Firecracker microVM 上，
>    container root ≠ host root，VM-level isolation 已限制爆炸半徑。
> 3. **Sidecar 已有 6PN + X-Admin-Token 雙層保護**：外部無法直接觸達 Sidecar，
>    container 內的 user 身份不是主要防線。
> 4. **不引入新的執行路徑**：所有 dep-install 仍走現有 Gateway RPC `skills.install`，
>    不需要 sudo helper 或額外提權機制，架構保持簡潔。
>
> **必要配套**：Gateway RPC `skills.install` 的 installer kind 白名單
> （僅 brew/npm/go/uv/download/apt）仍須維持，避免成為通用命令執行入口。

**結論：可行。**

依據：
- `skills.install` Gateway RPC 已存在，支援 brew/npm/go/uv/download
- 安裝器有完善的錯誤處理和 fallback 機制（如 go 可 fallback 到 apt）
- Container 以 root 運行（設計決策 C-3），所有 installer kind 均可正常執行

**風險**：
- Linux 容器中 `brew` 可能不可用 → 需確保 Docker image 預裝 Homebrew 或使用 apt fallback
- 安裝可能耗時較長（up to 5 minutes） → 需適當的 timeout 和 UI loading 提示

---

## 9. Phase 分期

### Phase 1a — 搜尋與安裝（核心功能）

| 元件 | 變更 |
|------|------|
| Shared | 新增安裝/狀態/管理相關 types |
| Portal-web | 新增 `types/clawhub.ts`（ClawHub API 回傳型別含 scan） |
| Portal-web | 新增 `lib/clawhub-client.ts`（瀏覽器直連 ClawHub REST API） |
| Portal-web | Skills 頁面（搜尋 + 安裝）、sidebar 導覽、`api.skills.*` 命名空間 |
| Sidecar | 擴展 `gateway-rpc.ts` + `/admin/skills/install` |
| Orchestrator | 擴展 sidecar client + instance route (`/instances/:id/skills/install`) |
| Portal-api | 擴展 orchestrator-client + `/skills/install` route |

### Phase 1b — 狀態查詢、管理、移除與依賴安裝

| 元件 | 變更 |
|------|------|
| Shared | 新增 `SkillContentRemoveRequest/Response`、`SkillDepInstallResponse`（含 method/fallbackDetail）、`SkillInstallLogEntry` |
| DB | 新增 `skill_install_logs` 表（§5.5.3） |
| Sidecar | 新增 `/admin/skills/status` + `/admin/skills/update` + `/admin/skills/dep-install` + `/admin/skills/uninstall` |
| Sidecar | 新增 fallback parser 依賴安裝（路徑 D），含三階段執行順序（apt→pkg→post-install） |
| Sidecar | 新增 `removeSkillFromWorkspace()`（路徑 B 移除） |
| Orchestrator | 擴展 sidecar client + instance routes（含 uninstall） |
| Portal-api | 擴展 orchestrator client + skills routes（含 removal + dep-install log 寫入） |
| Portal-web | 擴展 Skills 頁面（已安裝技能列表、toggle、依賴安裝、移除按鈕） |
| Dockerfile | `Dockerfile.openclaw-sidecar` 改為 `USER root`（設計決策 C-3） |

### 未來 Phase

- WebSocket 即時安裝進度串流
- 技能 marketplace（評分、評論、推薦）
- 自訂技能編輯器（Portal 上編輯 SKILL.md）
- 技能使用量分析
- 多 agent workspace 支援

---

## 10. 技術風險與緩解

| 風險 | 影響 | 機率 | 緩解策略 |
|------|------|------|----------|
| OpenClaw 版本不支援 `skills install` CLI | 安裝功能不可用 | 中 | 1. **開發前先驗證**：在 Fly Machine 上執行 `openclaw skills install --help` 確認指令存在 2. 備援方案：預裝 `clawhub` CLI，改用 `clawhub install` 3. 最終備援：直接呼叫 ClawHub `/api/v1/download` 下載 zip 後解壓 |
| ClawHub REST API rate limit（匿名 180/min per IP） | 單一會員搜尋過於頻繁時被限流 | 低 | 搜尋已改為瀏覽器直連，每位會員各自 180 req/min。前端加入 300ms debounce 即可充分緩解 |
| `/api/v1/skills` listing API 不可用 | 無法實作「瀏覽所有技能」 | 已確認 | 設計以 search 為唯一發現機制；若 API 恢復可補充 |
| 安裝超時（大型依賴） | 用戶體驗差，HTTP 超時 | 中 | 設定合理 timeout（120s），UI 明確提示預估等待時間（「通常需要 30-60 秒」）；未來改用非同步 job + WebSocket 通知 |
| Instance 未運行時安裝/管理失敗 | 安裝和管理不可用（搜尋不受影響） | 低 | Portal-api 預先檢查 instance 狀態，返回 `no_running_instance` 錯誤碼；UI 引導啟動 instance |
| ClawHub 服務中斷 | 搜尋不可用（安裝不受影響 if already cached） | 低 | 瀏覽器端捕獲 timeout/error，UI 顯示「ClawHub 暫時無法連線」提示 |
| 技能安裝後 Gateway 未自動載入 | 安裝成功但技能不出現在 status 中 | 低 | `skills.load.watch: true`（預設啟用）會自動偵測新技能 |
| 搜尋結果 version 欄位為 null | UI 無法顯示版本號 | 已確認 | 瀏覽器端 detail API enrichment 補充 latestVersion.version |
| Sidecar execFile 失敗 | 安裝/狀態操作無法完成 | 低 | 完善錯誤處理，回傳 stderr 內容協助除錯 |
| ClawHub CORS 政策變更 | 瀏覽器直連搜尋不可用 | 極低 | 目前 `Access-Control-Allow-Origin: *`。若變更，需回退為 Portal-api 中繼模式（保留 shared types 作為備案） |
| Fly Volume 未掛載或損毀 | 已安裝技能、openclaw.json 全部遺失 | 極低 | Container 啟動時檢查 `/data` 是否可寫；Fly.io volume 有內建 snapshot 備份；未來可在 Portal DB 記錄已安裝技能清單作為 restore 依據 |
