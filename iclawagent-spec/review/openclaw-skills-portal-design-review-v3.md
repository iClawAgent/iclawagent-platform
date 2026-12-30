# OpenClaw Skills Portal 設計文件審查報告 v3

> 審查日期：2026-03-29
> 審查對象：[openclaw-skills-portal-design.md](../system-design/archive/openclaw-skills-portal-design.md)
> 整理基礎：openclaw-skills-portal-design-review-v2.md (not included in this public snapshot)
> 參考文件：
> - [clawhub-api-verification-report.md](../survey/clawhub-api-verification-report.md)
> - skill-dep-fallback-parser.mjs (not included in this public snapshot)
> - [iClawAgent-c4-architecture.md](../system-design/iClawAgent-c4-architecture.md)
> - [iClawAgent-system-design-feasibility.md](../system-design/archive/iClawAgent-system-design-feasibility.md)
> 比對程式碼：`iclawagent-app/apps/portal-web`、`packages/portal-api`、`packages/orchestrator`、`packages/iclaw-openclaw-proxy`、`packages/shared`

---

## 審查結論

整體方向上，這份 Skills Portal 設計在「寫操作仍走 `Portal-web -> Portal-api -> Orchestrator -> Sidecar -> Gateway/CLI`」的分層責任上，**大方向符合現有 iClawAgent 架構**。其中：

- 搜尋改為 `Portal-web -> ClawHub` 的唯讀直連路徑，作為公開資料查詢的例外路徑，架構上可接受。
- 安裝、狀態、設定更新、依賴安裝仍維持既有 member auth / instance lookup / 6PN Sidecar bridge 的安全鏈路，這部分與現有系統責任邊界一致。

但目前設計與既有架構文件、實際 codebase、以及實測行為之間仍有多個未釐清處，**完整開發不建議直接開始**。  
可先行開發的範圍，建議只限於：

| 可否先開發 | 範圍 | 說明 |
|---|---|---|
| 可 | Portal-web 搜尋 UI、ClawHub 型別、瀏覽器直連 client | 不依賴 instance，也不受 install 持久化/權限模型影響 |
| 可 | Skills 頁面版型、搜尋結果互動、request cancellation 設計 | 屬前端可獨立工作項 |
| 暫不建議 | 內容安裝 backend 鏈路 | 尚未決定技能持久化策略 |
| 暫不建議 | 依賴安裝（dep-install） | 權限模型、執行身份、fallback 策略都未定稿 |
| 暫不建議 | 最終 API contract 定稿 | install response/error code 仍需重設計 |

## 符合度判斷

### 符合既有架構的部分

- 設計中的路徑 B/C 仍沿用既有 `Portal-api -> Orchestrator -> Sidecar` 鏈路，符合目前 codebase 的中繼模式。
- Sidecar 仍扮演 IPv6 6PN 到本機 Gateway/CLI 的橋接層，這與現有 `gateway-rpc.ts` 的角色一致。
- Portal-api 仍是 member ownership 與 auth 的安全邊界，Orchestrator 仍負責 instance lookup 與 sidecar dispatch，沒有打破現有責任分層。

### 與現有架構仍未對齊的部分

- 現有 C4 / feasibility 文件仍把 workspace 視為 Fly Volume 的持久化內容，但實測與當前實作已證明並非如此。
- 現有架構文件尚未反映 `Portal-web -> ClawHub` 直連讀路徑，也未反映新增的 Sidecar `/admin/skills/*` 管理面。
- 現有 portal-web route 慣例是 `"/dashboard"`, `"/settings"`, `"/telegram"` 這類同層頁面；設計文件改寫成 `"/dashboard/skills"`，與現存 router 結構不一致。
- 既有 roadmap 文件仍把 Skills 管理列在 Phase 2，但本設計已將搜尋/安裝推進到 Phase 1a/1b，跨文件分期尚未同步。

---

## 摘要統計

