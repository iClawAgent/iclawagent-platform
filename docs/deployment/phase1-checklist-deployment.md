> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Fly.io deployment described here was replaced by a Zeabur deployment, which has since been shut down. Hostnames, IDs and accounts have been replaced with example values.

## 4. 首次 Production 部署前人工操作 Checklist

對照 Runbook，以下是所有需要手動完成的外部服務設定：

### A. 帳戶與專案建立

- [ ] **Fly.io**：建立 production organization，綁定付款方式
- [ ] **Fly.io**：建立 4 個 apps — `iclaw-portal-api`、`iclaw-backoffice-api`、`iclaw-gatekeeper`、`iclaw-orchestrator`
- [ ] **Supabase**：建立 production project（建議 Pro 方案）
- [ ] **Upstash**：建立 production Redis 資料庫
- [ ] **Cloudflare**：確認 `example.com` 域名已託管
- [ ] **Google Cloud**：建立 production GCP Project + OAuth 2.0 credentials（Redirect URI 設為 `https://www.example.com/auth/callback` 和 `https://bo.example.com/auth/callback`）

### B. 密鑰產生

- [ ] `openssl rand -hex 32` → `ENCRYPTION_MASTER_KEY`
- [ ] `openssl rand -hex 32` → `ORCHESTRATOR_INTERNAL_TOKEN`
- [ ] `openssl rand -hex 32` → `TELEGRAM_WEBHOOK_SECRET`

### C. GitHub Actions Secrets（Repo → Settings → Environments → `production`）

- [ ] `FLY_API_TOKEN`
- [ ] `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
- [ ] `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
- [ ] `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`
- [ ] `ENCRYPTION_MASTER_KEY` + `ORCHESTRATOR_INTERNAL_TOKEN`
- [ ] `PLATFORM_BOT_TOKEN` + `TELEGRAM_WEBHOOK_SECRET` + `NEXT_PUBLIC_PLATFORM_BOT_USERNAME`
- [ ] `NEXT_PUBLIC_API_BASE_URL` = `https://api.example.com`
- [ ] `NEXT_PUBLIC_BACKOFFICE_API_BASE_URL` = `https://bo-api.example.com`

### D. Fly.io App Secrets（`fly secrets set -a <app>`）

- [ ] **iclaw-portal-api**：secrets（Supabase、Redis、Encryption、Orchestrator token）
- [ ] **iclaw-orchestrator**：7 個 secrets（Fly token、Orchestrator token、Supabase、Redis、image ref）
- [ ] **iclaw-gatekeeper**：6 個 secrets（Redis、Supabase、Bot token、Webhook secret）
- [ ] **iclaw-backoffice-api**：5 個 secrets（Supabase、Redis、Orchestrator token）
- [ ] 交叉驗證：`ORCHESTRATOR_INTERNAL_TOKEN` 在 Portal API / Backoffice API / Orchestrator 三者一致

### E. DNS 與域名

- [ ] Cloudflare DNS：6 筆 CNAME 記錄（`example.com`、`www`、`bo`、`api`、`bo-api`、`gk`）
- [ ] Fly.io TLS 憑證：`fly certs create` 三個域名（`api.`、`bo-api.`、`gk.`）
- [ ] Cloudflare Pages 自訂域名：`www.example.com`、`bo.example.com`
- [ ] 注意：Fly.io 域名**不啟用** Cloudflare Proxy（避免雙重代理）

### F. Supabase Production

- [ ] `supabase link --project-ref <prod-ref>`
- [ ] `supabase db push --linked`（執行 2 個 migration）
- [ ] `supabase db diff --linked` 確認無差異
- [ ] Authentication → Providers：設定 Google OAuth（填入 Client ID，供 `signInWithIdToken` 驗證用；不再使用 Supabase OAuth 代理流程）
- [ ] Authentication → URL Configuration：Site URL = `https://www.example.com`
- [ ] Cloudflare Pages 環境變數：兩個前端 project 都設定 `GOOGLE_CLIENT_ID` 和 `GOOGLE_CLIENT_SECRET`
- [ ] Authentication → Settings：**關閉 Enable Sign Up**（Beta Invite Only）

### G. Telegram Webhook（部署 Gatekeeper 後）

- [ ] `curl -X POST` 呼叫 `setWebhook` → URL: `https://gk.example.com/wh/<bot-username>`
- [ ] `getWebhookInfo` 驗證 URL 正確、pending_update_count = 0
- [ ] 發送 `/start` 測試 deep link flow

### H. Cloudflare Access（Beta 期間）

- [ ] Zero Trust → Access → Applications：對 `www.example.com` 建立 Access Policy
- [ ] Zero Trust → Access → Applications：對 `bo.example.com` 建立 Access Policy
- [ ] 設定 Email 白名單（僅允許測試人員）
- [ ] 公開上線解除限制時，改走 waitlist system-development handoff §10 cutover runbook（非本文件範圍，見 `docs/agent-handoffs/iclawagent-specrequirementwaitlist-whitelist-requirementmd-system-development.md` (not included in this public snapshot)）

### I. 部署順序（嚴格依序）

1. Supabase migration → 2. Upstash Redis → 3. Fly secrets → 4. DNS + TLS → 5. Orchestrator → 6. Portal API → 7. Backoffice API → 8. Gatekeeper → 9. Portal Web → 10. Backoffice Web → 11. Telegram Webhook → 12. Cloudflare Access

---
