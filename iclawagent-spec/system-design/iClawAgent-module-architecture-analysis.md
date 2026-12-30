# iClawAgent 模組架構深度分析報告

> Review timestamp: 2026-06-23
> Review result: Re-verified 2026-06-23 against HEAD. Service-ownership overview and architecture invariants remain accurate (gatekeeper sole Telegram ingress; sidecar PORT 8080 -> webhook relay 127.0.0.1:8787; IProvisioner Fly/Zeabur strategy intact; fly_* residue). Minor drift: all four 'God File' line counts are understated (instances.ts 1708, types.ts 1420, use-onboarding.ts 945, admin.ts 739); the gog refactor added an unrepresented feature surface (portal-api/routes/skills-gog.ts, sidecar services/gog-skill.ts + routes/internal.ts, orchestrator/lib/gog-token-store.ts); new routes/services across packages (backups, regions, sidecar, zeabur-servers, r2, bird-skill, llm-credentials) are missing from the 目前設計 trees; NoRunningInstanceError now duplicated across three files; and the portal-web dashboard auth.me decoupling (commit f8b3dd6) partially supersedes the S6 'errors only console.error' framing for the dashboard. Provisioner §9 '純 Zeabur 支援（無 Zeabur）' is a self-contradiction (it is Fly-only, @deprecated).
> Primary code references: packages/portal-api/src/index.ts; packages/backoffice-api/src/index.ts; packages/orchestrator/src/index.ts; packages/orchestrator/src/routes/instances.ts:130; packages/orchestrator/src/providers/index.ts:31; packages/gatekeeper/src/routes/webhook.ts; packages/iclaw-openclaw-proxy/src/index.ts:55; packages/iclaw-openclaw-proxy/src/services/gog-skill.ts; packages/portal-api/src/routes/skills-gog.ts; packages/shared/src/config.ts:321; apps/portal-web/src/app/(dashboard)/dashboard/page.tsx:71


> 基於 [iClawAgent-c4-architecture.md](./iClawAgent-c4-architecture.md) 架構設計，針對各模組的實作內容進行深度分析，列出職責、設計模式、以及潛在的 Code Smell / Bad Smell。
>
> 分析基線日期：2026-04-14

## 目錄

