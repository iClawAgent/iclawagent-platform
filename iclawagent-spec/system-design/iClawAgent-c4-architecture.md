# iClawAgent C4 Model 系統架構圖

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. See [`../README.md`](../README.md).

> Review timestamp: 2026-06-23
> Review result: High-level baseline still matches source: gatekeeper sole Telegram ingress, Zeabur exec relay (POST /wh/:botId -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook), and Sidecar admin API boundaries (/admin/rotate-key, /admin/config-patch, /admin/skills/*) all confirmed. Drift: config.patch and skills.update now flow through the Sidecar admin API (PATCH /instances/:id/config -> /admin/config-patch); the WebSocket RPC client is health-only; the `sessions.reset` RPC and `POST /instances/{id}/config` route do not exist.
> Primary code references: packages/gatekeeper/src/routes/webhook.ts:46; packages/orchestrator/src/routes/instances.ts:366,1576; packages/orchestrator/src/services/provision.ts:654; packages/orchestrator/src/services/health.ts:125; packages/iclaw-openclaw-proxy/src/routes/admin.ts:66,176; packages/portal-api/src/routes/skills-gog.ts; packages/shared/src/config.ts:19


> 本文件基於 [iClawAgent-system-design-feasibility.md](./archive/iClawAgent-system-design-feasibility.md) 的技術可行性分析，使用 [C4 Model](https://c4model.com/) 繪製系統架構圖，由淺入深展示 iClawAgent 平台的架構全貌。

> 規格基線（2026-02-28）：Runtime 以 `Zeabur` 為主線；Bot 採 `所有用戶預設共用 Bot + 可選 BYOB（自建 Bot）`。
>
> 2026-03-18 更新：Per-user runtime 採主容器 + `iclaw-openclaw-proxy(sidecar)`，實現 LLM API Key credential isolation。設計靈感來自 NemoClaw/OpenShell Privacy Router，詳見 [NemoClaw 研究文件](../survey/nemoclaw-research.md)。
>
> 2026-03-20 更新：架構重構 — 前端遷移至 Cloudflare Pages（Portal Website + Backoffice Website）；後端拆分為 Portal API 與 Backoffice API 兩個獨立 Zeabur services；資料庫設計區分 Portal 域（`members` 表）與 Backoffice 域（`users` 表）。
>
> 2026-03-20 決策更新（Backoffice Phase 規劃）：Instance Monitoring、Member Admin、Analytics（簡化版）提前至 **Phase 1** 實作；Alert Module（含通知派發）因需外部服務整合（SMTP / Slack），維持 **Phase 2**。管理員帳號不提供 UI 新增功能，Phase 1 以 DB Script 寫入預設管理員（`member-a@example.com`），詳見「管理員帳號初始化」章節。

> Bot 策略已於 2026-03-17 重構，詳見 [Telegram Bot 策略重構](./telegram-binding-and-plan-migration.md)。

## 目錄

- [iClawAgent C4 Model 系統架構圖](#iclawagent-c4-model-系統架構圖)
  - [目錄](#目錄)
  - [Level 1 — System Context（系統上下文圖）](#level-1--system-context系統上下文圖)
    - [角色說明](#角色說明)
    - [外部系統說明](#外部系統說明)
  - [Level 2 — Container（容器圖）](#level-2--container容器圖)
    - [容器說明](#容器說明)
    - [關鍵通訊路徑](#關鍵通訊路徑)
  - [Level 3 — Component: Orchestrator](#level-3--component-orchestrator)
    - [Orchestrator 元件說明](#orchestrator-元件說明)
    - [佈建流程（Provisioning Pipeline）](#佈建流程provisioning-pipeline)
  - [Level 3 — Component: Telegram Gatekeeper](#level-3--component-telegram-gatekeeper)
    - [Gatekeeper 元件說明](#gatekeeper-元件說明)
    - [請求處理流程](#請求處理流程)
  - [Level 3 — Component: Portal API](#level-3--component-portal-api)
    - [Portal API 元件說明](#portal-api-元件說明)
    - [會員設定同步流程](#會員設定同步流程)
  - [Level 3 — Component: Backoffice API](#level-3--component-backoffice-api)
    - [Backoffice API 元件說明](#backoffice-api-元件說明)
    - [管理員操作流程](#管理員操作流程)

---

## Level 1 — System Context（系統上下文圖）

最高層級視角：iClawAgent 平台作為一個整體，與外部使用者及第三方系統的互動關係。

```mermaid
C4Context
    title iClawAgent - System Context Diagram

    Person(member, "Member", "Interacts with personal AI assistant via Telegram; manages settings via Portal Website")
    Person(boUser, "Backoffice User", "Manages BYOB and bindings, monitors instances, handles system operations via Backoffice Website")

    System(iclawAgent, "iClawAgent Platform", "Per-user AI assistant platform providing Telegram-based AI agents with web management portal and backoffice")

    System_Ext(telegram, "Telegram", "Messaging platform for end-user AI interactions")
    System_Ext(llmProviders, "LLM Providers", "Anthropic, OpenAI, OpenRouter, MiniMax, NVIDIA NIM — AI model inference APIs")
    System_Ext(zeabur, "Zeabur Platform", "Dedicated Server / service runtime for per-user containers")
    System_Ext(googleApis, "Google APIs", "OAuth 2.0, Calendar, Gmail — used by OpenClaw Skills")
    System_Ext(clawhub, "ClawHub Registry", "OpenClaw Skills marketplace — search, download, security scan")

    Rel(member, telegram, "Sends messages to AI Bot")
    Rel(member, iclawAgent, "Manages settings, views Bot link, searches/installs Skills", "HTTPS")
    Rel(boUser, iclawAgent, "Manages BYOB and bindings, monitors health", "HTTPS")

    Rel(iclawAgent, telegram, "Receives webhook updates, sends replies", "Bot API / HTTPS")
    Rel(iclawAgent, llmProviders, "AI inference requests", "HTTPS")
    Rel(iclawAgent, zeabur, "Manages per-user services and runtimes", "Platform API")
    Rel(iclawAgent, googleApis, "OAuth token exchange, Skills API calls", "HTTPS")
    Rel(iclawAgent, clawhub, "Skill search (browser-direct), content install (via Sidecar CLI)", "HTTPS")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### 角色說明

| 角色 | 說明 |
|------|------|
| **Member** | 終端會員（Portal 用戶），透過 Telegram 與 AI 助理對話（預設使用平台共用 Bot，可選自建 Bot（BYOB）），透過 Portal Website（`www.iclawagent.com`）管理 API Key、偏好設定等。對應資料庫 `members` 表 |
| **Backoffice User** | 後台管理員，透過 Backoffice Website（`bo.iclawagent.com`）負責 BYOB 與綁定管理、實例監控、系統維運。對應資料庫 `users` 表 |

### 外部系統說明

| 外部系統 | 用途 | 整合方式 |
|----------|------|---------|
| **Telegram** | AI 對話的主要通道 | Webhook（入）+ Bot API（出） |
| **LLM Providers** | AI 模型推論（Anthropic Claude、OpenAI GPT、MiniMax、NVIDIA NIM 等；支援 API Key 及 Codex OAuth），經 Inference Proxy Sidecar 轉發 | HTTPS REST API / OAuth 2.0 |
| **Runtime Platform** | Per-user OpenClaw 實例的運行環境（目前以 Zeabur 為主） | Provider API / runtime relay |
| **Hetzner Cloud（Backup）** | 備援 Runtime（大量低活躍或容災切換） | VPS + Docker API |
| **Google APIs** | Google 服務整合（Calendar、Gmail 等 OpenClaw Skills） | OAuth 2.0 + REST API |
| **ClawHub Registry** | OpenClaw Skills marketplace：搜尋、下載、安全掃描。Portal-web 瀏覽器直連搜尋（CORS: `*`）；Sidecar CLI 內容安裝 | HTTPS REST API |

> **認證方案**：會員身份驗證（Google OAuth）由前端自行處理 OAuth callback 後，透過 Supabase Auth `signInWithIdToken` 建立 session，確保 Google 同意畫面顯示自家網域。GitHub OAuth 已移除，僅保留 Google 單一登入。詳見 [認證供應商決策](archive/auth-provider-decision-clerk-to-supabase-auth.md)。

---

## Level 2 — Container（容器圖）

展開 iClawAgent 平台內部，呈現所有技術容器（應用程式、資料庫、服務）及其通訊方式。

```mermaid
C4Container
    title iClawAgent - Container Diagram

    Person(member, "Member", "Uses Telegram and Portal Website")
    Person(boUser, "Backoffice User", "Manages BYOB and bindings, monitors instances, handles operations")

    System_Boundary(iclawPlatform, "iClawAgent Platform") {

        Container(portalWeb, "Portal Website", "Next.js on Cloudflare Pages", "Member-facing SPA: registration, settings, Bot link, usage dashboard")
        Container(backofficeWeb, "Backoffice Website", "Next.js on Cloudflare Pages", "Admin-facing SPA: BYOB and binding management, instance monitoring, usage stats, alerts, member management")
        Container(portalApi, "Portal API", "Hono / TypeScript", "Member-facing logic: auth, member config, instance ops")
        Container(backofficeApi, "Backoffice API", "Hono / TypeScript", "Admin-facing logic: BYOB management, instance monitoring, member management, alerts, analytics")
        Container(orchestrator, "Orchestrator Service", "Hono / TypeScript", "OpenClaw instance lifecycle: provision, destroy, stop, start, upgrade, config sync")
        Container(gatekeeper, "Telegram Gatekeeper", "Hono", "Webhook proxy: quota check, rate limit, member routing, update forwarding")
        Container(openclawInstances, "OpenClaw Instances", "N x Per-user runtimes", "Per-user AI engine（主容器: OpenClaw + iclaw-openclaw-proxy(sidecar): Inference Proxy）with Gateway WebSocket RPC, Telegram channel, Skills")

        ContainerDb(supabase, "Database", "Supabase PostgreSQL", "Portal: members, member_configs, member_telegram_bots, quotas, skill_install_logs; Backoffice: users; Shared: instances")
        ContainerDb(redis, "Quota Store", "Upstash Redis", "Real-time daily quota counters for Gatekeeper fast lookups")
        ContainerDb(runtimeStorage, "Runtime Persistent Storage", "Volume / disk", "Per-user persistent storage: openclaw.json, workspace, credentials")
    }

    System_Ext(telegram, "Telegram", "Messaging platform")
    System_Ext(llmProviders, "LLM Providers", "Anthropic / OpenAI / OpenRouter / MiniMax / NVIDIA NIM")
    System_Ext(runtimeApi, "Runtime Provider API", "Container orchestration / relay API")
    System_Ext(googleApis, "Google APIs", "OAuth and Skills services")
    System_Ext(clawhub, "ClawHub Registry", "Skills search, download, security scan")

    Rel(member, portalWeb, "Manages settings, searches Skills", "HTTPS")
    Rel(member, telegram, "Sends messages")
    Rel(boUser, backofficeWeb, "Monitors and manages platform", "HTTPS")

    Rel(telegram, gatekeeper, "POST /wh/{botId}", "HTTPS webhook")
    Rel(portalWeb, portalApi, "Member API calls (install/status/manage)", "HTTPS / JSON")
    Rel(portalWeb, clawhub, "Skills search + detail (browser-direct, CORS: *)", "HTTPS")
    Rel(backofficeWeb, backofficeApi, "Admin API calls", "HTTPS / JSON")

    Rel(portalApi, supabase, "Reads/writes members, member_configs, quotas", "SQL over HTTPS")
    Rel(portalApi, supabase, "Verifies member auth tokens via Supabase Auth", "HTTPS")
    Rel(portalApi, orchestrator, "Instance operations", "HTTP internal")

    Rel(backofficeApi, supabase, "Reads/writes users, instances, members", "SQL over HTTPS")
    Rel(backofficeApi, orchestrator, "Instance monitoring and operations", "HTTP internal")

    Rel(orchestrator, runtimeApi, "Create/delete runtimes and storage", "HTTPS")
    Rel(orchestrator, openclawInstances, "config.patch relay, health, skills.update", "HTTP via sidecar / WebSocket RPC as implemented")
    Rel(orchestrator, openclawInstances, "iclaw-openclaw-proxy(sidecar): /admin/rotate-key, /health, /admin/skills/*", "HTTP via internal relay")

    Rel(gatekeeper, redis, "Check and increment quota", "Redis protocol")
    Rel(gatekeeper, openclawInstances, "Forward Telegram Update", "HTTP via provider-aware relay")

    Rel(openclawInstances, telegram, "sendMessage replies", "Telegram Bot API / HTTPS")
    Rel(openclawInstances, llmProviders, "AI model inference（via Inference Proxy Sidecar）", "HTTPS")
    Rel(openclawInstances, googleApis, "Skills: Calendar, Gmail", "HTTPS")
    Rel(openclawInstances, runtimeStorage, "Persistent config and workspace", "Volume / disk mount")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### 容器說明

| 容器 | 技術棧 | 部署位置 | 說明 |
|------|--------|---------|------|
| **Portal Website** | Next.js | Cloudflare Pages（`www.iclawagent.com`） | 會員自助管理介面：註冊、API Key 輸入、Google OAuth、Bot 連結、偏好設定 |
| **Backoffice Website** | Next.js | Cloudflare Pages（`bo.iclawagent.com`） | 管理員後台介面：BYOB 與綁定管理、實例監控儀表板、用量統計、告警管理、會員管理、系統設定 |
| **Portal API** | Hono + TypeScript | Zeabur（`api.iclawagent.com`） | 會員端業務邏輯：身份驗證（Supabase Auth）、會員資料 CRUD、轉發實例操作至 Orchestrator |
| **Backoffice API** | Hono + TypeScript | Zeabur（`bo-api.iclawagent.com`） | 管理端業務邏輯：BYOB 與綁定管理、實例監控、會員管理、告警、用量統計 |
| **Orchestrator Service** | Hono + TypeScript | Zeabur | OpenClaw 實例的全生命週期編排：透過 provider API / runtime relay 管理容器，並透過 `iclaw-openclaw-proxy(sidecar)` admin API / 必要的 provider-specific relay 管理設定 |
| **Telegram Gatekeeper** | Hono + TypeScript | Zeabur | Telegram Webhook 的前置攔截閘道：配額控制、`platform/byob` Bot 路由、Rate Limiting、透過 provider-aware 路徑轉發 |
| **OpenClaw Instances** | OpenClaw (Node.js) + Inference Proxy (Bun/Hono) | Per-user runtime（目前以 Zeabur Dedicated Server / Service 為主） | Per-user AI 引擎，每會員一個 runtime：主容器（OpenClaw Gateway + Skills）+ `iclaw-openclaw-proxy(sidecar)`（Inference Proxy，負責 LLM API Key credential isolation，見 [研究文件](../survey/nemoclaw-research.md)）。主容器 `baseUrl` 指向 `localhost:8080`，API Key 僅存於 sidecar |
| **Database** | Supabase (PostgreSQL) | Supabase Cloud | 持久化資料分為三域 — Portal 域：`members`、`member_configs`、`member_telegram_bots`、`quotas`；Backoffice 域：`users`；共用域：`instances` |
| **Quota Store** | Upstash Redis | Upstash Cloud | Gatekeeper 即時配額查詢：每日使用量計數器，支援低延遲 read-after-write |
| **Runtime Persistent Storage** | Volume / disk | 與 runtime 同環境 | Per-user 持久化儲存：`openclaw.json`、workspace、credentials、session 資料 |

### 關鍵通訊路徑

| 路徑 | 協議 | 說明 |
|------|------|------|
| Telegram → Gatekeeper | HTTPS（Webhook） | Telegram 主動推送 Update 到 `https://gk.iclawagent.com/wh/{botId}`（入口見 `packages/gatekeeper/src/routes/webhook.ts:46`） |
| Gatekeeper → OpenClaw | Provider-aware relay | 當前主線以 `Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook` 為主（見 `packages/orchestrator/src/routes/instances.ts:1576`，exec curl 至 `localhost:${webhookPort}` 1613；`webhookPort=8787` 定義於 `packages/shared/src/config.ts:19`）；保留的 provider-specific 內網 relay 仍屬相容邏輯 |
| OpenClaw → Telegram | HTTPS（Bot API） | OpenClaw 直接呼叫 `api.telegram.org` 發送回覆（Phase 0-1 Webhook 代理模式） |
| Orchestrator → OpenClaw | Provider-aware | 管理流程以 `iclaw-openclaw-proxy(sidecar)` admin API 為主；部分能力仍依賴 Gateway RPC 或 provider-specific relay |
| Orchestrator → Sidecar | HTTP via internal relay | `/admin/rotate-key`（LLM credential 輪替）、`/admin/config-patch`（非機密設定）、`/health`（健康檢查）、`/admin/skills/*`（Skills 安裝/移除/狀態/管理，含 gog 路由）；見 `packages/iclaw-openclaw-proxy/src/routes/admin.ts:66,176` |
| Orchestrator → Runtime Provider API | HTTPS | 建立/刪除 runtime、storage、exec / provider-specific operations |
| Portal API → Orchestrator | HTTP | 內部 REST API（佈建、停止、啟動、設定同步、Skills 安裝/移除/管理） |
| Backoffice API → Orchestrator | HTTP | 內部 REST API（實例監控、健康檢查） |
| Portal Website → Portal API | HTTPS / JSON | 會員端 API（認證、設定、實例操作、Skills 安裝/移除/管理） |
| Portal Website → ClawHub | HTTPS / JSON | 瀏覽器直連 Skills 搜尋/詳情/掃描（CORS: `*`，不經 Portal API） |
| Backoffice Website → Backoffice API | HTTPS / JSON | 管理端 API（BYOB 與綁定、實例監控、會員管理、告警、統計） |

### Container 數量規劃（依用戶規模）

> 2026-03-20 新增。各 Application 在不同用戶規模下的 Container / 實例數量。

**平台固定服務**（不隨會員數線性增長，僅在規模臨界點水平擴展）：

| Application | 部署位置 | Phase 0（1 人） | Phase 1（≤10 人） | Phase 1+（50 人以上） | 說明 |
|-------------|:-------:|:--------------:|:----------------:|:-------------------:|------|
| Portal Website | Cloudflare Pages | — | 1 | 1 | 靜態前端，CDN 分發 |
| Backoffice Website | Cloudflare Pages | — | 1 | 1 | 靜態前端，CDN 分發 |
| Portal API | Zeabur | — | 2（HA） | 2（HA） | 會員端，需高可用 |
| Backoffice API | Zeabur | — | 1 | 1 | 管理端，低流量 |
| Orchestrator Service | Zeabur | — | 1 | 1 | 實例生命週期管理 |
| Telegram Gatekeeper | Zeabur | 1 | 1 | 2（HA） | Webhook 攔截閘道 |
| **平台固定服務小計** | | **1** | **5** | **6** | 不含 Cloudflare Pages |

> Cloudflare Pages 為 Serverless 部署，不計入平台固定服務數量。Phase 0 僅部署 Gatekeeper + OpenClaw 單機進行技術驗證。

**Per-User OpenClaw Instances**（隨會員數線性擴展）：

每位會員 = 1 個 per-user runtime，內含 2 個主要進程／容器：

| 容器 | 角色 |
|------|------|
| 主容器（OpenClaw） | AI 引擎、Telegram Webhook 接收、Skills |
| iclaw-openclaw-proxy(sidecar)（Inference Proxy） | LLM API Key credential isolation，代理所有 LLM 呼叫 |

**Container 總量彙整**：

| 會員數 | 平台固定服務 | OpenClaw Runtime | OpenClaw Container（×2） | Runtime Storage | **總執行單元** |
|:------:|:-----------------:|:----------------:|:------------------------:|:----------:|:----------------------:|
| Phase 0（1 人） | 1 | 1 | 2 | 1 | **3** |
| 10 人 | 5 | 10 | 20 | 10 | **25** |
| 50 人 | 6 | 50 | 100 | 50 | **106** |
| 100 人 | 6 | 100 | 200 | 100 | **206** |
| 500 人 | 6 | 500 | 1,000 | 500 | **1,006** |
| 1,000 人 | 6 | 1,000 | 2,000 | 1,000 | **2,006** |

> Runtime 可採平台自動喚醒或手動喚醒策略；持久化儲存成本與保留行為依實際平台而定。Supabase、Upstash Redis 為外部 SaaS，不計入。

---

## Level 3 — Component: Orchestrator

Orchestrator 是介於 Portal API / Backoffice API 和 runtime provider API / relay 之間的編排層，負責 OpenClaw 實例的全生命週期管理。Portal API 透過 Orchestrator 執行佈建與設定同步；Backoffice API 透過 Orchestrator 執行監控與管理操作。

```mermaid
C4Component
    title Orchestrator Service - Component Diagram

    Container_Boundary(orch, "Orchestrator Service") {
        Component(provisionPipeline, "Provisioning Pipeline", "TypeScript", "End-to-end provisioning with rollback stack: create Deep Link token, create volume, create Multi-Container machine, onboard, webhook setup")
        Component(lifecycleManager, "Instance Lifecycle Manager", "TypeScript", "Stop, start, destroy, upgrade operations on existing OpenClaw instances")
        Component(botBindingManager, "Bot Binding Manager", "TypeScript", "Manage Deep Link binding and BYOB setup: route binding, BYOB token validation, webhook lifecycle")
        Component(sidecarKeyManager, "Sidecar Key Manager", "TypeScript", "Manages LLM credential rotation via Sidecar /admin/rotate-key endpoint; supports Codex OAuth token refresh")
        Component(healthMonitor, "Health Monitor", "TypeScript", "Periodic checks via provider state APIs, OpenClaw WebSocket health RPC, and Sidecar /health")
        Component(providerClient, "Provider Client", "TypeScript", "Wraps runtime provider API: storage, runtime lifecycle, exec, restart")
        Component(wsRpcClient, "WebSocket RPC Client", "TypeScript", "OpenClaw Gateway health RPC only: connect, auth, health. config.patch/skills.update moved to Sidecar admin API")
    }

    Container(portalApi, "Portal API", "Hono", "Receives member requests")
    Container(backofficeApi, "Backoffice API", "Hono", "Receives admin requests")
    ContainerDb(supabase, "Database", "Supabase PostgreSQL", "instances, member_telegram_bots tables")
    Container(openclawInstances, "OpenClaw Instances", "Per-user runtimes", "Per-user AI engine")
    System_Ext(runtimeApi, "Runtime Provider API", "Container management / relay API")
    System_Ext(telegramApi, "Telegram Bot API", "setWebhook / deleteWebhook")

    Rel(portalApi, provisionPipeline, "POST /instances", "HTTP")
    Rel(portalApi, lifecycleManager, "Stop/start/destroy/upgrade", "HTTP")
    Rel(backofficeApi, healthMonitor, "GET /instances/health", "HTTP")
    Rel(backofficeApi, lifecycleManager, "Stop/destroy (admin override)", "HTTP")
    Rel(backofficeApi, botBindingManager, "BYOB management", "HTTP")

    Rel(provisionPipeline, botBindingManager, "Step 1: Create Deep Link token for platform Bot binding")
    Rel(provisionPipeline, providerClient, "Step 2-3: Create storage + runtime")
    Rel(provisionPipeline, openclawInstances, "Step 5: Config patch after boot via Sidecar /admin/config-patch (exec fallback)")
    Rel(provisionPipeline, telegramApi, "Step 7: Webhook (platform preset; BYOB via Portal)", "HTTPS")

    Rel(sidecarKeyManager, openclawInstances, "POST /admin/rotate-key", "HTTP via internal relay")

    Rel(lifecycleManager, providerClient, "Runtime stop/start/destroy")
    Rel(lifecycleManager, supabase, "Update instance status", "SQL")

    Rel(healthMonitor, providerClient, "Check runtime state")
    Rel(healthMonitor, wsRpcClient, "WebSocket health RPC")
    Rel(healthMonitor, supabase, "Update lastHealthAt", "SQL")

    Rel(providerClient, runtimeApi, "REST API calls", "HTTPS")
    Rel(wsRpcClient, openclawInstances, "WebSocket RPC", "Internal runtime network")
    Rel(botBindingManager, supabase, "Query/update member_telegram_bots", "SQL")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### Orchestrator 元件說明

| 元件 | 職責 | 關鍵操作 |
|------|------|---------|
| **Provisioning Pipeline** | 端到端佈建流程（含回滾機制） | 產生 Deep Link token → 建立 Volume → 建立 Multi-Container Machine（主容器 + Inference Proxy Sidecar）→ CLI Onboard → Config Patch → Webhook 設定 |
| **Instance Lifecycle Manager** | 現有實例的生命週期操作 | Stop、Start、Destroy、Upgrade（更新 image tag）。Portal API 觸發會員操作；Backoffice API 觸發管理員覆寫操作 |
| **Bot Binding Manager** | Deep Link 綁定與 BYOB 管理 | Deep Link 綁定；BYOB Token 驗證與 setWebhook；路由管理 |
| **Sidecar Key Manager** | Sidecar LLM credential 管理 | 透過內部 relay 呼叫 Sidecar `/admin/rotate-key` 端點；支援 Codex OAuth token 每 ~55 分鐘自動輪替（零停機）；Provider 切換時更新 `upstreamUrl` |
| **Health Monitor** | 定期健康檢查 | Provider state API + WebSocket `health` RPC + Sidecar `/health`；異常標記 + 告警 |
| **Provider Client** | Runtime provider API 封裝 | 建立 storage/runtime、exec、restart 等 provider-specific 操作 |
| **WebSocket RPC Client** | OpenClaw Gateway health RPC（僅健康檢查） | `connect` → auth → `health`（見 `packages/orchestrator/src/services/health.ts:125`）。`config.patch` / `skills.update` 已改走 Sidecar admin API（`/admin/config-patch`、`/admin/skills/update`）；`sessions.reset` 尚未實作 |

### 佈建流程（Provisioning Pipeline）

佈建的每個步驟都有對應的 rollback handler，確保失敗時不留殘留資源：

| 步驟 | 操作 | 回滾 |
|------|------|------|
| 1 | 產生 Deep Link token 供 Telegram 帳號綁定 | 移除 Gatekeeper 路由；BYOB: deleteWebhook |
| 2 | 建立 runtime storage（1GB, encrypted） | 刪除已建立 storage |
| 3 | 建立 per-user runtime（主容器 + Sidecar）+ 等待 started | 刪除已建立 runtime |
| 4 | Exec onboard + channels add | Stop + Delete Machine/Volume |
| 5 | Config patch（webhook + hooks + `baseUrl: localhost:8080`），經 Sidecar `/admin/config-patch`（exec fallback；見 `packages/orchestrator/src/services/provision.ts:654`） | — |
| 6 | 記錄 Sidecar Admin Token（供 `/admin/rotate-key` 使用） | — |
| 7 | 平台 Bot: webhook 已預設；BYOB: 在 Portal 設定時已 setWebhook | BYOB: deleteWebhook；清 route 綁定 |

---

## Level 3 — Component: Telegram Gatekeeper

Gatekeeper 是 Telegram Webhook 的前置攔截閘道，負責配額控制、會員路由與轉發。

```mermaid
C4Component
    title Telegram Gatekeeper - Component Diagram

    Container_Boundary(gk, "Telegram Gatekeeper") {
        Component(webhookRouter, "Webhook Router", "Hono middleware", "Parses botId from URL path, resolves member route from DB, dispatches to processing pipeline")
        Component(rateLimiter, "Rate Limiter", "TypeScript", "Per-member and global rate limiting to prevent abuse")
        Component(quotaChecker, "Quota Checker", "TypeScript", "Checks daily quota via Redis HINCRBY, deducts on pass, rejects on exhaustion")
        Component(updateForwarder, "Update Forwarder", "TypeScript", "Forwards full Telegram Update body via the current provider-specific relay path")
        Component(quotaHandler, "Quota Handler", "TypeScript", "Handles daily quota exhaustion: replies with the daily reset notice without waking OpenClaw Machine")

    }

    System_Ext(telegram, "Telegram API Server", "Sends webhook POST requests")
    ContainerDb(redis, "Quota Store", "Upstash Redis", "Hash: quota:{memberId} with dailyUsed, dailyLimit")
    ContainerDb(supabase, "Database", "Supabase PostgreSQL", "Member routes and bot-to-instance mappings")
    Container(openclawInstances, "OpenClaw Instances", "Per-user runtimes", "Per-user AI engine with webhook receiver")

    Rel(telegram, webhookRouter, "POST /wh/{botId}", "HTTPS")
    Rel(webhookRouter, supabase, "Resolve route by botId", "SQL")
    Rel(webhookRouter, rateLimiter, "Pass to rate check")
    Rel(rateLimiter, quotaChecker, "Pass to quota check")
    Rel(quotaChecker, redis, "HGETALL + HINCRBY quota:{memberId}", "Redis")
    Rel(quotaChecker, updateForwarder, "Quota OK")
    Rel(quotaChecker, quotaHandler, "Quota depleted")
    Rel(updateForwarder, openclawInstances, "Forward Update body with webhook secret header", "HTTP via provider-specific relay path")
    Rel(quotaHandler, telegram, "sendMessage with daily reset notice", "Bot API / HTTPS")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### Gatekeeper 元件說明

| 元件 | 職責 | 說明 |
|------|------|------|
| **Webhook Router** | URL 路由與會員解析 | 從 `/wh/{botId}` 解析 botId → platform/byob 分支 → 查詢 route 取得 memberId、OpenClaw endpoint |
| **Rate Limiter** | 防濫用限流 | Per-member 速率限制（如 10 req/min）；全域保護限制 |
| **Quota Checker** | 配額查詢與扣減 | 比較 `dailyUsed` < `dailyLimit` → `HINCRBY dailyUsed 1` |
| **Update Forwarder** | Telegram Update 轉發 | 當前主線為經 Orchestrator exec relay 到 `localhost:8787/telegram-webhook`；provider-specific 內網 relay 為相容邏輯 |
| **Quota Handler** | 配額耗盡回應 | 每日額度耗盡：回傳「明日重置」提示 |

### 請求處理流程

```
Telegram POST /wh/{botId}
  → Webhook Router（解析 botId → platform/byob 查路由）
    → Rate Limiter（檢查速率限制）
      → Quota Checker（Redis 配額查詢）
        ├─ 配額充足 → Update Forwarder → OpenClaw（provider-aware internal relay）
        └─ 每日額度耗盡 → Quota Handler → Telegram（明日重置提示）
```

---

## Level 3 — Component: Portal API

Portal API 是會員端操作的核心業務邏輯層，專責處理 Portal Website 的請求，部署於 `api.iclawagent.com`。

```mermaid
C4Component
    title Portal API - Component Diagram

    Container_Boundary(api, "Portal API") {
        Component(memberAuthModule, "Member Auth Module", "Supabase Auth", "Verifies member JWT tokens, manages member sessions, Google OAuth via self-hosted callback + signInWithIdToken")
        Component(memberManagement, "Member Management", "TypeScript", "Member CRUD on members + member_configs tables, encrypted API key storage, preferences, Google OAuth token management")
        Component(configSyncModule, "Config Sync Module", "TypeScript", "Translates member settings changes into Orchestrator API calls for OpenClaw config.patch")
        Component(instanceRoutes, "Instance Routes", "Hono routes", "REST endpoints for instance provisioning, stop, start, status, and health")
        Component(skillsRouter, "Skills Router", "Hono routes", "Skills install/remove/status/update/dep-install; writes skill_install_logs; resolves member instance")
    }

    Container(portalWeb, "Portal Website", "Next.js on Cloudflare Pages", "Member-facing frontend SPA")
    Container(orchestrator, "Orchestrator Service", "Hono", "Instance lifecycle and config management")
    ContainerDb(supabase, "Database", "Supabase PostgreSQL", "members, member_configs, member_telegram_bots, quotas, instances")

    Rel(portalWeb, memberAuthModule, "Login / register / OAuth callback", "HTTPS")
    Rel(portalWeb, memberManagement, "Update API key, preferences, timezone", "HTTPS")
    Rel(portalWeb, instanceRoutes, "Provision, stop, start, status", "HTTPS")
    Rel(portalWeb, skillsRouter, "Install, remove, status, update, dep-install", "HTTPS")

    Rel(memberAuthModule, supabase, "Verify member JWT via Supabase Auth, manage OAuth sessions", "HTTPS")

    Rel(memberManagement, supabase, "Read/write members and member_configs", "SQL")
    Rel(memberManagement, configSyncModule, "Triggers sync on settings change")

    Rel(configSyncModule, orchestrator, "PATCH /instances/{id}/config", "HTTP")
    Rel(instanceRoutes, orchestrator, "POST /instances, DELETE /instances/{id}", "HTTP")
    Rel(skillsRouter, orchestrator, "Skills install/remove/status/update/dep-install", "HTTP")
    Rel(skillsRouter, supabase, "Write skill_install_logs", "SQL")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### Portal API 元件說明

Portal API 專責服務會員端（Portal Website），處理會員身份驗證、偏好設定與實例操作。

| 元件 | 職責 | 關鍵操作 |
|------|------|---------|
| **Member Auth Module** | 會員身份驗證 | Supabase Auth JWT 驗證、Google OAuth self-hosted callback + `signInWithIdToken`、Session middleware |
| **Member Management** | 會員資料管理 | CRUD `members` + `member_configs`；AES-256 加密儲存 API Key；Google OAuth / OpenAI Codex OAuth refresh token 管理 |
| **Config Sync Module** | 設定同步橋接 | 將 Portal 端的設定變更（model、API key、timezone）轉換為 Orchestrator 的 `PATCH /instances/{id}/config` 呼叫（Orchestrator 再轉發至 Sidecar `/admin/config-patch`；見 `packages/orchestrator/src/routes/instances.ts:366`） |
| **Instance Routes** | 實例操作端點 | REST API 暴露給前端：佈建（POST）、停止/啟動（POST）、狀態查詢（GET）、健康檢查（GET） |
| **Skills Router** | Skills 管理端點 | `/skills/*` REST API：內容安裝/移除、狀態查詢、設定更新、依賴安裝（含 fallback parser）；所有寫操作寫入 `skill_install_logs`。搜尋不經此路由（瀏覽器直連 ClawHub）。gog 連線專屬路由見 `packages/portal-api/src/routes/skills-gog.ts` |

### 會員設定同步流程

會員在 Portal 修改設定時的同步路徑：

| 會員操作 | Portal API 元件 | Orchestrator 操作 | OpenClaw RPC |
|----------|----------------|-------------------|-------------|
| 更換 LLM Model | Member Management → Config Sync | `PATCH /instances/{id}/config`（轉發至 Sidecar `/admin/config-patch`） | Sidecar `/admin/config-patch` → restart |
| 更新 API Key | Member Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（更新 apiKey，零停機） |
| OpenAI Codex OAuth 授權 | Member Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（注入 access_token，零停機） |
| OpenAI Codex OAuth 續期 | Token Refresh Scheduler → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（更新 access_token，零停機） |
| 設定 NVIDIA NIM / MiniMax Provider | Member Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（更新 apiKey + upstreamUrl，零停機） |
| 啟用 Skill | Member Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/skills/update`（無 restart） |

---

## Level 3 — Component: Backoffice API

Backoffice API 是管理端操作的核心業務邏輯層，專責處理 Backoffice Website 的請求，部署於 `bo-api.iclawagent.com`。

```mermaid
C4Component
    title Backoffice API - Component Diagram

    Container_Boundary(boApi, "Backoffice API") {
        Component(boAuthModule, "Admin Auth Module", "Supabase Auth", "Verifies admin JWT tokens from users table, manages admin sessions, role-based access control")
        Component(botBindingAdmin, "Bot Binding Admin Module", "TypeScript", "BYOB token registration, Deep Link binding overview, manual revoke, binding alerts")
        Component(instanceMonitoring, "Instance Monitoring Module", "TypeScript", "Aggregated instance health dashboard, resource usage, error tracking")
        Component(memberAdmin, "Member Admin Module", "TypeScript", "View/search members, disable accounts, assign quota tiers, quota override, usage history")
        Component(alertModule, "Alert Module", "TypeScript", "Configurable alert rules for binding level, instance failures, quota anomalies; notification dispatch")
        Component(analyticsModule, "Analytics Module", "TypeScript", "Usage statistics aggregation: daily/monthly active members, cost, per-tier breakdown")
    }

    Container(backofficeWeb, "Backoffice Website", "Next.js on Cloudflare Pages", "Admin-facing frontend SPA")
    Container(orchestrator, "Orchestrator Service", "Hono", "Instance lifecycle and config management")
    ContainerDb(supabase, "Database", "Supabase PostgreSQL", "users, members, instances, member_telegram_bots, quotas")

    Rel(backofficeWeb, boAuthModule, "Admin login", "HTTPS")
    Rel(backofficeWeb, botBindingAdmin, "Register BYOB, manage bindings", "HTTPS")
    Rel(backofficeWeb, instanceMonitoring, "View instance health", "HTTPS")
    Rel(backofficeWeb, memberAdmin, "Manage member accounts", "HTTPS")
    Rel(backofficeWeb, alertModule, "Configure and view alerts", "HTTPS")
    Rel(backofficeWeb, analyticsModule, "View usage stats", "HTTPS")

    Rel(boAuthModule, supabase, "Verify admin JWT via Supabase Auth against users table", "HTTPS")
    Rel(botBindingAdmin, supabase, "CRUD member_telegram_bots, bindings", "SQL")
    Rel(botBindingAdmin, orchestrator, "BYOB webhook management", "HTTP")
    Rel(instanceMonitoring, orchestrator, "GET /instances, health checks", "HTTP")
    Rel(instanceMonitoring, supabase, "Read instance records", "SQL")
    Rel(memberAdmin, supabase, "Read/write members, quotas", "SQL")
    Rel(memberAdmin, orchestrator, "Stop/destroy instance (admin override)", "HTTP")
    Rel(alertModule, supabase, "Read metrics, write alert configs", "SQL")
    Rel(analyticsModule, supabase, "Aggregate usage data", "SQL")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### Backoffice API 元件說明

Backoffice API 專責服務管理端（Backoffice Website），處理 BYOB 管理、實例監控、會員管理、告警與統計。管理員帳號獨立於 `users` 表，與會員帳號（`members` 表）完全分離。

| 元件 | 職責 | Phase | 關鍵操作 |
|------|------|:-----:|---------|
| **Admin Auth Module** | 管理員身份驗證 | 1 | Supabase Auth JWT 驗證（對應 `users` 表）、管理員 Session middleware |
| **Bot Binding Admin Module** | BYOB 與綁定管理 | 1 | BYOB Token 註冊；Deep Link 綁定總覽；手動撤銷綁定；綁定告警 |
| **Instance Monitoring Module** | 實例監控 | 1 | 聚合所有 OpenClaw 實例的健康狀態、Machine state、資源用量、錯誤追蹤 |
| **Member Admin Module** | 會員管理 | 1 | 搜尋/查看會員；停用帳號；調整配額等級（等級由管理員指定）；配額手動覆寫；使用歷史 |
| **Alert Module** | 告警管理 | 2 | 可設定規則（綁定狀態、實例失敗率、配額異常）；通知派發（Email / Slack）。通知派發需外部服務整合（SMTP / Slack Webhook），延至 Phase 2 |
| **Analytics Module** | 用量統計 | 1（簡化版） | Phase 1：今日 / 本月 DAU、各等級人數分佈（聚合查詢）。Phase 2 完整版：趨勢圖表、成本拆解 |

### 管理員帳號初始化（Admin Bootstrap）

管理員帳號獨立於一般會員，**不提供 Backoffice UI 新增管理員功能**（Phase 1）。第一個管理員與後續新增管理員皆透過部署 DB Script 寫入。

**Bootstrap Script（首次部署執行一次）：**

```sql
-- Step 1: 在 Supabase Auth 建立管理員帳號（於 Supabase Dashboard 手動新增，或 service role API）
-- Step 2: 將該帳號的 auth uid 寫入 users 表並設定 role = 'admin'
INSERT INTO users (id, email, role, created_at)
SELECT id, email, 'admin', NOW()
FROM auth.users
WHERE email = 'member-a@example.com'
ON CONFLICT (id) DO UPDATE SET role = 'admin';
```

| 屬性 | 值 |
|------|---|
| 初始管理員 email | `member-a@example.com` |
| 執行時機 | 首次部署 Backoffice API 後，執行一次性 SQL seed |
| 新增更多管理員 | 重複上述 SQL，替換 email |
| UI 新增管理員 | ❌ Phase 1 不實作，Phase 2 視需求評估 |

### 用戶設定同步流程

用戶在 Portal 修改設定時的同步路徑：

| 用戶操作 | Portal API 元件 | Orchestrator 操作 | OpenClaw RPC |
|----------|----------------|-------------------|-------------|
| 更換 LLM Model | User Management → Config Sync | `PATCH /instances/{id}/config`（轉發至 Sidecar `/admin/config-patch`） | Sidecar `/admin/config-patch` → restart |
| 更新 API Key | User Management → Config Sync | Orchestrator 轉發至 Sidecar | Sidecar `/admin/rotate-key`（僅經 Sidecar，不經 config.patch；零停機） |
| OpenAI Codex OAuth 授權 | User Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（注入 access_token，零停機） |
| OpenAI Codex OAuth 續期 | Token Refresh Scheduler → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（更新 access_token，零停機） |
| 設定 NVIDIA NIM / MiniMax Provider | User Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/rotate-key`（更新 apiKey + upstreamUrl，零停機） |
| 啟用 Skill | User Management → Config Sync | `PATCH /instances/{id}/config` | Sidecar `/admin/skills/update`（無 restart） |

### 管理員操作流程

管理員透過 Backoffice Website 進行的關鍵操作：

| 管理操作 | Backoffice API 元件 | Phase | 後端流程 |
|----------|---------------------|:-----:|---------|
| 註冊 BYOB Token | Bot Binding Admin | 1 | 驗證 token 有效性 → INSERT `member_telegram_bots`（byob 模式）→ 會員在 Portal 設定時 setWebhook |
| 手動撤銷綁定 | Bot Binding Admin | 1 | 移除 Gatekeeper 路由（Redis）→ BYOB: deleteWebhook → UPDATE `member_telegram_bots` binding 狀態 |
| 查看實例健康狀態 | Instance Monitoring | 1 | 聚合 Orchestrator health check 結果 + DB `instances` 記錄，顯示所有 Machine state / 上次健康時間 |
| 重啟指定實例 | Instance Monitoring | 1 | Orchestrator stop → start Machine（不刪除 Volume） |
| 搜尋 / 查看會員 | Member Admin | 1 | SELECT `members` 表 + 聚合 `quotas`、`instances` 使用歷史 |
| 停用會員帳號 | Member Admin | 1 | UPDATE `members.status = 'disabled'` → Orchestrator stop instance → 移除 Redis 路由綁定 |
| 啟用已停用會員 | Member Admin | 1 | UPDATE `members.status = 'active'` → Orchestrator start instance → 會員需重走 Deep Link 重綁 |
| 配額手動覆寫 | Member Admin | 1 | UPDATE `quotas`（service_role 繞過 RLS）→ 同步 Redis `quota:{memberId}` |
| 查看用量統計（簡化版） | Analytics Module | 1 | SELECT 彙整：今日 / 本月 DAU、各等級人數分佈 |
| 設定告警規則 | Alert Module | 2 | INSERT `alert_rules`（綁定、實例、配額）→ cron 定期評估 → 觸發通知（Email / Slack） |
