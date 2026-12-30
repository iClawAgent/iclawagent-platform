# iClawAgent — 手動部署指南

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 建立日期：2026-03-21（2026-07-05 更新：Fly.io → Zeabur）
> 適用情境：本機手動部署 Production 服務（不經過自動化 pipeline）

---

## 部署方式總覽

後端與前端的部署機制不同，沒有單一指令一次部署全部：

| 目標 | 機制 | 入口 |
|------|------|------|
| 4 個後端服務 | GHCR image → Zeabur 服務更新 | GitHub Actions `build-and-push-backend-services.yml` 或本機 docker build/push |
| 2 個前端 | `pages:build` + wrangler → Cloudflare Pages | **優先:GitHub Actions**(見 [`frontend-cicd-guide.md`](./frontend-cicd-guide.md));本機 fallback:`pnpm --filter <app> deploy:prod` |

---

## 前置條件（一次性設定）

### 1. CLI 工具

| 工具 | 安裝 | 用途 |
|------|------|------|
| `docker` | Docker Desktop | 本機建置後端 image（走 GitHub Actions 則不需要） |
| `wrangler` | 已包含在 devDependencies（`@cloudflare/next-on-pages`） | 部署 Cloudflare Pages 前端 |
| `pnpm` | `corepack enable && corepack prepare pnpm@latest --activate` | Monorepo 套件管理 |

### 2. GHCR 認證（後端）

需要 GitHub PAT（`write:packages` + `read:packages`）。詳見
`.claude/skills/iclaw-backend-services-image` 與 `.claude/skills/ghcr-pat-rotation` (not included in this public snapshot)。

### 3. 根目錄 `.env`（前端）

確認 `iclawagent-app/.env` 包含以下（部署時由 `dotenv-cli` 自動載入）：

```
CLOUDFLARE_API_TOKEN=<your-cloudflare-api-token>
CLOUDFLARE_ACCOUNT_ID=<your-cloudflare-account-id>
```

### 4. 前端 Production 環境變數

已建立在各 app 目錄下的 `.env.production`，Next.js 建置時自動載入：

- `apps/portal-web/.env.production`
- `apps/backoffice-web/.env.production`

注意：這些檔案是 **gitignored**（backoffice 的含 `GOOGLE_CLIENT_SECRET`），
不會出現在 fresh clone——內容以 GitHub environment secrets
`PORTAL_WEB_ENV` / `BACKOFFICE_WEB_ENV` 為準（見
[`frontend-cicd-guide.md`](./frontend-cicd-guide.md)），本機遺失時從那裡還原。
另外 portal 的 `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY` 目前由根目錄
`iclawagent-app/.env` 在 `deploy:prod` 時經 dotenv 補入。

---

## 後端部署（GHCR image → Zeabur）

1. **建置並推送 image**：push `main` 會觸發（此公開版本已停用自動觸發）
   `.github/workflows/build-and-push-backend-services.yml` 自動建置 4 個服務的
   image 並推上 `ghcr.io/iclawagent/iclaw-{portal-api,gatekeeper,backoffice-api,orchestrator}`；
   也可本機 docker build + push（見 `iclaw-backend-services-image` skill）。
2. **更新 Zeabur 服務**：在 Zeabur Dashboard 重啟服務拉取新 image，或用
   `zeabur-api` skill 透過 GraphQL API 更新 service image / 重新部署。
3. 初次建立服務、環境變數與域名綁定流程見
   [`zeabur-control-plane-runbook.md`](./zeabur-control-plane-runbook.md)。

### 服務對應表

| 服務 | 平台 | Image / 專案 | 公開 URL |
|------|------|----------|----------|
| Gatekeeper | Zeabur | `ghcr.io/iclawagent/iclaw-gatekeeper` | `https://gk.example.com` |
| Orchestrator | Zeabur | `ghcr.io/iclawagent/iclaw-orchestrator` | 內部服務（無公開 URL） |
| Portal API | Zeabur | `ghcr.io/iclawagent/iclaw-portal-api` | `https://api.example.com` |
| Backoffice API | Zeabur | `ghcr.io/iclawagent/iclaw-backoffice-api` | `https://bo-api.example.com` |
| Portal Web | Cloudflare Pages | `<portal-pages-project>` | `https://www.example.com` |
| Backoffice Web | Cloudflare Pages | `<backoffice-pages-project>` | `https://bo.example.com` |

