# iClawAgent

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described below has been shut down; hostnames are example values.

iClawAgent 是在組織內部代管多台 OpenClaw AI agent 的平台。平台採用每位成員一台的隔離架構：每位成員擁有獨立的 OpenClaw 實例，可以透過 Telegram 或手機 app 使用，IT 從管理後台佈建、管理與稽核全部實例。

## Monorepo 結構

```
iclawagent-app/
├── apps/
│   ├── portal-web/          # 會員端前端 (Next.js + Cloudflare Pages)
│   └── backoffice-web/      # 管理端前端 (Next.js + Cloudflare Pages)
├── packages/
│   ├── portal-api/          # 會員端 API (Hono + Zeabur)
│   ├── backoffice-api/      # 管理端 API (Hono + Zeabur)
│   ├── gatekeeper/          # Telegram Webhook 閘道 (Hono + Zeabur)
│   ├── orchestrator/        # Instance 生命週期編排 (Hono + Zeabur, 內部)
│   ├── iclaw-openclaw-proxy/ # Per-instance sidecar (Bun + Hono, git submodule)
│   └── shared/              # 共用型別、常數、工具函式
├── supabase/                # Database schema & migrations
├── tests/                   # Integration & E2E tests
└── scripts/                 # Validation scripts
```

## 技術棧

| 層級 | 技術 |
|------|------|
| Runtime | Node.js 22 / Bun (Sidecar) |
| API Framework | Hono |
| Frontend | Next.js 15 + React 19 + Tailwind CSS 4 |
| Database | Supabase (PostgreSQL + Auth + RLS) |
| Cache | Upstash Redis |
| Hosting (Backend) | Zeabur（GHCR images） |
| Hosting (Frontend) | Cloudflare Pages |
| Package Manager | pnpm 10 (workspaces) |
| Testing | Vitest |

## 開發環境設定

### Prerequisites

- **Node.js** ≥ 22.0.0
- **pnpm** ≥ 10
- **Docker**（Docker build 驗證用）
- **Supabase CLI**（本地開發用，選用）

### 安裝

```bash
# Clone 後進入專案根目錄
cd iclawagent-app

# 安裝所有 dependencies
pnpm install
```

### 環境變數設定

```bash
# 複製範本並填入實際值
cp .env.example .env

# 前端各自有 .env.example
cp apps/portal-web/.env.example apps/portal-web/.env.local
cp apps/backoffice-web/.env.example apps/backoffice-web/.env.local
```

主要環境變數參照 `.env.example`；production secrets 設定在各 Zeabur service 的環境變數中。

## 本地開發

```bash
# 先建置 shared package（其他 package 依賴它）
pnpm --filter @iclawagent/shared build

# 啟動 Portal Web 開發伺服器 (localhost:3000)
pnpm --filter @iclawagent/portal-web dev

# 啟動 Backoffice Web 開發伺服器
pnpm --filter @iclawagent/backoffice-web dev

# 啟動後端服務（需先設定對應 .env）
pnpm --filter @iclawagent/portal-api dev
pnpm --filter @iclawagent/backoffice-api dev
pnpm --filter @iclawagent/gatekeeper dev
pnpm --filter @iclawagent/orchestrator dev
```

## 測試

```bash
# 全部單元測試
pnpm test

# 單元測試 + 覆蓋率報告
pnpm test:coverage

# 整合測試（需要 staging 環境變數）
pnpm test:integration

# E2E 測試
pnpm test:e2e

# Typecheck 全部 packages
pnpm typecheck
```

覆蓋率門檻設定在 `vitest.config.ts`：lines/functions 40%、branches 30%、statements 40%。

## 部署

### 自動化建置（GitHub Actions）

Workflows 定義在 repo 根目錄 `.github/workflows/`：

| Workflow | 觸發條件 | 說明 |
|----------|---------|------|
| `build-and-push-backend-services.yml` | push `main` / 手動 dispatch（此公開版本已停用自動觸發） | 建置 4 個後端服務 image 並推上 GHCR |
| `build-and-push-iclaw-openclaw-image.yml` | 手動 dispatch | 建置 OpenClaw 複合 image（member instance 用） |

Image 推上 GHCR 後，Zeabur 端的服務更新為手動操作（Dashboard 或 GraphQL API）。

### 手動部署

```bash
# 後端服務：build & push GHCR image，再更新 Zeabur service
# 見 docs/deployment/manual-deploy-guide.md

# Cloudflare Pages（Portal Web）
pnpm --filter @iclawagent/portal-web pages:build
npx wrangler pages deploy apps/portal-web/.vercel/output/static --project-name=iclawagent-portal
```

### Production 部署

完整流程見 `../docs/deployment/manual-deploy-guide.md`（現行）與
`../docs/deployment/zeabur-control-plane-runbook.md`（服務建立、環境變數、域名）。

## 服務端口

| 服務 | Port | 外部域名 |
|------|:----:|---------|
| Portal API | 8080 | api.example.com |
| Orchestrator | 8081 | (internal only) |
| Gatekeeper | 8082 | gk.example.com |
| Backoffice API | 8083 | bo-api.example.com |
| Portal Web | — | www.example.com |
| Backoffice Web | — | bo.example.com |

## 相關文件

- **規格文件**：`../iclawagent-spec/`（架構設計、調查、安全、審查與 ADR）
- **部署 Runbook**：`../docs/deployment/phase1-production-runbook.md`
- **網路契約**：`../iclawagent-spec/system-design/network-contract.md`
- **品質審查**：`../iclawagent-spec/review/codebase-quality-review-2026-03-25.md`
