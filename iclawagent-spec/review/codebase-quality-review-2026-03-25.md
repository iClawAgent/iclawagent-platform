# iClawAgent 程式碼審查報告

> 審查日期：2026-03-25
> 審查範圍：`iclawagent-app/` monorepo 與 `iclawagent-spec/` 相關設計/安全文件
> 審查方式：靜態程式碼閱讀、規格交叉比對、既有 review 重新驗證
> 產出模式：新報告，不覆寫既有 `codebase-quality-review-2026-03.md`

---

## 1. 審查摘要

### 結論

iClawAgent 的整體架構比先前版本成熟不少，幾個先前 review 提到的高風險問題已經被修正，例如 Portal instance ownership check、Reply Proxy 的 bot ownership 驗證、`instances` token 暴露的 RLS 修補、OAuth redirect sanitize 與 runtime container 非 root 執行。

不過，這一輪重新驗證後，仍然發現幾個需要優先處理的問題，集中在三個區域：

1. **分散式狀態同步**：quota、BYOB revoke 等跨 Supabase / Redis / Telegram / Sidecar 的狀態一致性仍然脆弱。
2. **撤銷流程不完整**：特別是 BYOB bot revoke/removal，資料層標記已斷開，但實際 webhook / Redis route 仍可能繼續生效。
3. **測試與規格落差**：E2E 幾乎仍是骨架，且部分最新規格與實作路徑已經不同步。

### 本輪 finding 統計

| 類型 | High | Medium | Low | 合計 |
|------|:----:|:------:|:---:|:----:|
| 一般程式碼審查 | 2 | 3 | 1 | 6 |
| 安全性問題 | 1 | 3 | 1 | 5 |
| **總計** | **3** | **6** | **2** | **11** |

### 與前一版 review 相比

下列舊結論已不再成立，應標示為 `fixed-since-prior-review`：

- `portal-api` 的 instance ownership check 已補上，Portal 端原本的 instance IDOR 已修復。
  - 位置：`iclawagent-app/packages/portal-api/src/routes/instances.ts:22`, `:29`, `:35`
- `gatekeeper` 的 reply proxy 已補上 `verifyBotOwnership()`，先前的 botId 授權繞過已修復。
  - 位置：`iclawagent-app/packages/gatekeeper/src/routes/reply-proxy.ts:63`, `:65`, `:233`
- `instances_select_own` 直接暴露 token 的 RLS 問題，已透過 `instances_safe` view 緩解。
  - 位置：`iclawagent-app/supabase/migrations/00002_instances_safe_view.sql:18`, `:24`, `:42`
- 前端 OAuth redirect 已有 `sanitizeRedirect()`，先前 open redirect 問題已修復。
  - 位置：`iclawagent-app/apps/portal-web/src/app/auth/google/route.ts:5`
  - 位置：`iclawagent-app/apps/backoffice-web/src/app/auth/google/route.ts:5`
- runtime Docker image 已改成非 root user。
  - 位置：`iclawagent-app/packages/gatekeeper/Dockerfile:30`
  - 位置：`iclawagent-app/packages/iclaw-openclaw-proxy/Dockerfile:29`
- coverage threshold 已在 `vitest.config.ts` 中設定，先前「完全沒有 coverage gate」的結論已過期。
  - 位置：`iclawagent-app/vitest.config.ts:26`

---

## 2. 審查範圍與方法

### 本輪實際閱讀的主要區域

- `packages/portal-api`
- `packages/backoffice-api`
- `packages/gatekeeper`
- `packages/orchestrator`
- `packages/iclaw-openclaw-proxy`
- `packages/shared`
- `supabase/migrations`
- `apps/portal-web`
- `apps/backoffice-web`
- `.github/workflows/ci.yml`

### 交叉比對的主要 spec

- `iclawagent-spec/system-design/iClawAgent-c4-architecture.md`
- `iclawagent-spec/system-design/network-contract.md`
- `iclawagent-spec/security/iClawAgent-security-vulnerability-analysis.md`
- `iclawagent-spec/security/portal-api-security-design.md`
- `iclawagent-spec/review/codebase-quality-review-2026-03.md`

