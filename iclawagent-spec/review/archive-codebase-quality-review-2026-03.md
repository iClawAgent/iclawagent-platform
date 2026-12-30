# iClawAgent 程式碼品質審查報告

> 審查日期：2026-03-21
> 審查範圍：`iclawagent-app/` 完整 monorepo（7 個後端 packages、2 個前端 apps、資料庫 schema、CI/CD、Docker、規格文件）
> 審查方法：靜態程式碼閱讀 + 規格文件交叉比對（45 份 spec 文件）

---

## 目錄

1. [整體評估摘要](#1-整體評估摘要)
2. [架構設計 (Architecture)](#2-架構設計-architecture)
3. [程式碼品質 (Code Quality)](#3-程式碼品質-code-quality)
4. [正確性 (Correctness)](#4-正確性-correctness)
5. [安全性 (Security)](#5-安全性-security)
6. [效能 (Performance)](#6-效能-performance)
7. [可維護性 (Maintainability)](#7-可維護性-maintainability)
8. [測試 (Testing)](#8-測試-testing)
9. [文件 (Documentation)](#9-文件-documentation)
10. [修復建議優先級](#10-修復建議優先級)
11. [修復執行指引](#11-修復執行指引)

---

## 1. 整體評估摘要

| 維度 | 評級 | 說明 |
|------|------|------|
| **架構設計** | ⭐⭐⭐⭐ | C4 模型清晰、關注點分離良好、有完整規格文件支撐 |
| **程式碼品質** | ⭐⭐⭐ | 一致的技術棧與模式，但存在重複程式碼與型別斷言問題 |
| **正確性** | ⭐⭐⭐ | 核心流程正確，但有語義 bug 和邊界條件風險 |
| **安全性** | ⭐⭐⭐ | 加密與認證基礎扎實，但存在 **2 個高風險** IDOR/授權缺陷 |
| **效能** | ⭐⭐⭐ | 合理的基礎設施選型，但缺少前端快取與查詢最佳化 |
| **可維護性** | ⭐⭐⭐⭐ | Monorepo 結構清晰、shared package 集中管理常數 |
| **測試** | ⭐⭐ | 單元測試品質良好但覆蓋不足，E2E 幾乎為空殼 |
| **文件** | ⭐⭐⭐⭐ | 規格文件極為豐富（45 份 spec），但部分文件間存在不一致 |

---

## 2. 架構設計 (Architecture)

### 2.1 優點

- **C4 模型分層清晰**：System Context → Container → Component 完整對應實作
- **關注點分離良好**：Portal Web/API、Backoffice Web/API、Gatekeeper、Orchestrator、Sidecar 各司其職
- **網路契約文件化**：`network-contract.md` 定義了所有埠號、6PN 定址、信任邊界
- **Per-user 隔離**：每位使用者獨立的 Fly Machine（OpenClaw + Sidecar），強租戶隔離
- **Shared package 集中管理**：埠號、Redis key prefix、安全限制、Fly URL builder 全部集中，避免 magic number

### 2.2 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| A-1 | 中 | **Orchestrator Client 重複** | `portal-api` 和 `backoffice-api` 各自實作了幾乎相同的 `orchestrator-client.ts`，應提取至 shared 或獨立 package |
| A-2 | 低 | **Redis 環境變數命名不一致** | Orchestrator 使用 `UPSTASH_REDIS_URL` / `UPSTASH_REDIS_TOKEN`；portal/backoffice 使用 `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` — 部署時易混淆 |
| A-3 | 低 | **Sidecar 運行時差異未文件化** | Sidecar 使用 Bun 直接跑 TypeScript source；其他 package 用 Node + tsc compiled — 應明確記載差異 |
| A-4 | 資訊 | **規格文件間不一致** | 部分文件仍提及已替換的外部服務，`user-journey-error-paths.md` 仍提及已棄用的設計 |

---

## 3. 程式碼品質 (Code Quality)

### 3.1 優點

- **一致的技術棧**：全線使用 Hono + Supabase + Upstash Redis，學習曲線低
- **啟動驗證**：多數 package 在 `validateEnv()` 中 fail-fast 檢查必要環境變數
- **安全 header + body limit**：統一透過 `SECURITY.maxBodyBytes` 套用
- **AES-256-GCM 加密**：`portal-api/src/services/crypto.ts` 使用 per-member DEK 的信封加密，含 IV 隨機化

### 3.2 問題

| ID | 嚴重度 | 問題 | 位置 |
|----|--------|------|------|
| Q-1 | 高 | **內部錯誤訊息外洩** | `portal-api/routes/members.ts`、`instances.ts`、`backoffice-api/routes/members.ts` 直接回傳 `error.message`（PostgREST/Fly 內部資訊），應替換為泛用 `internal_server_error` |
| Q-2 | 中 | **泛型型別斷言** | 大量使用 `as unknown as MemberRow` 取代 `createClient<Database>()`，失去端對端型別安全 |
| Q-3 | 中 | **Redis key prefix 語義錯誤** | Portal rate limiter 使用 `REDIS_KEYS.adminCache`（`"admin:"`）作為 member key prefix |
| Q-4 | 中 | **Orchestrator 缺少全域錯誤處理** | 無 `app.onError` / `app.notFound`，異常依賴 Hono 預設行為 |
| Q-5 | 中 | **`readyz` 洩露詳細資訊** | Orchestrator 的 ready probe 回傳 Fly API 狀態碼與錯誤訊息 |
| Q-6 | 低 | **Backoffice query params 未驗證** | `plan` / `status` 參數直接傳入 `.eq()`，無 enum 白名單驗證 |
| Q-7 | 低 | **Backoffice analytics 不準確** | 使用 `members.updated_at` 計算 DAU/MAU，並非真實活躍度量 |

---

## 4. 正確性 (Correctness)

### 4.1 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| C-1 | 高 | **Portal auth 首次登入 Race Condition** | `portal-api/routes/auth.ts` — 兩個並行的首次 `/auth/me` 請求都可能偵測到 `PGRST116`（not found），同時嘗試 `insert`，造成 duplicate key 或漏建 |
| C-2 | 中 | **Idempotency 語義可能反轉** | `webhooks.ts` 的 `alreadyProcessed = await redis.set(..., { nx: true })` — Upstash `SET NX` 成功回傳 truthy、重複回傳 null — 變數名暗示相反邏輯，需驗證 |
| C-3 | 中 | **Gatekeeper HTTP 狀態碼** | 無效 webhook secret 回傳 `403 { ok: true }`，Telegram 預期 `200` 才停止重試，混合訊號可能導致不必要的重試 |
| C-4 | 中 | **Webhook JSON.parse 未包裝** | `portal-api/routes/webhooks.ts` 的 `JSON.parse(rawBody)` 未 try/catch，malformed body 會拋出未處理例外 |
| C-5 | 低 | **Backoffice quota sync 靜默失敗** | Orchestrator fetch 使用 `.catch(() => {})`，跨服務同步失敗無任何告警 |
| C-6 | 低 | **Sidecar admin route 無 payload 驗證** | `quota-sync` 直接使用 `await syncQuota(payload)`，無 schema 驗證 |

---

## 5. 安全性 (Security)

### 5.1 優點

- **Telegram webhook 驗簽**：`crypto.timingSafeEqual` + BYOB/platform bot 路由
- **外部 webhook HMAC-SHA256**：正確實作簽名驗證 + Redis `SET NX` 冪等性
- **信封加密**：AES-256-GCM + HMAC-SHA256 衍生 DEK
- **CORS 白名單**：嚴格限制允許的 origin
- **Rate limiting**：Redis Lua 腳本實作固定窗口限流
- **RLS 基礎**：member 資料表啟用 Row Level Security

### 5.2 嚴重問題

| ID | 嚴重度 | 問題 | 影響 |
|----|--------|------|------|
| S-1 | 🔴 高 | **Portal Instance IDOR** | `portal-api/routes/instances.ts` 的 GET/stop/start/destroy 操作以 instance UUID 查詢 orchestrator，**未驗證 `instance.memberId === user.id`**。任何已認證使用者只要知道 UUID 即可操控他人 instance |
| S-2 | 🔴 高 | **Reply Proxy botId 授權繞過** | `gatekeeper/routes/reply-proxy.ts` 以 `hooks_token` 認證但 `botId` 未綁定該 instance — 洩露的 hooks_token 可對任意 bot 發送 Telegram API 請求 |
| S-3 | 中 | **`instances` 表 RLS 洩露 token** | RLS `instances_select_own` 允許 `authenticated` 角色 SELECT 完整 row（含 `gateway_token`、`hooks_token`、`sidecar_admin_token`），透過 Supabase Data API 可直接讀取 |
| S-4 | 中 | **外部 webhook 無時間戳驗證** | 缺少 `ts` 時間窗口檢查，24h 冪等期限內的 replay 攻擊可能有效 |
| S-5 | 中 | **Rate limit fail-open** | 所有 package 在 Redis 故障時允許流量通過 — 在高風險路由需考慮 fail-closed |
| S-6 | 中 | **Auth callback open redirect** | `apps/*/auth/callback/route.ts` 的 `redirect` query param 未驗證，可能被利用為 open redirect |
| S-7 | 中 | **Sidecar token 比較** | 自行實作 XOR 比較而非使用 `crypto.timingSafeEqual`，長度不等時有 timing leak |
| S-8 | 低 | **Docker root 使用者** | 所有映像以 root 執行，缺少 `USER` 指令 |
| S-9 | 低 | **Seed 硬編碼 email** | `supabase/seed.sql` 應使用 `@example.com` 範例地址（已修正） |
| S-10 | 低 | **供應鏈漏洞** | `pnpm audit` 報告 7 個漏洞（2 個 high），來自 `@cloudflare/next-on-pages` → `miniflare` → `undici` |

---

## 6. 效能 (Performance)

### 6.1 優點

- **Auto stop/start**：Portal API、Backoffice API、Gatekeeper 配置 Fly `auto_stop_machines = "suspend"` + `min_machines_running = 1`
- **Redis quota 快取**：Lua 腳本原子操作，避免多次 round-trip
- **Body limit**：全域 `maxBodyBytes` 防止大 payload 攻擊

### 6.2 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| P-1 | 中 | **前端無 SWR/React Query** | Dashboard 每次訪問都重新 fetch，無資料快取、去重或跨 tab 共享 |
| P-2 | 中 | **Supabase `max_rows = 1000`** | 大量管理列表可能遇到分頁天花板，需在 backoffice 正確實作分頁 |
| P-3 | 低 | **冗餘索引** | `idx_link_tokens_token` 與 `UNIQUE (token)` 重複 |
| P-4 | 低 | **`instances` 表無 `updated_at`** | 與其他表模式不一致，未來若需追蹤生命週期會缺少時間戳 |
| P-5 | 低 | **Docker dev dependencies** | Runtime image 含 devDependencies，增加映像大小與攻擊面 |

---

## 7. 可維護性 (Maintainability)

### 7.1 優點

- **Monorepo + pnpm workspaces**：清晰的 workspace 配置
- **tsconfig.base.json**：統一 TypeScript 配置繼承
- **Shared package**：集中管理所有常數、型別、URL builder
- **一致的啟動模式**：Logger → Security headers → Body limit → CORS → Routes → Health checks
- **CI 自動化**：Lint/typecheck → Unit test → Docker build → Deploy

### 7.2 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| M-1 | 中 | **缺少 ESLint 配置** | root `package.json` 定義 `"lint": "pnpm -r lint"`，但各 package 無 `lint` script 也無 eslint config |
| M-2 | 中 | **無結構化日誌** | 全域使用 `console.log/error`，無 request ID、correlation ID、結構化 JSON 日誌 |
| M-3 | 中 | **Frontend protected routes 硬編碼** | `middleware.ts` 的 `protectedPaths` 陣列需手動維護，新增路由易遺漏 |
| M-4 | 低 | **DB enum ↔ TypeScript enum 無自動同步** | SQL migration 的 enum 與 `types.ts` 手動維護，有 drift 風險 |
| M-5 | 低 | **`admin_role` 只有一個值** | 單值 enum 增加未來 migration 成本，`TEXT + CHECK` 或 boolean 更簡潔 |

---

## 8. 測試 (Testing)

### 8.1 覆蓋現況

| 層級 | 檔案數 | 狀態 |
|------|--------|------|
| **單元測試** | 14 檔 (shared, gatekeeper, orchestrator, portal-api, backoffice-api, sidecar) | ⭐⭐⭐ 品質良好，覆蓋中間件/加密/配額/rollback |
| **整合測試** | 3 檔 (Redis, Supabase, webhook) | ⭐⭐ webhook 測試未匯入生產程式碼 |
| **E2E 測試** | 3 檔 | ⭐ 全部為 `it.todo()` 空殼 |
| **前端測試** | 0 檔 | ❌ 兩個 Next.js apps 完全無測試 |

### 8.2 優點

- **中間件測試**完整：auth、rate limit、webhook secret、internal-only、admin-auth
- **加密測試**嚴謹：round-trip、IV 隨機、wrong member、tampering、unicode
- **Rollback 測試**：順序驗證、失敗容忍、空 stack 邊界
- **Vitest 配置分離**：unit / integration / e2e 各有獨立 config

### 8.3 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| T-1 | 高 | **無覆蓋率門檻** | `vitest.config.ts` 無 `thresholds` 設定，CI 不會因覆蓋率下降而失敗 |
| T-2 | 高 | **E2E 測試空殼** | CI 無法驗證端對端流程 |
| T-3 | 中 | **路由處理器未測試** | Portal/backoffice 的 HTTP route handlers 大多缺少單元測試 |
| T-4 | 中 | **前端零測試** | 兩個 Next.js apps 無任何元件或頁面測試 |
| T-5 | 低 | **`reply-proxy.test.ts` fetch 未還原** | `beforeEach` 設定 `globalThis.fetch` 但 `afterEach` 未還原 |
| T-6 | 低 | **Webhook 整合測試名不符實** | webhook 整合測試未匯入任何生產程式碼，僅測試本地 helper |

---

## 9. 文件 (Documentation)

### 9.1 優點

- **極為豐富的規格文件**：45 份 spec 涵蓋需求、架構、安全、ADR
- **Phase 確認文件**：`phase1-req-and-design-confirm.md` 作為跨文件衝突的仲裁點
- **網路契約**：`network-contract.md` 詳細定義所有服務介面

### 9.2 問題

| ID | 嚴重度 | 問題 | 說明 |
|----|--------|------|------|
| D-1 | 中 | **Spec ↔ 實作不一致** | 部分文件仍引用已替換的服務，如 Clerk（已為 Supabase Auth） |
| D-2 | 中 | **無程式碼層級 README** | `iclawagent-app/` 無 README.md 說明如何設定開發環境、執行測試、部署流程 |
| D-3 | 低 | **缺少 API 文件** | 無 OpenAPI/Swagger spec，API 介面僅靠閱讀程式碼理解 |
| D-4 | 低 | **缺少 ADR 索引** | `adr/` 目錄只有 ADR-003，未見 ADR-001/002 或索引文件 |

---

## 10. 修復建議優先級

### 🔴 P0 — 必須立即修復 ✅ 全部完成（2026-03-21）

| 項次 | ID | 修復內容 | 涉及檔案 | 狀態 |
|------|----|----------|----------|------|
| 1 | S-1 | **修復 Portal Instance IDOR** — 新增 `getOwnedInstance()` 驗證 `instance.memberId === user.id`，所有操作統一使用 | `packages/portal-api/src/routes/instances.ts` | ✅ |
| 2 | S-2 | **修復 Reply Proxy botId 授權** — 新增 `verifyBotOwnership()` 驗證 hooks_token 對應的 member 擁有該 botId | `packages/gatekeeper/src/routes/reply-proxy.ts` | ✅ |
| 3 | S-3 | **修復 instances 表 RLS** — 建立 `instances_safe` security-barrier view 排除 token 欄位 | `supabase/migrations/00002_instances_safe_view.sql` | ✅ |

### 🟠 P1 — 短期內修復 ✅ 全部完成（2026-03-21）

| 項次 | ID | 修復內容 | 涉及檔案 | 狀態 |
|------|----|----------|----------|------|
| 4 | Q-1 | **停止回傳內部錯誤訊息** — portal-api/backoffice-api 路由全部改用泛用錯誤碼 | `packages/portal-api/src/routes/*.ts`、`packages/backoffice-api/src/routes/*.ts` | ✅ |
| 5 | C-1 | **修復 Auth 首次登入 race condition** — 改用 `upsert()` + `onConflict` + `ignoreDuplicates` 三張表 | `packages/portal-api/src/routes/auth.ts` | ✅ |
| 6 | T-1 | **新增覆蓋率門檻** — lines/functions 40%、branches 30%、statements 40% | `vitest.config.ts` | ✅ |
| 7 | S-4 | **加入 webhook timestamp 驗證** — ±300 秒容差窗口，防止 replay 攻擊 | `packages/portal-api/` | ✅ |
| 8 | S-6 | **驗證 Auth callback redirect** — `sanitizeRedirect()` 白名單化 `/` 開頭，拒絕 `//` 和絕對 URL | `apps/*/src/app/auth/callback/route.ts` | ✅ |
| 9 | S-8 | **Docker 非 root 使用者** — 全部 5 個 Dockerfile 加入 `USER node`（Sidecar 為 `USER bun`） | `packages/*/Dockerfile` | ✅ |

### 🟡 P2 — 中期改善

| 項次 | ID | 修復內容 | 涉及檔案 |
|------|----|----------|----------|
| 10 | A-1 | **統一 Orchestrator Client** — 提取至 shared 或獨立 package | `packages/shared/` 或新 package |
| 11 | A-2 | **統一 Redis 環境變數命名** | 各 package `env.ts`、`.env.example`、`fly.toml` |
| 12 | M-1 | **加入 ESLint 配置與 lint script** | root + 各 package |
| 13 | M-2 | **導入結構化日誌**（request ID、correlation ID） | 各 package `index.ts` + middleware |
| 14 | P-1 | **前端加入 SWR/React Query** — 改善資料快取 | `apps/*/src/` |
| 15 | — | **加入 Next.js `error.tsx` / `loading.tsx`** | `apps/*/src/app/` |
| 16 | T-3 | **編寫 route handler 單元測試** | `packages/*/src/__tests__/` |
| 17 | P-5 | **移除 Docker runtime devDependencies** | `packages/*/Dockerfile` |
| 18 | D-2 | **建立 `iclawagent-app/README.md`** 開發指南 | `iclawagent-app/README.md` |

### 🟢 P3 — 長期最佳化

| 項次 | ID | 修復內容 | 涉及檔案 |
|------|----|----------|----------|
| 19 | T-2 | **補齊 E2E 測試** 或正式採用 `validate:*` script 作為 smoke test | `tests/e2e/` |
| 20 | — | **使用 Zod 進行 env/request 驗證** 取代手動 check | 各 package |
| 21 | D-3 | **建立 OpenAPI spec** 並自動生成 | 新檔案 |
| 22 | Q-2 | **統一 Supabase client typing**（`createClient<Database>()`） | 各 package `env.ts` + routes |
| 23 | D-1 | **對齊 spec 文件中的過時引用** | `iclawagent-spec/` 多檔 |

---

## 11. 修復執行指引

本節提供如何依據此審查報告進行系統性修復的工作流程建議。

### 11.1 建議工作流程

每個優先級（P0 / P1 / P2 / P3）開啟獨立的 chat session，按以下模式操作：

```
開新 Chat → 提供此報告路徑 → 指定修復範圍 → 逐項修復 → 驗證 → 完成
```

### 11.2 各階段 Prompt 範本

#### Phase 1：P0 安全修復（建議第一個 chat）

```
請閱讀 @iclawagent/iclawagent-spec/review/codebase-quality-review-2026-03.md 的第 10 節「修復建議優先級」。

執行所有 🔴 P0 修復項目（S-1、S-2、S-3）：
1. S-1: 修復 Portal Instance IDOR — portal-api/routes/instances.ts
2. S-2: 修復 Reply Proxy botId 授權繞過 — gatekeeper/routes/reply-proxy.ts
3. S-3: 修復 instances 表 RLS — 新增 DB migration

每項修復完成後執行相關單元測試驗證。
```

#### Phase 2：P1 短期修復（建議第二個 chat）

```
請閱讀 @iclawagent/iclawagent-spec/review/codebase-quality-review-2026-03.md 的第 10 節「修復建議優先級」。

執行所有 🟠 P1 修復項目（項次 4-9）：
- Q-1: 停止回傳內部錯誤訊息
- C-1: 修復 Auth 首次登入 race condition
- T-1: 新增覆蓋率門檻
- S-4: Webhook timestamp 驗證
- S-6: Auth callback redirect 驗證
- S-8: Docker 非 root 使用者

每項修復完成後執行 pnpm typecheck 和相關測試驗證。
```

#### Phase 3：P2 中期改善（可拆多個 chat）

```
請閱讀 @iclawagent/iclawagent-spec/review/codebase-quality-review-2026-03.md 的第 10 節「修復建議優先級」。

執行 🟡 P2 修復項目中的 [指定項次]。
先閱讀相關程式碼，理解現有模式後進行改善。
```

### 11.3 修復驗證 checklist

每個 chat session 結束前，確認：

- [ ] 所有修改通過 `pnpm typecheck`
- [ ] 相關單元測試通過 `pnpm test`
- [ ] 如涉及新增測試，覆蓋率未下降
- [ ] 如涉及 DB migration，語法正確且可回滾
- [ ] 如涉及安全修復，對應的攻擊路徑已封堵

### 11.4 注意事項

- **不要在同一個 chat 中修復過多項目**：每個 chat 建議處理 3-6 個相關修復項，保持 context 聚焦
- **P0 必須先修**：安全漏洞影響生產環境，應在任何功能開發前修復
- **修復後同步 spec**：如果修復改變了設計決策（如 RLS 策略），應更新對應的 spec 文件
- **每次修復都加測試**：特別是 P0/P1 安全修復，必須有對應的測試案例驗證防護有效
