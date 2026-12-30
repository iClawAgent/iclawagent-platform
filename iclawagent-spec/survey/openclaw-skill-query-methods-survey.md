# OpenClaw Skill 查詢方式調研報告

> **調研日期：** 2026-03-28
> **資料來源：** OpenClaw 原始碼 (`openclaw`)、[ClawHub 官方文件](https://docs.openclaw.ai/tools/clawhub)、[Skills 系統文件](https://docs.openclaw.ai/tools/skills)、[ClawHub 網站](https://clawhub.ai/)、[clawhub npm 套件](https://www.npmjs.com/package/clawhub)
> **適用範圍：** 應用程式或 CLI 查詢 OpenClaw Skill 的所有可用方式

---

## 目錄

1. [摘要](#1-摘要)
2. [OpenClaw CLI（openclaw skills）](#2-openclaw-cliopenclaw-skills)
3. [ClawHub CLI（clawhub）](#3-clawhub-cliclawhub)
4. [ClawHub 網站（Web UI）](#4-clawhub-網站web-ui)
5. [ClawHub Registry REST API（程式化存取）](#5-clawhub-registry-rest-api程式化存取)
6. [OpenClaw Gateway WebSocket RPC](#6-openclaw-gateway-websocket-rpc)
7. [OpenClaw macOS App（GUI）](#7-openclaw-macos-appgui)
8. [OpenClaw 文件搜尋 MCP（docs 指令）](#8-openclaw-文件搜尋-mcpdocs-指令)
9. [各方式比較總表](#9-各方式比較總表)
10. [對 iClawAgent 的整合建議](#10-對-iclawagent-的整合建議)

---

## 1. 摘要

OpenClaw 生態系中查詢 Skill 的管道可分為**六大類**：

| 類別 | 工具 / 管道 | 查詢範圍 | 適用場景 |
|------|------------|---------|---------|
| CLI（原生） | `openclaw skills search` | ClawHub 遠端 | 終端使用者快速搜尋 |
| CLI（獨立） | `clawhub search` | ClawHub 遠端 | 進階 registry 操作 |
| Web UI | clawhub.ai | ClawHub 遠端 | 瀏覽器探索、非技術使用者 |
| REST API | ClawHub Registry HTTP | ClawHub 遠端 | 程式化整合、自動化腳本 |
| Gateway RPC | `skills.status` (WebSocket) | 本機已載入 | 應用程式內查詢本地 Skill 狀態 |
| macOS GUI | OpenClaw.app Skills UI | 本機 + 連結至 ClawHub | macOS 桌面使用者 |

除上述外，`openclaw docs` 指令透過 MCP 搜尋 OpenClaw 官方文件（含 Skill 使用說明），但並非直接查詢 Skill 目錄。

---

## 2. OpenClaw CLI（`openclaw skills`）

### 2.1 概述

`openclaw skills` 是 OpenClaw 原生 CLI 的子指令，同時支援**本地 Skill 檢視**和**ClawHub 遠端查詢**。

### 2.2 可用指令

```bash
# 遠端搜尋（查 ClawHub registry）
openclaw skills search "calendar"

# 遠端安裝（從 ClawHub 安裝至工作區 skills/ 目錄）
openclaw skills install <slug>
openclaw skills install <slug> --version <version>

# 遠端更新
openclaw skills update <slug>
openclaw skills update --all

# 本地列出（檢視當前工作區已載入的 Skill）
openclaw skills list
openclaw skills list --eligible

# 本地檢視單一 Skill 資訊
openclaw skills info <name>

# 本地檢查 Skill 狀態
openclaw skills check
```

### 2.3 技術細節

- `search`、`install`、`update` 指令內部呼叫 ClawHub registry API，直接將 Skill 安裝至工作區 `skills/` 目錄。
- `list`、`info`、`check` 指令僅掃描本地磁碟上的 Skill 目錄與設定檔，不呼叫遠端 API。
- CLI 輸出結尾會附帶提示：`Tip: use npx clawhub to search, install, and sync skills.`（原始碼位於 `src/cli/skills-cli.format.ts` 的 `appendClawHubHint` 函式）。

### 2.4 限制

- 沒有 `--json` 選項直接匯出結構化搜尋結果（list 有 json 支援，search 需確認）。
- search 功能依賴 ClawHub registry 的 vector search。

---

## 3. ClawHub CLI（`clawhub`）

### 3.1 概述

[clawhub](https://www.npmjs.com/package/clawhub) 是 ClawHub 的**獨立 CLI 工具**（npm 套件），專注於 registry 層面的操作（搜尋、安裝、發佈、同步）。

### 3.2 安裝

```bash
# 全域安裝
npm i -g clawhub
# 或 pnpm / bun
pnpm add -g clawhub

# 免安裝執行
npx clawhub@latest <command>
```

### 3.3 查詢相關指令

```bash
# 搜尋（支援向量搜尋 / embedding-based search）
clawhub search "postgres backups"
clawhub search "calendar" --limit 10

# 列出已安裝的 Skill（讀取 .clawhub/lock.json）
clawhub list

# 安裝
clawhub install <slug>
clawhub install <slug> --version <version>

# 更新
clawhub update <slug>
clawhub update --all

# 套件探索（code-plugin 與 skill 兩種 family）
clawhub package explore --family skill
clawhub package explore --family code-plugin

# 套件檢視
clawhub package inspect <package-name>
```

### 3.4 全域選項

| 選項 | 說明 | 預設值 |
|-----|------|-------|
| `--workdir <path>` | 工作目錄 | 當前目錄（fallback 至 OpenClaw workspace） |
| `--dir <name>` | Skill 安裝子目錄 | `skills` |
| `--site <url>` | ClawHub 網站 URL | `https://clawhub.ai` |
| `--registry <url>` | Registry API URL | 從 `/.well-known/clawhub.json` 自動發現 |
| `--no-input` | 非互動模式 | — |

### 3.5 環境變數

| 環境變數 | 說明 |
|---------|------|
| `CLAWHUB_SITE` | 覆寫網站 URL |
| `CLAWHUB_REGISTRY` | 覆寫 registry API URL |
| `CLAWHUB_CONFIG_PATH` | 覆寫 token/config 儲存路徑 |
| `CLAWHUB_WORKDIR` | 覆寫預設工作目錄 |
| `CLAWHUB_DISABLE_TELEMETRY=1` | 停用遙測 |

### 3.6 技術細節

- **搜尋引擎**：ClawHub 使用 **embedding-based vector search**，非純關鍵字搜尋，能理解語意相近的查詢。
- **底層 HTTP 客戶端**：clawhub CLI 使用 [undici](https://github.com/nodejs/undici) 作為 HTTP 客戶端與 registry 通訊。
- **套件資訊**：npm 上的 clawhub 套件（v0.9.0）約 680KB，11 個依賴，純 Node.js 實作。

---

## 4. ClawHub 網站（Web UI）

### 4.1 概述

[clawhub.ai](https://clawhub.ai/) 是 ClawHub 的公開網站，提供 Skill 的瀏覽、搜尋與管理介面。

### 4.2 功能

- **瀏覽 Skill**：`https://clawhub.ai/skills?nonSuspicious=true`
- **搜尋**：網站內建搜尋功能，基於 vector search
- **排序與篩選**：支援 Highlighted、Newest、Recently updated、Downloads、Installs、Stars、Name 等排序方式
- **Skill 詳情**：查看 `SKILL.md` 內容、版本歷史、changelog、tags
- **社群功能**：Stars（收藏）、Comments（評論）、Report（檢舉）
- **發佈 Skill**：需 GitHub 帳號登入，帳號需建立超過一週

### 4.3 技術架構

- **後端**：基於 [Convex](https://www.convex.dev/) 建構（即時資料庫 + serverless functions）
- **前端**：部署於 [Vercel](https://vercel.com/)
- **授權**：GitHub OAuth 登入
- **開源**：MIT 授權

---

## 5. ClawHub Registry REST API（程式化存取）— **已確認可獨立呼叫**

### 5.1 概述

ClawHub 提供**完整的公開 REST API**，有 OpenAPI 3.1 規格文件（`/api/v1/openapi.json`），任何 HTTP 客戶端都可以直接呼叫，**完全不需要透過 openclaw 或 clawhub CLI**。

- **OpenAPI 規格**：`https://clawhub.ai/api/v1/openapi.json`
- **HTTP API 文件**：`clawhub/docs/http-api.md`（原始碼內建文件）
- **原始碼位置**：`clawhub/`（含 Convex 後端、CLI、Web 前端）

### 5.2 API 發現

ClawHub 使用 well-known endpoint 發布 registry 位址：

```
GET https://clawhub.ai/.well-known/clawhub.json
```

回應：

```json
{
  "apiBase": "https://clawhub.ai",
  "authBase": "https://clawhub.ai",
  "minCliVersion": "0.1.0",
  "registry": "https://clawhub.ai"
}
```

### 5.3 完整 API 端點列表（v1）

所有端點均以 `https://clawhub.ai` 為 base URL。路由定義於 `clawhub-schema` 套件（`packages/schema/src/routes.ts`），由 Convex HTTP router（`convex/http.ts`）提供服務。

#### 5.3.1 公開端點（免認證）

| 端點 | 方法 | 用途 | 說明 |
|------|------|------|------|
| `/api/v1/search?q=<query>` | GET | **語意搜尋** | embedding-based vector search + slug/name token boost + 下載量權重 |
| `/api/v1/skills` | GET | **列出所有 Skill** | 支援分頁、排序、篩選 |
| `/api/v1/skills/{slug}` | GET | **取得單一 Skill 詳情** | 含 owner、moderation、latestVersion、metadata |
| `/api/v1/skills/{slug}/versions` | GET | **列出版本歷史** | 支援分頁 |
| `/api/v1/skills/{slug}/versions/{version}` | GET | **取得特定版本** | 含 files 列表、security scan |
| `/api/v1/skills/{slug}/file?path=<path>` | GET | **讀取原始檔案** | 取得 SKILL.md 等檔案內容（上限 200KB） |
| `/api/v1/skills/{slug}/scan` | GET | **安全掃描結果** | VirusTotal + LLM 掃描 |
| `/api/v1/skills/{slug}/moderation` | GET | **審核狀態** | suspicious/malicious 判定 |
| `/api/v1/resolve?slug=<slug>&hash=<hash>` | GET | **版本比對** | 透過 sha256 hash 比對本地與 registry 版本 |
| `/api/v1/download?slug=<slug>` | GET | **下載 Skill zip** | 可指定 version 或 tag |

#### 5.3.2 搜尋 API 詳細參數

```
GET /api/v1/search?q=<query>&limit=<n>&highlightedOnly=<bool>&nonSuspiciousOnly=<bool>
```

| 參數 | 必填 | 說明 |
|------|------|------|
| `q` | 是 | 搜尋關鍵字（支援語意搜尋） |
| `limit` | 否 | 最大回傳筆數 |
| `highlightedOnly` | 否 | 僅回傳 highlighted（精選）Skill |
| `nonSuspiciousOnly` | 否 | 隱藏被標記為 suspicious 的 Skill |

回應格式：

```json
{
  "results": [
    {
      "score": 0.123,
      "slug": "gifgrep",
      "displayName": "GifGrep",
      "summary": "...",
      "version": "1.2.3",
      "updatedAt": 1730000000000
    }
  ]
}
```

#### 5.3.3 列出 Skill API 詳細參數

```
GET /api/v1/skills?limit=<n>&cursor=<cursor>&sort=<sort>&nonSuspiciousOnly=<bool>
```

| 參數 | 必填 | 說明 |
|------|------|------|
| `limit` | 否 | 1–200 |
| `cursor` | 否 | 分頁游標（non-trending sort 用） |
| `sort` | 否 | `updated`（預設）、`downloads`、`stars`、`installsCurrent`、`installsAllTime`、`trending` |
| `nonSuspiciousOnly` | 否 | 隱藏 suspicious Skill |

#### 5.3.4 認證端點（需 Bearer token）

| 端點 | 方法 | 用途 |
|------|------|------|
| `/api/v1/whoami` | GET | 驗證 token、取得使用者資訊 |
| `/api/v1/skills` | POST | 發佈新版本（multipart/form-data 或 JSON） |
| `/api/v1/skills/{slug}` | DELETE | 軟刪除 Skill |
| `/api/v1/skills/{slug}/undelete` | POST | 恢復已刪除 Skill |
| `/api/v1/skills/{slug}/rename` | POST | 重新命名 slug |
| `/api/v1/skills/{slug}/merge` | POST | 合併 Skill |
| `/api/v1/skills/{slug}/transfer` | POST | 轉移所有權 |
| `/api/v1/stars/{slug}` | POST/DELETE | 加星/取消加星 |
| `/api/v1/users` | GET | 列出/搜尋使用者（admin only） |
| `/api/v1/users/ban` | POST | 封鎖使用者（moderator/admin only） |
| `/api/v1/users/role` | POST | 變更角色（admin only） |

認證方式：`Authorization: Bearer clh_...`（透過 `clawhub login` 取得）。

### 5.4 Rate Limits

> **2026-03-29 修訂**：數值根據 [API 驗證報告](./clawhub-api-verification-report.md) §3 實測結果和官方文件修正。

| 類型 | 匿名（per IP） | 已認證（per key） |
|------|---------------|-----------------|
| 讀取（Read） | **180/分鐘** | **900/分鐘** |
| 寫入（Write） | **45/分鐘** | **180/分鐘** |
| 下載（Download） | **30/分鐘** | 120/分鐘 |

Rate limit 回應標頭：`X-RateLimit-Limit`、`X-RateLimit-Remaining`、`X-RateLimit-Reset`、`Retry-After`（429 時）。

### 5.5 實際呼叫範例（curl / 任意 HTTP 客戶端）

#### 搜尋 Skill

```bash
curl -s "https://clawhub.ai/api/v1/search?q=calendar&limit=5" \
  -H "Accept: application/json" | jq
```

#### 列出最新 Skill

```bash
curl -s "https://clawhub.ai/api/v1/skills?limit=10&sort=updated&nonSuspiciousOnly=true" \
  -H "Accept: application/json" | jq
```

#### 取得特定 Skill 詳情

```bash
curl -s "https://clawhub.ai/api/v1/skills/gifgrep" \
  -H "Accept: application/json" | jq
```

#### 讀取 Skill 的 SKILL.md 原始內容

```bash
curl -s "https://clawhub.ai/api/v1/skills/gifgrep/file?path=SKILL.md" \
  -H "Accept: text/plain"
```

#### 下載 Skill zip

```bash
curl -sO "https://clawhub.ai/api/v1/download?slug=gifgrep&tag=latest"
```

#### Node.js / TypeScript 範例

```typescript
const CLAWHUB_API = 'https://clawhub.ai';

// 搜尋 Skill
async function searchSkills(query: string, limit = 10) {
  const url = new URL('/api/v1/search', CLAWHUB_API);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('nonSuspiciousOnly', 'true');
  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
  });
  return res.json(); // { results: [...] }
}

// 列出 Skill（分頁）
async function listSkills(sort = 'trending', limit = 20, cursor?: string) {
  const url = new URL('/api/v1/skills', CLAWHUB_API);
  url.searchParams.set('sort', sort);
  url.searchParams.set('limit', String(limit));
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
  });
  return res.json(); // { items: [...], nextCursor: "..." }
}

// 取得 Skill 詳情
async function getSkill(slug: string) {
  const res = await fetch(`${CLAWHUB_API}/api/v1/skills/${slug}`, {
    headers: { Accept: 'application/json' },
  });
  return res.json(); // { skill, latestVersion, owner, moderation }
}
```

#### Python 範例

```python
import requests

CLAWHUB_API = "https://clawhub.ai"

# 搜尋 Skill
def search_skills(query: str, limit: int = 10):
    resp = requests.get(
        f"{CLAWHUB_API}/api/v1/search",
        params={"q": query, "limit": limit, "nonSuspiciousOnly": "true"},
        headers={"Accept": "application/json"},
    )
    return resp.json()  # {"results": [...]}

# 取得 Skill 詳情
def get_skill(slug: str):
    resp = requests.get(
        f"{CLAWHUB_API}/api/v1/skills/{slug}",
        headers={"Accept": "application/json"},
    )
    return resp.json()  # {"skill": {...}, "latestVersion": {...}, ...}
```

### 5.6 API 實際驗證結果（2026-03-28）

> 以下為實際呼叫 ClawHub REST API 的驗證結果，確認回傳資料結構與需求的符合度。

#### 5.6.1 驗證環境

- 驗證方式：直接 HTTPS 呼叫（無認證、匿名模式）
- 驗證日期：2026-03-28
- Base URL：`https://clawhub.ai`

#### 5.6.2 Well-Known 端點 — 正常

```
GET https://clawhub.ai/.well-known/clawhub.json

回應：
{
  "apiBase": "https://clawhub.ai",
  "authBase": "https://clawhub.ai",
  "minCliVersion": "0.1.0",
  "registry": "https://clawhub.ai"
}
```

結論：Registry 發現機制運作正常。

#### 5.6.3 搜尋 API (`/api/v1/search`) — 正常，語意搜尋品質佳

**請求**：`GET /api/v1/search?q=calendar&limit=5&nonSuspiciousOnly=true`

**實際回應**：

```json
{
  "results": [
    {
      "score": 3.6058,
      "slug": "lark-calendar",
      "displayName": "Lark Calendar & Tasks",
      "summary": "Create, update, and delete calendar events and tasks in Lark (Feishu)...",
      "version": null,
      "updatedAt": 1772248858916
    },
    {
      "score": 3.6040,
      "slug": "macos-calendar",
      "displayName": "macOS Calendar",
      "summary": "Create, list, and manage macOS Calendar events via AppleScript...",
      "version": null,
      "updatedAt": 1772060135906
    },
    {
      "score": 3.5274,
      "slug": "brainz-calendar",
      "displayName": "Calendar",
      "summary": "Manage Google Calendar events using gcalcli...",
      "version": null,
      "updatedAt": 1772249095645
    },
    {
      "score": 3.5046,
      "slug": "ws-calendar",
      "displayName": "Calendar",
      "summary": "日程管理。创建日程、设置提醒、查看安排。",
      "version": null,
      "updatedAt": 1773158396657
    },
    {
      "score": 3.4335,
      "slug": "feishu-calendar-event",
      "displayName": "feishu-calendar-event",
      "summary": "飞书日历管理技能...",
      "version": null,
      "updatedAt": 1772363587135
    }
  ]
}
```

**驗證其他查詢**（`q=weather`、`q=image`）均回傳相關結果，語意搜尋品質佳。

**關鍵發現**：
- `version` 欄位在所有搜尋結果中**始終為 `null`**，搜尋索引不包含版本資訊
- 搜尋結果**不包含** `downloads`、`stars`、`tags`、`author` 等統計欄位
- 若需顯示統計資訊，必須對每個 slug 額外呼叫 `/api/v1/skills/{slug}` 取得詳情

#### 5.6.4 Skill 詳情 API (`/api/v1/skills/{slug}`) — 正常，資料豐富

**請求**：`GET /api/v1/skills/lark-calendar`

**實際回應**：

```json
{
  "skill": {
    "slug": "lark-calendar",
    "displayName": "Lark Calendar & Tasks",
    "summary": "Create, update, and delete calendar events and tasks in Lark (Feishu)...",
    "tags": { "latest": "1.0.0" },
    "stats": {
      "comments": 0,
      "downloads": 4870,
      "installsAllTime": 43,
      "installsCurrent": 42,
      "stars": 3,
      "versions": 1
    },
    "createdAt": 1770042417246,
    "updatedAt": 1772248858916
  },
  "latestVersion": {
    "version": "1.0.0",
    "createdAt": 1770042417246,
    "changelog": "Initial release: Full CRUD for Lark calendar events and tasks...",
    "license": null
  },
  "metadata": null,
  "owner": {
    "handle": "example-publisher",
    "userId": "<user-id>",
    "displayName": "Example Publisher",
    "image": "https://example.com/avatar.png"
  },
  "moderation": null
}
```

**另一筆（含 metadata）**：`GET /api/v1/skills/macos-calendar` 的 `metadata` 回傳 `{"os":["macos"],"systems":null}`，證明有 OS 限制的 Skill 會正確回傳 metadata。

**結論**：Detail API 回傳資料完整，包含 stats、owner、latestVersion、metadata、moderation，**完全符合 Portal UI 的需求**。

#### 5.6.5 Skills 列出 API (`/api/v1/skills`) — 異常，回傳空陣列

**測試的所有請求組合均回傳空結果**：

```
GET /api/v1/skills?limit=5&sort=updated                      → {"items":[],"nextCursor":null}
GET /api/v1/skills?limit=5&sort=downloads                    → {"items":[],"nextCursor":null}
GET /api/v1/skills?limit=5&sort=stars                        → {"items":[],"nextCursor":null}
GET /api/v1/skills?limit=5&sort=updated&nonSuspiciousOnly=true → {"items":[],"nextCursor":null}
GET /api/v1/skills?limit=3&sort=trending                      → Fetch timeout
```

**結論**：`/api/v1/skills` listing 端點目前**不可用**（回傳空或超時）。不確定是暫時性問題還是需要特定認證。**搜尋 API 是唯一可靠的 Skill 發現方式**。

#### 5.6.6 版本歷史 API (`/api/v1/skills/{slug}/versions`) — 正常

```json
{
  "items": [
    {
      "version": "1.0.0",
      "createdAt": 1770042417246,
      "changelog": "Initial release...",
      "changelogSource": "user"
    }
  ],
  "nextCursor": null
}
```

#### 5.6.7 安全掃描 API (`/api/v1/skills/{slug}/scan`) — 正常，資料極豐富

回傳包含：
- **VirusTotal 掃描**：`scanners.vt` — 狀態（clean/suspicious/malicious）、verdict、分析摘要
- **LLM 安全分析**：`scanners.llm` — 多維度評估（purpose_capability、instruction_scope、install_mechanism、environment_proportionality、persistence_privilege），每個維度有 rating（ok/note/concern）
- **整體判定**：`security.status`（clean/suspicious/malicious/pending/error）
- **SHA-256 hash 和 VirusTotal 連結**

此資料可用於 Portal UI 顯示安全狀態標籤。

#### 5.6.8 原始檔案 API (`/api/v1/skills/{slug}/file`) — 超時

`GET /api/v1/skills/lark-calendar/file?path=SKILL.md` 在驗證時超時。可能是 CDN/storage 延遲問題，非永久性故障。

#### 5.6.9 OpenAPI 規格 (`/api/v1/openapi.json`) — 完整

回傳完整的 OpenAPI 3.1 規格文件，包含所有端點、參數、response schema。可直接用於生成 TypeScript client。

#### 5.6.10 驗證結論

| API 端點 | 狀態 | 符合 Portal 需求 | 備註 |
|----------|------|-----------------|------|
| `/api/v1/search?q=...` | 正常 | 部分符合 | 搜尋結果缺少 stats，需額外呼叫 detail API |
| `/api/v1/skills/{slug}` | 正常 | 完全符合 | 含 stats、owner、metadata、moderation |
| `/api/v1/skills` (listing) | **異常** | **不可用** | 所有 sort 均回傳空陣列 |
| `/api/v1/skills/{slug}/versions` | 正常 | 符合 | 版本歷史+changelog |
| `/api/v1/skills/{slug}/scan` | 正常 | 超出預期 | 安全掃描資料非常豐富 |
| `/api/v1/skills/{slug}/file` | 超時 | 待確認 | 可能是暫時性問題 |
| `/api/v1/download?slug=...` | 未驗證 | — | 下載 zip（binary 格式，無法透過 fetch 工具驗證） |

**對架構設計的重大影響**：

1. **搜尋應從 Portal-api 直接呼叫 ClawHub REST API**，不需經過 Sidecar/Orchestrator。這消除了「instance 必須 running 才能搜尋」的限制。
2. **Skill listing 不可靠**，設計應以 **search 為唯一發現機制**，不實作 browse/listing 功能。
3. **搜尋結果需要二次查詢**才能取得 stats。Portal 可選擇：(a) 只顯示 summary 不顯示 stats，或 (b) 並行對每個 slug 呼叫 detail API。
4. **安全掃描資料可用於 UI**，在 Portal 上顯示 Skill 的安全狀態標籤。

### 5.7 MCP 服務狀態

- **ClawHub 目前沒有提供 MCP server**。
- OpenClaw 的 MCP 整合是透過 [mcporter](https://github.com/steipete/mcporter)，但僅用於文件搜尋（`openclaw docs`），不用於 ClawHub Skill 查詢。
- ClawHub 的 VISION.md 表明傾向使用 mcporter bridge 模式整合 MCP，而非在核心中內建 MCP runtime。
- **未來可能方向**：可自行建構 MCP server wrapper 封裝 ClawHub REST API，讓 AI agent 透過 MCP 查詢 Skill。

### 5.7 技術架構細節

- **後端**：Convex（serverless functions + HTTP actions），路由定義於 `convex/http.ts`
- **路由常數**：`clawhub-schema` 套件（`packages/schema/src/routes.ts`）中定義 `ApiRoutes`
- **CLI HTTP 層**：`packages/clawdhub/src/http.ts` 使用 undici `fetch` + `p-retry`，15 秒超時，最多重試 2 次
- **Registry 發現**：`packages/clawdhub/src/discovery.ts` 讀取 `/.well-known/clawhub.json`
- **搜尋引擎**：embedding-based vector search（Convex 內建向量搜尋 + `convex/lib/embeddings.ts`），結合 slug/name 精確匹配加權和下載量先驗權重

---

## 6. OpenClaw Gateway WebSocket RPC

### 6.1 概述

OpenClaw Gateway 透過 WebSocket 提供 RPC 介面，供 UI 客戶端（macOS App、Web UI、TUI）查詢**本地已載入的 Skill 狀態**。

### 6.2 可用 RPC 方法

| RPC 方法 | 功能 | 說明 |
|----------|------|------|
| `skills.status` | 取得工作區所有 Skill 的狀態報告 | 包含 eligibility、missing requirements、allowlist 狀態 |
| `skills.bins` | 查詢 Skill 所需的二進位檔案狀態 | 檢查 PATH 上是否有所需工具 |
| `skills.install` | 執行 Skill 的安裝程式 | 針對 metadata 中定義的 installer（brew/node/go/uv/download） |
| `skills.update` | 更新 Skill 設定 | 修改 `openclaw.json` 中的 `skills.entries` |

### 6.3 技術細節

- `skills.status` 呼叫 `buildWorkspaceSkillStatus()` 函式，掃描所有 Skill 載入位置並評估 gating 條件。
- 原始碼位於 `openclaw/src/gateway/server-methods/skills.ts`。
- 這些 RPC 方法**不查詢 ClawHub 遠端目錄**，僅反映本地/已安裝的 Skill。
- Gateway 預設監聽 `ws://127.0.0.1:18789`。

### 6.4 程式化存取

任何 WebSocket 客戶端均可呼叫 Gateway RPC。OpenClaw 的 UI 控制器（`ui/src/ui/controllers/skills.ts`）和 macOS App 均使用此介面：

```javascript
// 概念範例：透過 WebSocket 呼叫 skills.status
const ws = new WebSocket('ws://127.0.0.1:18789');
ws.onopen = () => {
  ws.send(JSON.stringify({
    method: 'skills.status',
    params: { /* workspace info */ }
  }));
};
ws.onmessage = (event) => {
  const report = JSON.parse(event.data);
  // report 包含所有已載入 Skill 及其狀態
};
```

---

## 7. OpenClaw macOS App（GUI）

### 7.1 概述

OpenClaw macOS App 提供圖形化的 Skill 管理介面，透過 Gateway RPC 取得資料。

### 7.2 功能

- **Skills 列表**：顯示所有本地已載入的 Skill，包含啟用狀態、需求檢查結果
- **搜尋/篩選**：本地即時篩選（非 ClawHub 搜尋）
- **安裝管理**：觸發 installer（brew/node 等）安裝缺少的相依工具
- **API Key 設定**：為需要 API Key 的 Skill 設定環境變數
- **Browse Skills Store 連結**：導向 `https://clawhub.com` 進行線上瀏覽

### 7.3 資料流

```
macOS App → skills.status RPC → Gateway → buildWorkspaceSkillStatus() → 本地 Skill 目錄
```

---

## 8. OpenClaw 文件搜尋 MCP（`docs` 指令）

### 8.1 概述

`openclaw docs "query"` 指令透過 MCP（mcporter）呼叫 `docs.openclaw.ai/mcp.SearchOpenClaw` 搜尋 OpenClaw 官方文件。

### 8.2 關聯性

- 此功能搜尋的是**官方文件**（包含 Skill 使用說明），而非 ClawHub 上的 Skill 目錄。
- 適合查詢「如何使用某個 Skill」或「Skill 系統如何運作」等知識性問題。
- **不適合**用於「搜尋有哪些 Skill 可用」。

---

## 9. 各方式比較總表

| 方式 | 查詢範圍 | 搜尋類型 | 需要網路 | 需認證 | 適合場景 | 結構化輸出 | 獨立呼叫 |
|------|---------|---------|---------|-------|---------|-----------|---------|
| `openclaw skills search` | ClawHub 遠端 | Vector search | 是 | 否 | CLI 使用者快速搜尋 | CLI 格式 | 需 openclaw |
| `openclaw skills list` | 本地已載入 | 精確列舉 | 否 | 否 | 檢視已安裝 Skill | 支援 JSON | 需 openclaw |
| `clawhub search` | ClawHub 遠端 | Vector search | 是 | 否 | 進階搜尋 + 限制筆數 | CLI 格式 | 需 clawhub CLI |
| `clawhub list` | 本地已安裝 | lockfile 讀取 | 否 | 否 | 已安裝 Skill 盤點 | CLI 格式 | 需 clawhub CLI |
| `clawhub package explore` | ClawHub 遠端 | 分類瀏覽 | 是 | 否 | 按 family 探索 | CLI 格式 | 需 clawhub CLI |
| `clawhub package inspect` | ClawHub 遠端 | 精確查詢 | 是 | 否 | 查看單一套件詳情 | CLI 格式 | 需 clawhub CLI |
| clawhub.ai 網站 | ClawHub 遠端 | Vector + 篩選排序 | 是 | 否（瀏覽免登） | 非技術使用者、視覺化探索 | 網頁 | 瀏覽器 |
| **REST API `/api/v1/`** | **ClawHub 遠端** | **HTTP + Vector** | **是** | **讀取免認證** | **程式化自動化整合** | **JSON** | **✅ 完全獨立** |
| Gateway RPC `skills.status` | 本地 Gateway | 精確列舉 | 否 | Gateway auth | 應用程式內查本地狀態 | JSON | 需 Gateway 運行 |
| macOS App Skills UI | 本地 Gateway | 本地篩選 | 否（查本地） | — | macOS 桌面使用者 | GUI | macOS 限定 |
| `openclaw docs` MCP | 官方文件 | 文件搜尋 | 是 | 否 | 查 Skill 使用說明 | 文字 | 需 openclaw |

---

## 10. 對 iClawAgent 的整合建議

### 10.1 推薦整合路徑

針對 iClawAgent Skills Portal 的設計，建議以下整合方式（按優先順序）：

#### 方式一：直接呼叫 ClawHub REST API（**首選，已驗證可行**）

- **優點**：最靈活，完全獨立，標準 JSON 回應，有 OpenAPI 3.1 規格，免認證即可搜尋/瀏覽。
- **實作重點**：直接 `fetch("https://clawhub.ai/api/v1/search?q=...")` 即可，無需任何依賴。
- **風險**：Rate limit（匿名 180 req/min per IP），需處理分頁（cursor）和重試（429）。CORS 已驗證支援（`Access-Control-Allow-Origin: *`），可從瀏覽器端直連。
- **OpenAPI 規格**：`https://clawhub.ai/api/v1/openapi.json` 可直接用於自動生成 client SDK。

#### 方式二：包裝 clawhub CLI（快速原型驗證）

- **優點**：利用已穩定的 CLI，內建重試/proxy 支援。
- **實作重點**：`npx clawhub@latest search "query"` 可免安裝執行。
- **風險**：依賴 CLI 輸出格式（非 JSON），效能較差（spawn 子程序）。

#### 方式三：透過 Gateway RPC（本地 Skill 管理）

- **優點**：直接取得結構化 JSON 回應，即時反映本地狀態。
- **實作重點**：建立 WebSocket 連線至 Gateway，呼叫 `skills.status` 等 RPC。
- **風險**：僅查詢本地已載入 Skill，無法搜尋 ClawHub 目錄。

#### 方式四：自建 MCP Server 封裝 ClawHub API（AI Agent 整合）

- **優點**：讓 AI agent 透過 MCP protocol 直接查詢/安裝 Skill。
- **實作重點**：以 REST API 為底層，封裝為 MCP tool（search_skills / get_skill / install_skill）。
- **風險**：需自行開發與維護 MCP server。

### 10.2 綜合建議

iClawAgent Skills Portal 可採**混合策略**：

1. **遠端 Skill 搜尋與瀏覽**：**瀏覽器端直接呼叫 ClawHub REST API**（`/api/v1/search`、`/api/v1/skills/{slug}`）。CORS 已驗證支援（`Access-Control-Allow-Origin: *`），每位會員的瀏覽器 IP 各自承擔 rate limit（180 req/min），不再有共用出口 IP 的瓶頸。
2. **本地 Skill 管理**：透過 Sidecar → Gateway WebSocket RPC（`skills.status` / `skills.update`）。
3. **Skill 安裝**：透過 `openclaw skills install` CLI（Sidecar execFile），安裝目標為 Fly VM 上的 workspace/skills/ 目錄。
4. **AI Agent 整合**：可考慮建構 MCP server 封裝 ClawHub REST API，讓 agent 在對話中即時查詢與推薦 Skill。

---

## 附錄

### A. ClawHub Well-Known 端點

```
GET https://clawhub.ai/.well-known/clawhub.json

Response:
{
  "apiBase": "https://clawhub.ai",
  "authBase": "https://clawhub.ai",
  "minCliVersion": "0.1.0",
  "registry": "https://clawhub.ai"
}
```

### B. Skill 載入優先順序

| 優先序 | 位置 | 說明 |
|-------|------|------|
| 1（最高） | `<workspace>/skills/` | 每個 Agent 的工作區 Skill |
| 2 | `<project>/.agents/skills/` | 專案級 Agent Skill |
| 3 | `~/.agents/skills/` | 個人級 Agent Skill |
| 4 | `~/.openclaw/skills/` | Managed/Local Skill |
| 5 | Bundled skills | 隨 OpenClaw 安裝的內建 Skill |
| 6（最低） | `skills.load.extraDirs` | 額外指定的共用目錄 |

### C. 相關參考連結

- [ClawHub 官方文件](https://docs.openclaw.ai/tools/clawhub)
- [Skills 系統文件](https://docs.openclaw.ai/tools/skills)
- [Skills CLI 文件](https://docs.openclaw.ai/cli/skills.md)
- [ClawHub 網站](https://clawhub.ai/)
- [ClawHub OpenAPI 規格](https://clawhub.ai/api/v1/openapi.json)
- [ClawHub Registry 發現端點](https://clawhub.ai/.well-known/clawhub.json)
- [clawhub npm 套件](https://www.npmjs.com/package/clawhub)
- [Creating Skills 指南](https://docs.openclaw.ai/tools/creating-skills)
- [Skills Config 參考](https://docs.openclaw.ai/tools/skills-config)
- ClawHub 原始碼：`clawhub/`
- HTTP API 文件：`clawhub/docs/http-api.md`
- 路由定義：`clawhub/packages/schema/src/routes.ts`
- Convex HTTP 路由：`clawhub/convex/http.ts`
