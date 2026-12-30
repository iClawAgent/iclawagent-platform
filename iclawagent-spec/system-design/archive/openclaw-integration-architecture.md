# iClawAgent × OpenClaw 整合架構總覽

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 最後更新：2026-04-04

---

## 第一章：重點摘要

iClawAgent 是一個 **多租戶 AI Agent 平台**，以 OpenClaw 作為核心 AI Agent 引擎，透過一系列自建服務將 OpenClaw 包裝成供組織成員使用的內部平台。以下是整合的關鍵設計：

| 面向 | 設計決策 |
|------|---------|
| **執行模型** | 每位會員獨佔一台 Fly Machine，內含 OpenClaw gateway + Sidecar 兩個 process |
| **映像檔** | Composite Docker Image：以 GHCR 上的 OpenClaw 官方映像檔為基底，疊加 Sidecar 層 |
| **通訊模式** | 同機 localhost (gateway ↔ sidecar) + Fly 6PN 私有網路 (orchestrator/gatekeeper → sidecar) |
| **LLM 存取** | Sidecar 作為 LLM 反向代理，注入真實 API Key，支援 Platform API Key 與 Codex OAuth 雙模式 |
| **Telegram 整合** | Gatekeeper 公共入口 → 路由解析 → 6PN 轉發至會員的 Sidecar → 本機轉發至 OpenClaw Gateway |
| **配置管理** | `openclaw.json` 透過 Sidecar Admin API → `openclaw gateway call config.patch` CLI 中繼 |
| **生命週期** | Orchestrator 透過 Fly Machines API 管理 provisioning / start / stop / destroy / upgrade |
| **前端** | Portal Web（會員端）與 Backoffice Web（管理端）部署於 Cloudflare Pages，透過 API 層間接操作 OpenClaw |
| **CI/CD** | 平台服務 CI 自動化；OpenClaw 複合映像檔採手動建構 + 操作手冊模式 |

### 核心元件關係

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Cloudflare Pages                                │
│   ┌─────────────┐                    ┌──────────────────┐              │
│   │ Portal Web  │                    │ Backoffice Web   │              │
│   └──────┬──────┘                    └────────┬─────────┘              │
└──────────┼────────────────────────────────────┼─────────────────────────┘
           │ HTTPS                              │ HTTPS
┌──────────┼────────────────────────────────────┼─────────────────────────┐
│          ▼              Fly.io 平台服務        ▼                        │
│  ┌──────────────┐  6PN  ┌──────────────┐  ┌──────────────┐             │
│  │ Portal API   │──────▶│ Orchestrator │  │Backoffice API│             │
│  └──────────────┘       └──────┬───────┘  └──────┬───────┘             │
│                                │ 6PN              │ 6PN                │
│  ┌──────────────┐              │                  │                    │
│  │  Gatekeeper  │──────────────┼──────────────────┘                    │
│  └──────┬───────┘              │                                       │
└─────────┼──────────────────────┼───────────────────────────────────────┘
          │ 6PN                  │ 6PN
┌─────────┼──────────────────────┼───────────────────────────────────────┐
│         ▼                      ▼          Fly.io iclaw-openclaw app    │
│  ┌─────────────────────────────────────┐  (per-member machine)        │
│  │  ┌─────────────┐  ┌──────────────┐  │                              │
│  │  │  Sidecar    │  │   OpenClaw   │  │                              │
│  │  │  :8080      │◄─┤   Gateway    │  │                              │
│  │  │  (Bun/Hono) │──▶   :18789    │  │                              │
│  │  └─────────────┘  │   :8787     │  │                              │
│  │                    └──────────────┘  │                              │
│  │          /data (Fly Volume)          │                              │
│  └─────────────────────────────────────┘                              │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 第二章：Composite Docker Image 建構架構

### 2.1 設計理念

iClawAgent 不直接修改 OpenClaw 原始碼，而是以 **疊加層 (overlay)** 方式將自建 Sidecar 服務注入到 OpenClaw 官方映像檔中，形成一個包含兩個 process 的複合容器映像檔。

### 2.2 架構圖