---

## 前端部署（Cloudflare Pages）

```bash
cd iclawagent-app

# 一鍵（含 shared build + pages:build + wrangler deploy）
pnpm --filter @iclawagent/portal-web deploy:prod
pnpm --filter @iclawagent/backoffice-web deploy:prod
```

分步等價指令與疑難排解見 `.claude/skills/cloudflare-pages-deploy` (not included in this public snapshot)。

---

## 環境變數載入機制

| 變數類別 | 來源 | 載入方式 |
|----------|------|----------|
| `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` | `iclawagent-app/.env` | `dotenv-cli` 自動注入至 shell 環境 |
| `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` 等 | `apps/<app>/.env.production` | Next.js 建置時自動載入 |
| 後端 runtime secrets（`SUPABASE_URL` 等） | 各 Zeabur service 的 Variables 設定 | 部署時不變，改動需在 Zeabur 更新 |

---

## 部署後驗證

### Health Check

```bash
curl -s https://api.example.com/healthz        # → ok
curl -s https://api.example.com/readyz          # → {"status":"ready"}
curl -s https://bo-api.example.com/healthz      # → ok
curl -s https://gk.example.com/healthz          # → ok
curl -s https://gk.example.com/readyz           # → {"status":"ready","redis":true}
curl -sI https://www.example.com | head -1      # → HTTP/2 302（重導至 login）
curl -sI https://bo.example.com | head -1       # → HTTP/2 302（重導至 login）
```

Orchestrator 無公開 URL，`/healthz`、`/readyz` 需從 Zeabur 專案內網或
remote exec 驗證（見 `zeabur-api` skill）。

### 服務狀態

Zeabur Dashboard 檢視各服務運行狀態，或用 `zeabur-api` skill 查詢。

---

## 自動化建置（對照）

| Workflow | 觸發 | 產物 |
|----------|------|------|
| `.github/workflows/build-and-push-backend-services.yml` | push `main` / 手動（此公開版本已停用自動觸發） | 4 個後端 GHCR image |
| `.github/workflows/build-and-push-iclaw-openclaw-image.yml` | 手動 | OpenClaw 複合 image（member instance 用） |
| `.github/workflows/deploy-portal-web.yml` | push `dev` 自動（dev 環境）/ 手動（dev 或 production）（此公開版本已停用自動觸發） | portal-web → Cloudflare Pages |
| `.github/workflows/deploy-backoffice-web.yml` | push `dev` 自動（dev 環境）/ 手動（dev 或 production）（此公開版本已停用自動觸發） | backoffice-web → Cloudflare Pages |

Image 推上 GHCR 後，Zeabur 端的服務更新仍為手動（Dashboard 或 GraphQL API）。
前端 workflow 細節見 [`frontend-cicd-guide.md`](./frontend-cicd-guide.md)。

---

## Rollback

```bash
# 後端：把 Zeabur service image 指回前一個 tag（GHCR image 保留歷史 tag）
# 見 zeabur-api skill 的 update service image 操作

# Cloudflare Pages：在 Dashboard → Deployments → Rollback to this deployment
```

---

## 相關文件

- [Frontend CI/CD Guide](./frontend-cicd-guide.md) — 前端 GitHub Actions 部署（dev 自動 / production 手動）
- [Zeabur Control Plane Runbook](./zeabur-control-plane-runbook.md) — 服務建立、環境變數、域名綁定
- [Production Runbook](./phase1-production-runbook.md) — 完整 Production 部署程序（含 secrets、DNS、migration；部分章節為 Fly 時代紀錄）
- `.claude/skills/iclaw-backend-services-image` (not included in this public snapshot) — 後端 image 建置與推送
- `.claude/skills/cloudflare-pages-deploy` (not included in this public snapshot) — 前端部署與疑難排解