| 嚴重度 | 數量 | Resolved | 說明 |
|---|:---:|:---:|---|
| Critical | 3 | **3** | ~~仍會直接阻擋完整功能開發~~ 全部已解決 |
| High | 6 | **6** | ~~架構、文件、實作邊界不一致~~ 全部已解決 |
| Medium | 8 | **2** | M-3（分期衝突）、M-9（章節編號）已解決；其餘 6 項待處理 |
| Low | 3 | 0 | 體驗與文件完整性改善項 |
| 合計 | 20 | **11** | 其中含 v2 延續項與本輪新增項 |

---

## Critical

### C-1. (Resolved) [延續 v2] `openclaw skills install --json` 假設已被實測否定

> **決策**：改為 exit code + stdout 模式，Sidecar 組裝結構化 response，不依賴 CLI JSON 輸出。

**問題**

設計文件在 §5.3.1 仍以 `["skills", "install", slug, "--json"]` 和 `JSON.parse(stdout)` 作為內容安裝的基礎實作，但 CLI 實測已確認 `openclaw skills install` **沒有** `--json` flag。

**依據**

- 設計文件 §5.3.1 第 606-610 行
- v2 review 的 CLI 實測

**影響**

- Sidecar 的 `installSkillFromClawHub()` 若照設計實作，安裝成功時也會直接 throw。
- Shared / Portal-api / Portal-web 的 install response contract 也會跟著建立在錯誤前提上。

**需修正**

- install path 改為依賴 exit code + stdout/stderr 解析，而不是 JSON。
- 明確定義成功、已安裝、找不到 slug、下載失敗等錯誤碼。

### C-2. (Resolved) [延續 v2] 內容安裝仍沒有持久化策略，image upgrade 後技能會遺失

> **決策**：`OPENCLAW_STATE_DIR=/data/.openclaw` 指向 Fly Volume，workspace/skills/config 全部持久化。

**問題**

設計文件 §2.2 仍將 `<workspace>` 描述為 Fly Volume 上的工作目錄，但實測已確認 `openclaw skills install` 的內容安裝目標是 workspace rootfs，而不是持久化 volume。

**依據**

- 設計文件第 80-82 行仍將 workspace 對應到 `/data`
- `iClawAgent-c4-architecture.md` 第 120、157、175 行仍把 workspace 視為 volume 持久化內容
- `iClawAgent-system-design-feasibility.md` 第 245 行仍寫 Fly Volume 掛載到 `/home/node/.openclaw` 並包含 workspace
- v2 review 的 CLI 實測已確認 workspaceDir 是 `/home/node/.openclaw/workspace`

**影響**

- 內容安裝若維持現設計，image update / rebuild 後技能會消失。
- 這不是純文件問題，而是正式上線後一定會發生的資料保留風險。

**需修正**

先決定單一持久化策略，再開始寫 install backend：

1. 改成安裝到 `managedSkillsDir` / volume。
2. 讓 workspace 明確指向 volume。
3. 接受非持久化，但額外設計 reinstall / restore 機制。

### C-3. (Resolved) [新增] 依賴安裝的權限模型與目前 non-root runtime 衝突，Phase 1b 不能直接開發

> **決策**：Composite image 改為 `USER root`。威脅模型以資料保護為主，Fly.io microVM 為真正安全邊界，non-root 不提供額外防護。installer kind 白名單仍須維持。

**問題**

設計文件 §8.3 第 1245 行寫「某些安裝器可能需 root 權限 → 容器內通常以 root 運行，此為 OK」，但現有 sidecar runtime 並非 root：

- `packages/iclaw-openclaw-proxy/Dockerfile` 第 29 行：`USER bun`
- `Dockerfile.openclaw-sidecar` 第 28 行：`USER node`

PoC 又明確指出：

- system deps / `apt-get` 必須 root
- post-install（例如 `agent-browser install`）必須以 agent user 執行

**依據**

- 設計文件 §8.3 第 1234-1245 行
- `skill-dep-fallback-parser.mjs` 第 12-26 行
- `packages/iclaw-openclaw-proxy/Dockerfile` 第 19-30 行
- `Dockerfile.openclaw-sidecar` 第 27-28 行