```
  ┌───────────────────────────────────────────────────┐
  │          Composite Image Build Pipeline            │
  │                                                   │
  │  ghcr.io/openclaw/openclaw:2026.3.24              │
  │  ┌─────────────────────────────────────────────┐  │
  │  │  OpenClaw Base Image                        │  │
  │  │  - node, openclaw.mjs                       │  │
  │  │  - gateway / webhook / CLI                  │  │
  │  │  WORKDIR /app                               │  │
  │  └─────────────────────────────────────────────┘  │
  │         ▼  FROM ${OPENCLAW_BASE_IMAGE}            │
  │  ┌─────────────────────────────────────────────┐  │
  │  │  iClawAgent Sidecar Layer                   │  │
  │  │  + apt: headless browser libs               │  │
  │  │  + Bun runtime                              │  │
  │  │  + pnpm (corepack)                          │  │
  │  │  + /opt/iclaw-sidecar/packages/shared       │  │
  │  │  + /opt/iclaw-sidecar/packages/iclaw-openclaw-proxy      │  │
  │  │  WORKDIR /app (回到 OpenClaw app 目錄)       │  │
  │  └─────────────────────────────────────────────┘  │
  └───────────────────────────────────────────────────┘
              ▼
  registry.fly.io/iclaw-openclaw:oc.0324.sidecar.0329
```

### 2.3 Dockerfile 技術細節

**檔案位置：** `iclawagent-app/Dockerfile.openclaw-sidecar`

```dockerfile
ARG OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:2026.3.24
FROM ${OPENCLAW_BASE_IMAGE}
```

關鍵建構步驟：

1. **切換至 root** — 安裝系統套件需要權限
2. **安裝 headless browser 依賴** — 支援 OpenClaw 的 web_fetch 等工具
3. **安裝 Bun runtime** — Sidecar 使用 Bun 作為 HTTP 伺服器
4. **安裝 pnpm** — Monorepo 依賴管理
5. **複製並建構 `@iclawagent/shared`** — Sidecar 的共享套件
6. **WORKDIR 回到 `/app`** — 確保 OpenClaw 的工作目錄不變

### 2.4 映像標籤慣例

格式：`oc.<MMDD>.sidecar.<MMDD>`

- `oc.0324` — 基底 OpenClaw 版本日期
- `sidecar.0329` — Sidecar 層建構日期

### 2.5 建構與推送

使用 `fly deploy` 搭配 `fly.openclaw-sidecar.toml`（僅 app 名稱 + Dockerfile 路徑，無 services），推送至 `registry.fly.io/iclaw-openclaw`。目前為手動操作流程，未納入 CI/CD 自動化。

---

## 第三章：Multi-Process Machine 架構（Sidecar 模式）

### 3.1 設計理念

每位會員的 OpenClaw 實例是一台 Fly Machine，透過 Fly 的 **multi-process** 功能在同一容器內同時執行兩個 process：

| Process | 執行方式 | 監聽埠 | 用途 |
|---------|---------|--------|------|
| `openclaw` | `sh -lc "... node openclaw.mjs gateway ..."` | 18789 (gateway), 8787 (webhook) | AI Agent 引擎 |
| `sidecar` | `bun run /opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts` | 8080 | 控制面板 + LLM 代理 + 網路橋接 |

### 3.2 架構圖

```
┌───────────────────────────────────────────────────────────┐
│                    Fly Machine (per member)                │
│                                                           │
│  ┌─────────────────────┐    ┌──────────────────────────┐  │
│  │ Process: openclaw   │    │ Process: sidecar         │  │
│  │                     │    │                          │  │
│  │ Gateway :18789      │◄───│ LLM Proxy   /v1/*       │  │
│  │  - WebSocket RPC    │    │ Admin API   /admin/*     │  │
│  │  - hooks/agent API  │◄───│ Hooks Relay /hooks/*     │  │
│  │  - config.patch     │    │ Webhook     catch-all    │──┤
│  │  - health check     │    │ Health      /health      │  │
│  │                     │    │                          │  │
│  │ Webhook :8787       │◄───│ IPv6→IPv4 bridge         │  │
│  │  - Telegram webhook │    │  (catch-all relay)       │  │
│  │                     │    │                          │  │
│  └────────┬────────────┘    └──────────┬───────────────┘  │
│           │                            │                  │
│           └────────────┬───────────────┘                  │
│                        ▼                                  │
│              /data (Fly Volume)                           │
│              ├── openclaw.json                            │
│              ├── credentials/                             │
│              ├── workspace/                               │
│              └── skills/                                  │
└───────────────────────────────────────────────────────────┘
```

### 3.3 Gateway Bootstrap 命令

OpenClaw gateway 的啟動流程以 shell script 封裝，處理多項初始化任務：

1. 確保 `openclaw.json` 存在且可寫
2. 建立 credentials 目錄
3. 清除 `~/.openclaw` 避免狀態衝突
4. 設定 `controlUi.dangerouslyAllowHostHeaderOriginFallback`
5. 以無限迴圈啟動 gateway（clean exit 時自動重啟）