### 本輪限制

- 本機環境缺少 `pnpm`
- `iclawagent-app/node_modules` 不存在
- 因此本輪為**靜態審查**，未實際執行 `pnpm test` / `pnpm typecheck` / integration / e2e

---

## 3. 架構與規格符合度

### 正向觀察

- monorepo 切分清楚，Portal / Backoffice / Gatekeeper / Orchestrator / Sidecar 的職責比先前更明確。
- 多個舊的高風險授權問題已經補上，表示 review 結果有被實際吸收。
- Sidecar + Orchestrator + Portal API 的互動已逐步朝「延後同步、最終一致」模式發展，方向正確。

### 目前仍有明顯 drift

- `network-contract.md` 已聲明「Hooks API 取代 8787 webhook path、8787 已棄用」，但實作仍在使用 `:8787/telegram-webhook` 路徑。
  - 規格：`iclawagent-spec/system-design/network-contract.md:3`, `:40`, `:237`
  - 實作：`iclawagent-app/packages/gatekeeper/src/routes/webhook.ts:257`, `:260`
  - 實作：`iclawagent-app/packages/orchestrator/src/services/provision.ts:367`
  - 實作：`iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/hooks.ts:21`, `:29`, `:64`
- CI job 名稱為 `Lint & Typecheck`，但實際只跑 typecheck，與文件/命名不一致。

---

## 4. 一般程式碼審查發現

### G-01 / High / Correctness / Quota Redis 序列化格式不一致，會破壞 Gatekeeper/Sidecar 的 Lua 配額判斷

- 位置：
  - `iclawagent-app/packages/portal-api/src/services/subscription-manager.ts:69`
  - `iclawagent-app/packages/portal-api/src/services/subscription-manager.ts:119`
  - `iclawagent-app/packages/backoffice-api/src/routes/members.ts:200`
  - `iclawagent-app/packages/gatekeeper/src/services/quota.ts:30`
  - `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/quota.ts:35`
- 觀察：
  - Gatekeeper 與 Sidecar 的 Lua 都假設 Redis `trialExpiresAt` 是「可轉成數字的 epoch ms string」。
  - 但目前不同寫入路徑會寫入 `""` 或 ISO string，例如 `trialExpires.toISOString()`。
- 風險或可能影響：
  - Lua `tonumber(...)` 會拿到 `nil`，後續 trial 判斷可能直接拋錯。
  - Gatekeeper 這條路徑失敗後會走 `allow` fallback，等於把配額檢查打成 fail-open。
  - Sidecar 則會落到本機 fallback quota，造成 Gatekeeper 與 Sidecar 的行為不一致。
- 建議修正：
  - 統一 Redis quota hash 的欄位格式，`trialExpiresAt` 一律寫入 epoch ms string 或 `"0"`。
  - 將所有 quota writer 集中到 shared helper，禁止各 package 自行拼 Redis 欄位。
  - 為 Lua 補上對空字串/非法值的 defensive parsing。
- 狀態：`new`

### G-02 / High / Correctness

（本節未收錄於此公開版本。）

### G-03 / Medium / Correctness

（本節未收錄於此公開版本。）

### G-04 / Medium / Correctness / Portal internal route 依賴的 env token 與啟動檢查不一致

- 位置：
  - `iclawagent-app/packages/portal-api/src/index.ts:30`
  - `iclawagent-app/packages/portal-api/src/middleware/internal-auth.ts:8`
  - `iclawagent-app/packages/gatekeeper/src/clients/portal-api.ts:15`
- 觀察：
  - Portal API 啟動時強制檢查的是 `ORCHESTRATOR_INTERNAL_TOKEN`。
  - 真正保護 `/internal/*` 的卻是 `INTERNAL_SERVICE_TOKEN`。
  - Gatekeeper 呼叫 Portal internal device-code API 也使用 `INTERNAL_SERVICE_TOKEN`。