**影響**

- 即使規格把 dep-install API 寫完，當前 runtime 權限模型也無法安全完成需要 root 的安裝步驟。
- 這不只是「執行身份未文件化」，而是**現行容器身份本身不支援規格宣稱的能力**。

**需修正**

先決定下列其中一種策略，才能做 Phase 1b：

1. 透過 Fly Machines exec 或其他受控通道執行 root phase。
2. 在 machine 內引入專用 privileged helper。
3. 明確縮 scope：Phase 1b 僅支援不需 root 的 installer。

---

## High

### H-1. (Resolved) [新增] 依賴安裝策略尚未定稿：官方 `skills.install` 與 fallback parser 的責任邊界不清楚

> **決策**：Phase 1b 同時支援官方 Gateway RPC + fallback parser（兩階段 fallback）。不在白名單的命令仍執行但標記 warning。新增 `skill_install_logs` DB 表記錄所有操作，fallback 細節以 JSONB 獨立欄位保存。同時納入 content remove（移除技能）。

**問題**

設計文件目前把 dep-install 完全建立在 Gateway `skills.install` 上，但這次提供的 PoC 參考檔明確是在處理「非標準 metadata namespace」與 `## Installation` 段落 fallback 解析。

也就是說，規格還沒有回答一個關鍵問題：

**Phase 1b 到底只支援 OpenClaw 能原生識別的 installer metadata，還是連像 `agent-browser-clawdbot` 這種需要 fallback parser 的技能也要支援？**

**依據**

- 設計文件 §2.5、§3.3、§8.3 只描述 `skills.install`
- `skill-dep-fallback-parser.mjs` 第 8-26 行、第 149-180 行
- v2 review 的 PoC 摘要已證明 parser 對非標準 skill 有價值

**影響**

- 開發者不知道要實作「官方 installer 路徑」還是「官方 installer + fallback parser」。
- API contract、UI 提示、error code、資安審核範圍都會不同。

**需修正**

在設計文件中明確定義：

1. Phase 1b 支援範圍。
2. 官方 `skills.install` 失敗或缺少 install options 時是否 fallback。
3. fallback parser 的 whitelist、審核條件與風險邊界。

### H-2. (Resolved) [延續 v2] `gateway-rpc.ts` 的設計程式碼仍與現有實作模式不一致

> **決策**：以 `relayConfigPatch()` 為基準重寫，新增 `buildGatewayBaseArgs()` 共用 helper 統一 token/url 解析。

**問題**

設計文件 §5.3.1 使用了實際不存在的 `resolveGatewayArgs()`，且路徑 C 範例沒有對齊現有 `relayConfigPatch()` 的 token 解析與 `--url/--json/--timeout` 參數模式。

**依據**

- 設計文件第 597-655 行
- `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` 第 43-84 行

**影響**

- 會造成 skills.status / skills.update / skills.install 的 bridge 實作再次偏離現行 sidecar service style。
- 若直接照 spec 寫，會重複製造一套與現有 helper 不一致的 CLI bridge。

**需修正**

- 直接以現有 `relayConfigPatch()` 模式為基準重寫 §5.3.1。
- 若要抽出共用 helper，請連現有 `relayConfigPatch()` 一起重構。

### H-3. (Resolved) [延續 v2] Portal-api 的路由註冊描述仍與實際 `index.ts` 模式不符

> **決策**：改為 `app.use("/skills/*", authMiddleware, rateLimiter)` + `app.route("/", skillsRouter)` 模式。

**問題**

設計文件寫成 `protectedPaths` 陣列模式，但現有 `portal-api/src/index.ts` 實際是逐條 `app.use()` 套 middleware。

**依據**

- 設計文件 §5.5.2
- `packages/portal-api/src/index.ts` 第 100-115 行

**影響**

- 這會讓實作者找錯切入點，甚至漏掛 `rateLimiter`。

**需修正**

在 spec 中改成現行模式：

- `app.use("/skills/*", authMiddleware, rateLimiter);`
- `app.route("/", skillsRouter);`

