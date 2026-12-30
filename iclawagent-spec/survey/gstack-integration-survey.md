# gstack 深度研究與 iClawAgent 開發流程整合分析

> **調查日期**：2026-03-31
> **狀態**：已完成
> **關聯文件**：
> - `system-design/iClawAgent-c4-architecture.md` — C4 架構圖
> - `survey/frontend-and-api-tech-stack-comparison.md` — 前端與 API 技術棧比較
> - `survey/openclaw-skill-query-methods-survey.md` — OpenClaw Skill 查詢方式調查
> - `survey/openclaw-research-deep-dive-0326.md` — OpenClaw 深度研究

---

## 目錄

1. [調查背景](#1-調查背景)
2. [gstack 全貌概述](#2-gstack-全貌概述)
3. [核心架構深度解析](#3-核心架構深度解析)
4. [Skill 工作流體系](#4-skill-工作流體系)
5. [與 iClawAgent 開發流程的整合分析](#5-與-iclawagent-開發流程的整合分析)
6. [整合方案設計](#6-整合方案設計)
7. [風險評估與限制](#7-風險評估與限制)
8. [結論與建議](#8-結論與建議)

---

## 1. 調查背景

### 1.1 調查動機

iClawAgent 平台進入 Phase 1 開發階段，面對以下挑戰：

- **前端 QA 覆蓋不足**：Portal Web 與 Backoffice Web 兩個 Next.js 應用缺乏系統性的瀏覽器端自動化測試
- **程式碼審查依賴人工**：缺乏系統化的 code review
- **部署流程手動步驟多**：Fly.io（4 個後端服務）+ Cloudflare Pages（2 個前端）的部署涉及多步驟
- **設計一致性維護困難**：兩套 Web 應用的 UI 一致性缺乏系統性檢查機制

gstack 作為 "Claude Code skills + fast headless browser" 的整合方案，其工作流驅動的 AI 輔助開發模式可能填補上述空缺。

### 1.2 調查範圍

| 面向 | 範圍 |
|------|------|
| gstack 版本 | v0.14.5.0（截至 2026-03-31 最新） |
| 分析深度 | 原始碼層級（commands.ts、server.ts、cli.ts、SKILL.md 模板系統） |
| 整合目標 | iClawAgent monorepo 開發流程（非生產環境部署） |
| AI Host 環境 | Cursor IDE（非原生 Claude Code） |

---

## 2. gstack 全貌概述

### 2.1 專案定位

gstack（Garry's Stack）是一個 Bun-first 的 monorepo，核心定位為：

> *"Claude Code skills + fast headless browser. One repo, one install, entire AI engineering workflow."*

它將三個能力綑綁在一個安裝中：

| 層級 | 能力 | 技術實作 |
|------|------|----------|
| **Skill 層** | 30+ 個 AI 代理工作流（QA、Review、Ship、Design 等） | Markdown SKILL.md + bash hooks |
| **Browse 層** | 持久化無頭瀏覽器守護程序 | Playwright + Chromium + Bun.serve HTTP daemon |
| **Design 層** | AI 驅動的設計 mockup 產生與比對 | OpenAI image API + CLI pipeline |
| **觀測層** | 本地分析 + 可選遠端遙測 | JSONL + Supabase Edge Functions |

### 2.2 核心設計哲學

從 `ARCHITECTURE.md` 和 `ETHOS.md` 提煉的關鍵設計原則：

1. **Sub-second latency**：AI 代理與瀏覽器互動需要亞秒級延遲，因此採用 daemon 模型而非 per-command cold-start
2. **Persistent state**：登入狀態、cookies、localStorage 跨指令保持，避免反覆認證
3. **Docs from code**：SKILL.md 從 `commands.ts` 自動產生（template pipeline），避免文件漂移
4. **Errors for AI**：錯誤訊息為 AI 代理設計，包含可執行的修復建議
5. **Search Before Building**：三層知識體系——tried-and-true → new-and-popular → first-principles

### 2.3 技術棧摘要

| 技術 | 用途 | 備註 |
|------|------|------|
| **Bun** | Runtime + 編譯二進位 + 內建 SQLite | 編譯後 ~58MB 單一執行檔 |
| **Playwright** | Chromium 自動化 | 非 Puppeteer，提供 Locator API |
| **TypeScript** | 全專案語言 | Bun 原生 TS 執行，無需額外編譯步驟 |
| **HTTP (Bun.serve)** | CLI ↔ Server 通訊 | 非 WebSocket、非 MCP，純 HTTP + plain text |

---

## 3. 核心架構深度解析

### 3.1 Browse Daemon 架構

```
AI Agent (Claude Code / Cursor)
    │
    │  Shell tool call: $B <command> [args...]
    │
    ▼
┌─────────────────────────────┐
│  CLI (compiled binary)       │  ← 讀取 .gstack/browse.json
│  • 檢查 server health       │  ← HTTP GET /health
│  • 版本不符自動重啟          │  ← .version SHA 比對
│  • POST /command to server   │
└──────────┬──────────────────┘
           │ HTTP (localhost:random-port)
           │ Authorization: Bearer <uuid-token>
           ▼
┌─────────────────────────────┐
│  Server (Bun.serve)          │  ← 命令分派：READ / WRITE / META
│  • 60+ 個指令               │
│  • 3 個 ring buffer (50K)    │  ← console / network / dialog
│  • 30 分鐘閒置自動關閉       │
│  • Crash → exit（不自癒）    │
└──────────┬──────────────────┘
           │ CDP (Chrome DevTools Protocol)
           ▼
┌─────────────────────────────┐
│  Chromium (headless)         │
│  • 持久化 tabs & cookies    │
│  • Accessibility tree → refs │
└─────────────────────────────┘
```

**關鍵設計決策**：

| 決策 | 選擇 | 放棄方案 | 理由 |
|------|------|----------|------|
| 通訊協定 | HTTP req/res | WebSocket / MCP | 更簡單、可用 curl 除錯、token 節省 |
| 失敗策略 | 退出 + CLI 自動重啟 | 自我修復 | 比嘗試重連半死瀏覽器更可靠 |
| Port 分配 | 隨機 10000-60000 | 固定 port range | 支援多 workspace 零衝突 |
| 元素定位 | Playwright Locator (@e refs) | DOM mutation (data-ref) | 不受 CSP、框架 hydration、Shadow DOM 影響 |

### 3.2 命令體系（60+ 指令）

命令按副作用分為三類，這不僅是組織方式，也是 server 的分派依據：

| 類別 | 指令數 | 代表指令 | 特性 |
|------|--------|----------|------|
| **READ** | 17 | `text`, `html`, `links`, `cookies`, `console`, `network`, `inspect` | 無副作用，可安全重試 |
| **WRITE** | 22 | `goto`, `click`, `fill`, `press`, `scroll`, `cookie-import-browser` | 修改頁面狀態，非冪等 |
| **META** | 17 | `snapshot`, `screenshot`, `tabs`, `chain`, `handoff`, `frame` | Server 層級操作 |

**對 iClawAgent 開發特別有用的指令**：

| 指令 | 用途場景 |
|------|----------|
| `snapshot -i` | 取得頁面互動元素的 accessibility tree + @e refs |
| `goto` + `fill` + `click` | 自動化表單填寫與提交測試 |
| `console --errors` | 前端 JavaScript 錯誤監控 |
| `network` | API 請求追蹤（Portal API、Backoffice API 呼叫驗證） |
| `responsive` | 多裝置截圖（mobile 375x812、tablet 768x1024、desktop 1280x720） |
| `diff` | 頁面文字差異比對（部署前後對比） |
| `cookies` / `storage` | Session 與認證狀態驗證 |
| `chain` | 多步驟指令批次執行 |
| `inspect` | 深度 CSS 檢查（CDP full rule cascade） |

### 3.3 Ref 系統（@e / @c）

這是 gstack 與 Cursor IDE 原生 browser tools 最大的差異化特徵：

```
1. 執行 snapshot -i
2. Playwright page.accessibility.snapshot() 取得 ARIA tree
3. Parser 走訪 tree，分配 sequential refs: @e1, @e2, @e3...
4. 每個 ref 對應一個 Playwright Locator: getByRole(role, { name }).nth(index)
5. 後續指令直接使用 ref: click @e3, fill @e4 "value"
```

**Staleness 偵測**：`resolveRef()` 在使用前執行 `locator.count()` 檢查（~5ms），比 Playwright 預設 30 秒 timeout 快得多。

### 3.4 安全模型

| 層面 | 機制 |
|------|------|
| 網路隔離 | 僅綁定 `localhost`，不對外暴露 |
| 認證 | Bearer token（隨機 UUID），state file mode 0o600 |
| Cookie 安全 | 記憶體中解密，不寫入磁碟明文，DB 唯讀副本 |
| 內容信任邊界 | `wrapUntrustedContent()` 標記第三方頁面內容 |
| Shell 注入防護 | 硬編碼瀏覽器清單，`Bun.spawn()` + 明確引數陣列 |

### 3.5 SKILL.md 模板系統

```
SKILL.md.tmpl          （人工撰寫的工作流 + {{PLACEHOLDER}}）
       ↓
gen-skill-docs.ts      （從原始碼 metadata 填充）
       ↓
SKILL.md               （committed，自動產生段落）
```

| Placeholder | 資料來源 | 產生內容 |
|-------------|----------|----------|
| `{{COMMAND_REFERENCE}}` | `commands.ts` | 分類命令表 |
| `{{SNAPSHOT_FLAGS}}` | `snapshot.ts` | Flag 參考 |
| `{{PREAMBLE}}` | `gen-skill-docs.ts` | 更新檢查、session 追蹤、貢獻者模式 |
| `{{QA_METHODOLOGY}}` | `gen-skill-docs.ts` | QA 方法論（/qa 與 /qa-only 共用） |
| `{{REVIEW_DASHBOARD}}` | `gen-skill-docs.ts` | Review 就緒儀表板 |
| `{{TEST_BOOTSTRAP}}` | `gen-skill-docs.ts` | 測試框架偵測與 CI/CD 設定 |

---

## 4. Skill 工作流體系

### 4.1 完整 Skill 清單與分類

gstack 包含 30+ 個 slash skills，按開發生命週期分類：

| 階段 | Skill | 功能 |
|------|-------|------|
| **規劃** | `/plan-ceo-review` | CEO 級策略審查 |
| | `/plan-eng-review` | 工程計畫審查 |
| | `/plan-design-review` | 設計計畫審查 |
| | `/autoplan` | 自動化任務規劃 |
| **開發** | `/browse` | 持久化無頭瀏覽器操作 |
| | `/codex` | OpenAI Codex 整合 |
| | `/learn` | 學習與知識擷取 |
| **品質** | `/qa` | 完整 QA 測試流程 |
| | `/qa-only` | 純 QA（無部署） |
| | `/review` | 多面向程式碼審查 |
| | `/design-review` | 設計稽核 |
| | `/design-consultation` | 設計諮詢 |
| **部署** | `/ship` | 端到端部署流程（含 pre-flight 檢查） |
| | `/setup-deploy` | 部署環境設定 |
| | `/land-and-deploy` | 合併 + 部署 |
| **安全** | `/guard` | 安全檢查 |
| | `/freeze` / `/unfreeze` | 程式碼凍結機制 |
| | `/careful` | 謹慎模式 |
| **設計** | `/design-html` | HTML mockup 產生 |
| | `/design-shotgun` | 多方案設計探索 |
| **營運** | `/retro` | 回顧 |
| | `/office-hours` | 問答時間 |
| | `/document-release` | Release 文件產生 |
| | `/benchmark` | 效能基準測試 |
| | `/investigate` | 問題調查 |

### 4.2 與 iClawAgent 開發相關的關鍵 Skill 分析

#### `/qa` — QA 測試工作流

**核心流程**：
1. 偵測測試框架（Vitest、Jest、Playwright 等）
2. 執行現有測試 + 報告覆蓋率
3. 使用 browse daemon 進行 UI 端到端測試
4. 視覺回歸測試（responsive screenshots）

**與 iClawAgent 的匹配度**：高。iClawAgent 已使用 Vitest（三層：unit / integration / e2e），且前端缺乏系統性瀏覽器端測試。

#### `/review` — 程式碼審查工作流

**核心流程**：
1. `git diff` 分析變更範圍
2. 多專家審查（`review/specialists/*.md`）
3. Review Readiness Dashboard
4. 安全性、效能、可維護性多維度評分

**與 iClawAgent 的匹配度**：高。可補足目前缺少的審查環節。

#### `/ship` — 部署工作流

**核心流程**：
1. Pre-flight 檢查（tests pass、lint clean、no merge conflicts）
2. Review Readiness Dashboard
3. PR 建立與描述產生
4. 部署後驗證

**與 iClawAgent 的匹配度**：中。iClawAgent 已有完整 CI/CD（`.github/workflows/ci.yml`），但 pre-flight 檢查和部署後驗證的自動化仍有空間。

#### `/design-review` — 設計稽核工作流

**核心流程**：
1. Browse 打開 target URL
2. Responsive screenshots（三裝置）
3. Accessibility audit
4. 設計系統一致性檢查

**與 iClawAgent 的匹配度**：中高。Portal Web 同時承擔行銷首頁和會員儀表板，UI 一致性維護是實際痛點。

---

## 5. 與 iClawAgent 開發流程的整合分析

### 5.1 現有開發流程 vs gstack 能力對照

| iClawAgent 現有流程 | 現有工具 | gstack 可補強之處 |
|---------------------|----------|-------------------|
| **單元測試** | Vitest + 覆蓋率門檻（40% lines） | `/qa` 可自動化測試產生與覆蓋率分析 |
| **整合測試** | Vitest integration config + staging secrets | Browse daemon 可補充 HTTP API 端到端驗證 |
| **E2E 測試** | Vitest e2e config（Telegram flow、cold-start） | Browse daemon 可補充 Web UI e2e 測試 |
| **前端測試** | *缺乏系統性瀏覽器測試* | **核心價值**：browse snapshot + responsive + diff |
| **Code Review** | *無正式 review 流程* | **核心價值**：`/review` 多專家 AI 審查 |
| **部署** | CI/CD（staging on push to main, prod on tag） | `/ship` pre-flight + post-deploy 驗證 |
| **設計稽核** | *無* | `/design-review` responsive + accessibility |
| **安全審查** | iclawagent-spec/security/ 下手動文件 | `/guard` 自動化安全掃描 |
| **回顧** | *無正式流程* | `/retro` 結構化回顧 |

### 5.2 整合可行性矩陣

| 維度 | 狀態 | 說明 |
|------|------|------|
| **AI Host 相容性** | ⚠️ 需適配 | gstack 原生支援 Claude Code；Cursor 需使用 `--host codex` 模式或手動載入 SKILL.md |
| **Runtime 相容性** | ⚠️ 部分相容 | gstack 需要 Bun runtime；iClawAgent 使用 pnpm + Node 22 |
| **OS 支援** | ⚠️ 有限制 | Browse daemon 在 Windows 需要 `server-node.mjs` fallback；Cookie 解密僅支援 macOS |
| **專案結構** | ✅ 相容 | gstack 以 `.gstack/` 儲存狀態，不侵入 monorepo 結構 |
| **CI/CD 整合** | ✅ 可行 | Browse daemon 可在 CI 環境中以 headless 模式運行 |
| **多 Workspace** | ✅ 隨機 port | 每個 workspace 獨立的 daemon 實例 |

### 5.3 技術整合挑戰

#### 挑戰 1：AI Host 差異（Claude Code vs Cursor）

gstack 的 skill 系統設計為 Claude Code 的 `/skill-name` 觸發模式。在 Cursor 環境中：

- **Skills 載入方式不同**：Claude Code 使用 `~/.claude/skills/` symlink；Cursor 使用 `.cursor/skills/` 或 `.cursor/rules/`
- **Tool call 介面不同**：gstack 的 `$B` 命令依賴 shell tool call；Cursor 使用 Shell tool
- **Session 管理不同**：gstack 的 `{{PREAMBLE}}` 追蹤 `~/.gstack/sessions/$PPID`，Cursor 的 session 模型不同

**解法**：`./setup --host codex` 已支援非 Claude Code 環境，產生 `.agents/skills/gstack-*/` 結構。Cursor 可透過 `.cursor/skills/` 載入精簡版 SKILL.md（不含 Claude Code 特定 hooks）。

#### 挑戰 2：Windows 開發環境

gstack 在 Windows 的支援現狀：

| 功能 | Windows 支援 | 備註 |
|------|:---:|------|
| Browse daemon | ✅ | 需 `server-node.mjs`（Node.js fallback） |
| CLI 二進位 | ✅ | Bun 編譯支援 Windows |
| Cookie 匯入 | ❌ | 僅支援 macOS Keychain（DPAPI 未實作） |
| Process 管理 | ⚠️ | `tasklist`/`taskkill` fallback 替代 POSIX signals |
| Legacy cleanup | ⚠️ | `/tmp` 相關清理跳過 |

**實際影響**：Cookie 匯入不可用意味著測試登入狀態需透過 `cookie-import <json>` 手動方式或程式化設定。

#### 挑戰 3：Bun 與 pnpm/Node 並存

iClawAgent monorepo 使用 pnpm workspace + Node 22。gstack 需要 Bun >= 1.0.0。

**解法**：gstack 作為獨立工具安裝（不納入 iClawAgent 的 pnpm workspace），兩個 runtime 共存不衝突。`./setup` 會自動安裝 Bun（如未安裝）。

---

## 6. 整合方案設計

### 6.1 建議的整合層級

根據價值/成本比，建議分三階段導入：

```
Phase A（即刻可用）         Phase B（短期設定）         Phase C（長期整合）
─────────────────          ─────────────────          ─────────────────
• Browse daemon            • /qa 工作流               • CI/CD 中的 browse
  手動指令操作              • /review 工作流             自動化測試
• 前端手動 QA              • /design-review            • 自訂 Skill 開發
• API 端點驗證              工作流                    • 遙測整合
                           • Cursor skills 載入
```

### 6.2 Phase A：Browse Daemon 直接使用（即刻可用）

**安裝**：

```bash
cd gstack
bun install
bun run build
```

**使用場景 A1 — Portal Web 前端驗證**：

```bash
# 啟動 Portal Web dev server
cd iclawagent/iclawagent-app
pnpm --filter @iclawagent/portal-web dev  # port 3000

# 使用 browse daemon 驗證
$B goto http://localhost:3000
$B snapshot -i                 # 取得互動元素
$B responsive portal-home      # 三裝置截圖
$B console --errors            # 檢查 JS 錯誤
$B network                     # 監控 API 呼叫
```

**使用場景 A2 — API 端點驗證**：

```bash
# 啟動 Portal API dev server（port 8080）
$B goto http://localhost:8080/healthz
$B text                        # 驗證 health check 回應
$B goto http://localhost:8080/readyz
$B text                        # 驗證 readiness（Supabase + Redis）
```

**使用場景 A3 — Supabase Auth 流程驗證**：

```bash
$B goto http://localhost:3000
$B snapshot -i
$B click @e5                   # 點擊「Google 登入」按鈕
$B snapshot -i                 # 確認 OAuth redirect
$B cookies                     # 驗證 session cookie
$B storage                     # 檢查 localStorage 中的 auth token
```

### 6.3 Phase B：Skill 工作流導入（短期設定）

**Step 1 — 在 Cursor 中載入 gstack Skills**：

```bash
# 安裝 gstack 並指定 Cursor 相容模式
cd gstack
./setup --host codex

# 複製精簡 skill 到 iClawAgent 的 Cursor skills 目錄
# 方式一：symlink
mklink /D "<workspace>\iclawagent\.cursor\skills\gstack-qa" "<workspace>\gstack\qa"
mklink /D "<workspace>\iclawagent\.cursor\skills\gstack-review" "<workspace>\gstack\review"
mklink /D "<workspace>\iclawagent\.cursor\skills\gstack-browse" "<workspace>\gstack\browse"
```

**Step 2 — /qa 工作流整合**：

建立 iClawAgent 專用 QA 配置，結合 gstack `/qa` 與現有 Vitest 設定：

```
觸發 /qa
  ├── 自動偵測：Vitest 三層配置（unit / integration / e2e）
  ├── 執行：pnpm test（單元測試）
  ├── 執行：pnpm test:integration（整合測試，需 staging secrets）
  ├── Browse QA：
  │   ├── Portal Web (localhost:3000) — 導航、表單、響應式
  │   ├── Backoffice Web (localhost:3001) — 後台功能驗證
  │   └── 截圖存檔到 .gstack/ 目錄
  └── 報告：覆蓋率 + 瀏覽器測試結果 + 截圖
```

**Step 3 — /review 工作流整合**：

```
觸發 /review
  ├── git diff 分析變更範圍
  ├── 專家審查：
  │   ├── 安全性（packages/gatekeeper/、sidecar/ 變更額外關注）
  │   ├── 效能（Fly 6PN 內網通訊路徑）
  │   ├── Supabase migration 審查
  │   └── API 契約一致性（shared/src/config.ts）
  └── Review Readiness Dashboard
```

### 6.4 Phase C：CI/CD 深度整合（長期）

**Browse 自動化進入 CI**：

在 `.github/workflows/ci.yml` 中加入 browse-based 前端測試 job：

```yaml
  browse-qa:
    runs-on: ubuntu-latest
    needs: [unit-test]
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - name: Build browse daemon
        working-directory: gstack
        run: bun install && bun run build
      - name: Start Portal Web
        working-directory: iclawagent-app
        run: pnpm --filter @iclawagent/portal-web build && pnpm --filter @iclawagent/portal-web start &
      - name: Run browse QA
        run: |
          $B goto http://localhost:3000
          $B responsive ci-portal
          $B console --errors
```

**自訂 Skill 開發**：

為 iClawAgent 的特殊需求（Telegram bot 測試、Fly.io 部署驗證）開發專用 skill：

```
iclawagent/.cursor/skills/
├── gstack-qa/SKILL.md          ← symlink to gstack/qa/SKILL.md
├── gstack-review/SKILL.md      ← symlink to gstack/review/SKILL.md
├── iclaw-telegram-qa/SKILL.md  ← 自訂：Telegram webhook 測試
└── iclaw-deploy-verify/SKILL.md ← 自訂：Fly.io 部署後驗證
```

---

## 7. 風險評估與限制

### 7.1 風險矩陣

| 風險 | 嚴重度 | 機率 | 緩解策略 |
|------|:---:|:---:|----------|
| **Bun runtime 與 Node 衝突** | 低 | 低 | 獨立安裝，不進 pnpm workspace |
| **Windows browse daemon 穩定性** | 中 | 中 | `server-node.mjs` fallback 已實作；需關注 `taskkill` 程序管理的邊界情況 |
| **Cookie 匯入不可用（Windows）** | 低 | 確定 | 使用 `cookie-import <json>` 或程式化 session 設定 |
| **SKILL.md 在 Cursor 中的解讀差異** | 中 | 中 | 移除 Claude Code 特定 hooks（PREAMBLE 中的 session tracking 等）；使用 codex host 模式 |
| **gstack 版本更新破壞相容性** | 中 | 低 | 使用 git submodule 或固定版本；`binaryVersion` 自動重啟機制可處理版本不符 |
| **Chromium 在 CI 環境的記憶體消耗** | 中 | 中 | CI runner 需足夠記憶體（建議 4GB+）；Playwright headless 模式較省 |

### 7.2 已知限制

| 限制 | 影響範圍 | 替代方案 |
|------|----------|----------|
| 不支援 MCP 協定 | 無法透過 Cursor MCP 整合 browse | 使用 Shell tool call（`$B` 命令） |
| 無多使用者支援 | 單一 workspace 單一 daemon | 多 workspace 各自獨立 daemon |
| 無 iframe 自動發現 | 需明確 `$B frame` 進入 iframe | 手動指定 frame context |
| Design CLI 需 OpenAI API key | 設計功能需額外費用 | 可跳過 design 功能 |
| Preamble session tracking 非 Cursor 原生 | session 計數不準確 | 在 Cursor 環境中移除 session tracking |

### 7.3 gstack vs Cursor 原生 Browser Tools 比較

Cursor IDE 本身提供 `cursor-ide-browser` MCP server，需評估兩者差異：

| 維度 | Cursor Browser Tools | gstack Browse |
|------|---------------------|---------------|
| **整合方式** | MCP server（原生） | Shell tool call（外部） |
| **持久化** | 每次 lock/unlock session | Daemon 模型，30 分鐘持久化 |
| **Cookie 匯入** | 不支援 | 支援（macOS Keychain） |
| **命令數量** | ~20 | 60+ |
| **Ref 系統** | browser_snapshot refs | @e / @c refs（含 staleness 偵測） |
| **Headed 模式** | 內建 | Chrome extension + sidebar agent |
| **CSS 深度檢查** | 不支援 | `inspect` 命令（CDP full rule cascade） |
| **Visual diff** | 不支援 | `diff` + `responsive` 命令 |
| **效能分析** | `browser_profile_start/stop` | `perf` 命令 |
| **Cleanup** | 不支援 | `cleanup` 命令（ads、cookie banners、sticky） |
| **Canvas** | 原生 canvas support | 不支援 |

**結論**：兩者互補而非替代。Cursor Browser Tools 適合快速互動式瀏覽器操作；gstack Browse 適合持久化 session、複雜 QA 流程和 CI 環境。

---

## 8. 結論與建議

### 8.1 整體評估

| 評估維度 | 評分 | 說明 |
|----------|:---:|------|
| **與 iClawAgent 的契合度** | ★★★★☆ | 前端 QA 和 code review 是核心痛點，gstack 精準命中 |
| **整合成本** | ★★★☆☆ | 需要 Bun runtime 安裝 + Windows 適配 + Cursor skill 載入 |
| **學習曲線** | ★★★★☆ | 命令式 CLI 介面直觀，SKILL.md 文件完善 |
| **維護負擔** | ★★★☆☆ | 外部依賴需追蹤版本更新；skill symlink 需維護 |
| **風險程度** | ★★☆☆☆ | 低風險，不侵入現有程式碼結構 |

### 8.2 建議行動計畫

| 優先序 | 行動項目 | 預期效益 | 建議時程 |
|:---:|----------|----------|----------|
| **P0** | 安裝 gstack + 建置 browse daemon | 開啟前端手動 QA 能力 | 1 天 |
| **P0** | 將 browse daemon 用於 Portal Web 前端驗證 | 替代手動瀏覽器操作 | 即刻 |
| **P1** | 載入 `/review` skill 到 Cursor | AI 輔助 code review | 1 天 |
| **P1** | 載入 `/qa` skill 到 Cursor | 結構化 QA 流程 | 1 天 |
| **P2** | 載入 `/design-review` skill | 設計一致性檢查 | Phase 1 中期 |
| **P2** | 建立 iClawAgent 專用 QA script | 自動化前端回歸測試 | Phase 1 中期 |
| **P3** | CI/CD 整合 browse-based 測試 | 自動化品質閘門 | Phase 1 後期 |
| **P3** | 開發 Telegram QA 自訂 skill | Telegram bot 行為驗證 | Phase 1 後期 |

### 8.3 最終決策

**建議採用 Phase A + Phase B**，暫緩 Phase C。

理由：
1. Phase A（browse daemon 直接使用）幾乎零成本，即刻可用
2. Phase B（skill 工作流）可顯著提升品質保障能力，特別是 `/review` 和 `/qa`
3. Phase C（CI/CD 整合）需要更多驗證 gstack 在 CI 環境（Ubuntu runner）的穩定性，建議待 Phase A/B 累積使用經驗後再評估
4. 不建議用 gstack Browse 替代 Cursor Browser Tools，而是將兩者用於不同場景（互動式 vs 持久化 QA）

---

## 附錄 A：gstack 完整目錄結構（精簡版）

```
gstack/
├── browse/
│   ├── src/          # CLI + server + browser-manager + commands（21 個 TS 模組）
│   ├── test/         # 單元/整合測試
│   ├── scripts/      # build-node-server.sh（Windows Node bundle）
│   └── dist/         # 編譯輸出
├── design/
│   ├── src/          # 設計 mockup CLI（generate, compare, gallery 等）
│   └── test/
├── extension/        # Chrome MV3 extension（side panel, content scripts）
├── lib/              # worktree.ts（git worktree helper）
├── scripts/          # gen-skill-docs.ts, eval-*, analytics.ts
├── supabase/         # migrations + edge functions（telemetry, update-check）
├── test/             # Skill routing, e2e, telemetry tests
├── docs/             # skills.md, designs/
├── bin/              # Shell CLIs（config, telemetry, analytics, relink 等）
├── 30+ skill dirs/   # 每個含 SKILL.md + SKILL.md.tmpl
│   ├── qa/
│   ├── review/       # + specialists/*.md
│   ├── ship/
│   ├── design-review/
│   ├── guard/
│   ├── freeze/ + unfreeze/
│   └── ...
└── Root files: README.md, ARCHITECTURE.md, BROWSER.md, ETHOS.md,
    CONTRIBUTING.md, DESIGN.md, package.json, setup, conductor.json
```

## 附錄 B：Browse 命令快速參考

| 類別 | 指令 | 說明 |
|------|------|------|
| **導航** | `goto <url>` | 導航至 URL |
| | `back` / `forward` / `reload` | 歷史導航 |
| | `url` | 列印當前 URL |
| **閱讀** | `text` | 清理後的頁面文字 |
| | `html [selector]` | 元素或全頁 HTML |
| | `links` | 所有連結 |
| | `forms` | 表單欄位 JSON |
| **互動** | `click <sel\|@ref>` | 點擊 |
| | `fill <sel\|@ref> <val>` | 填充輸入框 |
| | `type <text>` | 輸入文字 |
| | `press <key>` | 按鍵（Enter, Tab, Escape 等） |
| | `scroll [sel]` | 滾動 |
| **檢查** | `console [--errors]` | Console 訊息 |
| | `network [--clear]` | 網路請求 |
| | `cookies` | Cookie JSON |
| | `storage` | localStorage + sessionStorage |
| | `inspect [sel]` | CDP 深度 CSS 檢查 |
| **快照** | `snapshot [-i] [-c] [-C]` | Accessibility tree + refs |
| **截圖** | `screenshot [path]` | 截圖 |
| | `responsive [prefix]` | 三裝置截圖 |
| | `diff <url1> <url2>` | 文字差異比對 |
| **Tabs** | `tabs` / `tab <id>` / `newtab` / `closetab` | 分頁管理 |
| **Server** | `status` / `stop` / `restart` | 服務管理 |
| **Chain** | `chain` | JSON stdin 批次執行 |

## 附錄 C：參考資料

- gstack GitHub Repository
- gstack `ARCHITECTURE.md` — 核心架構設計文件
- gstack `ETHOS.md` — 建造者哲學與搜尋優先原則
- gstack `BROWSER.md` — 瀏覽器操作完整指南
- gstack `docs/skills.md` — 全部 Skill 文件（1162 行）
- gstack `CONTRIBUTING.md` — 貢獻者指南與開發工作流