### 3.4 Sidecar 五大職責

| 職責 | 路由 | 說明 |
|------|------|------|
| **LLM 反向代理** | `POST /v1/chat/completions`, `ALL /v1/*` | 注入 API Key，支援配額管控 |
| **Admin API** | `/admin/*` | 受 `X-Admin-Token` 保護，供 Orchestrator 使用 |
| **Hooks 中繼** | `POST /hooks/telegram` | 轉換 Telegram Update → OpenClaw hooks/agent |
| **IPv6→IPv4 橋接** | `ALL *` (catch-all) | Fly 6PN (IPv6) → Gateway webhook (IPv4-only) |
| **健康檢查** | `GET /health` | Redis 連線狀態，供 Fly.io 及 Orchestrator 使用 |

### 3.5 關鍵環境變數

| 環境變數 | Process | 說明 |
|----------|---------|------|
| `OPENCLAW_STATE_DIR` | openclaw | 狀態目錄 (`/data`) |
| `OPENCLAW_GATEWAY_TOKEN` | openclaw + sidecar | Gateway 認證 Token |
| `OPENCLAW_LLM_BASE_URL` | openclaw | 指向 Sidecar 的 LLM 代理 (`http://localhost:8080/v1`) |
| `SIDECAR_ADMIN_TOKEN` | sidecar | Admin API 認證 Token |
| `OPENCLAW_HOOKS_TOKEN` | sidecar | Telegram Hooks 認證 Token |
| `LLM_AUTH_MODE` | sidecar | `platform` / `api_key` / `codex_oauth` |
| `LLM_PROVIDER` | sidecar | `openai` / `anthropic` / `google` |
| `LLM_BASE_URL` | sidecar | 上游 LLM API 端點 |
| `MEMBER_ID` | sidecar | 會員 ID |
| `UPSTASH_REDIS_REST_URL` | sidecar | Redis 連線 (配額管理) |

---

## 第四章：Instance Provisioning 流程

### 4.1 流程圖

```
 Portal Web                Portal API            Orchestrator              Fly.io
    │                          │                      │                      │
    │  POST /setup/provision   │                      │                      │
    │─────────────────────────▶│                      │                      │
    │                          │  POST /instances     │                      │
    │                          │─────────────────────▶│                      │
    │                          │                      │                      │
    │                          │                      │── Step 1: Deep Link Token (Supabase)
    │                          │                      │                      │
    │                          │                      │── Step 2: Create Volume
    │                          │                      │────────────────────▶│
    │                          │                      │◄────────────────────│
    │                          │                      │                      │
    │                          │                      │── Step 3: Create Multi-Process Machine
    │                          │                      │────────────────────▶│
    │                          │                      │  (image, env, processes, volume mount)
    │                          │                      │◄────────────────────│
    │                          │                      │                      │
    │                          │                      │── Step 4: Save Instance (Supabase)
    │                          │                      │── Step 5: Initialize Redis Quota
    │                          │                      │                      │
    │                          │  { status: "provisioning" }                 │
    │  { instanceId }          │◄─────────────────────│                      │
    │◄─────────────────────────│                      │                      │
    │                          │                      │                      │
    │                          │         ┌──── Background (async) ────┐      │
    │                          │         │                            │      │
    │                          │         │ Wait machine started       │      │
    │                          │         │ config.patch (via sidecar) │      │
    │                          │         │ openclaw onboard           │      │
    │                          │         │ quota-sync (sidecar)       │      │
    │                          │         │ Codex OAuth sync (if any)  │      │
    │                          │         │ Mark "running"             │      │
    │                          │         └────────────────────────────┘      │
```

### 4.2 同步階段

1. **幂等檢查** — 確認該會員尚無 active instance（destroyed 可重用）
2. **Deep Link Token** — 建立 Telegram binding 用的一次性 token
3. **建立 Fly Volume** — 加密 volume，掛載於 `/data`
4. **讀取會員 LLM 設定** — 從 `member_configs` 取得 auth mode / provider / model
5. **建立 Fly Machine** — Multi-process 配置，含 gateway 和 sidecar
6. **儲存 Instance 記錄** — 寫入 Supabase，狀態設為 `provisioning`
7. **初始化 Redis Quota** — 依照等級（由管理員指定）設定每日使用限額

### 4.3 非同步階段 (Background)

背景任務在 Machine 啟動後接續執行：