### H-4. (Resolved) [延續 v2] 瀏覽器端 detail enrichment 缺少請求取消、併發控制與 429 回饋

> **決策**：`AbortController` 搜尋級取消、`mapWithConcurrency` 限制併發、`ClawHubRateLimitError` + `EnrichmentMeta` 回傳 429/timeout 狀態供 UI 顯示。

**問題**

`enrichSearchResults()` 目前只描述 `Promise.allSettled`，仍未定義：

- 新搜尋到來時如何取消前一批 detail request
- detail 429 或 timeout 時如何告知使用者
- 是否限制 detail 並發數

**依據**

- 設計文件 §4.1、§5.6.2
- `clawhub-api-verification-report.md` 已確認 ClawHub 會回傳完整 rate-limit 標頭

**影響**

- 搜尋快速連打時容易堆疊請求。
- UI 只會「部分欄位空掉」，但無法判斷是資料本來沒有，還是被限流/逾時。

**需修正**

- 以 `AbortController` 作為搜尋級別的取消機制。
- 規範 detail request 的最大併發數。
- 為 429 / timeout 設計明確 UI fallback。

### H-5. (Resolved) [延續 v2] Input validation 規則仍不完整

> **決策**：設計文件 §7.4 新增完整 Input Validation Matrix，涵蓋 `slug`、`query`、`skillKey`、`installId`、`env`、`apiKey`、`enabled` 各欄位，並標注三層（Portal-web / Portal-api / Sidecar）驗證責任。

**問題**

目前只對 `slug` 有明確規則，但以下輸入仍未定義：

- `query`
- `skillKey`
- `installId`
- `env` value 長度與格式

**依據**

- 設計文件 §5.5.2、§7.4

**影響**

- 前後端各自補規則，最後很容易 contract drift。
- `installId` 若不限制 enum，依賴安裝路徑的安全面會模糊。

**需修正**

在 spec 中補完整 validation matrix，並明確說明哪些規則在 Portal-web、Portal-api、Sidecar 各層重複驗證。

### H-6. (Resolved) [新增] 既有架構文件尚未同步 Skills Portal 新責任邊界，整體架構圖仍會誤導開發

> **決策**：C4 Level 1/2/3 與 feasibility 文件已同步更新——加入 ClawHub 外部系統、Portal-web 直連路徑、Sidecar `/admin/skills/*`、Portal API Skills Router 元件、`skill_install_logs` DB 表、Skills 提前至 Phase 1。

**問題**

目前主要 system design 文件仍沒有把以下新邊界反映進去：

- `Portal-web -> ClawHub` 的瀏覽器直連搜尋/詳情路徑
- Sidecar 新增 `/admin/skills/*`
- Orchestrator / Portal-api 新增 skills 專用 routes

**依據**

- `iClawAgent-c4-architecture.md` 第 135 行只有 `portalWeb -> portalApi`
- `iClawAgent-c4-architecture.md` 第 148-149 行只列 `config.patch/health/skills.update` 與 `/admin/rotate-key,/health`
- `iClawAgent-c4-architecture.md` 的 Portal API component 圖仍只有 instance/config sync 職責

**影響**

- 單看既有系統架構文件，實作者無法知道 Skills search 是 portal-web 直連外部服務的例外路徑。
- 也無法知道 skills install/status/update/dep-install 是走 Sidecar admin surface，而非純 WS RPC。

**需修正**

同步更新 C4 container/component 與 feasibility 文件，讓 Skills Portal 設計不再成為孤立 spec。

---

## Medium

### M-1. [新增] Skills 頁面路由設計與現有 portal-web 路由慣例不一致

**問題**

設計文件 §6.1 指定新頁面為 `/dashboard/skills`，但現有 portal-web 的 dashboard route 結構是 route group 底下的同層頁面：

- `/dashboard`
- `/settings`
- `/telegram`

不是 `/dashboard/*` nested 模式。

**依據**

- 設計文件第 1077-1087 行
- `apps/portal-web/src/components/dashboard-sidebar.tsx` 第 49-55 行
- `apps/portal-web/src/app/(dashboard)/layout.tsx` 第 1-17 行

