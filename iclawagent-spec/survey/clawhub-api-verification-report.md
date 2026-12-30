# ClawHub REST API 驗證報告

> **驗證日期：** 2026-03-29
> **驗證方式：** 匿名 HTTPS 呼叫（curl），無 Bearer token
> **Base URL：** `https://clawhub.ai`
> **目的：** 驗證 ClawHub REST API 回傳結構是否符合 [iClawAgent OpenClaw Skills Portal 設計文件](../system-design/archive/openclaw-skills-portal-design.md) 的型別定義與架構需求
> **前次調查：** [openclaw-skill-query-methods-survey.md](./openclaw-skill-query-methods-survey.md) §5.6（2026-03-28）
> **官方 API 文件：** [clawhub/docs/api.md](https://github.com/openclaw/clawhub/blob/main/docs/api.md)

---

## 目錄

1. [驗證摘要](#1-驗證摘要)
2. [逐端點驗證結果](#2-逐端點驗證結果)
3. [Rate Limit 實測與修訂](#3-rate-limit-實測與修訂)
4. [與設計文件型別定義比對](#4-與設計文件型別定義比對)
5. [與前次調查差異](#5-與前次調查差異)
6. [對設計文件的修訂建議](#6-對設計文件的修訂建議)

---

## 1. 驗證摘要

| # | 端點 | HTTP 狀態 | 符合設計需求 | 備註 |
|---|------|----------|:---:|------|
| 1 | `/.well-known/clawhub.json` | 200 | ✅ | Registry 發現機制正常 |
| 2 | `/api/v1/search?q=...` | 200 | ✅ | 語意搜尋正常，`version` 始終 null |
| 3 | `/api/v1/skills/{slug}` | 200 | ✅ | Detail 資料完整，型別完全吻合 |
| 4 | `/api/v1/skills?limit=&sort=` | 200 | ⚠️ | **仍回傳空陣列**，所有 sort 組合皆空 |
| 5 | `/api/v1/skills/{slug}/versions` | 200 | ✅ | 版本歷史含 changelog |
| 6 | `/api/v1/skills/{slug}/scan` | 200 | ✅ | 安全掃描資料極豐富（VT + LLM） |
| 7 | `/api/v1/skills/{slug}/moderation` | **404** | ⚠️ | 獨立端點不可用（detail 內嵌 moderation 可用） |
| 8 | `/api/v1/skills/{slug}/file?path=` | 200 | ✅ | **已恢復正常**（前次超時） |
| 9 | `/api/v1/resolve?slug=&hash=` | 200 | ✅ | 版本比對功能正常 |
| 10 | `/api/v1/download?slug=&tag=` | 429 | ⚠️ | 獨立 Rate Limit bucket（30/min），未完成下載 |
| 11 | CORS Preflight（OPTIONS） | 204 | ✅ | **`Access-Control-Allow-Origin: *`**，允許任意網域瀏覽器直連 |

**結論**：ClawHub REST API 的核心功能（搜尋、詳情、掃描）完全符合設計文件需求。CORS 驗證確認瀏覽器可直接呼叫（`Access-Control-Allow-Origin: *`），使搜尋架構可從 Portal-api 中繼改為 Portal-web 瀏覽器直連。Listing API 持續不可用，但設計已以 search 為唯一發現機制，不受影響。Rate Limit 數值修正為 180 req/min（非原誤載 120）。

---

## 2. 逐端點驗證結果

### 2.1 Well-Known 端點 — ✅ 正常

```
GET https://clawhub.ai/.well-known/clawhub.json
HTTP/2 200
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

- Vercel 託管，有 CDN 快取（`x-vercel-cache: HIT`）
- ETag 和 Cache-Control 標頭正常

### 2.2 搜尋 API (`/api/v1/search`) — ✅ 正常

**測試 1：** `GET /api/v1/search?q=calendar&limit=5&nonSuspiciousOnly=true`

```json
{
  "results": [
    {
      "score": 3.6058913754532416,
      "slug": "lark-calendar",
      "displayName": "Lark Calendar & Tasks",
      "summary": "Create, update, and delete calendar events and tasks in Lark (Feishu). Includes employee directory for automatic name-to-user_id resolution.",
      "version": null,
      "updatedAt": 1772248858916
    },
    {
      "score": 3.6040491682573146,
      "slug": "macos-calendar",
      "displayName": "macOS Calendar",
      "summary": "Create, list, and manage macOS Calendar events via AppleScript...",
      "version": null,
      "updatedAt": 1772060135906
    },
    {
      "score": 3.527404529360957,
      "slug": "brainz-calendar",
      "displayName": "Calendar",
      "summary": "Manage Google Calendar events using gcalcli...",
      "version": null,
      "updatedAt": 1772249095645
    },
    {
      "score": 3.5046348597284127,
      "slug": "ws-calendar",
      "displayName": "Calendar",
      "summary": "日程管理。创建日程、设置提醒、查看安排。",
      "version": null,
      "updatedAt": 1773158396657
    },
    {
      "score": 3.433495554699785,
      "slug": "feishu-calendar-event",
      "displayName": "feishu-calendar-event",
      "summary": "飞书日历管理技能...",
      "version": null,
      "updatedAt": 1772363587135
    }
  ]
}
```

**測試 2：** `GET /api/v1/search?q=weather&limit=3&nonSuspiciousOnly=true`

```json
{
  "results": [
    {
      "score": 3.5457470629513863,
      "slug": "weather-pollen",
      "displayName": "Weather Pollen",
      "summary": "Weather and pollen reports for any location using free APIs...",
      "version": null,
      "updatedAt": 1772161362682
    },
    {
      "score": 3.492145254313095,
      "slug": "weather-1-0-0",
      "displayName": "Weather 1.0.0",
      "summary": "Provide current weather and forecasts using wttr.in and Open-Meteo APIs...",
      "version": null,
      "updatedAt": 1772062544757
    },
    {
      "score": 3.4802602877858586,
      "slug": "weather-like-test",
      "displayName": "Weather Like Test",
      "summary": "Get current weather and forecasts (no API key required).",
      "version": null,
      "updatedAt": 1772064635893
    }
  ]
}
```

**驗證結論：**
- `version` 欄位在**所有搜尋結果中始終為 `null`**（2 次查詢、8 筆結果皆一致），與前次調查結論一致
- 語意搜尋品質佳，中英文皆可搜尋
- `nonSuspiciousOnly=true` 參數正常運作
- 回應時間約 700ms
- 搜尋結果**不包含** stats（downloads/stars）、author、metadata 等欄位

### 2.3 Skill 詳情 API (`/api/v1/skills/{slug}`) — ✅ 正常

**測試 1：** `GET /api/v1/skills/lark-calendar`（無 OS 限制的 Skill）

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
    "changelog": "Initial release: Full CRUD for Lark calendar events and tasks with dynamic employee directory",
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

**測試 2：** `GET /api/v1/skills/macos-calendar`（有 OS 限制的 Skill）

```json
{
  "skill": {
    "slug": "macos-calendar",
    "displayName": "macOS Calendar",
    "summary": "Create, list, and manage macOS Calendar events via AppleScript...",
    "tags": { "latest": "1.2.0" },
    "stats": {
      "comments": 0,
      "downloads": 4474,
      "installsAllTime": 62,
      "installsCurrent": 59,
      "stars": 4,
      "versions": 1
    },
    "createdAt": 1771354113927,
    "updatedAt": 1772060135906
  },
  "latestVersion": {
    "version": "1.2.0",
    "createdAt": 1771354113927,
    "changelog": "- Added detailed usage instructions and examples...",
    "license": null
  },
  "metadata": {
    "os": ["macos"],
    "systems": null
  },
  "owner": {
    "handle": "example-publisher",
    "userId": "<user-id>",
    "displayName": "Example Publisher",
    "image": "https://example.com/avatar.png"
  },
  "moderation": null
}
```

**驗證結論：**
- Detail API 回傳資料完整，**完全符合設計文件 `ClawHubSkillDetail` 型別**
- `metadata.os` 欄位在有 OS 限制的 Skill 中正確回傳 `["macos"]`
- `owner.userId` 為 API 額外回傳但設計型別未定義的欄位（無害，可忽略或選擇性使用）
- `moderation` 對於未被標記的 Skill 回傳 `null`
- 回應時間約 600ms

### 2.4 Skills Listing API (`/api/v1/skills`) — ⚠️ 仍回傳空陣列

測試的所有排序組合：

```
GET /api/v1/skills?limit=5&sort=updated                        → {"items":[],"nextCursor":null}  HTTP 200
GET /api/v1/skills?limit=5&sort=downloads                      → {"items":[],"nextCursor":null}  HTTP 200
GET /api/v1/skills?limit=5&sort=downloads&nonSuspiciousOnly=true → {"items":[],"nextCursor":null}  HTTP 200
GET /api/v1/skills?limit=3&sort=trending                        → {"items":[],"nextCursor":null}  HTTP 200
```

**驗證結論：**
- 所有 sort 組合均回傳空陣列，HTTP 200（非錯誤，而是「無結果」）
- 與前次調查（2026-03-28）結論一致，**此端點持續不可用**
- 設計文件 §3.5 已正確處理此情況（搜尋為唯一發現機制）

### 2.5 版本歷史 API (`/api/v1/skills/{slug}/versions`) — ✅ 正常

`GET /api/v1/skills/lark-calendar/versions?limit=5`

```json
{
  "items": [
    {
      "version": "1.0.0",
      "createdAt": 1770042417246,
      "changelog": "Initial release: Full CRUD for Lark calendar events and tasks with dynamic employee directory",
      "changelogSource": "user"
    }
  ],
  "nextCursor": null
}
```

**驗證結論：**
- 版本歷史含 `changelogSource` 欄位（`"user"` 或 `"auto"`），設計型別未定義但可選擇性使用
- 分頁機制 `nextCursor` 正常

### 2.6 安全掃描 API (`/api/v1/skills/{slug}/scan`) — ✅ 正常，資料極豐富

`GET /api/v1/skills/lark-calendar/scan`（回應 6,551 bytes）

```json
{
  "skill": {
    "slug": "lark-calendar",
    "displayName": "Lark Calendar & Tasks"
  },
  "version": {
    "version": "1.0.0",
    "createdAt": 1770042417246,
    "changelogSource": "user"
  },
  "moderation": null,
  "security": {
    "status": "suspicious",
    "hasWarnings": true,
    "checkedAt": 1774667975966,
    "model": "gpt-5-mini",
    "hasScanResult": true,
    "sha256hash": "7a5c3d5079ec69e21cbb04844c044576132ac9c8cdbb021b2774a1c7250edde3",
    "virustotalUrl": "https://www.virustotal.com/gui/file/7a5c...",
    "scanners": {
      "vt": {
        "status": "clean",
        "verdict": "benign",
        "normalizedStatus": "clean",
        "analysis": "Type: OpenClaw Skill\nName: lark-calendar\n...(詳細分析文字)...",
        "source": "palm",
        "checkedAt": 1774667975966
      },
      "llm": {
        "status": "suspicious",
        "verdict": "suspicious",
        "normalizedStatus": "suspicious",
        "confidence": "medium",
        "summary": "The code matches the stated Lark calendar/task purpose, but...",
        "dimensions": [
          {
            "name": "purpose_capability",
            "label": "Purpose & Capability",
            "rating": "concern",
            "detail": "...metadata omits required runtime secrets and binaries..."
          },
          {
            "name": "instruction_scope",
            "label": "Instruction Scope",
            "rating": "note",
            "detail": "...loads secrets from .secrets.env at relative path..."
          },
          {
            "name": "install_mechanism",
            "label": "Install Mechanism",
            "rating": "concern",
            "detail": "...no install spec but package includes Node dependencies..."
          },
          {
            "name": "environment_proportionality",
            "label": "Credentials",
            "rating": "concern",
            "detail": "...required env vars not declared in registry metadata..."
          },
          {
            "name": "persistence_privilege",
            "label": "Persistence & Privilege",
            "rating": "ok",
            "detail": "...does not request permanent privileges..."
          }
        ],
        "guidance": "What to check before installing or running this skill:...",
        "findings": null,
        "model": "gpt-5-mini",
        "checkedAt": 1770799669551
      }
    }
  }
}
```

**驗證結論：**
- 安全掃描資料遠超預期，包含 VirusTotal + LLM 雙重分析
- LLM 維度評估（5 維度 × rating）非常適合 Portal UI 顯示安全狀態標籤
- `security.status` 可直接用於 UI 的 clean/suspicious/malicious 標記
- `guidance` 欄位提供使用者可讀的安裝建議
- `sha256hash` 可用於 resolve API 的版本比對

### 2.7 審核 API (`/api/v1/skills/{slug}/moderation`) — ⚠️ HTTP 404

`GET /api/v1/skills/lark-calendar/moderation`

```
HTTP 404: Moderation details unavailable
```

**驗證結論：**
- **獨立 moderation 端點對未被標記的 Skill 回傳 404**
- Detail API（§2.3）內嵌的 `moderation` 欄位回傳 `null`（對未標記 Skill）
- 設計文件 §3.3 將 moderation 列為路徑 A 操作，但**應改用 scan API 的 `security.status` 或 detail API 的 `moderation` 欄位**，而非此獨立端點
- 此端點可能僅對實際被 flagged 的 Skill 回傳資料

### 2.8 原始檔案 API (`/api/v1/skills/{slug}/file`) — ✅ 已恢復（前次超時）

`GET /api/v1/skills/lark-calendar/file?path=SKILL.md`

```
HTTP 200
Content-Type: text/plain (非 JSON)
```

回傳完整的 SKILL.md 內容（Markdown 格式，含 YAML frontmatter、安裝說明、使用範例等），截取前段：

```markdown
---
name: lark-calendar
description: Create, update, and delete calendar events and tasks in Lark (Feishu)...
version: 1.0.0
author: Example Publisher
---

# Lark Calendar & Task Skill
...
```

**驗證結論：**
- **前次調查（2026-03-28）報告此端點超時，現已恢復正常**
- 回傳 `text/plain`（非 JSON），直接為檔案原始內容
- 可用於 Portal UI 預覽 Skill 的 SKILL.md 說明文件（未來 Phase）

### 2.9 版本比對 API (`/api/v1/resolve`) — ✅ 正常

`GET /api/v1/resolve?slug=lark-calendar&hash=7a5c3d5079ec69e21cbb04844c044576132ac9c8cdbb021b2774a1c7250edde3`

```json
{
  "slug": "lark-calendar",
  "match": null,
  "latestVersion": {
    "version": "1.0.0"
  }
}
```

**驗證結論：**
- 回傳 `match: null` 表示提供的 hash 未精確匹配到某個已知版本
- `latestVersion` 提供最新版本資訊
- 可用於未來「更新檢測」功能：比對本地安裝的 Skill hash 與 registry 最新版

### 2.10 下載 API (`/api/v1/download`) — ⚠️ 有獨立 Rate Limit Bucket

`GET /api/v1/download?slug=lark-calendar&tag=latest`

因獨立的 download rate limit bucket（30/min per IP）導致所有嘗試均被 429。回傳標頭確認端點存在：

```http
HTTP/2 429
ratelimit-limit: 30
ratelimit-remaining: 0
ratelimit-reset: 39
retry-after: 39
x-ratelimit-limit: 30
```

**驗證結論：**
- 端點存在且有正確的 Rate Limit 回傳（非 404）
- **Download 有獨立的 rate limit bucket**：`30/min per IP`（Read 為 `180/min`）
- 設計文件中的安裝流程使用 `openclaw skills install` CLI（而非直接 download），因此此 API 不在關鍵路徑上
- 官方 GitHub API 文件未明確區分 download bucket，但實測確認是分開的

### 2.11 CORS 驗證 — ✅ 完全支援跨域（`Access-Control-Allow-Origin: *`）

> **驗證日期：** 2026-03-29
> **目的：** 確認 Portal-web（不同網域的瀏覽器）能否直接呼叫 ClawHub REST API，以決定搜尋架構是否可從 Portal-api 中繼改為瀏覽器直連。

**CORS Preflight 請求：**

```
OPTIONS https://clawhub.ai/api/v1/search?q=test
Origin: https://portal.iclawagent.com
Access-Control-Request-Method: GET
Access-Control-Request-Headers: Accept
```

**回應（HTTP 204）：**

```http
HTTP/2 204
access-control-allow-headers: Accept
access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD
access-control-allow-origin: *
access-control-max-age: 86400
```

**GET 請求 CORS 標頭確認：**

```
GET https://clawhub.ai/api/v1/search?q=test
Origin: https://portal.iclawagent.com
```

```http
HTTP/2 200
access-control-allow-origin: *
content-type: application/json
ratelimit-limit: 180
```

**驗證結論：**
- **`Access-Control-Allow-Origin: *`**：允許**任何網域**的瀏覽器直接呼叫，無 CORS 限制
- **`Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD`**：支援所有常用 HTTP 方法
- **`Access-Control-Max-Age: 86400`**：Preflight 結果可快取 24 小時，後續請求不需重新 preflight
- Convex/Vercel 後端預設啟用 CORS wildcard

**對設計文件的重大影響：**

搜尋/詳情/掃描操作可從 **Portal-api 中繼模式**改為 **Portal-web 瀏覽器直連模式**：

| | Portal-api 中繼（舊） | 瀏覽器直連（新） |
|---|---|---|
| 延遲 | 2 hop（Portal-web → Portal-api → ClawHub） | 1 hop（Portal-web → ClawHub） |
| Rate Limit | 全平台共用 Portal-api 出口 IP（180/min） | 每位會員瀏覽器各自 IP（180/min each） |
| 可快取 | 可用 Redis 做伺服器端快取 | 無法做伺服器端快取 |
| 認證 token | 未來可加伺服器端 API token（900/min） | 不可攜帶 API token |
| 後端負載 | Portal-api 需處理搜尋請求 | Portal-api 完全不涉及搜尋 |

---

## 3. Rate Limit 實測與修訂

### 3.1 實測標頭（HTTP 200 回應）

```http
ratelimit-limit: 180
ratelimit-remaining: 86
ratelimit-reset: 44
x-ratelimit-limit: 180
x-ratelimit-remaining: 86
x-ratelimit-reset: 1774715280
```

### 3.2 實測標頭（HTTP 429 回應）

```http
HTTP/2 429
ratelimit-limit: 180
ratelimit-remaining: 0
ratelimit-reset: 8
retry-after: 8
x-ratelimit-limit: 180
x-ratelimit-remaining: 0
x-ratelimit-reset: 1774715460
```

### 3.3 Rate Limit 數值修訂

| 類型 | 前次調查 §5.4 | 官方 GitHub 文件 | 實測值 | 結論 |
|------|-------------|----------------|-------|------|
| **Read（匿名）** | 120/min per IP | **180/min** per IP | **180/min** | ⚠️ 調查需修訂 |
| **Read（已認證）** | 600/min per key | **900/min** per key | 未測試 | ⚠️ 調查需修訂 |
| **Write（匿名）** | 30/min per IP | **45/min** per IP | 未測試 | ⚠️ 調查需修訂 |
| **Write（已認證）** | 120/min per key | **180/min** per key | 未測試 | ⚠️ 調查需修訂 |
| **Download（匿名）** | 20/min per IP | 未明確區分 | **30/min** | ⚠️ 獨立 bucket |

### 3.4 Rate Limit 標頭格式

全部 6 個標頭均已確認存在且語意正確：

| 標頭 | 語意 | 格式 |
|------|------|------|
| `X-RateLimit-Limit` | 視窗總額度 | 數字（如 `180`） |
| `X-RateLimit-Remaining` | 剩餘額度 | 數字 |
| `X-RateLimit-Reset` | 重置時間 | **Unix epoch 秒**（絕對時間） |
| `RateLimit-Limit` | 視窗總額度 | 數字（同 X- 版本） |
| `RateLimit-Remaining` | 剩餘額度 | 數字 |
| `RateLimit-Reset` | 重置倒數 | **延遲秒數**（相對時間） |
| `Retry-After` | 429 時等待秒數 | **延遲秒數**（僅 429） |

---

## 4. 與設計文件型別定義比對

### 4.1 `ClawHubSearchResult`（設計文件 §5.1）

| 欄位 | 設計型別 | 實際回傳 | 匹配 |
|------|---------|---------|:---:|
| `score` | `number` | `3.6058913754532416` | ✅ |
| `slug` | `string` | `"lark-calendar"` | ✅ |
| `displayName` | `string \| null` | `"Lark Calendar & Tasks"` | ✅ |
| `summary` | `string \| null` | `"Create, update, and..."` | ✅ |
| `version` | `string \| null` | `null`（始終） | ✅ |
| `updatedAt` | `number \| null` | `1772248858916` | ✅ |

**結論：完全匹配**，無新增欄位、無缺漏欄位。

### 4.2 `ClawHubSkillDetail`（設計文件 §5.1）

| 欄位路徑 | 設計型別 | 實際回傳 | 匹配 |
|----------|---------|---------|:---:|
| `skill.slug` | `string` | ✅ | ✅ |
| `skill.displayName` | `string` | ✅ | ✅ |
| `skill.summary` | `string \| null` | ✅ | ✅ |
| `skill.tags` | `Record<string, string>` | `{"latest":"1.0.0"}` | ✅ |
| `skill.stats.comments` | `number` | `0` | ✅ |
| `skill.stats.downloads` | `number` | `4870` | ✅ |
| `skill.stats.installsAllTime` | `number` | `43` | ✅ |
| `skill.stats.installsCurrent` | `number` | `42` | ✅ |
| `skill.stats.stars` | `number` | `3` | ✅ |
| `skill.stats.versions` | `number` | `1` | ✅ |
| `skill.createdAt` | `number` | `1770042417246` | ✅ |
| `skill.updatedAt` | `number` | `1772248858916` | ✅ |
| `latestVersion.version` | `string` | `"1.0.0"` | ✅ |
| `latestVersion.createdAt` | `number` | `1770042417246` | ✅ |
| `latestVersion.changelog` | `string` | ✅ | ✅ |
| `latestVersion.license` | `string \| null` | `null` | ✅ |
| `metadata` | `null \| {os?, systems?}` | `null` / `{"os":["macos"],"systems":null}` | ✅ |
| `owner.handle` | `string \| null` | `"example-publisher"` | ✅ |
| `owner.displayName` | `string \| null` | `"Example Publisher"` | ✅ |
| `owner.image` | `string \| null` | GitHub avatar URL | ✅ |
| `moderation` | `object \| null` | `null` | ✅ |

**API 額外回傳但設計未定義的欄位：**

| 欄位 | 型別 | 說明 | 建議 |
|------|------|------|------|
| `owner.userId` | `string` | Publisher 唯一識別符（如 `"<user-id>"`） | 可忽略，或加入型別供未來使用 |

**結論：完全匹配**，1 個額外欄位（`owner.userId`），無影響。

### 4.3 Scan API 回傳結構（設計文件未定義完整型別）

設計文件 §3.3 將安全掃描列為路徑 A 操作，但未定義回傳型別。建議新增以下型別：

```typescript
export type ClawHubScanResult = {
  skill: { slug: string; displayName: string };
  version: { version: string; createdAt: number; changelogSource: string };
  moderation: null | { /* 待被 flagged skill 確認 */ };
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
```

---

## 5. 與前次調查差異

| 項目 | 前次調查（2026-03-28） | 本次驗證（2026-03-29） | 變化 |
|------|---------------------|---------------------|------|
| File API | **超時** | **HTTP 200，正常回傳** | ✅ 已修復 |
| Rate Limit (Read) | 120/min per IP | **180/min per IP** | ⚠️ 需修訂 |
| Rate Limit (Auth Read) | 600/min per key | **900/min per key**（官方文件） | ⚠️ 需修訂 |
| Rate Limit (Write) | 30/min per IP | **45/min per IP**（官方文件） | ⚠️ 需修訂 |
| Rate Limit (Download) | 20/min per IP | **30/min per IP** | ⚠️ 獨立 bucket 已確認 |
| Listing API | 空陣列 | **仍為空陣列** | 無變化 |
| CORS | 未驗證 | **`Access-Control-Allow-Origin: *`** | ✅ 瀏覽器直連可行 |
| Search version=null | 確認 | **再次確認** | 無變化 |
| Moderation 端點 | 未單獨測試 | **HTTP 404** | ⚠️ 新發現 |
| Resolve 端點 | 未測試 | **HTTP 200，正常** | ✅ 新驗證 |
| Download 獨立 bucket | 未驗證 | **確認 30/min 獨立 bucket** | ✅ 新發現 |

---

## 6. 對設計文件的修訂建議

### 6.1 需要修訂的項目

| 位置 | 現有內容 | 建議修訂 | 優先級 |
|------|---------|---------|:---:|
| 設計文件 §7.3 表格 | "匿名 120 req/min per IP" | **180 req/min per IP** | 高 |
| 設計文件 §10 風險表 | "ClawHub REST API rate limit（匿名 120/min）" | **180/min** | 高 |
| 調查報告 §5.4 | Read: 120/min, Write: 30/min, Download: 20/min | Read: **180**/min, Write: **45**/min, Download: **30**/min | 高 |
| 設計文件 §3.3 | 安全掃描列為路徑 A | 確認正確，建議補充 scan 回傳型別定義 | 中 |
| 設計文件 §5.1 型別 | `ClawHubSkillDetail` 無 `owner.userId` | 可選：加入 `userId?: string` | 低 |

### 6.2 無需修訂的項目（設計已正確處理）

- ✅ Listing API 不可用 → 設計 §3.5 已以 search 為唯一發現機制
- ✅ Search version=null → 設計 §3.4 已標記，透過 detail API enrichment 補充
- ✅ 搜尋不需 instance running → 設計 §3.3 路徑 A 已正確處理
- ✅ `ClawHubSearchResult` 型別定義 → 完全匹配
- ✅ `ClawHubSkillDetail` 型別定義 → 完全匹配
- ✅ enrichSearchResults 策略 → 搜尋 + 並行 detail 方案可行

### 6.3 新發現可供利用的功能

| 功能 | API | 可用於 |
|------|-----|-------|
| **File API 已恢復** | `/api/v1/skills/{slug}/file?path=SKILL.md` | 未來 Phase：Portal 上預覽 SKILL.md |
| **Resolve API** | `/api/v1/resolve?slug=&hash=` | 未來 Phase：檢測已安裝 Skill 是否有更新 |
| **Scan guidance 文字** | `security.scanners.llm.guidance` | Portal UI：安裝前顯示安全建議 |
| **LLM 維度評估** | `security.scanners.llm.dimensions` | Portal UI：安全評估詳細報告 |

### 6.4 Rate Limit 策略調整建議

由於實際 rate limit 為 180/min（非 120/min），風險評估可略為調降：

- 匿名 180 req/min 共用出口 IP，假設 Portal-api 的搜尋流量為：
  - 每次搜尋 = 1 search + N detail（N = limit，通常 10）= 11 req
  - 180 / 11 ≈ 16 次搜尋/min（同時）
  - 足以應付初期用量，但仍建議實作 Portal-api 端的短期快取（60s TTL）

---

## 附錄：驗證環境

- **HTTP 客戶端：** curl
- **認證：** 無（匿名存取）
- **目標：** `https://clawhub.ai`（Vercel → Convex 後端）
- **觀察到的基礎設施：** Vercel 前端 + Cloudflare CDN (`cf-ray` 標頭) + Caddy reverse proxy (`via: 1.1 Caddy`)