1. **等待 Machine 就緒** — `waitForState("started", 180s)`
2. **config.patch** — 透過 Sidecar Admin API 寫入 Telegram、hooks、gateway、models 等完整初始配置
3. **onboard** — 執行 `openclaw onboard --non-interactive` CLI
4. **quota-sync** — 同步配額至 Sidecar Redis
5. **Codex OAuth 同步** — 若為 `codex_oauth` 模式，從 Redis 取得暫存 tokens 並啟用
6. **標記 running** — 更新 instance 狀態及 onboarding 進度

### 4.4 config.patch 初始配置內容

Orchestrator 在 provisioning 時透過 sidecar 下發的 OpenClaw 配置涵蓋：

- **channels.telegram** — bot token、webhook URL/port/secret、dmPolicy、allowFrom
- **hooks** — token + enabled + allowRequestSessionKey
- **gateway** — mode: local、auth token
- **tools** — allow web_fetch
- **agents.defaults.model** — 預設模型（依 LLM auth mode 決定）
- **models.providers** — openai/anthropic/google 均指向 sidecar proxy

---

## 第五章：LLM 反向代理與配額管控

### 5.1 架構圖

```
                                       ┌──────────────────────┐
                                       │  Upstream LLM API    │
                                       │  (OpenAI/Anthropic/  │
                                       │   Google)            │
                                       └──────────┬───────────┘
                                                  ▲
                                        inject    │ real API key
                                                  │
┌──────────────┐   /v1/chat/completions   ┌───────┴──────────┐
│   OpenClaw   │─────────────────────────▶│    Sidecar       │
│   Gateway    │   OPENCLAW_LLM_BASE_URL  │  LLM Proxy      │
│              │   = localhost:8080/v1     │                  │
│              │                          │  1. Quota check  │
│              │◄─────────────────────────│  2. Strip auth   │
│              │      streamed response   │  3. Inject key   │
└──────────────┘                          │  4. Forward      │
                                          └──────────────────┘
```

### 5.2 雙模式認證

| 模式 | 變數 `LLM_AUTH_MODE` | 運作方式 |
|------|---------------------|---------|
| **Platform (API Key)** | `platform` 或 `api_key` | Sidecar 持有真實 API Key，OpenClaw 使用 `proxy-managed` 作為佔位 token，Sidecar 攔截並替換 |
| **Codex OAuth** | `codex_oauth` | OpenClaw 使用原生 `auth-profiles.json`，直接以 OAuth token 向 OpenAI 認證，Sidecar 的代理僅作 pass-through |

### 5.3 配額管控

- **儲存：** Upstash Redis（REST API）
- **粒度：** 每位會員每日限額
- **檢查點：** `POST /v1/chat/completions` — 僅 chat completions 受配額管控
- **實作：** Redis Lua 原子性 check-and-increment
- **閥值：**
  - `free_trial` 等級：每日 8 次
  - `plus` / `pro` 等級：無限制 (`dailyLimit: -1`)

### 5.4 Codex OAuth 啟用流程

```
  User (Telegram)        Gatekeeper         Orchestrator        Sidecar
       │                     │                   │                 │
       │ /connect_openai     │                   │                 │
       │────────────────────▶│                   │                 │
       │                     │ device_code flow  │                 │
       │◄────────────────────│ (user_code URL)   │                 │
       │                     │                   │                 │
       │  User authorizes    │                   │                 │
       │  on OpenAI website  │                   │                 │
       │                     │                   │                 │
       │                     │ poll → tokens     │                 │
       │                     │──────────────────▶│ store pending   │
       │                     │                   │─────────────────│
       │                     │                   │                 │ activate-codex-oauth
       │                     │                   │                 │ → storeTokens
       │                     │                   │                 │ → writeAuthProfiles
       │                     │                   │                 │ → config.patch (model)
       │ ✅ Connected!       │                   │                 │
       │◄────────────────────│                   │                 │
```

---

## 第六章：Telegram Webhook 路由架構

### 6.1 完整訊息流程

