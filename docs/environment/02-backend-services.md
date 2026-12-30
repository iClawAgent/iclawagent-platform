# 02 後端服務（控制面）

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態標記見 [README](./README.md#狀態標記)
> 程式碼依據：`iclawagent-app/packages/{portal-api,backoffice-api,gatekeeper,orchestrator}`、`packages/shared/src/config.ts`

---

## 1. 總表

| 服務 | 職責 | Port（`SERVICE_PORTS`） | 對外網域 | 背景工作 | 🟢 現行 | 🟡 過渡 | 🔵 目標 |
|---|---|---|---|---|---|---|---|
| **portal-api** | 會員 API：Supabase Auth、會員設定、把實例操作轉給 orchestrator | 8080 | `api.example.com` | 無 | Zeabur | 控制主機 | **Workers Free** |
| **backoffice-api** | 管理端 API：會員管理、實例監控、BYOB、analytics、audit log、waitlist | 8083 | `bo-api.example.com` | 無 | Zeabur | 控制主機 | **Workers Free** |
| **gatekeeper** | Telegram 唯一入口：驗 webhook secret、檢查配額、解析路由、轉發 | 8082 | `gk.example.com` | • `webhook-guard`：每 30 秒 `setWebhook`<br>• `/connect_openai` 的 device-code 輪詢（`setTimeout` 鏈） | Zeabur | 控制主機 | **Workers Free** |
| **orchestrator** | 實例生命週期、佈建、設定同步、健康檢查、onboarding 清理 | 8081 | 無（只有內網） | • `startHealthMonitor`：每 60 秒<br>• `startOnboardingCleanupScheduler`：每小時 | Zeabur | 控制主機 | **控制主機**：Oracle A1（US West Phoenix），備援 OVHcloud US VPS-1（見 [03](./03-orchestrator.md)） |

**共同技術棧：**

- **框架與執行環境：** Node.js 22 + Hono + `@hono/node-server`。
- **相依套件：** `@supabase/supabase-js`、`@upstash/redis`（REST）。orchestrator 另外用到 `ws` 與 `@aws-sdk/client-s3`。
- **健康檢查：** `GET /healthz`（liveness）、`GET /readyz`（readiness）。
- **Image：** `ghcr.io/iclawagent/iclaw-<service>`，由 `.github/workflows/build-and-push-backend-services.yml` 建置。目前**只產 amd64 版本**（沒有指定 `platforms`）。

---

## 2. 服務間呼叫

| 呼叫方 → 被呼叫方 | 🟢 現行位址 | 🔵 目標位址 | 認證 |
|---|---|---|---|
| gatekeeper → orchestrator | `http://orchestrator.zeabur.internal:8081`（`ORCHESTRATOR_INTERNAL_URL`） | Tunnel 網域 | `ORCHESTRATOR_INTERNAL_TOKEN`；目標再加 Access service token |
| portal-api → orchestrator | 同上 | 同上 | 同上 |
| backoffice-api → orchestrator | 同上 | 同上 | 同上 |
| gatekeeper → portal-api | `http://portal-api.zeabur.internal:8080`（`PORTAL_API_INTERNAL_URL`） | Workers Service Binding | `INTERNAL_SERVICE_TOKEN` |
| orchestrator → 會員 runtime | Zeabur GraphQL API + exec | WireGuard → node-agent → sidecar `:8080` | 目標：node-agent HMAC + sidecar admin token（per-instance） |
| gatekeeper → 會員 runtime（Telegram 訊息） | 經 orchestrator `/instances/:id/telegram-webhook` → exec | `tg-<node>` 網域（節點 Tunnel）→ tg-ingress → sidecar `/telegram-webhook`，**不經 orchestrator**（D14） | Access service token（gatekeeper 那組）+ per-instance `hooks_token` |

> **過渡期（🟡）：** 4 個服務都在控制主機的同一個 Compose 網路，服務之間直接用容器名稱互相呼叫，例如 `http://orchestrator:8081`。

---

## 3. 環境變數（只列名稱）

依據：2026-10-21 從各服務 `src/**/*.ts` 中掃到的 `process.env.*` / `getEnvOrThrow()`。🔒 代表密鑰。

| 變數 | portal-api | backoffice-api | gatekeeper | orchestrator | 說明 |
|---|:-:|:-:|:-:|:-:|---|
| `SUPABASE_URL` | ✓ | ✓ | ✓ | ✓ | — |
| 🔒 `SUPABASE_SERVICE_ROLE_KEY` | ✓ | ✓ | ✓ | ✓ | 權限最大的資料庫金鑰 |
| `SUPABASE_ANON_KEY` | ✓ | | | ✓ | — |
| `UPSTASH_REDIS_REST_URL` | ✓ | ✓ | ✓ | ✓ | — |
| 🔒 `UPSTASH_REDIS_REST_TOKEN` | ✓ | ✓ | ✓ | ✓ | — |
| 🔒 `ORCHESTRATOR_INTERNAL_TOKEN` | ✓ | ✓ | ✓ | ✓ | 4 個服務必須一致 |
| 🔒 `INTERNAL_SERVICE_TOKEN` | ✓ | | ✓ | | portal-api ↔ gatekeeper |
| 🔒 `ENCRYPTION_MASTER_KEY` | ✓ | | | ✓ | 會員 API key 的加解密 |
| 🔒 `PLATFORM_BOT_TOKEN` | | | ✓ | ✓ | 平台共用 Bot |
| `PLATFORM_BOT_USERNAME` | ✓ | ✓ | ✓ | ✓ | — |
| `PLATFORM_BOT_ID` | | | ✓ | | — |
| 🔒 `TELEGRAM_WEBHOOK_SECRET` | | | ✓ | | Telegram `secret_token` |
| 🔒 `PLATFORM_WEBHOOK_SECRET` | | | | ✓ | — |
| `GATEKEEPER_WEBHOOK_BASE` | ✓ | | ✓ | ✓ | `https://gk.example.com` |
| `PORTAL_API_INTERNAL_URL`、`PORTAL_URL` | | | ✓ | | — |
| `ORCHESTRATOR_INTERNAL_URL` | （shared） | （shared） | （shared） | | 讀取位置在 `packages/shared/src/config.ts` |
| `TOKEN_CALLBACK_BASE_URL` | ✓ | | | ✓ | — |
| `OPENAI_CLIENT_ID` | ✓ | | | | Codex OAuth device flow |
| `WAITLIST_ENABLED` | ✓ | | | | — |
| `OPENCLAW_DEFAULT_REGION` | ✓ | | | | — |
| `OPENCLAW_IMAGE_REF` | | | | ✓ | 會員 composite image |
| `OPENROUTER_HTTP_REFERER`、`OPENROUTER_TITLE` | | | | ✓ | — |
| `R2_ACCOUNT_ID`、`R2_BUCKET_NAME` | | | | ✓ | — |
| 🔒 `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` | | | | ✓ | 用來簽發備份的 presigned URL |
| 🔒 `ZEABUR_API_TOKEN`、`ZEABUR_PROJECT_ID`、`ZEABUR_ENVIRONMENT_ID`、`ZEABUR_*_SV` | | | | ✓ | 🔵 **退場後移除** |
| `OPENCLAW_FLY_APP`、🔒 `FLY_API_TOKEN` | | | | ✓ | Fly 時期殘留；只有啟用 Fly 緊急備案時才需要 |

**🔵 目標架構要新增的變數（名稱暫定）：**

| 變數 | 放在哪 | 用途 |
|---|---|---|
| 🔒 `CF_ACCESS_CLIENT_ID`、`CF_ACCESS_CLIENT_SECRET` | gatekeeper、portal-api、backoffice-api（每個服務各一組） | 經 Tunnel 呼叫 orchestrator |
| `NODE_POOL` | orchestrator | 取代 `ZEABUR_SERVER_POOL`，記錄每台節點的 WireGuard 位址、容量、供應商 |
| 🔒 `NODE_AGENT_HMAC_KEYS` | orchestrator，以及每台節點的 node-agent | node-agent 請求簽章，每台節點一把金鑰 |

密鑰在目標架構中放在哪個平台，見 [06 §6](./06-network-and-security.md#6-密鑰分佈)。

---

## 4. 託管選擇與理由

| 服務 | 選擇 | 理由 | 放棄的替代方案 |
|---|---|---|---|
| gatekeeper | Workers Free | • Telegram webhook 不能有冷啟動<br>• 在 Cloudflare 邊緣執行，延遲低<br>• 相依套件只有 Upstash REST 與 supabase-js | Render Free：休眠後冷啟動約 1 分鐘，webhook 會逾時 |
| portal-api | Workers Free | • 會員登入不能等冷啟動<br>• 和 gatekeeper 之間可以用 Service Binding | Render Free：同上 |
| backoffice-api | Workers Free（2026-10-27 決定，取代原本的 Render Free） | • 沒有冷啟動，管理員不用等<br>• 關掉 `workers.dev` 後只能從 custom domain 進來，不會像 `*.onrender.com` 那樣被繞過<br>• 控制面只剩 Cloudflare + Oracle 兩家，部署流程和 gatekeeper / portal-api 一致<br>• 程式碼耦合小：Node 專屬依賴只有 1 處 `randomUUID`，沒有計時器；`routes/analytics.ts` 只統計 `plan` / `status` 兩個欄位，CPU 用量很小 | • Render Free：程式不用改，但休眠後冷啟動約 1 分鐘、`*.onrender.com` 可以繞過 Cloudflare、多一個平台（D7，已被 D10 取代）<br>• 和 orchestrator 同放控制主機：控制主機會變成更多服務的單點故障 |
| orchestrator | 控制主機：Oracle Cloud Always Free A1（2026-10-21 決定），備援 OVH VPS-1 | 要常駐並跑背景 loop、要加入 WireGuard、握有最高權限的密鑰；專案初期希望控制面 $0。詳見 [03](./03-orchestrator.md) | Workers / Render Free：跑不了；放在 runtime 節點：被入侵時影響範圍太大 |

**backoffice-api 搬上 Workers 的代價（已接受）：** 約 1.5–2.5 人日的改動，以及要處理 Workers Free 每個請求 50 次 subrequest 的上限。改動清單見 [§5](#5-搬上-workers-前必須處理的事項)。

---

## 5. 搬上 Workers 前必須處理的事項

2026-10-21 從程式碼查到下列事項（backoffice-api 的部分是 2026-10-27 補上的），都要在 Phase 3 處理。

| 項目 | 現況 | 要改成 |
|---|---|---|
| 進入點 | `@hono/node-server` | `export default app` + `wrangler.toml` |
| 環境變數 | 大量使用 `process.env`，包含 `packages/shared/src/config.ts` | 啟用 `nodejs_compat`，並確認 `process.env` 會不會自動填入（未驗證）；不會的話改由 env binding 注入 |
| gatekeeper `webhook-guard` | `services/webhook-guard.ts` 用 `setInterval` 每 30 秒執行 | 改成 Cron Trigger，最短間隔 1 分鐘 |
| gatekeeper `/connect_openai` | `services/device-code-telegram.ts` 用 `setTimeout` 鏈在背景輪詢好幾分鐘 | 搬到 orchestrator 執行，或改用 Durable Object alarm |
| `node:crypto` | gatekeeper 1 處、portal-api 6 處、backoffice-api 1 處（`middleware/request-context.ts` 的 `randomUUID`） | 逐一確認 Workers 有沒有支援；不支援的改用 Web Crypto。backoffice-api 那處直接改用全域 `crypto.randomUUID()` |
| backoffice-api 啟動檢查 | `src/index.ts` 的 `validateEnv()` 在 module 最外層執行，缺變數就 `process.exit(1)` | 改到第一個請求或 middleware 裡檢查，缺變數就回 500 |
| backoffice-api 批次端點的 subrequest 數 | `POST /waitlist/approve` 每位會員各寫一筆 audit（`routes/waitlist.ts`）；`POST /instances/batch-upgrade` 依序呼叫 N 次 upgrade，再寫 N 筆 audit（`routes/instances.ts`）。批次稍大就會超過 Free 的 50 次上限 | audit 改成一次 insert 多筆；batch-upgrade 改成只呼叫 orchestrator 一次，由 orchestrator 在背景處理 |
| backoffice-api batch-upgrade 執行時間 | 每次 upgrade 的 timeout 是 100 秒，整批跑在同一個 HTTP 請求裡 | 和上一項一起改成背景工作。這個問題不管放哪裡都要修：經過 Cloudflare proxy 的請求，Free 方案 origin 的 timeout 是 100 秒 |
| backoffice-api analytics（選做） | 撈出所有會員的 `plan` / `status`，在記憶體裡計數 | 改成每個值各跑一次 `count: "exact", head: true` 查詢，CPU 用量幾乎歸零 |
| 呼叫 orchestrator | 內網 URL | Tunnel 網域，帶 `CF-Access-Client-Id` / `CF-Access-Client-Secret` header |
| gatekeeper → portal-api | HTTP（`PORTAL_API_INTERNAL_URL`） | Service Binding |
| 免費額度 | — | Workers Free：每日 10 萬次請求（帳號內共用）、每次 10 ms CPU、每個請求 50 次 subrequest。超過就升級 Paid（$5 / 月，三個 Worker 共用，上限大幅放寬），並設用量告警 |

---

## 6. 部署流程

| 階段 | 流程 |
|---|---|
| 🟢 現行 | GitHub Actions：build → push GHCR → `Update Zeabur Service Image` 步驟（`build-and-push-backend-services.yml`） |
| 🟡 過渡 | GitHub Actions：build（**amd64 + arm64 多架構**）→ push GHCR → SSH 到控制主機執行 `docker compose pull && docker compose up -d`。**Zeabur 更新步驟要移除** |
| 🔵 gatekeeper / portal-api / backoffice-api | GitHub Actions：`wrangler deploy`。Workers 不跑 Docker image |
| 🔵 orchestrator | 同過渡期（SSH + Compose） |

**其他要一起調整的地方：**

- **arm64 image（必做）：** 控制主機是 Oracle Ampere（arm64），workflow 要加 `platforms: linux/amd64,linux/arm64` 與 QEMU / buildx（約 0.5 人日）。保留 amd64 是為了能隨時切回 OVH VPS-1。base image `node:22-slim` 本身支援多架構。
- **GHCR pull 憑證：** 改由控制主機與節點上的 `docker login` 管理；`ghcr-pat-rotation` skill 裡的 Zeabur 步驟要改寫。