- 風險或可能影響：
  - 服務可以在缺少 `INTERNAL_SERVICE_TOKEN` 時正常啟動且 `healthz/readyz` 正常，但裝置碼流程一定在 runtime 失敗。
  - 這類問題部署時很難從 smoke test 提前發現。
- 建議修正：
  - `validateEnv()` 應檢查 `INTERNAL_SERVICE_TOKEN`。
  - 若 Portal internal route 僅給 Gatekeeper 使用，命名應統一，避免雙 token 並存。
- 狀態：`new`

### G-05 / Medium / Correctness / Backoffice 直接改 plan 時，執行中的 Sidecar quota 不會同步更新

- 位置：
  - `iclawagent-app/packages/backoffice-api/src/routes/members.ts:124`
  - `iclawagent-app/packages/backoffice-api/src/routes/members.ts:138`
  - 對照：`iclawagent-app/packages/backoffice-api/src/routes/members.ts:161`
  - 對照：`iclawagent-app/packages/backoffice-api/src/routes/members.ts:250`
- 觀察：
  - `PATCH /members/:id` 若變更 plan，只更新 Supabase + Redis。
  - `PATCH /members/:id/quota` 才有後續的 Orchestrator/Sidecar 同步。
- 風險或可能影響：
  - 後台改 plan 後，執行中的 instance 仍可能沿用舊 quota。
  - 管理面顯示已更新，但實際執行層尚未生效。
- 建議修正：
  - 將 plan override 與 quota write-through 合併成同一條同步流程。
  - 避免「同樣修改 quota，有的路徑會 sync、有的路徑不會」。
- 狀態：`new`

### G-06 / Low / Maintainability / 專案宣稱有 lint，但 CI 與 workspace 並沒有真正執行 lint

- 位置：
  - `iclawagent/.github/workflows/ci.yml:26`
  - `iclawagent/.github/workflows/ci.yml:46`
  - `iclawagent/.github/workflows/ci.yml:47`
  - `iclawagent-app/package.json:11`
- 觀察：
  - root script 有 `"lint": "pnpm -r lint"`。
  - 各 package `package.json` 沒有 `lint` script。
  - CI 的 `Lint & Typecheck` job 實際只跑 `pnpm -r typecheck`。
- 風險或可能影響：
  - 命名讓人以為已有 lint gate，但實際上沒有任何靜態規範檢查。
  - review 只能靠人工維持風格與部分安全習慣。
- 建議修正：
  - 明確補上 ESLint/biome/oxlint 任一種工具。
  - 若短期不打算導入，至少把 CI job 名稱改成 `Typecheck`，避免誤導。
- 狀態：`still-open`

---

## 5. 安全性問題

### S-01 / High / Authorization & Revocation / Backoffice revoke BYOB 後，舊 bot 仍可能持續生效

- 位置：
  - `iclawagent-app/packages/backoffice-api/src/routes/bot-bindings.ts:94`
  - `iclawagent-app/packages/backoffice-api/src/routes/bot-bindings.ts:112`
  - `iclawagent-app/packages/backoffice-api/src/routes/bot-bindings.ts:123`
  - `iclawagent-app/packages/gatekeeper/src/services/routing.ts:243`
  - `iclawagent-app/packages/gatekeeper/src/services/routing.ts:246`
- 觀察：
  - Backoffice revoke 只把 DB 狀態改成 `disconnected`，並把 member bot type 改回 `platform`。
  - 它**沒有**刪掉 Telegram webhook，也**沒有**清掉 Redis `route:byob:*` / `byobtoken:*`。
  - Gatekeeper 對 BYOB route key 明確設計成「不過期」。
- 風險或可能影響：
  - 管理員在後台按下 revoke 後，實際上 Telegram 仍可能繼續把更新送進 Gatekeeper。
  - 只要 Redis 舊 route 還在，Gatekeeper 就可能繼續把訊息轉送到該 member instance。
  - 這會讓「撤銷」在安全意義上失效，尤其在 token 洩漏或 bot 被盜用時非常危險。