```
  Telegram Cloud
       │
       │  POST /wh/{botId}
       ▼
  ┌──────────────┐
  │  Gatekeeper  │  (Fly App: iclaw-gatekeeper)
  │              │
  │  1. 驗證 webhook secret
  │  2. 解析 Telegram Update
  │  3. Deep Link 攔截 (/start {token})
  │  4. Route 解析 (Redis → Supabase fallback)
  │  5. Per-member rate limit
  │  6. Quota check + increment
  │  7. 攔截 /connect_openai
  │  8. Forward to member instance
  └──────┬───────┘
         │
         │ HTTP POST via 6PN
         │ http://<machineId>.vm.iclaw-openclaw.internal:8080/telegram-webhook
         │ Header: X-Telegram-Bot-Api-Secret-Token
         ▼
  ┌────────────────────────────────────────────────┐
  │  Sidecar (member machine :8080)                │
  │                                                │
  │  catch-all → relay to 127.0.0.1:8787           │
  │  (IPv6→IPv4 bridge)                            │
  │                                                │
  │  或 /hooks/telegram 路由 → 轉換為              │
  │  hooks/agent payload → 127.0.0.1:18789         │
  └────────────────────┬───────────────────────────┘
                       │
                       ▼
  ┌────────────────────────────────────────────────┐
  │  OpenClaw Gateway                              │
  │                                                │
  │  :8787  Telegram webhook listener              │
  │  :18789 hooks/agent API                        │
  │                                                │
  │  → 處理訊息 → 呼叫 LLM → 產生回應              │
  │  → deliver=true: 直接透過 Bot API 回覆          │
  └────────────────────────────────────────────────┘
```

### 6.2 路由解析機制

Gatekeeper 使用 Redis hash 儲存每位 Telegram 使用者的路由資訊：

- **Key 格式：** `route:platform:{telegramUserId}` 或 `route:byob:{botId}:{telegramUserId}`
- **Hash 欄位：** `memberId`, `plan`, `openclawEndpoint`, `openclawWebhookSecret`
- **Fallback：** Redis miss 時查詢 Supabase，查到後回寫 Redis

### 6.3 IPv6/IPv4 橋接問題

Fly 6PN 使用 IPv6 通訊，但 OpenClaw gateway 的 webhook listener 僅綁定 IPv4 (`0.0.0.0:8787`)。Sidecar 以 Bun（支援 dual-stack）作為中介，將所有未匹配路由的請求代理至 `127.0.0.1:8787`。

### 6.4 Cold Start 處理

當 Fly Machine 處於休眠時，Gatekeeper 會：

1. 先發送「正在喚醒」提示給使用者
2. 嘗試透過公開 health URL 喚醒 machine
3. 以漸進式延遲重試 (3s → 5s → 10s)

---

## 第七章：Workspace 與 openclaw.json 管理

### 7.1 架構圖

```
  Portal Web                                          Sidecar
  ┌──────────────┐                                  ┌──────────────────────┐
  │ Workspace UI │                                  │ Workspace Files      │
  │              │ api.workspace.configRead()        │ Service              │
  │  openclaw.   │─────────────────────────────────▶│                      │
  │  json editor │ api.workspace.configWrite()       │ readOpenclawConfig() │
  │              │─────────────────────────────────▶│ writeOpenclawConfig()│
  │              │                                  │                      │
  │  *.md files  │ api.workspace.fileRead/Write()   │ listWorkspaceFiles() │
  │  editor      │─────────────────────────────────▶│ readWorkspaceFile()  │
  │              │                                  │ writeWorkspaceFile() │
  │              │                                  │                      │
  │  Restart     │ api.workspace.reload()            │ restartGateway()     │
  │  OpenClaw    │─────────────────────────────────▶│ → SIGUSR1 to gateway │
  │              │                                  │                      │
  │  Status      │ api.workspace.gatewayStatus()     │ getGatewayStatus()   │
  │  indicator   │─────────────────────────────────▶│ → pgrep gateway      │
  └──────────────┘                                  └──────────────────────┘
                                                              │
                                                              ▼
                                                     /data (Fly Volume)
                                                     ├── openclaw.json
                                                     ├── workspace/
                                                     │   ├── AGENTS.md
                                                     │   ├── SOUL.md
                                                     │   └── ...
                                                     └── skills/
                                                         └── {slug}/SKILL.md
```

### 7.2 API 呼叫鏈

```
Portal Web → Portal API → Orchestrator → Sidecar (6PN) → 檔案系統/CLI
```

每一層負責的工作：

| 層 | 職責 |
|----|------|
| **Portal Web** | UI 編輯器，dirty state 管理，gateway status 輪詢 |
| **Portal API** | JWT 認證，instance 解析，轉發至 Orchestrator |
| **Orchestrator** | Instance 查詢，建構 Sidecar URL，轉發 Admin API 呼叫 |
| **Sidecar** | 檔案 I/O、OpenClaw CLI 呼叫、process signal |

### 7.3 config.patch 中繼

修改 `openclaw.json` 有兩個路徑：