- [iClawAgent 模組架構深度分析報告](#iclawagent-模組架構深度分析報告)
  - [目錄](#目錄)
  - [模組總覽](#模組總覽)
  - [1. shared（共用契約層）](#1-shared共用契約層)
    - [職責](#職責)
    - [目前設計](#目前設計)
    - [設計觀察](#設計觀察)
  - [2. orchestrator（實例編排服務）](#2-orchestrator實例編排服務)
    - [職責](#職責-1)
    - [目前設計](#目前設計-1)
    - [設計觀察](#設計觀察-1)
  - [3. gatekeeper（Telegram 攔截閘道）](#3-gatekeepertelegram-攔截閘道)
    - [職責](#職責-2)
    - [目前設計](#目前設計-2)
    - [設計觀察](#設計觀察-2)
  - [4. portal-api（會員端 API）](#4-portal-api會員端-api)
    - [職責](#職責-3)
    - [目前設計](#目前設計-3)
    - [設計觀察](#設計觀察-3)
  - [5. backoffice-api（管理端 API）](#5-backoffice-api管理端-api)
    - [職責](#職責-4)
    - [目前設計](#目前設計-4)
    - [設計觀察](#設計觀察-4)
  - [6. iclaw-openclaw-proxy - sidecar（Inference Proxy 側車）](#6-iclaw-openclaw-proxy---sidecarinference-proxy-側車)
    - [職責](#職責-5)
    - [目前設計](#目前設計-5)
    - [設計觀察](#設計觀察-5)
  - [7. portal-web（會員前端）](#7-portal-web會員前端)
    - [職責](#職責-6)
    - [目前設計](#目前設計-6)
    - [設計觀察](#設計觀察-6)
  - [8. backoffice-web（管理前端）](#8-backoffice-web管理前端)
    - [職責](#職責-7)
    - [目前設計](#目前設計-7)
    - [設計觀察](#設計觀察-7)
  - [9. provisioner（Phase 0 CLI 佈建工具）](#9-provisionerphase-0-cli-佈建工具)
    - [職責](#職責-8)
    - [目前設計](#目前設計-8)
    - [設計觀察](#設計觀察-8)
  - [跨模組 Code Smell / Bad Smell 分析](#跨模組-code-smell--bad-smell-分析)
    - [S1 — God File：超大檔案違反 SRP](#s1--god-file超大檔案違反-srp)
    - [S2 — 重複代碼（Duplicated Code）](#s2--重複代碼duplicated-code)
    - [S3 — 不一致的錯誤處理（Inconsistent Error Handling）](#s3--不一致的錯誤處理inconsistent-error-handling)
    - [S4 — 啟動時 Env 驗證不完整](#s4--啟動時-env-驗證不完整)
    - [S5 — Service-Role Supabase 全域使用，無 RLS 防線](#s5--service-role-supabase-全域使用無-rls-防線)
    - [S6 — 前端缺乏全域錯誤處理與狀態管理](#s6--前端缺乏全域錯誤處理與狀態管理)
    - [S7 — Rate Limit 實作不一致](#s7--rate-limit-實作不一致)
    - [S8 — 型別斷言過度使用](#s8--型別斷言過度使用)
    - [S9 — `eslint-disable` 和 Hook 依賴問題](#s9--eslint-disable-和-hook-依賴問題)
    - [S10 — 未使用的代碼和依賴](#s10--未使用的代碼和依賴)
  - [模組間依賴關係圖](#模組間依賴關係圖)
  - [總結](#總結)

---

## 模組總覽


| 模組               | 技術棧                   | 部署位置                   | 職責摘要                                              |
| ---------------- | --------------------- | ---------------------- | ------------------------------------------------- |
| `shared`         | TypeScript（純型別 + 常數）  | npm workspace 套件       | 跨模組共用契約：DTO 型別、DB schema、Redis key、常數、URL builder |
| `orchestrator`   | Hono + Node.js + ws   | Zeabur（內部服務）           | OpenClaw 實例生命週期管理：佈建、銷毀、設定同步、健康檢查                 |
| `gatekeeper`     | Hono + Node.js        | Zeabur                 | Telegram Webhook 閘道：路由、配額、限流、轉發                   |
| `portal-api`     | Hono + Node.js        | Zeabur                 | 會員端 API：認證、設定、實例操作、Skills                      |
| `backoffice-api` | Hono + Node.js        | Zeabur                 | 管理端 API：會員管理、實例監控、BYOB 管理                         |
| `iclaw-openclaw-proxy `        | Hono + Bun            | Zeabur Multi-Container | LLM 推論代理 + Admin 控制面：key 隔離、配額、workspace          |
| `portal-web`     | Next.js 15 + React 19 | Cloudflare Pages       | 會員自助管理 SPA：Onboarding、設定、Skills                |
| `backoffice-web` | Next.js 15 + React 19 | Cloudflare Pages       | 管理後台 SPA：儀表板、會員管理、實例監控                            |
| `provisioner`    | TypeScript CLI        | 本地 / CI                | Phase 0 獨立佈建工具（已被 orchestrator 取代）                |


---

## 1. shared（共用契約層）

### 職責

- **型別契約**：所有模組間的 DTO 型別（Portal API / Backoffice API / Orchestrator 的 request/response）
- **Database schema**：Supabase `Database` 介面，包含所有表的 Row 型別
- **Redis 契約**：`REDIS_KEYS` 前綴、`RedisQuotaHash`、`RedisRouteHash`
- **基礎設施常數**：`SERVICE_PORTS`、`OPENCLAW_DEFAULTS`
- **業務常數**：`PLAN_QUOTAS`、`QUOTA_DEFAULTS`
- **工具函式**：`getEnvOrThrow`、URL builder 系列

### 目前設計

```
shared/src/
├── index.ts      # barrel re-export
├── types.ts      # ~1400 行：所有型別 + 部分常數
└── config.ts     # 所有常數 + helper functions（含 telegramApiBase() 測試 seam，see `packages/shared/src/config.ts:321`）
```

- 零 runtime dependency，僅 TypeScript 編譯
- `composite: true` 支援 project references
- `workspace:*` 被所有其他 8 個模組依賴

### 設計觀察


| 面向    | 評估                                                                  |
| ----- | ------------------------------------------------------------------- |
| 單一進入點 | ✅ 簡潔的 barrel export                                                 |
| 零依賴   | ✅ 適合共用套件                                                            |
| 型別安全  | ⚠️ `as unknown as T` 在消費端頻繁出現，Supabase 型別整合可改進                      |
| 檔案組織  | ❌ `types.ts` 超過 1400 行，混合 DB / Portal / Backoffice / Redis 型別 |
| 常數一致性 | ❌ `PLAN_QUOTAS`（types.ts）與 `QUOTA_DEFAULTS`（config.ts）概念重疊          |


---

## 2. orchestrator（實例編排服務）

### 職責


| 元件                    | 職責                                         |
| --------------------- | ------------------------------------------ |
| Provisioning Pipeline | 端到端佈建 + RollbackStack 回滾                   |
| Instance Lifecycle    | stop / start / destroy / upgrade           |
| Health Monitor        | 定期巡檢 WS RPC + Sidecar health |
| Sidecar Key Manager   | LLM credential rotation via 6PN（gog token 持久化 see `packages/orchestrator/src/lib/gog-token-store.ts`） |
| Zeabur API Client     | Zeabur Machines / Volumes REST API 封裝         |
| WS RPC Client         | OpenClaw Gateway WebSocket 通訊              |
| Provider Factory      | Fly vs Zeabur 多雲佈建策略                       |


### 目前設計

```
orchestrator/src/
├── index.ts              # Hono app + bearerAuth + health scheduler
├── env.ts                # Supabase + Redis singleton
├── clients/              # fly-machines, fly-volumes, r2, sidecar, telegram, ws-rpc
├── lib/                  # bootstrap-cmd, rollback, gog-token-store (gog refactor)
├── providers/            # IProvisioner → FlyProvisioner / ZeaburProvisioner (see `packages/orchestrator/src/providers/index.ts:31`)
├── routes/
│   ├── instances.ts      # ~1700 行，所有實例端點（含 gog-skill 編排端點）
│   ├── telegram.ts       # BYOB token 查詢
│   └── zeabur-servers.ts # Zeabur dedicated server 管理
└── services/             # provision, lifecycle, health, sidecar-key, crypto, backup,
                          # onboarding-cleanup, provision-progress, server-placement, zeabur-servers...
```

- **單一共享密鑰** `ORCHESTRATOR_INTERNAL_TOKEN` 做 service-to-service 認證
- `RollbackStack` LIFO 回滾模式，佈建失敗時清理資源
- `completeProvision` 為背景非同步完成（fire-and-forget with DB error marking）
- 多雲支援透過 `IProvisioner` 策略模式

### 設計觀察


| 面向            | 評估                                                    |
| ------------- | ----------------------------------------------------- |
| 回滾機制          | ✅ RollbackStack 確保佈建失敗不留殘留                            |
| 策略模式          | ✅ IProvisioner 支援 Fly / Zeabur 擴展（`createProvisioner`，see `packages/orchestrator/src/providers/index.ts:31`） |
| 路由檔案大小        | ❌ `instances.ts` ~1700 行，違反 SRP                       |
| Sidecar 呼叫一致性 | ❌ inline `callSidecarApi`（see `packages/orchestrator/src/routes/instances.ts:130`）+ `clients/sidecar.ts` 雙重路徑 |
| 錯誤洩漏          | ⚠️ 部分 handler 回傳 `err.message` 給客戶端                   |


---

## 3. gatekeeper（Telegram 攔截閘道）

### 職責


| 元件                    | 職責                               |
| --------------------- | -------------------------------- |
| Webhook Router        | 解析 botId、platform / BYOB 路由      |
| Rate Limiter          | 全域 + Per-member 限流（Redis Lua）    |
| Quota Checker         | 每日配額檢查與扣減（Redis Lua）             |
| Update Forwarder      | 6PN 內網轉發至 OpenClaw               |
| Quota Handler         | 配額耗盡回應                    |
| Webhook Guard         | 定期 setWebhook 確保同步               |
| Reply Proxy           | 內網代理 OpenClaw → Telegram Bot API |
| Deep Link             | `/start <token>` 綁定處理            |


### 目前設計

```
gatekeeper/src/
├── index.ts              # Hono app + middleware stack
├── clients/              # portal-api, redis, supabase
├── middleware/            # internal-only, rate-limit, webhook-secret
├── routes/               # webhook, reply-proxy
└── services/             # deep-link, device-code-telegram, quota, routing, telegram, webhook-guard
```

- Cache-aside 模式：Redis 快取路由 → Supabase 回源 → 寫回 Redis
- Lua 腳本做原子性限流 / 配額操作
- fail-open 策略：Redis 故障時放行（可用性優先）
- Webhook secret 用 `crypto.timingSafeEqual` 防計時攻擊

### 設計觀察


| 面向                           | 評估                                    |
| ---------------------------- | ------------------------------------- |
| 配額原子性                        | ✅ Redis Lua 確保 check-and-increment 一致 |
| Cache-aside                  | ✅ 降低 Supabase 查詢壓力                    |
| 計時攻擊防護                       | ✅ timingSafeEqual                     |
| fail-open                    | ⚠️ Redis 故障時無限流保護                     |
| Env 驗證                       | ❌ 多個關鍵 env 未在啟動時驗證                    |
| Deep Link 另建 Supabase client | ❌ 繞過 singleton，增加維護成本                 |


---

## 4. portal-api（會員端 API）

### 職責


| 元件                | 職責                                         |
| ----------------- | ------------------------------------------ |
| Member Auth       | Supabase JWT 驗證 + Google OAuth             |
| Member Management | CRUD members / member_configs + 加密 API Key |
| Config Sync       | 會員設定變更 → Orchestrator config.patch         |
| Instance Routes   | 佈建、停止、啟動、狀態查詢                              |
| Skills Router     | Skills 安裝 / 移除 / 狀態 / 更新                   |
| Workspace Routes  | 工作區檔案管理                                    |
| Onboarding        | 聚合 Onboarding 狀態                           |
| Codex OAuth       | OpenAI device code flow / Gog refactor（see `packages/portal-api/src/routes/skills-gog.ts`） |


### 目前設計

```
portal-api/src/
├── index.ts              # Hono app + CORS + env validation
├── env.ts                # Supabase + Redis singleton (含未使用的 getSupabasePublic)
├── middleware/            # auth, internal-auth, rate-limit
├── routes/               # auth, members, instances, checkout, webhooks, telegram,
│                         # onboarding, skills, skills-gog (gog refactor, see
│                         # `packages/portal-api/src/routes/skills-gog.ts`),
│                         # workspace, internal, backups, regions, sidecar
└── services/             # orchestrator-client, config-sync, subscription-manager,
                          # crypto, device-code, llm-credentials, openclaw-config-redaction,
                          # member-config-state, member-onboarding-state, *-state services
```

- AES-256 加密儲存會員 API Key（HMAC-derived DEK per memberId）
- Orchestrator 為唯一的實例操作通道
- Webhook 用 HMAC 驗證 + Redis 冪等鍵

### 設計觀察


| 面向                     | 評估                                                         |
| ---------------------- | ---------------------------------------------------------- |
| 加密策略                   | ✅ Per-member DEK + AES-256                                 |
| 冪等處理                   | ✅ Redis SET NX 防重複 webhook                                 |
| 死代碼                    | ❌ `getSupabasePublic()` 從未使用                               |
| 錯誤一致性                  | ❌ 部分端點回傳 raw Error.message                                 |
| INTERNAL_SERVICE_TOKEN | ❌ 未在啟動時驗證                                                  |
| 重複邏輯                   | ❌ `NoRunningInstanceError` 在 skills.ts、workspace.ts、skills-gog.ts 三處重複定義 |


---

## 5. backoffice-api（管理端 API）

### 職責


| 元件                  | 職責                                  |
| ------------------- | ----------------------------------- |
| Admin Auth          | Supabase JWT + users.role = 'admin' |
| Members CRUD        | 會員搜尋、查看、停用、配額覆寫                     |
| Instance Monitoring | 聚合實例健康 + Orchestrator 代理            |
| Bot Binding Admin   | BYOB 管理 + Deep Link 總覽              |
| Analytics           | 用量統計概覽                              |


### 目前設計

```
backoffice-api/src/
├── index.ts              # Hono app + CORS + health
├── env.ts                # Supabase + Redis singleton
├── middleware/            # admin-auth, rate-limit
├── routes/               # auth, members, instances, bot-bindings, analytics, zeabur-servers
└── services/             # orchestrator-client
```

- Admin 角色透過 DB `users` 表驗證
- Orchestrator 為代理層，不直接存取 Fly API
- Rate limit 基於 Redis INCR + EXPIRE（固定窗口）

### 設計觀察


| 面向        | 評估                                          |
| --------- | ------------------------------------------- |
| 職責分離      | ✅ 與 portal-api 完全獨立                         |
| 認證隔離      | ✅ users 表 vs members 表                      |
| Env 驗證不完整 | ❌ `ORCHESTRATOR_INTERNAL_URL` 未在啟動驗證        |
| SQL 注入風險  | ⚠️ `ilike("email", \`%${email}%)`未轉義`%`/`_` |
| 404 偵測脆弱  | ❌ `err.message.includes("404")` 依賴錯誤訊息文字    |
| 部分一致性     | ⚠️ 會員 plan 變更涉及 DB + Redis 序列更新，無交易保護       |


---

## 6. iclaw-openclaw-proxy - sidecar（Inference Proxy 側車）

### 職責


| 元件            | 職責                                                        |
| ------------- | --------------------------------------------------------- |
| LLM Proxy     | 反向代理 + API Key 注入 + 配額閘道                                  |
| Admin API     | Key rotation、quota sync、provider 切換、Skills / Workspace 管理、gog/bird skill setup（see `packages/iclaw-openclaw-proxy/src/services/gog-skill.ts` + `routes/internal.ts`） |
| Webhook Relay | IPv6 6PN → IPv4 localhost:8787 橋接（see `packages/iclaw-openclaw-proxy/src/index.ts:55`；sidecar 本體 bind PORT ?? 8080） |
| Codex OAuth   | Token 管理 + auth-profiles.json                             |
| Gateway RPC   | 透過 openclaw CLI 執行 WebSocket RPC                          |


### 目前設計

```
iclaw-openclaw-proxy /src/
├── index.ts              # Bun server + Hono app + catch-all webhook relay
├── env.ts                # Env validation + in-memory LLM state
├── clients/redis.ts
├── middleware/admin-auth.ts
├── routes/
│   ├── admin.ts          # ~740 行 admin 端點
│   ├── internal.ts       # skills / bird-skill / gog-skill setup 內部端點
│   └── proxy.ts          # LLM 推論代理
└── services/             # codex-oauth, gateway-rpc, quota, workspace-files,
                          # backup, bird-skill, gog-skill（gog/bird skill setup，
                          # see `packages/iclaw-openclaw-proxy/src/services/gog-skill.ts`）
```

- In-memory LLM credentials（atomic swap via setter）
- Redis Lua 配額 + in-memory fallback
- CLI 作為 Gateway RPC adapter（避免直接實作 WebSocket）
- `assertWithinDir` 防止路徑穿越

### 設計觀察


| 面向         | 評估                                |
| ---------- | --------------------------------- |
| Key 隔離     | ✅ API Key 不進入 OpenClaw 設定         |
| IPv6 橋接    | ✅ 解決 Fly 6PN IPv6-only 問題         |
| 路徑安全       | ✅ assertWithinDir                 |
| Admin 路由過大 | ⚠️ admin.ts ~740 行，可拆分            |
| Shell 執行風險 | ⚠️ SKILL.md 依賴安裝解析 + `/bin/sh -c` |
| 行程偵測脆弱     | ❌ `pgrep -x openclaw-gatewa` 截斷名稱 |
| Port 共用    | ⚠️ sidecar 和 portalApi 都是 8080    |


---

## 7. portal-web（會員前端）

### 職責

- 公開頁面：Landing
- 會員管理：Dashboard、Settings、Telegram、Workspace、Skills
- Onboarding 精靈：LLM 設定 → Telegram 綁定 → Workspace → 完成
- Google OAuth 登入（自建 callback + Supabase signInWithIdToken）

### 目前設計

```
portal-web/src/
├── app/
│   ├── (dashboard)/      # 已認證頁面群組
│   ├── auth/             # Google OAuth routes
│   ├── login/page.tsx
│   └── setup/page.tsx    # Onboarding
├── components/
│   ├── onboarding/       # 多步驟精靈
│   └── ui/               # shadcn primitives
├── hooks/
│   ├── use-member.ts
│   └── use-onboarding.ts  # ~950 行
└── lib/
    ├── api.ts            # Portal API client
    ├── clawhub-client.ts # ClawHub 直連
    └── supabase/         # client / server / middleware
```

- Next.js 15 App Router + Cloudflare Pages 部署
- Tailwind v4 + shadcn/ui 元件庫
- 無全域狀態管理（純 useState / useEffect）
- ClawHub Skills 搜尋瀏覽器直連（不經 Portal API）

### 設計觀察


| 面向                 | 評估                                 |
| ------------------ | ---------------------------------- |
| UI 元件標準化           | ✅ shadcn + Radix primitives        |
| Onboarding UX      | ✅ 多步驟精靈                            |
| Onboarding Hook 過大 | ❌ `use-onboarding.ts` ~950 行，複雜度極高 |
| 受保護路由硬編碼           | ❌ middleware 與 sidebar 為兩份獨立路由清單   |
| 錯誤處理薄弱             | ⚠️ Dashboard 已逐 API 降級（Promise.all + 個別 `.catch` fallback，single API 失敗不再整頁空白，see `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx:71`，commit f8b3dd6）；其他頁面仍多數僅 console.error，無用戶可見回饋 |
| import 順序          | ⚠️ type import 置於可執行代碼之後           |


---

## 8. backoffice-web（管理前端）

### 職責

- 管理 Dashboard：實例概覽 + 統計
- Members 管理：列表、詳情、配額覆寫
- Instances 監控：健康狀態、升級、批次操作
- Pairings / Bots / Analytics 管理頁

### 目前設計

```
backoffice-web/src/
├── app/
│   ├── (admin)/          # 管理頁面群組
│   │   ├── page.tsx      # Dashboard
│   │   ├── members/      # 會員管理
│   │   ├── instances/    # 實例監控
│   │   ├── pairings/     # 配對管理
│   │   ├── bots/         # Bot 管理
│   │   └── analytics/    # 統計
│   ├── auth/             # Google OAuth
│   └── login/page.tsx
├── components/
│   ├── admin-sidebar.tsx
│   └── ui/               # shadcn primitives
├── hooks/
│   └── use-admin.ts
└── lib/
    ├── api.ts            # Backoffice API client
    └── supabase/         # client / server / middleware
```

- 與 portal-web 架構對稱
- Admin 檢查：OAuth callback + API /auth/me 雙重驗證
- 硬編碼 image 常數（KNOWN_IMAGES, CURRENT_IMAGE）

### 設計觀察


| 面向                  | 評估                                       |
| ------------------- | ---------------------------------------- |
| 架構一致性               | ✅ 與 portal-web 技術選型一致                    |
| Admin 雙重驗證          | ✅ OAuth callback + API level             |
| 錯誤處理                | ❌ 同 portal-web，多數僅 console.error         |
| eslint-disable      | ❌ 多處 disable react-hooks/exhaustive-deps |
| 硬編碼常數               | ⚠️ 實例 image tag 硬編碼於前端                   |
| Middleware vs Admin | ⚠️ 非 admin 用戶可短暫看到 layout                |


---

## 9. provisioner（Phase 0 CLI 佈建工具）

### 職責

- CLI 獨立佈建：建立 Fly Volume + Machine + Onboard + Webhook + Gatekeeper 路由
- RollbackStack 失敗回滾
- 純 Fly 支援（無 Zeabur），Phase 0 @deprecated（僅實作 Fly path）

### 目前設計

```
provisioner/src/
├── index.ts              # 佈建流程 + CLI 入口
├── fly-machines.ts       # Fly Machines API client
├── fly-volumes.ts        # Fly Volumes API client
├── rollback.ts           # RollbackStack
└── telegram-webhook.ts   # Telegram Bot API
```

### 設計觀察


| 面向                | 評估                                                |
| ----------------- | ------------------------------------------------- |
| 歷史角色清晰            | ✅ 明確標記 @deprecated                                |
| 與 orchestrator 重複 | ❌ Fly client 完全重複實作                               |
| 未使用依賴             | ❌ `ws` 在 dependencies 但從未 import                  |
| 硬編碼值              | ⚠️ `telegramUserId: 0` placeholder                |
| Windows 相容        | ⚠️ `argv[1].endsWith("index.ts")` Windows 路徑可能不匹配 |


---

## 跨模組 Code Smell / Bad Smell 分析

### S1 — God File：超大檔案違反 SRP

**嚴重程度：高**


| 檔案                                       | 行數    | 問題                                                     |
| ---------------------------------------- | ----- | ------------------------------------------------------ |
| `orchestrator/src/routes/instances.ts`   | ~1700 | 所有實例端點 + sidecar 呼叫 + provider 分支 + gog-skill 編排全在一個檔案 |
| `shared/src/types.ts`                    | ~1400 | DB / Portal / Backoffice / Fly / Redis / Skills 型別混在一起 |
| `portal-web/src/hooks/use-onboarding.ts` | ~950  | Device-code polling + Telegram 綁定 + Instance 狀態 + 步驟控制 |
| `iclaw-openclaw-proxy/src/routes/admin.ts`            | ~740  | 所有 admin 端點                                            |


**建議**：

- `instances.ts` 拆分為 `instance-lifecycle.ts`、`instance-config.ts`、`instance-skills.ts`、`instance-workspace.ts`
- `types.ts` 按領域拆分為 `types/db.ts`、`types/portal.ts`、`types/backoffice.ts`、`types/infra.ts`
- `use-onboarding.ts` 拆為多個 composable hooks
- `admin.ts` 按功能拆分為 `admin-keys.ts`、`admin-skills.ts`、`admin-workspace.ts`

### S2 — 重複代碼（Duplicated Code）

**嚴重程度：高**


| 重複項                                                 | 位置                                                                                              | 影響                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------- |
| Fly Machines/Volumes Client                         | `provisioner` vs `orchestrator/clients/`                                                        | 完全獨立實作，修改一處另一處不同步 |
| Sidecar HTTP 呼叫                                     | `orchestrator/routes/instances.ts` inline `callSidecarApi` vs `orchestrator/clients/sidecar.ts` | 兩種呼叫方式，易 drift    |
| `NoRunningInstanceError` + `resolveRunningInstance` | `portal-api/routes/skills.ts` vs `workspace.ts` vs `skills-gog.ts`                              | 三處重複定義            |
| env singleton 模式                                    | 每個後端套件各自實作 `getSupabase()` / `getRedis()`                                                       | 模式一致但無共用基礎        |
| Google OAuth callback                               | `portal-web` vs `backoffice-web`                                                                | 近乎相同的 OAuth flow  |


**建議**：

- `provisioner` 已被 `orchestrator` 取代，考慮標記為 deprecated 並停止維護
- 統一 Sidecar 呼叫路徑，所有 sidecar HTTP 呼叫走 `clients/sidecar.ts`
- 提取 `NoRunningInstanceError` 至 portal-api 共用 utils
- 評估是否抽出 Supabase/Redis singleton 至 shared 或共用 server-utils

### S3 — 不一致的錯誤處理（Inconsistent Error Handling）

**嚴重程度：中高**


| 問題                                             | 位置                                          |
| ---------------------------------------------- | ------------------------------------------- |
| 部分端點回傳 raw `Error.message`，部分用結構化 error code   | portal-api, orchestrator, backoffice-api 全部 |
| `clearCodexOAuthTokens().catch(() => {})` 吞掉錯誤 | portal-api/routes/members.ts                |
| Webhook handler catch 後仍回傳 `{ ok: true }`      | portal-api/routes/webhooks.ts               |
| Analytics Promise.all 未個別檢查 Supabase error     | backoffice-api/routes/analytics.ts          |


**建議**：

- 建立統一 `AppError` 類別，包含 `code`、`status`、`message`
- 所有對外回應使用結構化 `{ error: string, code?: string }` 格式
- 關鍵操作的錯誤不可靜默吞掉，至少需要 logging + monitoring

### S4 — 啟動時 Env 驗證不完整

**嚴重程度：中**


| 模組             | 遺漏的 Env                                                                          |
| -------------- | -------------------------------------------------------------------------------- |
| backoffice-api | `ORCHESTRATOR_INTERNAL_URL`                                                      |
| portal-api     | `INTERNAL_SERVICE_TOKEN`                                                         |
| gatekeeper     | `ORCHESTRATOR_INTERNAL_TOKEN`、`PORTAL_API_INTERNAL_URL`、`INTERNAL_SERVICE_TOKEN` |


**建議**：所有必要的 env 變數都應在 `validateEnv()` 中檢查，在啟動時 fail-fast 而非執行時才 503/500。

### S5 — Service-Role Supabase 全域使用，無 RLS 防線

**嚴重程度：中**

所有後端服務使用 `SUPABASE_SERVICE_ROLE_KEY` 繞過 RLS。這是 backend-only 服務的合理選擇，但意味著：

- 任何遺漏 `user.id` 過濾的查詢都是越權存取
- 沒有第二道防線

**建議**：

- 對關鍵表啟用 RLS policies，即使 service role 繞過，也作為文件化的安全契約
- 在 API 層加入 middleware 自動注入 memberId filter（如 Supabase 的 `set_claim` 模式）

### S6 — 前端缺乏全域錯誤處理與狀態管理

**嚴重程度：中**


| 問題                            | 影響                                 |
| ----------------------------- | ---------------------------------- |
| 無 React Query / SWR / Zustand | 每個頁面重複 loading / error / data 狀態邏輯 |
| 錯誤僅 `console.error`           | 用戶看到空白表格或永久 loading（註：portal-web Dashboard 已逐 API 降級，single 失敗不再整頁空白，see `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx:71`；全域 Error Boundary / Toast / React Query 缺口仍適用於其餘頁面） |
| 無 Error Boundary              | 未捕獲的例外可能白屏                         |
| 無 Toast / Notification 系統     | 操作回饋不足                             |


**建議**：

- 引入 React Query（TanStack Query）統一資料取得 + 快取 + 重試
- 加入全域 Error Boundary + Toast notification
- 建立統一的 API hook 模式

### S7 — Rate Limit 實作不一致

**嚴重程度：低中**


| 模組             | 實作方式                                                 |
| -------------- | ---------------------------------------------------- |
| gatekeeper     | Redis Lua 固定窗口                                       |
| portal-api     | Redis INCR + EXPIRE（fail-open）                       |
| backoffice-api | Redis INCR + EXPIRE（fail-open，但文件稱 "sliding window"） |


**建議**：

- 統一 rate limit 實作至 shared 或共用 middleware
- 明確文件標記實際使用的演算法（fixed window vs sliding window）

### S8 — 型別斷言過度使用

**嚴重程度：低中**

多處使用 `as unknown as XxxRow` 繞過 TypeScript 型別系統，特別是 Supabase 查詢結果。

**建議**：

- 使用 Supabase CLI 自動產生 Database types（`supabase gen types typescript`）
- 封裝 typed query helpers，減少 `as unknown as` 的需要

### S9 — `eslint-disable` 和 Hook 依賴問題

**嚴重程度：低**

`backoffice-web` 多處 `eslint-disable-line react-hooks/exhaustive-deps`，隱藏了 useEffect 依賴不正確的問題。

**建議**：

- 將 fetch 邏輯包裝在 `useCallback` 中並正確列出依賴
- 或遷移至 React Query 消除手動 effect

### S10 — 未使用的代碼和依賴

**嚴重程度：低**


| 項目                         | 位置                                           |
| -------------------------- | -------------------------------------------- |
| `ws` dependency            | provisioner（從未 import）                       |
| `getSupabasePublic()`      | portal-api/env.ts（從未呼叫）                      |
| `requireMachineId`         | orchestrator/routes/instances.ts（dead code）  |
| `getWebhookInfo`           | provisioner/telegram-webhook.ts（export 但未使用） |
| `OPENCLAW_DEFAULTS` import | gatekeeper/routes/webhook.ts（import 但未引用）    |
| `bot-binding.ts`           | orchestrator/services/（似乎未被其他模組引用）           |


**建議**：定期執行 dead code 分析，移除未使用的 export 和 dependencies。

---

## 模組間依賴關係圖

```
┌──────────────┐     ┌──────────────┐
│ portal-web   │     │backoffice-web│
│ (CF Pages)   │     │ (CF Pages)   │
└──────┬───────┘     └──────┬───────┘
       │ HTTPS              │ HTTPS
       ▼                    ▼
┌──────────────┐     ┌──────────────┐
│  portal-api  │     │backoffice-api│
│  (Zeabur)    │     │  (Zeabur)    │
└──────┬───────┘     └──────┬───────┘
       │ HTTP internal      │ HTTP internal
       └────────┬───────────┘
                ▼
       ┌────────────────┐
       │  orchestrator   │──────► Zeabur Machines API
       │  (Zeabur)       │──────► Sidecar (HTTP)
       └────────────────┘──────► OpenClaw Gateway (WS RPC)

┌──────────────┐
│  gatekeeper  │──► Redis (quota/route)
│  (Zeabur)    │──► OpenClaw (6PN forward)
└──────────────┘──► Telegram Bot API

┌──────────────┐
│   sidecar    │──► LLM Providers (proxy)
│  (Bun/Hono)  │──► OpenClaw Gateway (CLI RPC)
└──────────────┘──► Redis (quota)

          ┌──────────┐
          │  shared  │◄── 所有模組依賴
          └──────────┘

          ┌──────────────┐
          │  provisioner │  (Phase 0, deprecated)
          └──────────────┘
```

---

## 總結

iClawAgent 的模組化設計整體遵循**職責分離原則**，每個服務有明確的邊界：

- **前端 / 後端 / 基礎設施** 三層清晰分離
- **Portal / Backoffice** 域隔離（不同 DB 表、不同 API、不同前端）
- **Sidecar 模式** 成功實現 LLM credential isolation
- **RollbackStack** 確保佈建的原子性

主要改進方向集中在：

1. **程式碼品質**：拆分超大檔案、統一錯誤處理、消除重複代碼
2. **健壯性**：完善 env 驗證、改進前端錯誤處理
3. **可維護性**：拆分 shared types、引入 React Query、統一 rate limit
4. **安全性**：RLS policies 文件化、Shell 執行白名單強化