- 建議修正：
  - revoke 流程必須同時：
    - 呼叫 Telegram `deleteWebhook`
    - 刪除 `route:byob:*`
    - 刪除 `byobtoken:*`
    - 視需要重建 platform route
  - 另建整合測試驗證 revoke 後 bot 無法再路由。
- 狀態：`new`

### S-02 / Medium / Revocation / Portal 自助移除 BYOB 時沒有撤銷 Telegram webhook

- 位置：
  - `iclawagent-app/packages/portal-api/src/routes/telegram.ts:232`
  - `iclawagent-app/packages/portal-api/src/routes/telegram.ts:252`
  - `iclawagent-app/packages/portal-api/src/routes/telegram.ts:267`
  - `iclawagent-app/packages/portal-api/src/routes/telegram.ts:268`
- 觀察：
  - 這條路徑有清掉 Redis route/token，也把 DB 改回 `platform`。
  - 但程式碼中沒有真正呼叫 Telegram `deleteWebhook`，即使註解寫了「Get the BYOB bot to delete its webhook」。
- 風險或可能影響：
  - 使用者自助移除後，Telegram 仍會持續向舊 webhook URL 投遞更新。
  - Gatekeeper 會因找不到對應 secret/route 而回錯，形成持續重試與噪音流量。
- 建議修正：
  - 在 BYOB 建立時就保存足夠的 revoke 所需資料，或在刪除時臨時解密 token 後主動 `deleteWebhook`。
  - 補一個「remove BYOB 後 Telegram 不再對 gk 發 webhook」的整合測試。
- 狀態：`new`

### S-03 / Medium / Availability / 無效 webhook secret 回傳 403，會讓 Telegram 持續重試

- 位置：
  - `iclawagent-app/packages/gatekeeper/src/routes/webhook.ts:52`
  - `iclawagent-app/packages/gatekeeper/src/routes/webhook.ts:53`
- 觀察：
  - 驗證 secret 失敗時目前回 `403 { ok: true }`。
- 風險或可能影響：
  - Telegram 對非 2xx webhook 會持續重試。
  - 在 secret 已失效、bot 已移除、或外部探測時，會形成不必要的重送與 log noise。
- 建議修正：
  - 對無效 secret 的 webhook 直接回 `200 { ok: true }` 並記錄告警。
  - 若要阻擋偽造來源，可在內部 metric / rate-limit / alert 層做，不要依賴 403。
- 狀態：`still-open`

### S-04 / Medium / Availability & Abuse Control / Redis 故障時 rate limit 仍全面 fail-open

- 位置：
  - `iclawagent-app/packages/gatekeeper/src/middleware/rate-limit.ts:68`
  - `iclawagent-app/packages/portal-api/src/middleware/rate-limit.ts:20`
  - `iclawagent-app/packages/backoffice-api/src/middleware/rate-limit.ts:20`
- 觀察：
  - Gatekeeper 明確在 Redis 失敗時 `return true`。
  - Portal/Backoffice 也是 Redis 失敗就直接放行。
- 風險或可能影響：
  - Redis 故障期間，高風險路由會失去流量控制。
  - 對 webhook、device-code、管理面等路徑都會放大濫用風險。
- 建議修正：
  - 依路由風險分級處理：對 webhook / admin / internal routes 至少改成降級保守模式。
  - 如果產品選擇 fail-open，也應把這件事明確文件化並補警報。
- 狀態：`still-open`

### S-05 / Low / Information Disclosure / Orchestrator readiness 仍回傳內部錯誤文字

- 位置：
  - `iclawagent-app/packages/orchestrator/src/index.ts:23`
  - `iclawagent-app/packages/orchestrator/src/index.ts:35`
- 觀察：
  - `/readyz` 發生錯誤時直接把 `err.message` 回給 caller。
- 風險或可能影響：
  - 會暴露 Fly API 狀態碼或內部錯誤細節。
  - 雖然是 internal service，但仍屬不必要的資訊外露。
- 建議修正：
  - 對外僅回 `not_ready`，內部錯誤細節保留在 log。
- 狀態：`still-open`

---

## 6. 測試與驗證覆蓋缺口

