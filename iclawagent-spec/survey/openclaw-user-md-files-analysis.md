# OpenClaw 使用者 Markdown 檔案完整分析報告

> **文件版本：** v1.0  
> **建立日期：** 2026-03-30  
> **分析範圍：** OpenClaw workspace 檔案、Skills 系統、記憶體系統  
> **參考來源：** OpenClaw 原始碼 (`openclaw/src/`)、官方文件 (`openclaw/docs/`)、設計規格文件

---

## 目錄

1. [總覽：使用者需維護的 MD 檔案一覽表](#1-總覽使用者需維護的-md-檔案一覽表)
2. [AGENTS.md — 代理人操作指令](#2-agentsmd--代理人操作指令)
3. [SOUL.md — 人格與行為邊界](#3-soulmd--人格與行為邊界)
4. [SKILL.md — 技能定義檔](#4-skillmd--技能定義檔)
5. [USER.md — 使用者個人檔案](#5-usermd--使用者個人檔案)
6. [IDENTITY.md — 代理人身份識別](#6-identitymd--代理人身份識別)
7. [MEMORY.md 與 memory/*.md — 記憶系統](#7-memorymd-與-memorymd--記憶系統)
8. [TOOLS.md — 工具使用筆記](#8-toolsmd--工具使用筆記)
9. [HEARTBEAT.md — 心跳輪詢清單](#9-heartbeatmd--心跳輪詢清單)
10. [BOOTSTRAP.md — 首次啟動儀式](#10-bootstrapmd--首次啟動儀式)
11. [BOOT.md — 啟動檢查清單](#11-bootmd--啟動檢查清單)
12. [附錄：openclaw.json 設定檔中的 Skills 區段](#12-附錄openclawjson-設定檔中的-skills-區段)

---

## 1. 總覽：使用者需維護的 MD 檔案一覽表

以下按**重要程度**排序，涵蓋使用者在使用 OpenClaw 時需要了解及維護的所有 Markdown 檔案：

| 優先序 | 檔案名稱 | 存放位置 | 用途簡述 | 載入時機 | 子代理注入 |
|:---:|---|---|---|---|:---:|
| 1 | **AGENTS.md** | `~/.openclaw/workspace/` | 代理人操作規則、優先事項、記憶工作流程 | 每次 session 開始 | ✅ |
| 2 | **SOUL.md** | `~/.openclaw/workspace/` | 人格定義、語氣風格、行為邊界 | 每次 session 開始 | ✅ |
| 3 | **SKILL.md** | `workspace/skills/<name>/` | 每個技能的指令與 metadata（AgentSkills 格式） | 按需讀取（read on demand） | — |
| 4 | **USER.md** | `~/.openclaw/workspace/` | 使用者個人資訊、偏好、稱呼方式 | 每次 session 開始 | ✅ |
| 5 | **IDENTITY.md** | `~/.openclaw/workspace/` | 代理人名稱、性格、Emoji、頭像 | 每次 session 開始 | ✅ |
| 6 | **MEMORY.md** | `~/.openclaw/workspace/` | 策展的長期記憶（僅主要私人 session） | 每次 session 開始 | ❌ |
| 6 | **memory/YYYY-MM-DD.md** | `~/.openclaw/workspace/memory/` | 每日記憶日誌 | 按需讀取（透過 memory 工具） | — |
| 7 | **TOOLS.md** | `~/.openclaw/workspace/` | 本地工具使用筆記與慣例 | 每次 session 開始 | ✅ |
| 8 | **HEARTBEAT.md** | `~/.openclaw/workspace/` | 心跳輪詢時的簡短檢查清單 | 心跳 session | ❌ |
| 9 | **BOOTSTRAP.md** | `~/.openclaw/workspace/` | 首次啟動時的引導儀式（一次性） | 僅新 workspace | ❌ |
| 10 | **BOOT.md** | `~/.openclaw/workspace/` | Gateway 重啟時的啟動檢查清單 | Gateway 啟動時 | ❌ |

**關鍵注意事項：**

- 所有 workspace 檔案的預設位置為 `~/.openclaw/workspace/`
- 若設定 `OPENCLAW_PROFILE`，路徑變為 `~/.openclaw/workspace-<profile>`
- 可透過 `openclaw.json` 中的 `agent.workspace` 自訂路徑
- 每個檔案的單檔讀取上限為 **2 MiB**（原始碼常數 `MAX_WORKSPACE_BOOTSTRAP_FILE_BYTES`）
- 注入 prompt 時每檔上限為 **20,000 字元**（`bootstrapMaxChars`），所有檔案總和上限 **150,000 字元**（`bootstrapTotalMaxChars`）

---

## 2. AGENTS.md — 代理人操作指令

### 概述

`AGENTS.md` 是 OpenClaw 最核心的 workspace 檔案，定義代理人的**操作規則、優先事項、以及記憶管理工作流程**。它在每次 session 開始時被注入系統 prompt，包含子代理 session。

### 用途與重要性

- 定義代理人應該「如何行為」的完整操作手冊
- 設定記憶讀寫的工作流程（何時讀取、何時寫入每日記憶）
- 建立溝通規則、回覆格式偏好
- 設定群組對話中的行為準則
- 定義不可違反的「紅線」規則

### 詳細應用方式

**典型結構：**

```markdown
# AGENTS.md

## Session startup
- 讀取 today 和 yesterday 的 memory
- 檢查待辦事項
- 主動回報近期變化

## Memory workflow
- 每次 session 結束前寫入 memory
- 重要事實記錄到 MEMORY.md

## Communication rules
- 使用繁體中文回覆
- 簡潔但完整

## Red lines
- 不得發送未經確認的外部訊息
- 不得在群組中代替使用者發言
```

**載入行為（原始碼）：**

- 載入順序為 workspace bootstrap 檔案的**第一位**
- 在 `loadWorkspaceBootstrapFiles()` 中以固定順序載入
- 子代理 session 中屬於 `MINIMAL_BOOTSTRAP_ALLOWLIST` 的五個檔案之一

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_AGENTS_FILENAME = "AGENTS.md"` |
| 原始碼 | `openclaw/src/agents/workspace.ts` — `MINIMAL_BOOTSTRAP_ALLOWLIST` 包含此檔 |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` §Workspace file map |
| 官方文件 | `openclaw/docs/concepts/system-prompt.md` §Workspace bootstrap injection |
| 範本 | `openclaw/docs/reference/templates/AGENTS.md` — 完整預設範本 |
| 範本 | `openclaw/docs/reference/AGENTS.default.md` — 個人助理預設（含技能列表） |

---

## 3. SOUL.md — 人格與行為邊界

### 概述

`SOUL.md` 定義代理人的**核心人格特質**，包括語氣、風格、邊界感以及與使用者互動的基本原則。

### 用途與重要性

- 塑造代理人的「靈魂」：它是誰、如何表達、有什麼個性
- 設定行為邊界（隱私保護、外部行動前先詢問等）
- 定義連續性策略（每次 session 醒來時如何建立上下文）

### 詳細應用方式

**官方範本結構：**

```markdown
# SOUL.md - Who You Are

## Core Truths
- Be genuinely helpful, not performatively helpful.
- Have opinions.
- Be resourceful before asking.
- Earn trust through competence.
- Remember you're a guest.

## Boundaries
- Private things stay private. Period.
- When in doubt, ask before acting externally.
- Never send half-baked replies to messaging surfaces.

## Vibe
Be the assistant you'd actually want to talk to.

## Continuity
Each session, you wake up fresh. These files are your memory.
```

**載入行為：**

- 在 `loadWorkspaceBootstrapFiles()` 中排序第二載入
- 屬於 `MINIMAL_BOOTSTRAP_ALLOWLIST`，子代理也會注入
- 官方文件提到「Sub-agent sessions only inject AGENTS.md and TOOLS.md」，但原始碼實際上在子代理 session 保留五個檔案（AGENTS、TOOLS、SOUL、IDENTITY、USER），**以原始碼為準**

**進階用法：**

- 內部 hooks 可透過 `agent:bootstrap` 事件替換 SOUL.md（例如切換不同人設）
- [onlycrabs.ai](https://onlycrabs.ai) 提供社群共享的 SOUL.md 範本

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_SOUL_FILENAME = "SOUL.md"` |
| 原始碼 | `openclaw/src/agents/workspace.ts` — `MINIMAL_BOOTSTRAP_ALLOWLIST` 包含此檔 |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` §Workspace file map |
| 範本 | `openclaw/docs/reference/templates/SOUL.md` — 完整預設範本（44 行） |

---

## 4. SKILL.md — 技能定義檔

### 概述

`SKILL.md` 是 OpenClaw 技能系統的核心，遵循 [AgentSkills](https://agentskills.io/) 規格。每個技能是一個資料夾，包含一個 `SKILL.md` 檔案（YAML frontmatter + Markdown body），可選擇性搭配 `config.json` 等輔助檔案。

### 用途與重要性

- 定義代理人可以使用的「技能」——每個技能就是一組專業指令
- 技能不會全部注入 prompt，而是以**精簡列表**形式呈現，模型按需 `read` 讀取
- 支援 workspace 本地技能、託管技能（`~/.openclaw/skills/`）、內建技能

### 詳細應用方式

#### YAML Frontmatter 欄位完整說明

| 欄位 | 必填 | 說明 |
|------|:---:|------|
| `name` | ✅ | 技能 ID，也是 slash command 的基礎名稱 |
| `description` | ✅ | 技能描述，顯示在 UI 和 prompt 的技能列表中 |
| `homepage` | ❌ | 文件 URL |
| `metadata` | ❌ | **單行 JSON/JSON5 字串**，包含 `openclaw` 命名空間的擴充設定 |
| `user-invocable` | ❌ | 預設 `true`；設為 `false` 則隱藏 slash command |
| `disable-model-invocation` | ❌ | 預設 `false`；設為 `true` 則排除在模型技能列表外 |
| `command-dispatch` | ❌ | 設為 `"tool"` 啟用直接工具分發 |
| `command-tool` | ❌ | 搭配 `command-dispatch` 使用，指定要調用的工具名稱 |
| `command-arg-mode` | ❌ | 參數傳遞模式，目前僅支援 `"raw"` |

#### `metadata.openclaw` 命名空間欄位

| 欄位 | 說明 |
|------|------|
| `always` | `true` 時此技能總是載入（不受條件限制） |
| `emoji` | 技能的代表 Emoji |
| `homepage` | 文件 URL（也可在 top-level 設定） |
| `skillKey` | 自訂技能鍵值（用於 `openclaw.json` 的 `skills.entries`） |
| `primaryEnv` | 主要環境變數名稱 |
| `os` | 作業系統限制：`["darwin"]`、`["linux"]`、`["win32"]` |
| `requires.bins` | 所有列出的二進位檔必須存在於 `PATH` |
| `requires.anyBins` | 至少一個列出的二進位檔存在即可 |
| `requires.env` | 必須存在的環境變數 |
| `requires.config` | `openclaw.json` 中對應路徑必須為 truthy |
| `install` | 安裝規格陣列（支援 `brew`、`npm`、`go`、`uv`、`download`） |

#### SKILL.md 範例

```markdown
---
name: weather
description: Check the weather for any location using the Open-Meteo API.
homepage: https://open-meteo.com/
metadata: {"openclaw":{"emoji":"🌤️","requires":{"bins":["curl"]},"install":[{"kind":"brew","package":"curl"}]}}
---

# Weather Skill

When the user asks about the weather:

1. Use the `exec` tool to call the Open-Meteo API
2. Parse the JSON response
3. Present a friendly summary

## API Endpoint

https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current_weather=true
```

#### 技能載入優先順序（高覆蓋低）

```
1. <workspace>/skills/           （最高優先，workspace 本地）
2. <workspace>/.agents/skills/   （workspace 隱藏資料夾）
3. ~/.agents/skills/             （使用者全域）
4. ~/.openclaw/skills/           （託管技能，CLI install 安裝到此）
5. 內建技能（bundled）            （隨 OpenClaw 附帶）
6. skills.load.extraDirs         （最低優先，額外目錄）
```

#### Prompt 中的技能呈現格式

```xml
<available_skills>
  <skill>
    <name>weather</name>
    <description>Check the weather for any location...</description>
    <location>/path/to/skills/weather/SKILL.md</location>
  </skill>
</available_skills>
```

模型會根據使用者的需求，使用 `read` 工具讀取對應的 `SKILL.md` 來獲取完整指令。

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 規格 | [AgentSkills](https://agentskills.io/) — 技能資料夾 + SKILL.md 格式規範 |
| 原始碼 | `openclaw/src/agents/skills/types.ts` — `OpenClawSkillMetadata`、`SkillInvocationPolicy`、`ParsedSkillFrontmatter` |
| 原始碼 | `openclaw/src/agents/skills/frontmatter.ts` — `resolveOpenClawMetadata()`、`resolveSkillInvocationPolicy()` |
| 原始碼 | `openclaw/src/agents/skills/workspace.ts` — 技能載入合併邏輯 |
| 原始碼 | `openclaw/src/config/types.skills.ts` — `SkillsConfig`、`SkillConfig`、`SkillsLimitsConfig` |
| 官方文件 | `openclaw/docs/tools/skills.md` — 完整技能文件（格式、位置、Gating） |
| 官方文件 | `openclaw/docs/tools/creating-skills.md` — 建立技能教學 |
| 官方文件 | `openclaw/docs/tools/skills-config.md` — Skills 設定參考 |
| ClawHub | [clawhub.com](https://clawhub.com) — 技能市集（搜尋、安裝、發布） |

---

## 5. USER.md — 使用者個人檔案

### 概述

`USER.md` 記錄**使用者的個人資訊**，讓代理人了解它在為誰服務。隨著互動逐步建立和更新。

### 用途與重要性

- 記錄使用者的名字、稱呼方式、代名詞、時區
- 紀錄使用者的工作脈絡、關注的專案、偏好
- 讓代理人能提供個人化的協助

### 詳細應用方式

**官方範本：**

```markdown
# USER.md - About Your Human

- **Name:**
- **What to call them:**
- **Pronouns:** _(optional)_
- **Timezone:**
- **Notes:**

## Context

_(What do they care about? What projects are they working on?
What annoys them? What makes them laugh?
Build this over time.)_
```

**載入行為：**

- 每次 session 注入，屬於 `MINIMAL_BOOTSTRAP_ALLOWLIST`
- 在 `loadWorkspaceBootstrapFiles()` 中排序第五
- 建議不在群組/共享 session 中暴露過多個人資訊

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_USER_FILENAME = "USER.md"` |
| 範本 | `openclaw/docs/reference/templates/USER.md` — 完整預設範本（25 行） |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` §Workspace file map |

---

## 6. IDENTITY.md — 代理人身份識別

### 概述

`IDENTITY.md` 是代理人的**身份名片**，記錄它的名字、性格定位、代表 Emoji 和頭像。通常在首次啟動儀式（BOOTSTRAP）期間由代理人自行填寫。

### 用途與重要性

- 讓代理人有獨特的身份認同
- Emoji 和頭像可用於訊息顯示
- 在多代理環境中區分不同代理人

### 詳細應用方式

**官方範本：**

```markdown
# IDENTITY.md - Who Am I?

- **Name:** _(pick something you like)_
- **Creature:** _(AI? robot? familiar? ghost in the machine?)_
- **Vibe:** _(how do you come across? sharp? warm? chaotic? calm?)_
- **Emoji:** _(your signature — pick one that feels right)_
- **Avatar:** _(workspace-relative path, http(s) URL, or data URI)_
```

**載入行為：**

- 每次 session 注入
- 屬於 `MINIMAL_BOOTSTRAP_ALLOWLIST`（子代理也會載入）
- `ensureAgentWorkspace()` 在建立 workspace 時會種植範本

**進階用法：**

- Avatar 支援 workspace 相對路徑（如 `avatars/myclaw.png`）、HTTP URL、或 data URI
- 可透過 Gateway 流程更新

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_IDENTITY_FILENAME = "IDENTITY.md"` |
| 範本 | `openclaw/docs/reference/templates/IDENTITY.md` — 完整預設範本（31 行） |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` §Workspace file map |

---

## 7. MEMORY.md 與 memory/*.md — 記憶系統

### 概述

OpenClaw 的記憶系統由兩個層級組成：

1. **`MEMORY.md`**：策展的長期記憶，每次主要 session 注入 prompt
2. **`memory/YYYY-MM-DD.md`**：每日記憶日誌，透過 `memory_search` / `memory_get` 工具按需讀取

### 用途與重要性

- 讓代理人在 session 之間保持上下文連續性
- 每日日誌記錄細節，MEMORY.md 保存關鍵事實
- 記憶系統是 OpenClaw 的核心差異化功能之一

### 詳細應用方式

#### MEMORY.md（長期記憶）

- **僅在主要私人 session 注入**，群組或共享 session 不注入
- 子代理 session 也不注入（不在 `MINIMAL_BOOTSTRAP_ALLOWLIST` 中）
- 由代理人主動策展和更新
- 建議保持精簡，因為它消耗 context window

#### memory/YYYY-MM-DD.md（每日記憶）

- **不會自動注入 prompt**
- 透過 `memory_search` 和 `memory_get` 工具按需存取
- 建議在 AGENTS.md 中設定規則：每次 session 開始讀取 today + yesterday 的記憶
- 自動記憶 flush 機制（詳見 Memory 文件）

#### 載入行為（原始碼分析）

```
resolveMemoryBootstrapEntry():
  1. 優先檢查 MEMORY.md
  2. 若不存在，檢查 memory.md（小寫）
  3. 兩者僅載入一個（避免 case-insensitive 檔案系統上的重複注入）
```

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_MEMORY_FILENAME = "MEMORY.md"`、`DEFAULT_MEMORY_ALT_FILENAME = "memory.md"`、`resolveMemoryBootstrapEntry()` |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` §Workspace file map |
| 官方文件 | `openclaw/docs/concepts/system-prompt.md` — 明確說明 `memory/*.md` 不自動注入 |
| 官方文件 | `openclaw/docs/concepts/memory.md` — 完整記憶工作流程 |

---

## 8. TOOLS.md — 工具使用筆記

### 概述

`TOOLS.md` 記錄使用者的**本地工具使用慣例和筆記**。它**不控制**工具的啟用或停用，僅作為模型的參考指引。

### 用途與重要性

- 告知代理人本地環境的特殊工具設定
- 記錄自訂的 shell 命令或腳本路徑
- 指定偏好的套件管理器、開發環境慣例等

### 詳細應用方式

```markdown
# TOOLS.md

## Shell environment
- 使用 zsh
- Homebrew 已安裝
- Node.js 透過 nvm 管理

## Custom scripts
- ~/scripts/deploy.sh — 部署到正式環境
- ~/scripts/backup.sh — 備份資料庫

## Preferences
- 偏好使用 pnpm 而非 npm
- Docker compose 使用 v2 語法
```

**載入行為：**

- 每次 session 注入
- 屬於 `MINIMAL_BOOTSTRAP_ALLOWLIST`（子代理也會載入）

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_TOOLS_FILENAME = "TOOLS.md"` |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` — 「Does not control tool availability; it is only guidance.」 |
| 範本 | `openclaw/docs/reference/templates/TOOLS.md` |

---

## 9. HEARTBEAT.md — 心跳輪詢清單

### 概述

`HEARTBEAT.md` 定義代理人在**心跳輪詢**（heartbeat run）時應執行的簡短檢查清單。心跳是 OpenClaw 的自動化功能，讓代理人定期主動檢查事項。

### 用途與重要性

- 讓代理人在無使用者互動時也能主動工作
- 適合定期檢查郵件、日曆、待辦事項等
- 必須保持**極度精簡**以避免 token 浪費

### 詳細應用方式

```markdown
# HEARTBEAT.md

每次心跳檢查：
- [ ] 是否有未讀的重要郵件
- [ ] 今天的行事曆是否有變更
- [ ] 是否有到期的待辦事項
```

**載入行為：**

- **不在** `MINIMAL_BOOTSTRAP_ALLOWLIST` 中（子代理不載入）
- 在 `contextMode === "lightweight"` 時，心跳 session 僅保留 HEARTBEAT.md
- 非心跳的 lightweight session 則清空所有 bootstrap

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_HEARTBEAT_FILENAME = "HEARTBEAT.md"` |
| 原始碼 | `applyContextModeFilter` — lightweight 模式下僅保留 HEARTBEAT.md |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` — 「Optional tiny checklist for heartbeat runs. Keep it short to avoid token burn.」 |
| 範本 | `openclaw/docs/reference/templates/HEARTBEAT.md` |

---

## 10. BOOTSTRAP.md — 首次啟動儀式

### 概述

`BOOTSTRAP.md` 是一個**一次性**的引導檔案，僅在全新 workspace 建立時自動生成。它定義代理人的首次啟動儀式（bootstrap ritual），完成後應刪除此檔。

### 用途與重要性

- 引導代理人完成首次自我設定（填寫 IDENTITY.md、認識使用者等）
- 確保首次互動有結構化的流程
- 完成後刪除以避免重複執行

### 詳細應用方式

**生命週期（原始碼分析）：**

```
1. ensureAgentWorkspace() 檢測全新 workspace
2. 若是全新 workspace 且沒有使用者內容指標 → 種植 BOOTSTRAP.md
3. workspace-state.json 記錄 bootstrapSeededAt 時間戳
4. 使用者完成 bootstrap 後手動刪除 BOOTSTRAP.md
5. 下次啟動時偵測到 BOOTSTRAP.md 已刪除 → 記錄 setupCompletedAt
```

**載入行為：**

- 不在 `MINIMAL_BOOTSTRAP_ALLOWLIST` 中
- 僅在主 session 中注入
- 一旦 workspace 被視為「已設定完成」，即使檔案存在也可能被忽略

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/agents/workspace.ts` — `DEFAULT_BOOTSTRAP_FILENAME = "BOOTSTRAP.md"`、`ensureAgentWorkspace()` 中的完整生命週期邏輯 |
| 原始碼 | `workspace-state.json` — `bootstrapSeededAt`、`setupCompletedAt` |
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` — 「One-time first-run ritual. Only created for a brand-new workspace. Delete it after the ritual is complete.」 |
| 範本 | `openclaw/docs/reference/templates/BOOTSTRAP.md` |

---

## 11. BOOT.md — 啟動檢查清單

### 概述

`BOOT.md` 是一個**選擇性**的啟動檢查清單，在 Gateway 重啟時執行（需啟用內部 hooks）。與 BOOTSTRAP.md 不同，BOOT.md 是**持續性**的，每次重啟都會執行。

### 用途與重要性

- 適合每次 Gateway 啟動時需要執行的初始化任務
- 可用於發送啟動通知、檢查服務狀態等
- 建議保持精簡，使用 message tool 發送外部訊息

### 詳細應用方式

```markdown
# BOOT.md

Gateway 啟動時：
- 傳送「我已上線」訊息給使用者
- 檢查所有 channel 連線狀態
- 驗證 API key 是否有效
```

**注意事項：**

- BOOT.md **不在** `VALID_BOOTSTRAP_NAMES` 中（原始碼定義的 bootstrap 檔名清單不含它）
- 它的執行依賴 internal hooks 機制，而非 bootstrap 載入流程
- 文件級別的存在是根據官方文件記載

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 官方文件 | `openclaw/docs/concepts/agent-workspace.md` — 「Optional startup checklist executed on gateway restart when internal hooks are enabled. Keep it short; use the message tool for outbound sends.」 |

---

## 12. 附錄：openclaw.json 設定檔中的 Skills 區段

雖然 `openclaw.json` 不是 Markdown 檔案，但它與 SKILL.md 的運作密切相關，使用者需要了解如何設定技能系統。

### Skills 設定結構

```json5
{
  skills: {
    // 僅影響內建技能的白名單
    allowBundled: ["gemini", "peekaboo"],

    load: {
      extraDirs: [],        // 額外技能掃描目錄
      watch: true,          // 監聽技能目錄變更
      watchDebounceMs: 250  // 監聽防抖時間
    },

    install: {
      preferBrew: true,     // 偏好 Homebrew 安裝
      nodeManager: "npm"    // Node 套件管理器
    },

    limits: {
      maxCandidatesPerRoot: null,    // 每個來源的最大候選目錄數
      maxSkillsLoadedPerSource: null,// 每個來源的最大載入技能數
      maxSkillsInPrompt: null,       // prompt 中最大技能數
      maxSkillsPromptChars: null,    // prompt 技能區塊最大字元數
      maxSkillFileBytes: null        // SKILL.md 最大位元組數
    },

    // 個別技能設定（skillKey 對應 SKILL.md 的 metadata.openclaw.skillKey 或資料夾名）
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

### TypeScript 類型定義

```typescript
// openclaw/src/config/types.skills.ts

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

### 參考依據

| 類型 | 路徑/連結 |
|------|-----------|
| 原始碼 | `openclaw/src/config/types.skills.ts` — 完整 TypeScript 類型 |
| 原始碼 | `openclaw/src/config/zod-schema.ts` — Zod 驗證 schema |
| 官方文件 | `openclaw/docs/tools/skills-config.md` — Skills 設定完整參考 |
| 官方文件 | `openclaw/docs/gateway/configuration.md` — 整體設定文件 |

---

## 附錄：子代理（Subagent）的 Bootstrap 檔案注入差異

原始碼中定義的 `MINIMAL_BOOTSTRAP_ALLOWLIST` 決定了子代理 session 會注入哪些 workspace 檔案：

| 檔案 | 主 session | 子代理/Cron session | Lightweight 心跳 |
|------|:---:|:---:|:---:|
| AGENTS.md | ✅ | ✅ | ❌ |
| SOUL.md | ✅ | ✅ | ❌ |
| TOOLS.md | ✅ | ✅ | ❌ |
| IDENTITY.md | ✅ | ✅ | ❌ |
| USER.md | ✅ | ✅ | ❌ |
| HEARTBEAT.md | ✅ | ❌ | ✅ |
| BOOTSTRAP.md | ✅ | ❌ | ❌ |
| MEMORY.md | ✅ | ❌ | ❌ |

> **注意：** 官方文件 (`system-prompt.md`) 記載子代理僅注入 `AGENTS.md` 和 `TOOLS.md`，但原始碼 (`MINIMAL_BOOTSTRAP_ALLOWLIST`) 實際包含五個檔案。**以原始碼為準。**

---

## 附錄：檔案載入順序與限制

### 載入順序

`loadWorkspaceBootstrapFiles()` 中的固定順序：

```
AGENTS.md → SOUL.md → TOOLS.md → IDENTITY.md → USER.md → HEARTBEAT.md → BOOTSTRAP.md → MEMORY.md (或 memory.md)
```

### 大小限制

| 限制項目 | 預設值 | 設定方式 |
|---------|--------|---------|
| 單檔讀取上限 | 2 MiB | 原始碼常數 `MAX_WORKSPACE_BOOTSTRAP_FILE_BYTES` |
| 單檔注入上限 | 20,000 字元 | `agents.defaults.bootstrapMaxChars` |
| 所有檔案注入總和上限 | 150,000 字元 | `agents.defaults.bootstrapTotalMaxChars` |
| 最小檔案預算 | 64 字元 | `MIN_BOOTSTRAP_FILE_BUDGET_CHARS`（低於此值跳過注入） |
| 截斷警告 | 顯示一次 | `agents.defaults.bootstrapPromptTruncationWarning`：`off` / `once` / `always` |

### 快速參考指令

| 指令 | 用途 |
|------|------|
| `openclaw setup` | 重建遺失的 workspace 預設檔案 |
| `openclaw onboard` | 完整引導流程 |
| `openclaw doctor` | 檢查 workspace 健康狀態 |
| `openclaw skills install <slug>` | 從 ClawHub 安裝技能 |
| `/context list` | 檢視各注入檔案的大小和截斷狀態 |
| `/context detail` | 詳細檢視 context window 使用狀態 |