**影響**

- 若照 spec 建 `/dashboard/skills`，會和現有 sidebar/href 慣例脫節。
- 若照現有慣例建 `/skills`，又與 spec 衝突。

**需修正**

先定一種慣例再實作：

1. 延續現有同層頁面，改成 `/skills`。
2. 全面改成 `/dashboard/*` nested，但這就不只 Skills 一頁要改。

### M-2. [新增] 載入狀態設計沒有明確保證「instance 未運行時仍可搜尋」

**問題**

設計文件 §3.3 明確說「不需要 Instance 運行也能搜尋技能」，但 §6.4 的頁面載入狀態只描述進頁後先打 `/skills/status`，未明確拆開搜尋區與已安裝技能區的獨立 loading/error state。

**依據**

- 設計文件第 300-305 行
- 設計文件第 1131-1138 行

**影響**

- 實作者很可能做成：`/skills/status` 409 時整頁顯示「請先啟動 AI 實例」。
- 這會直接違反本設計最重要的 UX 承諾之一。

**需修正**

在 §6.4 明確寫成兩個互不阻塞的狀態區：

- 搜尋區：永遠可用
- 已安裝技能區：若 instance 未運行則顯示提示卡，不阻擋搜尋

### M-3. (Resolved) [新增] Skills 功能分期與既有 feasibility roadmap 衝突

> **決策**：feasibility 文件已將 Skills 管理從 Phase 2 提前到 Phase 1，分期與設計文件一致。

**問題**

既有 feasibility 文件仍把「Skills 管理」列為 Phase 2，但本設計已把搜尋/安裝推進到 Phase 1a/1b。

**依據**

- 設計文件第 1251-1270 行
- `iClawAgent-system-design-feasibility.md` 第 1272-1279 行

**影響**

- 產品分期、開發優先順序與測試排程會出現雙重說法。
- 對外或跨團隊同步時，會不清楚 Skills Portal 是否已納入當前里程碑。

**需修正**

同步更新 feasibility / roadmap 文件，讓 Skills Portal 的 phase 定位唯一化。

### M-4. [延續 v2] `resolveInstance()` 的單實例前提尚未文件化清楚

**問題**

設計用 `listInstances(memberId).find(i => i.status === "running")`，但目前資料模型其實是每會員最多一個 instance。

**依據**

- `packages/portal-api/src/routes/instances.ts` 第 66-72 行已處理 `uq_instances_member`
- `packages/orchestrator/src/routes/instances.ts` 第 76-95 行 list API 在 member 維度最多實際只會回 0/1 筆

**影響**

- 設計讀起來像未來會有多 instance，但目前資料模型沒有這個前提。

**需修正**

在 Skills Router 的 `resolveInstance()` 附近明寫單實例假設，或改成更直白的 helper 命名。

### M-5. [延續 v2] Ownership 驗證責任邊界沒有在 spec 中說清楚

**問題**

現有 portal-api 是先做 member ownership，再呼叫 Orchestrator。Orchestrator 目前不負責二次 ownership 驗證，但這個安全邊界沒有被新設計明確寫出來。

**依據**

- `packages/portal-api/src/routes/instances.ts` 第 29-37 行
- Skills 設計採 memberId 解 instance 的新路由模式

**影響**

- 之後若有人把 Skills API 直接暴露給其他內部 caller，可能誤以為 Orchestrator 也會擋 ownership。

**需修正**

在 Portal-api / Orchestrator 章節明講安全邊界：ownership 只在 Portal-api 層保證。

### M-6. [延續 v2] install / dep-install 的標準錯誤碼仍未定義

**問題**

目前大多是 catch 後直接回 `err.message`。對 UI 來說，這不足以正確處理：

- already_installed
- slug_not_found
- no_running_instance
- clawhub_unreachable
- cli_not_available
- install_timeout

**影響**

- Portal-web 只能顯示 generic error。
- 未來若要做 retry、toast 文案、局部回復，都沒有穩定依據。