### 目前觀察

- 本輪無法執行測試：
  - `pnpm` 不可用
  - `node_modules` 不存在
- 因此下列結論均來自靜態審查，不宣稱 runtime 已驗證。

### 主要缺口

- E2E 仍是骨架，實際核心情境沒有被執行。
  - 位置：`iclawagent-app/tests/e2e/cold-start.test.ts:17`
  - 位置：`iclawagent-app/tests/e2e/quota-exhaustion.test.ts:16`
  - 位置：`iclawagent-app/tests/e2e/telegram-flow.test.ts:17`
- 兩個 Next.js 前端目前仍看不到任何 component/page test。

### 建議補測優先順序

1. BYOB revoke / remove 後的 webhook + Redis route 失效測試
2. Quota Redis hash 序列化一致性測試
3. Portal internal device-code token 配置測試

---

## 7. 文件/規格漂移

### D-01 / 實作與 network-contract 漂移

- `network-contract.md` 一方面宣告 `8787` 已棄用、改走 Hooks API，另一方面同一份文件又仍保留 `8787` 表格與圖示，文件自身就有矛盾。
- 實作目前也仍在：
  - Provision 時設定 `webhookPort`
  - Gatekeeper 轉送到 `/telegram-webhook`
  - Sidecar 雖有 `/hooks/telegram`，但主流程未採用

### D-02

（本節未收錄於此公開版本。）

### D-03 / CI 命名與實際檢查項不一致

- Job 名稱是 `Lint & Typecheck`，但 repository 目前沒有真實 lint gate。

---

## 8. 修復優先順序

| 優先級 | 項目 | 原因 |
|------|------|------|
| P0 | G-01 Quota Redis 格式不一致 | 直接影響 quota 正確性，且會把 Gatekeeper 打成 fail-open |
| P0 | G-02 | （未收錄於此公開版本） |
| P0 | S-01 Backoffice revoke BYOB 無法真正撤銷 | 安全撤銷失效，風險最高 |
| P1 | G-03 | （未收錄於此公開版本） |
| P1 | G-04 internal token env mismatch | runtime 才爆，部署時不易察覺 |
| P1 | G-05 plan override 無 live quota sync | 管理面與實際執行層不一致 |
| P1 | S-02 Portal remove BYOB 未 deleteWebhook | 撤銷不完整、造成外部持續重送 |
| P1 | S-03 invalid secret 回 403 | 容易形成 Telegram retry amplification |
| P2 | S-04 rate limit fail-open | 需要產品與運維共同定策略 |
| P2 | S-05 readyz info leak | 風險較低，但容易順手修掉 |
| P2 | G-06 lint gate 缺失 | 品質問題，非立即阻斷上線 |

---

## 9. 附錄：參考與未執行項

### 本輪重點參考檔案

- `iclawagent-app/packages/portal-api/src/routes/telegram.ts`
- `iclawagent-app/packages/portal-api/src/services/subscription-manager.ts`
- `iclawagent-app/packages/backoffice-api/src/routes/bot-bindings.ts`
- `iclawagent-app/packages/backoffice-api/src/routes/members.ts`
- `iclawagent-app/packages/gatekeeper/src/routes/webhook.ts`
- `iclawagent-app/packages/gatekeeper/src/services/quota.ts`
- `iclawagent-app/packages/gatekeeper/src/services/routing.ts`
- `iclawagent-app/packages/orchestrator/src/index.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/quota.ts`
- `iclawagent-app/supabase/migrations/00002_instances_safe_view.sql`

### 未執行項

以下項目因環境限制未執行：

- `pnpm test`
- `pnpm test:coverage`
- `pnpm test:integration`
- `pnpm test:e2e`
- `pnpm typecheck`

### 建議下一步

1. 先修 P0 三項，尤其是 quota Redis 格式與 BYOB revoke。
2. 補一組最小整合測試，至少涵蓋 BYOB revoke 後不可再路由。
3. 更新 `network-contract.md` 與 `portal-api-security-design.md`，讓規格重新成為可信的基線。