1. **直接寫入** — `PUT /admin/config` → 直接寫檔 `/data/openclaw.json`
2. **Gateway RPC** — `POST /admin/config-patch` → Sidecar 執行 `openclaw gateway call config.patch` CLI → WebSocket RPC 至 gateway :18789

Gateway RPC 路徑的優勢是 gateway 會即時套用變更；直接寫入則需搭配 `restartGateway()` (SIGUSR1)。

### 7.4 Gateway 重啟機制

- **方法：** `SIGUSR1` signal
- **目標：** `pgrep -f "openclaw-gatewa"` (15 字元限制)
- **效果：** Gateway 在 bootstrap 迴圈中 clean exit 後自動重啟（2 秒延遲）

---

## 第八章：Skills 管理整合

### 8.1 架構圖

```
  Portal Web              Portal API      Orchestrator       Sidecar           OpenClaw
  ┌────────────┐              │                │                │                 │
  │ Skills UI  │              │                │                │                 │
  │            │  install      │                │                │                 │
  │  ClawHub   │─────────────▶│───────────────▶│───────────────▶│                 │
  │  search    │              │                │                │  openclaw        │
  │            │              │                │                │  skills install  │
  │  install/  │              │                │                │────────────────▶│
  │  uninstall │              │                │                │                 │
  │            │  status       │                │                │                 │
  │  status    │─────────────▶│───────────────▶│───────────────▶│  gateway call   │
  │  display   │              │                │                │  skills.status  │
  │            │              │                │                │────────────────▶│
  │            │  update       │                │                │                 │
  │  config    │─────────────▶│───────────────▶│───────────────▶│  gateway call   │
  │  toggle    │              │                │                │  skills.update  │
  └────────────┘              │                │                └────────┬────────┘
                                                                        │
                                                                        ▼
                                                                 /data/skills/
                                                                 └── {slug}/
                                                                     └── SKILL.md
```

### 8.2 Sidecar Skills 管理 API

| API | 方法 | 說明 |
|-----|------|------|
| `/admin/skills/install` | POST | 從 ClawHub 安裝 skill（執行 `openclaw skills install`） |
| `/admin/skills/uninstall` | DELETE | 移除 skill 目錄 |
| `/admin/skills/status` | GET | 透過 Gateway RPC 查詢 skills 狀態 |
| `/admin/skills/update` | PATCH | 更新 skill 設定（enabled、apiKey、env） |
| `/admin/skills/dep-install` | POST | 安裝 skill 依賴（含 fallback 解析器） |

### 8.3 實作方式

Skills 管理結合兩種機制：

1. **OpenClaw CLI** — `openclaw skills install {slug}`，由 Sidecar 以 subprocess 執行
2. **Gateway RPC** — `openclaw gateway call skills.status / skills.update`，透過 WebSocket 連接至 gateway :18789

---

## 第九章：Instance 生命週期管理

### 9.1 狀態機

```
                 ┌──────────────┐
                 │ provisioning │
                 └──────┬───────┘
                        │ background setup complete
                        ▼
         ┌────▶ ┌──────────┐ ◀────┐
         │      │ running  │      │
         │      └────┬─────┘      │
         │           │            │
    start│      stop │       start│
         │           ▼            │
         │      ┌──────────┐      │
         └──────│ stopped  │──────┘
                └────┬─────┘
                     │ destroy
                     ▼
                ┌──────────┐
                │destroyed │  (可重用列作下次 provision)
                └──────────┘
```

### 9.2 升級流程（Rolling Image Update）

```
  Backoffice Web / API
       │
       │ POST /instances/{id}/upgrade  { imageRef }
       ▼
  Orchestrator
       │
       │  1. 取得當前 Machine config
       │  2. 合併新 image
       │  3. 重新套用 bootstrap CMD（確保一致性）
       │  4. fly machine update
       │  5. waitForState("started", 90s)
       │  6. 更新 DB image_version + status
       │
       ▼
  Fly Machine 重啟，使用新映像檔
```

### 9.3 Legacy Sidecar 修補

`lifecycle.ts` 中的 `patchLegacySidecarCommand()` 會在 `start` 時檢查並修正：

- 將 OpenClaw process 的 cmd 更新為最新版 bootstrap 命令
- 確保 Sidecar process 使用正確的 Bun 執行路徑
- 補齊缺失的環境變數（`MEMBER_ID`、Redis 連線等）

---

## 第十章：網路架構與安全模型

### 10.1 網路拓撲