**需修正**

補一份跨層錯誤碼表，明定 Sidecar 如何將 CLI / Gateway 失敗映射成結構化 code。

### M-7. [延續 v2] Shared install contract 仍需重設計，且 `name` / `skillKey` 命名尚未統一

**問題**

目前 install / dep-install contract 同時存在兩個問題：

- `SkillContentInstallResponse` 建立在錯誤的 JSON 假設上
- dep-install 在不同層交替使用 `name` 和 `skillKey`

**依據**

- 設計文件 §5.1、§5.6.3
- 設計文件第 1064-1066 行把 `skillKey` 轉成 `{ name: skillKey, installId }`

**影響**

- 前後端型別會不穩定。
- 後續容易發生 URL param、body 欄位、Gateway RPC 欄位三套命名並存。

**需修正**

- 對外 API 一律統一成 `skillKey`。
- 只有 Sidecar 對 Gateway RPC 時才做 `skillKey -> name` 映射。

### M-8. [延續 v2] Portal-api update route 的 URL param 到 body 映射仍需明文化

**問題**

`PATCH /skills/:skillKey` 實際上要轉成 `PATCH /instances/:id/skills/update { skillKey, ...body }`，但設計目前仍以省略號帶過。

**影響**

- 實作者容易漏掉 skillKey 組裝。

**需修正**

在 Portal-api 章節把完整 handler skeleton 補出來，而不是只留 `...`。

### M-9. (Resolved) [延續 v2] 章節編號仍需修正

> **決策**：第二個 `7.4` 已更正為 `7.5`。

**問題**

安全性章節目前仍有重複的 `7.4`。

**依據**

- 設計文件第 1188 行與第 1196 行

**影響**

- 細節雖小，但已經影響 review 引用與交叉參照。

**需修正**

將第二個 `7.4` 更正為 `7.5`。

---

## Low

### L-1. [延續 v2] 長時間安裝 UX 與未來 async job 擴展點仍不足

**問題**

120 秒以上的同步等待在 UX 上仍偏脆弱，spec 目前只寫 spinner / toast。

**需修正**

- 補充超過 30 秒的提示文案
- 說明離頁後行為
- 預留 async job / progress stream 擴展欄位

### L-2. [延續 v2] 瀏覽器端未利用 ClawHub rate-limit headers

**問題**

既然驗證報告已證明 headers 完整存在，client 端其實可以在接近額度上限時主動提示或退避。

**需修正**

- 至少保留解析 `RateLimit-Remaining` / `Retry-After` 的設計空間

### L-3. [延續 v2] 檔案落點與實作切入點仍可再具體

**問題**

像 `apps/portal-web/src/types/clawhub.ts`、sidebar link 修改點等，雖然不再是主要阻擋，但 spec 仍可寫得更貼近現有檔案結構，減少實作者來回找檔案的成本。

**需修正**

- 補上實際檔案落點與是否需要先建立目錄

---

## 最優先處理順序

1. 先決定內容安裝的持久化策略。
2. 先決定 dep-install 的權限模型與支援範圍。
3. 根據以上兩點，重寫 install / dep-install 的 API contract。
4. 對齊 `gateway-rpc.ts`、Portal-api route registration、portal-web route convention。
5. 最後再同步更新 C4 / feasibility / roadmap 文件，讓整體架構說法一致。

## 建議的決策門檻

以下三項阻擋性前提 **已全部拍板**：

1. ~~「技能安裝落在哪個持久化目錄」已拍板。~~ **(Resolved)** → `OPENCLAW_STATE_DIR=/data/.openclaw` on Fly Volume
2. ~~「dep-install 是否支援 root-required installer」已拍板。~~ **(Resolved)** → `USER root`，microVM 為安全邊界
3. ~~「Phase 1b 是否納入 fallback parser」已拍板。~~ **(Resolved)** → 納入，兩階段 fallback + warning 模式

**所有 Critical 與 High 項目均已解決，spec 可進入正式開發階段。** 剩餘 Medium / Low 項目可在實作過程中逐步處理。
