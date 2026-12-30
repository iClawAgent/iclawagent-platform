# iClawAgent Phase 1 — Production 部署 Runbook

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Fly.io deployment described here was replaced by a Zeabur deployment, which has since been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 建立日期：2026-03-21
> 狀態：Phase 1 上線前準備
> 前置條件：P0 安全修復及 P1 品質修復已全部完成（見 `review/archive-codebase-quality-review-2026-03.md` §10（已歸檔，最新版為 codebase-quality-review-2026-03-25.md））

---

## 目錄

1. [外部服務帳戶清單](#1-外部服務帳戶清單)
2. [Production Secrets 完整清單](#2-production-secrets-完整清單)
3. [域名與 DNS 配置](#3-域名與-dns-配置)
4. [Supabase Production Migration](#4-supabase-production-migration)
5. [Telegram Platform Bot Webhook 設定](#5-telegram-platform-bot-webhook-設定)
6. [部署順序與依賴關係](#6-部署順序與依賴關係)
7. [上線後驗證 Checklist](#7-上線後驗證-checklist)
8. [Rollback 程序](#8-rollback-程序)

---

## 1. 外部服務帳戶清單

| 服務 | 用途 | 帳戶需求 | 控制台 URL |
|------|------|----------|-----------|
| **Fly.io** | 後端服務部署（Portal API、Backoffice API、Gatekeeper、Orchestrator、OpenClaw Machines） | Organization + 付費方案（Machines 需信用卡） | https://fly.io/dashboard |
| **Cloudflare** | 前端部署（Pages）、DNS 管理、Zero Trust Access | 帳戶 + `example.com` 域名 DNS 託管 | https://dash.cloudflare.com |
| **Supabase** | PostgreSQL 資料庫、Auth（Google OAuth via `signInWithIdToken`）、RLS | Production project（Pro 方案建議） | https://supabase.com/dashboard |
| **Upstash** | Redis（配額、路由快取、Rate Limiting） | Production Redis 資料庫 | https://console.upstash.com |
| **Telegram** | Platform Bot 帳戶 | Bot 已透過 @BotFather 建立 | https://core.telegram.org/bots |
| **Google Cloud** | OAuth consent screen（Google 登入） | GCP Project + OAuth 2.0 credentials | https://console.cloud.google.com |

---

## 2. Production Secrets 完整清單

### 2.1 GitHub Actions `production` Environment Secrets

這些 secrets 需在 GitHub 倉庫的 Settings → Environments → `production` 中設定。

#### CI/CD 部署 Token

| Secret 名稱 | 說明 | 來源 |
|-------------|------|------|
| `FLY_API_TOKEN` | Fly.io deploy token（production org） | Fly.io Dashboard → Tokens |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token（Pages 部署權限） | Cloudflare Dashboard → API Tokens |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 帳戶 ID | Cloudflare Dashboard → Overview |

#### Supabase

| Secret 名稱 | 說明 | 來源 |
|-------------|------|------|
| `SUPABASE_URL` | Production project URL | Supabase Dashboard → Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key（後端專用，**不可洩漏**） | Supabase Dashboard → Settings → API |
| `NEXT_PUBLIC_SUPABASE_URL` | 同 `SUPABASE_URL`（前端建置用） | 同上 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon/public key（前端建置用） | Supabase Dashboard → Settings → API |

#### Upstash Redis

| Secret 名稱 | 說明 | 來源 |
|-------------|------|------|
| `UPSTASH_REDIS_REST_URL` | Production Redis REST endpoint | Upstash Console → Database → REST API |
| `UPSTASH_REDIS_REST_TOKEN` | Production Redis REST token | 同上 |

#### 加密 & 內部 Token

| Secret 名稱 | 說明 | 產生方式 |
|-------------|------|---------|
| `ENCRYPTION_MASTER_KEY` | AES-256-GCM 主密鑰（64 hex chars） | `openssl rand -hex 32` |
| `ORCHESTRATOR_INTERNAL_TOKEN` | Orchestrator 內部認證 token | `openssl rand -hex 32` |

#### Telegram

| Secret 名稱 | 說明 | 來源 |
|-------------|------|------|
| `PLATFORM_BOT_TOKEN` | Platform Bot token | @BotFather `/newbot` 或 `/token` |
| `TELEGRAM_WEBHOOK_SECRET` | Webhook 驗簽密鑰 | `openssl rand -hex 32` |
| `NEXT_PUBLIC_PLATFORM_BOT_USERNAME` | Bot username（無 `@` 前綴） | @BotFather |

#### 前端 API URL

| Secret 名稱 | 說明 | 值 |
|-------------|------|-----|
| `NEXT_PUBLIC_API_BASE_URL` | Portal API 公開 URL | `https://api.example.com` |
| `NEXT_PUBLIC_BACKOFFICE_API_BASE_URL` | Backoffice API 公開 URL | `https://bo-api.example.com` |

### 2.2 Fly.io App Secrets（透過 `fly secrets set`）

每個 Fly app 需設定對應的 runtime secrets。這些與 GitHub Actions secrets 分開管理。

#### Portal API（`iclaw-portal-api`）

```bash
fly secrets set -a iclaw-portal-api \
  SUPABASE_URL="..." \
  SUPABASE_SERVICE_ROLE_KEY="..." \
  UPSTASH_REDIS_REST_URL="..." \
  UPSTASH_REDIS_REST_TOKEN="..." \
  ENCRYPTION_MASTER_KEY="..." \
  ORCHESTRATOR_INTERNAL_TOKEN="..."
```

#### Orchestrator（`iclaw-orchestrator`）

```bash
fly secrets set -a iclaw-orchestrator \
  FLY_API_TOKEN="..." \
  ORCHESTRATOR_INTERNAL_TOKEN="..." \
  SUPABASE_URL="..." \
  SUPABASE_SERVICE_ROLE_KEY="..." \
  UPSTASH_REDIS_REST_URL="..." \
  UPSTASH_REDIS_REST_TOKEN="..." \
  OPENCLAW_IMAGE_REF="..."
```

#### Gatekeeper（`iclaw-gatekeeper`）

```bash
fly secrets set -a iclaw-gatekeeper \
  UPSTASH_REDIS_REST_URL="..." \
  UPSTASH_REDIS_REST_TOKEN="..." \
  SUPABASE_URL="..." \
  SUPABASE_SERVICE_ROLE_KEY="..." \
  PLATFORM_BOT_TOKEN="..." \
  TELEGRAM_WEBHOOK_SECRET="..."
```

#### Backoffice API（`iclaw-backoffice-api`）

```bash
fly secrets set -a iclaw-backoffice-api \
  SUPABASE_URL="..." \
  SUPABASE_SERVICE_ROLE_KEY="..." \
  UPSTASH_REDIS_REST_URL="..." \
  UPSTASH_REDIS_REST_TOKEN="..." \
  ORCHESTRATOR_INTERNAL_TOKEN="..."
```

### 2.3 Secret 交叉驗證表

同一個 secret 值須在多個服務間保持一致：

| Secret | 必須相同的服務 |
|--------|--------------|
| `ORCHESTRATOR_INTERNAL_TOKEN` | Portal API、Backoffice API、Orchestrator |
| `SUPABASE_URL` | Portal API、Backoffice API、Gatekeeper、Orchestrator |
| `SUPABASE_SERVICE_ROLE_KEY` | 同上 |
| `UPSTASH_REDIS_REST_URL` | Portal API、Backoffice API、Gatekeeper、Orchestrator |
| `UPSTASH_REDIS_REST_TOKEN` | 同上 |
| `TELEGRAM_WEBHOOK_SECRET` | Gatekeeper（驗證用）+ Telegram API（註冊 webhook 時設定） |

---

## 3. 域名與 DNS 配置

### 3.1 DNS 記錄總覽

所有域名的 DNS 透過 Cloudflare 管理。

| 域名 | 類型 | 目標 | Proxy | 用途 |
|------|------|------|:-----:|------|
| `example.com` | CNAME | Cloudflare Pages | ✅ | 根域名重導 |
| `www.example.com` | CNAME | Cloudflare Pages 自訂域名 | ✅ | Portal Website |
| `bo.example.com` | CNAME | Cloudflare Pages 自訂域名 | ✅ | Backoffice Website |
| `api.example.com` | CNAME | `portal-api.example.com` | ❌ | Portal API |
| `bo-api.example.com` | CNAME | `backoffice-api.example.com` | ❌ | Backoffice API |
| `gk.example.com` | CNAME | `gatekeeper.example.com` | ❌ | Gatekeeper（Telegram Webhook） |

> **注意**：Fly.io 域名不啟用 Cloudflare Proxy（橘色雲），因為 Fly Proxy 本身已處理 TLS 終止。啟用 Cloudflare Proxy 會導致雙重代理問題。

### 3.2 Fly.io 自訂域名設定

每個 Fly app 需註冊自訂域名並取得 TLS 憑證：

```bash
# Portal API
fly certs create api.example.com -a iclaw-portal-api

# Backoffice API
fly certs create bo-api.example.com -a iclaw-backoffice-api

# Gatekeeper
fly certs create gk.example.com -a iclaw-gatekeeper
```

驗證憑證狀態：

```bash
fly certs show api.example.com -a iclaw-portal-api
fly certs show bo-api.example.com -a iclaw-backoffice-api
fly certs show gk.example.com -a iclaw-gatekeeper
```

### 3.3 Cloudflare Pages 自訂域名

在 Cloudflare Dashboard 中：

1. 前往 Workers & Pages → `<portal-pages-project>` → Custom domains
2. 新增 `www.example.com`
3. 前往 Workers & Pages → `<backoffice-pages-project>` → Custom domains
4. 新增 `bo.example.com`

Cloudflare 會自動設定 DNS 記錄並核發 SSL 憑證。

### 3.4 Cloudflare Access（Beta 期間）

依照內部的存取限制設定文件（未公開）設定：

1. Cloudflare Dashboard → Zero Trust → Access → Applications
2. 對 `www.example.com` 和 `bo.example.com` 建立 Access Policy
3. 設定 Email 白名單（僅允許測試人員）

> 公開上線解除本層限制時，改走
> `docs/agent-handoffs/iclawagent-specrequirementwaitlist-whitelist-requirementmd-system-development.md` (not included in this public snapshot)
> §10 cutover runbook（waitlist/whitelist 機制接替），而非只是關掉 Access。

### 3.5 Google OAuth Callback 配置

前端自行處理 Google OAuth 流程（不經由 Supabase OAuth 代理），Google 同意畫面顯示自家網域。

#### Google Cloud Console

OAuth Client 的 **Authorized redirect URIs**：

```
https://www.example.com/auth/callback
https://bo.example.com/auth/callback
```

#### Cloudflare Pages 環境變數

兩個前端 project（`<portal-pages-project>`、`<backoffice-pages-project>`）都需設定：

| 變數 | 類型 | 說明 |
|------|------|------|
| `GOOGLE_CLIENT_ID` | plain_text | Google OAuth Client ID |
| `GOOGLE_CLIENT_SECRET` | secret_text | Google OAuth Client Secret |

#### Supabase Auth

```
Site URL:           https://www.example.com
```

Supabase Google provider 保持啟用（供 `signInWithIdToken` 驗證 ID token），但 OAuth callback 不再經由 Supabase。

---

## 4. Supabase Production Migration

### 4.1 前置條件

- Supabase CLI 已安裝（`npm install -g supabase`）
- Production project 已建立且連結

### 4.2 連結 Production 專案

```bash
cd iclawagent-app

# 連結遠端 project（需 Supabase access token）
supabase link --project-ref <production-project-ref>
```

### 4.3 執行 Migration

```bash
# 檢查待執行的 migration
supabase db diff --linked

# 執行所有 pending migration 到 production
supabase db push --linked
```

Migration 檔案（`supabase/migrations/`）將依序執行：

1. `00001_initial_schema.sql` — 建立所有表、enum types、RLS policies、indexes
2. `00002_instances_safe_view.sql` — 建立 security-barrier view 排除 token 欄位

### 4.4 驗證 Migration

```bash
# 確認 schema 一致
supabase db diff --linked

# 檢查 RLS 策略
supabase inspect db policies --linked
```

### 4.5 設定 OAuth Providers

在 Supabase Dashboard → Authentication → Providers：

1. **Google**：填入 production GCP OAuth Client ID（供 `signInWithIdToken` 驗證 ID token 用）

### 4.6 Beta 期間：關閉公開註冊

```
Supabase Dashboard → Authentication → Settings → 取消勾選 "Enable Sign Up"
```

改為 Invite Only 模式，僅透過 Dashboard 或 Admin API 邀請使用者。

---

## 5. Telegram Platform Bot Webhook 設定

### 5.1 前置條件

- Production Gatekeeper 已部署且 `gk.example.com` DNS 已生效
- `PLATFORM_BOT_TOKEN` 和 `TELEGRAM_WEBHOOK_SECRET` 已準備

### 5.2 註冊 Webhook

```bash
BOT_TOKEN="<PLATFORM_BOT_TOKEN>"
WEBHOOK_SECRET="<TELEGRAM_WEBHOOK_SECRET>"
BOT_USERNAME="<PLATFORM_BOT_USERNAME>"

curl -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://gk.example.com/wh/'"${BOT_USERNAME}"'",
    "secret_token": "'"${WEBHOOK_SECRET}"'",
    "allowed_updates": ["message", "callback_query"],
    "drop_pending_updates": true
  }'
```

### 5.3 驗證 Webhook

```bash
curl -s "https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo" | jq .
```

預期回應：

```json
{
  "ok": true,
  "result": {
    "url": "https://gk.example.com/wh/<bot-username>",
    "has_custom_certificate": false,
    "pending_update_count": 0,
    "last_error_date": null
  }
}
```

### 5.4 測試訊息

從 Telegram 向 Platform Bot 發送 `/start`，確認：

1. Gatekeeper 收到 webhook（檢查 `fly logs -a iclaw-gatekeeper`）
2. Deep link flow 正常運作

---

## 6. 部署順序與依賴關係

### 6.1 依賴圖

```
Supabase (DB)  ──┐
Upstash Redis  ──┤
                 ▼
          Orchestrator (內部)
            │       │
            ▼       ▼
      Portal API  Backoffice API
         │              │
         ▼              ▼
    Portal Web    Backoffice Web
                        
     Gatekeeper ← (依賴 Redis 路由)
         │
         ▼
  Telegram Webhook 註冊
```

### 6.2 部署步驟

| 順序 | 動作 | 驗證 |
|:----:|------|------|
| 1 | **建立 Supabase production project**，執行 migration | `supabase db diff --linked` 無差異 |
| 2 | **建立 Upstash Redis production database** | Dashboard 確認連線正常 |
| 3 | **設定所有 Fly app secrets**（§2.2） | `fly secrets list -a <app>` 確認已設定 |
| 4 | **設定 DNS 記錄**（§3.1）+ Fly.io TLS 憑證（§3.2） | `fly certs show` 顯示 issued |
| 5 | **部署 Orchestrator** | `curl` 內部 health check |
| 6 | **部署 Portal API** | `curl https://api.example.com/healthz` → 200 |
| 7 | **部署 Backoffice API** | `curl https://bo-api.example.com/healthz` → 200 |
| 8 | **部署 Gatekeeper** | `curl https://gk.example.com/healthz` → 200 |
| 9 | **建置並部署 Portal Web** | `curl https://www.example.com` → 200 |
| 10 | **建置並部署 Backoffice Web** | `curl https://bo.example.com` → 200 |
| 11 | **註冊 Telegram Webhook**（§5.2） | `getWebhookInfo` 確認 URL 正確 |
| 12 | **設定 Cloudflare Access**（§3.4，Beta 期間） | 白名單 email 可存取、其他被阻擋 |

### 6.3 CI 自動部署

生產部署透過 CI pipeline 觸發（推送 `v*` tag 或手動 `workflow_dispatch`），CI job 會自動按照 staging 相同順序部署所有 Fly.io 服務和 Cloudflare Pages。詳見 `.github/workflows/ci.yml`（該 workflow 已移除） 的 `deploy-production` job。

---

## 7. 上線後驗證 Checklist

### 7.1 服務 Health Check

| 服務 | 驗證指令 | 預期結果 |
|------|---------|---------|
| Portal API | `curl -s https://api.example.com/healthz` | `200 {"ok":true}` |
| Portal API readiness | `curl -s https://api.example.com/readyz` | `200 {"ok":true}` |
| Backoffice API | `curl -s https://bo-api.example.com/healthz` | `200 {"ok":true}` |
| Backoffice API readiness | `curl -s https://bo-api.example.com/readyz` | `200 {"ok":true}` |
| Gatekeeper | `curl -s https://gk.example.com/healthz` | `200 {"ok":true}` |
| Gatekeeper readiness | `curl -s https://gk.example.com/readyz` | `200 {"ok":true}` |
| Portal Web | `curl -sI https://www.example.com` | `200 OK` |
| Backoffice Web | `curl -sI https://bo.example.com` | `200 OK` |

### 7.2 端對端流程驗證

- [ ] **Portal 登入流程**：www.example.com → Google OAuth（自行處理 callback）→ 成功登入 Dashboard
- [ ] **Backoffice 登入流程**：bo.example.com → 管理員帳號登入 → Dashboard 顯示正常
- [ ] **Telegram Binding**：Portal Dashboard → Connect Telegram → 掃 QR / 點 deep link → Bot 回應確認綁定
- [ ] **OpenClaw 佈建**：Dashboard → Start Instance → Orchestrator 建立 Fly Machine → 狀態顯示 running
- [ ] **Telegram 訊息收發**：向 Platform Bot 發送訊息 → Bot 透過 OpenClaw 回覆
- [ ] **Backoffice 管理**：Members 列表、Instance 管理、Analytics 頁面正常載入
- [ ] **Rate Limiting**：快速連續發送超過限額的請求 → 收到 429 回應
- [ ] **Cloudflare Access**：未授權 email 嘗試訪問前端 → 被 Access 擋下

### 7.3 監控確認

- [ ] Fly.io Dashboard 顯示所有 Machine 狀態為 `started` 或 `suspended`（auto_stop 正常）
- [ ] Supabase Dashboard → Logs 無異常錯誤
- [ ] Upstash Console → Redis 連線正常、key 有正確寫入
- [ ] `fly logs -a <app>` 無 crash loop 或重複重啟

---

## 8. Rollback 程序

### 8.1 Fly.io 服務 Rollback

Fly.io 保留部署歷史，可快速回滾到前一個版本：

```bash
# 查看部署歷史
fly releases -a iclaw-portal-api

# 回滾到指定版本
fly deploy -a iclaw-portal-api --image <previous-image-ref>
```

或使用 CI 重新部署已知穩定的 git tag：

```bash
git checkout v<previous-stable-version>
# 手動觸發 workflow_dispatch
```

### 8.2 Cloudflare Pages Rollback

在 Cloudflare Dashboard → Workers & Pages → Deployments：

1. 找到上一個成功的 deployment
2. 點擊 "Rollback to this deployment"

### 8.3 Supabase Migration Rollback

> ⚠️ Supabase migration rollback 需手動操作，建議部署前先備份。

```bash
# 備份 production 資料庫
supabase db dump --linked -f backup-$(date +%Y%m%d).sql

# 如需回滾，手動執行逆向 SQL
# （每個 migration 檔案應有對應的 rollback SQL 或記載在此 runbook）
```

### 8.4 Rollback 決策流程

```
發現問題
  │
  ├─ 單一服務異常？
  │    → 回滾該 Fly app 到前一版本
  │    → 確認其他服務不受影響
  │
  ├─ 前端顯示異常？
  │    → Cloudflare Pages 回滾
  │    → 前端不影響後端狀態
  │
  ├─ 資料庫 schema 問題？
  │    → 評估影響範圍
  │    → 如可能，執行修正 migration（forward-fix）
  │    → 極端情況還原備份（會遺失備份後資料）
  │
  └─ 全面故障？
       → 按逆序回滾：前端 → Gatekeeper → APIs → Orchestrator
       → 通知 Telegram webhook 暫停（deleteWebhook）
       → 調查根因後重新部署
```

---

## 附錄：Secret 產生指令速查

```bash
# 產生 64 字元 hex 密鑰（AES-256 master key）
openssl rand -hex 32

# 產生 32 字元 hex token（internal tokens、webhook secret）
openssl rand -hex 16

# 產生 URL-safe random string
openssl rand -base64 32 | tr -d '=/+'
```