```
┌──────────────────────────────────────────────────────────────┐
│                        Internet                              │
│                                                              │
│  Telegram Cloud ──▶ https://gatekeeper.example.com/wh/...  │
│  Browser       ──▶ Cloudflare Pages (portal/backoffice)      │
│                    ──▶ https://api.iclawagent.com (portal)   │
│                    ──▶ https://bo-api.iclawagent.com (admin) │
└──────────────────────────────────────────────────────────────┘
                              │
┌─────────────────────────────┼────────────────────────────────┐
│                   Fly.io 6PN (Private IPv6 Network)          │
│                             │                                │
│  iclaw-gatekeeper ──────────┼──────▶ iclaw-openclaw          │
│  iclaw-portal-api ──▶ iclaw-orchestrator ──▶ iclaw-openclaw  │
│  iclaw-backoffice-api ──▶ iclaw-orchestrator                 │
│                                                              │
│  DNS: {machineId}.vm.iclaw-openclaw.internal                 │
└──────────────────────────────────────────────────────────────┘
```

### 10.2 認證與授權

| 連線 | 認證方式 | 機密管理 |
|------|---------|---------|
| Portal Web → Portal API | Supabase JWT (Bearer) | Supabase Auth |
| Backoffice Web → Backoffice API | Supabase JWT (Bearer) | Supabase Auth |
| Telegram → Gatekeeper | Webhook Secret Header | Redis + Supabase |
| Gatekeeper → Sidecar | `X-Telegram-Bot-Api-Secret-Token` | Per-instance `hooks_token` |
| Orchestrator → Sidecar | `X-Admin-Token` | Per-instance `sidecar_admin_token` |
| Sidecar → Gateway | `Authorization: Bearer` | `OPENCLAW_GATEWAY_TOKEN` |
| Sidecar → LLM upstream | `Authorization: Bearer` / `x-api-key` | 平台統一 key 或會員自帶 |

### 10.3 Port 分配表

| 服務 | Port | 說明 |
|------|------|------|
| Portal API | 8080 | 會員 API |
| Orchestrator | 8081 | 核心調度 |
| Gatekeeper | 8082 | Telegram 入口 |
| Backoffice API | 8083 | 管理 API |
| Sidecar | 8080 | 同機控制面板 + LLM 代理 |
| OpenClaw Gateway | 18789 | AI Agent 引擎主 port |
| OpenClaw Webhook | 8787 | Telegram webhook listener |

---

## 第十一章：CI/CD 與部署策略

### 11.1 部署架構

```
┌─────────────────────────────────────────────────────────────┐
│                     GitHub Actions CI                        │
│                                                             │
│  Trigger: workflow_dispatch (push on main disabled)          │
│                                                             │
│  ┌──────────┐  ┌────────────┐  ┌───────────────────────┐   │
│  │ lint +   │─▶│ unit test  │─▶│ docker-build (matrix) │   │
│  │typecheck │  └────────────┘  │                       │   │
│  └──────────┘                  │ • gatekeeper          │   │
│                                │ • orchestrator        │   │
│                                │ • portal-api          │   │
│                                │ • backoffice-api      │   │
│                                │ • sidecar (standalone) │   │
│                                └───────────┬───────────┘   │
│                                            │               │
│                              ┌─────────────┼─────────────┐ │
│                              ▼             ▼             │ │
│                        ┌──────────┐  ┌──────────────┐    │ │
│                        │ Fly.io   │  │ Cloudflare   │    │ │
│                        │ deploy   │  │ Pages deploy │    │ │
│                        │ (4 svcs) │  │ (2 webs)     │    │ │
│                        └──────────┘  └──────────────┘    │ │
│                                                          │ │
│  ⚠ OpenClaw 複合映像檔 不在 CI 範圍內                      │ │
└──────────────────────────────────────────────────────────┘ │
                                                             │
┌─────────────────────────────────────────────────────────────┘
│
│  OpenClaw 複合映像檔：手動操作
│
│  flyctl deploy \
│    --config fly.openclaw-sidecar.toml \
│    --remote-only \
│    --build-arg OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:... \
│    --image-label oc.MMDD.sidecar.MMDD
│
│  → registry.fly.io/iclaw-openclaw:{tag}
│
│  fly secrets set OPENCLAW_IMAGE_REF=registry.fly.io/iclaw-openclaw:{tag} \
│    --app iclaw-orchestrator
│
│  → Backoffice batch-upgrade existing instances
└──────────────────────────────────────────────────────────────
```

### 11.2 平台服務 vs OpenClaw 映像檔

| 項目 | 平台服務 | OpenClaw 複合映像檔 |
|------|---------|-------------------|
| **CI 自動化** | ✅ docker-build matrix + deploy | ❌ 手動 |
| **部署目標** | Fly.io (4 services) + Cloudflare (2 webs) | Fly Registry (`registry.fly.io/iclaw-openclaw`) |
| **觸發方式** | `workflow_dispatch` | Fly CLI + Cursor Skills / runbook |
| **升級方式** | `fly deploy` | `OPENCLAW_IMAGE_REF` secret + batch upgrade API |

### 11.3 映像檔升級操作流程

1. 建構並推送新的複合映像檔至 Fly Registry
2. 更新 Orchestrator 的 `OPENCLAW_IMAGE_REF` secret（新 provision 使用新版）
3. 透過 Backoffice UI 或 API 批次升級現有 instances
4. 驗證升級後的 instances 狀態正常

---

## 附錄 A：Sidecar Admin API 完整清單

| 端點 | 方法 | 功能 |
|------|------|------|
| `/admin/rotate-key` | POST | 替換 LLM API Key |
| `/admin/quota-sync` | POST | 同步配額設定 |
| `/admin/quota-status` | GET | 查詢配額狀態 |
| `/admin/set-auth-mode` | POST | 切換 LLM 認證模式 |
| `/admin/set-provider` | POST | 切換 LLM provider |
| `/admin/codex-oauth-tokens` | POST/DELETE | 儲存/清除 Codex OAuth tokens |
| `/admin/codex-oauth-status` | GET | 查詢 Codex OAuth 狀態 |
| `/admin/activate-codex-oauth` | POST | 啟用 Codex OAuth 完整流程 |
| `/admin/deactivate-codex-oauth` | POST | 停用 Codex OAuth |
| `/admin/config-patch` | POST | 透過 Gateway RPC 修改 OpenClaw 設定 |
| `/admin/config` | GET/PUT | 直接讀寫 `openclaw.json` |
| `/admin/skills/install` | POST | 安裝 ClawHub skill |
| `/admin/skills/uninstall` | DELETE | 移除 skill |
| `/admin/skills/status` | GET | 查詢 skills 狀態 |
| `/admin/skills/update` | PATCH | 更新 skill 設定 |
| `/admin/skills/dep-install` | POST | 安裝 skill 依賴 |
| `/admin/workspace/files` | GET | 列出 workspace 檔案 |
| `/admin/workspace/files/:filename` | GET/PUT | 讀寫 workspace 檔案 |
| `/admin/workspace/skills/:slug` | GET/PUT | 讀寫 skill SKILL.md |
| `/admin/gateway/restart` | POST | SIGUSR1 重啟 gateway |
| `/admin/gateway/status` | GET | 查詢 gateway process 狀態 |

## 附錄 B：關鍵原始碼位置索引

| 元件 | 路徑 |
|------|------|
| Shared Config | `iclawagent-app/packages/shared/src/config.ts` |
| Orchestrator Provision | `iclawagent-app/packages/orchestrator/src/services/provision.ts` |
| Orchestrator Lifecycle | `iclawagent-app/packages/orchestrator/src/services/lifecycle.ts` |
| Orchestrator Sidecar Client | `iclawagent-app/packages/orchestrator/src/clients/sidecar.ts` |
| Bootstrap CMD | `iclawagent-app/packages/orchestrator/src/lib/bootstrap-cmd.ts` |
| Sidecar Entry | `iclawagent-app/packages/iclaw-openclaw-proxy/src/index.ts` |
| Sidecar Admin Routes | `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts` |
| Sidecar LLM Proxy | `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts` |
| Sidecar Hooks Relay | `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/hooks.ts` |
| Sidecar Workspace Files | `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/workspace-files.ts` |
| Sidecar Gateway RPC | `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` |
| Sidecar Codex OAuth | `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts` |
| Gatekeeper Entry | `iclawagent-app/packages/gatekeeper/src/index.ts` |
| Gatekeeper Webhook | `iclawagent-app/packages/gatekeeper/src/routes/webhook.ts` |
| Composite Dockerfile | `iclawagent-app/Dockerfile.openclaw-sidecar` |
| Fly Config (OpenClaw) | `iclawagent-app/fly.openclaw-sidecar.toml` |
| Portal Web Workspace | `iclawagent-app/apps/portal-web/src/app/(dashboard)/workspace/page.tsx` |
| Portal Web API Client | `iclawagent-app/apps/portal-web/src/lib/api.ts` |
| Backoffice Instances | `iclawagent-app/apps/backoffice-web/src/app/(admin)/instances/page.tsx` |
| CI/CD Workflow | `.github/workflows/ci.yml` |
