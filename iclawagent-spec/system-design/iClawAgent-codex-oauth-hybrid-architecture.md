# iClawAgent Codex OAuth 混合架構詳細設計

> Review timestamp: 2026-06-23
> Review result: Major drift. OpenClaw 2026.6.x retired the openai-codex/* provider namespace: Codex OAuth now uses the canonical openai provider — model openai/gpt-5.4 + per-model agentRuntime.id:"codex" binding (buildCodexOAuthAgentsDefaults), OAuth credential under the openai:default profile (legacy openai-codex:* cleaned on deactivate). Control-plane mechanics (Device Code/PKCE flow, Portal->Orchestrator->Sidecar /admin/(de)activate-codex-oauth, relayConfigPatch config.get->config.patch+baseHash bridge, ports 8080/18789, restoreModel default openai/gpt-4o, Redis pending tokens) still verify. Inference-path/architecture diagrams still use obsolete Fly-machine + Gatekeeper->Gateway framing; current target is Zeabur with Telegram path Gatekeeper -> Orchestrator /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook.
> Primary code references: iclawagent-app/packages/shared/src/config.ts:35; iclawagent-app/packages/shared/src/config.ts:210; iclawagent-app/packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts:16; iclawagent-app/packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts:239; iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts:317; iclawagent-app/packages/orchestrator/src/services/provision.ts:459; iclawagent-app/packages/orchestrator/src/routes/instances.ts:585; iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts:66; iclawagent-app/packages/portal-api/src/services/device-code.ts:108


> 文件日期：2026-03-23
> 狀態：Production
> 關聯文件：
> - [LLM 整合總覽（舊版 Sidecar-only 架構）](./iClawAgent-llm-integration-overview.md)
> - [E2E 流程規範](./archive/iClawAgent-e2e-flow-specification.md)
> - [網路契約](./network-contract.md)
> - [金鑰與機密管理設計](./security-key-management.md)

---

## 目錄

- [1. 文件目的](#1-文件目的)
- [2. 架構演進背景](#2-架構演進背景)
- [3. 高層架構圖：混合 LLM 認證](#3-高層架構圖混合-llm-認證)
- [4. 兩種模式的運行時比較](#4-兩種模式的運行時比較)
- [5. Codex OAuth 啟動流程（詳細）](#5-codex-oauth-啟動流程詳細)
  - [5.1 Device Code 授權（Portal Web 通道）](#51-device-code-授權portal-web-通道)
  - [5.2 Token 啟動鏈路（Portal → Sidecar → OpenClaw）](#52-token-啟動鏈路portal--sidecar--openclaw)
  - [5.3 Provision 期間的啟動](#53-provision-期間的啟動)
- [6. Codex OAuth 運行時推論流程](#6-codex-oauth-運行時推論流程)
- [7. Codex OAuth 停用流程](#7-codex-oauth-停用流程)
- [8. API Key 模式運行時推論流程](#8-api-key-模式運行時推論流程)
- [9. Token 續期機制](#9-token-續期機制)
- [10. 配置文件參考](#10-配置文件參考)
- [11. 關鍵實作檔案索引](#11-關鍵實作檔案索引)

---

## 1. 文件目的

本文件描述 iClawAgent 系統中 **Codex OAuth（ChatGPT 訂閱 OAuth）** 與 **API Key（BYOK）** 兩種 LLM 認證模式的混合架構。重點在：

1. 為何從純 Sidecar Proxy 架構演進為混合架構
2. 兩種模式在運行時的完整數據路徑差異
3. 啟動、停用、Token 續期的端到端流程
4. OpenClaw Gateway 配置文件如何隨模式切換動態變更

---

## 2. 架構演進背景

### 舊架構（Sidecar Proxy-only）

所有 LLM 請求（包括 Codex OAuth）都經過 Sidecar 代理。Sidecar 注入真實 API Key 或 OAuth `access_token`，OpenClaw Gateway 只看到 `apiKey: "proxy-managed"`。

**問題**：Codex OAuth 的 `access_token` 過期後，Sidecar 的 refresh 邏輯無法覆蓋 OpenClaw 內建的重試/降級機制，導致：
- **401**：Token 過期時 Sidecar 來不及 refresh，OpenClaw 收到 upstream 401
- **429**：OpenClaw 無法感知 ChatGPT 訂閱的 quota / rate-limit 語義
- **403**：OpenClaw 的原生 Codex runtime 有專用 app-server harness（指向 ChatGPT backend），透過 proxy 繞過了這些邏輯

> ⚠️ OpenClaw 2026.6.x 已**移除** `openai-codex/*` provider 命名空間。Codex OAuth 不再透過獨立的內建 `openai-codex` provider，而是改用**標準 `openai` provider**：模型 ref 為 `openai/gpt-5.4`，並在該模型上掛 per-model `agentRuntime.id: "codex"` runtime binding，由 OpenClaw 原生 Codex app-server harness 接手。舊版 `openai-codex/*` ref 在 runtime 會以 `Unknown model` 失敗。

### 新架構（混合 Hybrid）

| 模式 | LLM 請求路徑 | 認證管理者 | OpenClaw Provider |
|------|-------------|-----------|-------------------|
| **Codex OAuth** | Gateway（原生 Codex harness）→ ChatGPT backend | OpenClaw 原生（auth-profiles.json） | `openai`（搭配 per-model `agentRuntime.id:"codex"` runtime binding） |
| **API Key** | Gateway → Sidecar Proxy → LLM Provider | Sidecar（注入 API Key） | `openai` / `anthropic` / `google` |

核心設計決策：Codex OAuth 使用標準 `openai` provider，並透過 `models["openai/gpt-5.4"].agentRuntime.id = "codex"` 的 per-model runtime binding 選用 OpenClaw 原生 Codex app-server harness（自動 refresh、file lock、quota 感知）。讓 OpenClaw 原生處理 Codex OAuth 是最可靠的方案。
> 程式碼參考：`buildCodexOAuthAgentsDefaults` 於 `packages/shared/src/config.ts:210`；`codexOAuthDefaultModel = "openai/gpt-5.4"` 於 `packages/shared/src/config.ts:35`；sidecar 對應的 `CODEX_OAUTH_DEFAULT_MODEL` 於 `packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts:239`。

---

## 3. 高層架構圖：混合 LLM 認證

```mermaid
flowchart TB
    subgraph userLayer ["👤 使用者"]
        Browser["Portal Web"]
        TGUser["Telegram Bot"]
    end

    subgraph platform ["iClawAgent Platform"]
        PortalAPI["Portal API"]
        Orchestrator["Orchestrator"]
        DB["Supabase DB<br/>member_configs.llm_auth_mode"]
        Redis["Upstash Redis<br/>pending codex tokens"]
    end

    subgraph flyMachine ["Per-User Zeabur Instance (Fly 命名為歷史殘留)"]
        subgraph gateway ["OpenClaw Gateway :18789"]
            AgentEngine["Agent Engine"]
            NativeAuth["Native Codex Runtime<br/>openai provider + agentRuntime.id:codex<br/>reads auth-profiles.json"]
            ProxyRoute["Proxy Route<br/>openai / anthropic / google<br/>baseUrl → localhost:8080"]
        end

        subgraph sidecar ["Sidecar :8080 (admin+proxy)"]
            AdminAPI["Admin API<br/>/admin/activate-codex-oauth<br/>/admin/deactivate-codex-oauth<br/>/admin/config-patch"]
            InfProxy["Inference Proxy<br/>/v1/chat/completions<br/>quota check + key injection"]
            GatewayRPC["Gateway RPC Bridge<br/>openclaw CLI → config.patch"]
        end

        AuthProfiles["auth-profiles.json<br/>openai:default OAuth profile"]
        ConfigFile["openclaw.json<br/>agents.defaults.model"]

        AdminAPI --> AuthProfiles
        AdminAPI --> GatewayRPC
        GatewayRPC -->|"WS RPC<br/>config.patch"| gateway
    end

    subgraph llm ["LLM Providers"]
        CodexBackend["ChatGPT Codex Backend<br/>(native Codex harness routes)"]
        OpenAI["api.openai.com"]
        Anthropic["api.anthropic.com"]
    end

    Browser -->|"Device Code Flow"| PortalAPI
    TGUser -->|"Gatekeeper → Orchestrator /instances/:id/telegram-webhook → exec → localhost:8787"| gateway
    PortalAPI --> Orchestrator
    Orchestrator -->|"Zeabur 內部網路（comment 仍寫 6PN）"| AdminAPI
    PortalAPI --> DB
    PortalAPI --> Redis

    NativeAuth -->|"OAuth token 直連（原生 Codex harness）<br/>🟢 Codex OAuth 模式"| CodexBackend
    AgentEngine --> NativeAuth
    AgentEngine --> ProxyRoute
    ProxyRoute -->|"apiKey: proxy-managed"| InfProxy
    InfProxy -->|"注入真實 API Key<br/>🔵 API Key 模式"| OpenAI
    InfProxy --> Anthropic

    gateway --> AuthProfiles
    gateway --> ConfigFile

    classDef nativeAuth fill:#d4edda,stroke:#28a745,stroke-width:2px
    classDef proxyAuth fill:#d1ecf1,stroke:#0c7ba1,stroke-width:2px
    classDef platform fill:#fff3cd,stroke:#ffc107,stroke-width:1px

    class NativeAuth,AuthProfiles,CodexBackend nativeAuth
    class InfProxy,ProxyRoute proxyAuth
    class PortalAPI,Orchestrator,DB,Redis platform
```

---

## 4. 兩種模式的運行時比較

```mermaid
flowchart LR
    subgraph codexOAuth ["🟢 Codex OAuth 模式"]
        direction LR
        TG1["Telegram<br/>User Message"] --> GW1["OpenClaw Gateway"]
        GW1 -->|"model: openai/gpt-5.4 (agentRuntime.id:codex)<br/>auth: oauth (openai:default)"| AP1["auth-profiles.json<br/>access token"]
        AP1 --> LLM1["ChatGPT Codex Backend<br/>(OpenClaw 原生 Codex harness)"]

        style GW1 fill:#d4edda,stroke:#28a745
        style LLM1 fill:#d4edda,stroke:#28a745
    end

    subgraph apiKey ["🔵 API Key 模式"]
        direction LR
        TG2["Telegram<br/>User Message"] --> GW2["OpenClaw Gateway"]
        GW2 -->|"model: openai/gpt-4o<br/>baseUrl: localhost:8080"| SC2["Sidecar Proxy<br/>quota + key injection"]
        SC2 -->|"Bearer sk-xxx"| LLM2["api.openai.com<br/>(或其他 Provider)"]

        style GW2 fill:#d1ecf1,stroke:#0c7ba1
        style SC2 fill:#d1ecf1,stroke:#0c7ba1
    end
```

| 維度 | Codex OAuth | API Key (BYOK) |
|------|-------------|-----------------|
| **OpenClaw Provider** | `openai`（搭配 per-model `agentRuntime.id:"codex"` runtime binding） | `openai` / `anthropic` / `google` |
| **Default Model** | `openai/gpt-5.4`（Codex 路由來自 `models["openai/gpt-5.4"].agentRuntime.id = "codex"`，非 provider-namespaced 模型 id） | `{provider}/{model}`（如 `openai/gpt-4o`） |
| **認證來源** | `auth-profiles.json` → `openai:default` OAuth profile | Sidecar 注入 API Key |
| **Token 續期** | OpenClaw 原生自動續期 + Sidecar 備份 | N/A（API Key 不過期） |
| **請求路徑** | Gateway → ChatGPT backend（直連） | Gateway → Sidecar:8080 → Provider API |
| **配額控制** | ChatGPT 訂閱配額（OpenClaw 原生感知） | Sidecar daily quota check |
| **openclaw.json models.providers** | `openai` 仍指向 Sidecar（未修改） | `openai` 指向 Sidecar |

---

## 5. Codex OAuth 啟動流程（詳細）

### 5.1 Device Code 授權（Portal Web 通道）

> 程式碼參考：`pollDeviceCode` 將 403/404 視為 `authorization_pending`，再做 PKCE `oauth/token` 交換（`packages/portal-api/src/services/device-code.ts:108,148`）；`OPENAI_AUTH` device 路徑定義於 `packages/shared/src/config.ts:261`。

```mermaid
sequenceDiagram
    actor User as 使用者 (瀏覽器)
    participant Portal as Portal API<br/>Device Code Service
    participant Redis as Upstash Redis
    participant OAI as auth.openai.com
    participant DB as Supabase

    User->>Portal: POST /members/me/codex-oauth/device-start

    Portal->>OAI: POST /api/accounts/deviceauth/usercode<br/>{ client_id, scope }
    OAI-->>Portal: { device_auth_id, user_code, interval }

    Portal->>Redis: SET devicecode:{memberId}<br/>{ deviceAuthId, userCode, ... }<br/>TTL 900s
    Portal-->>User: { userCode: "XXXX-YYYY", verificationUrl, interval }

    User->>OAI: 開啟 auth.openai.com/codex/device<br/>輸入驗證碼 → 登入 → 授權

    loop 前端每 interval 秒輪詢
        User->>Portal: GET /members/me/codex-oauth/device-poll

        Portal->>OAI: POST /api/accounts/deviceauth/token<br/>{ device_auth_id, user_code }

        alt 403/404 (尚未授權)
            OAI-->>Portal: pending
            Portal-->>User: { status: "pending" }
        else 200 (授權完成)
            OAI-->>Portal: { authorization_code, code_verifier }

            Portal->>OAI: POST /oauth/token<br/>grant_type=authorization_code<br/>code + code_verifier (PKCE)
            OAI-->>Portal: { access_token, refresh_token, expires_in }

            Note over Portal: 進入 Token 啟動鏈路 →
        end
    end
```

### 5.2 Token 啟動鏈路（Portal → Sidecar → OpenClaw）

Device Code 授權成功後，Token 需要穿越多層服務才能到達 OpenClaw Gateway。

> 程式碼參考：activation 的 config.patch 送出 `{agents:{defaults: buildCodexOAuthAgentsDefaults()}}`（`packages/iclaw-openclaw-proxy/src/routes/admin.ts:339-341`）；profile 寫入 `openai:default` / `provider:"openai"`（`packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts:16,173-181`）。Orchestrator instance 路由 `/instances/:id/activate-codex-oauth` 經 `callSidecarApi` 中繼至 sidecar `/admin/activate-codex-oauth`（`packages/orchestrator/src/routes/instances.ts:585`）。

```mermaid
sequenceDiagram
    participant Portal as Portal API
    participant DB as Supabase
    participant Redis as Upstash Redis
    participant Orch as Orchestrator
    participant Sidecar as Sidecar<br/>Admin API
    participant FS as 檔案系統<br/>$OPENCLAW_STATE_DIR/
    participant CLI as openclaw CLI
    participant GW as OpenClaw Gateway

    Note over Portal: Device Code 授權完成，取得 tokens

    Portal->>DB: UPDATE member_configs<br/>SET llm_auth_mode = 'codex_oauth'

    Portal->>Redis: SET pendingCodexTokens:{memberId}<br/>{ accessToken, refreshToken, expiresIn }<br/>TTL 7d

    Portal->>Orch: POST /instances/{id}/activate-codex-oauth<br/>{ accessToken, refreshToken, expiresIn }

    Orch->>Sidecar: POST /admin/activate-codex-oauth<br/>via Zeabur 內部網路（comment 仍寫 6PN）<br/>X-Admin-Token: {token}

    Note over Sidecar: 1️⃣ storeTokens() — 記憶體 + $OPENCLAW_STATE_DIR/codex-oauth.json

    Note over Sidecar: 2️⃣ setLlmAuthMode("codex_oauth")

    Sidecar->>FS: 3️⃣ writeAuthProfiles()<br/>寫入 auth-profiles.json

    Note over FS: $OPENCLAW_STATE_DIR/agents/main/agent/auth-profiles.json<br/>{ profiles: { "openai:default": {<br/>  provider: "openai",<br/>  type: "oauth",<br/>  access: "eyJ...",<br/>  refresh: "rt_xxx",<br/>  expires: 1700000000000,<br/>  accountId: "ACCOUNT_ID"<br/>}}}

    Sidecar->>CLI: 4️⃣ relayConfigPatch()<br/>openclaw gateway call config.get
    CLI->>GW: WS RPC → config.get
    GW-->>CLI: { config, hash: "abc123" }
    CLI-->>Sidecar: { hash: "abc123" }

    Sidecar->>CLI: openclaw gateway call config.patch<br/>{ raw: '{"agents":{"defaults":{"model":"openai/gpt-5.4",<br/>  "models":{"openai/gpt-5.4":{"agentRuntime":{"id":"codex"}}}}}}',<br/>  baseHash: "abc123" }
    CLI->>GW: WS RPC → config.patch
    GW-->>CLI: OK (hot reload applied)

    Note over GW: ✅ Hot reload:<br/>agents.defaults = buildCodexOAuthAgentsDefaults()<br/>model openai/gpt-5.4 + agentRuntime.id:codex<br/>讀取 auth-profiles.json → OAuth token ready

    Sidecar-->>Orch: { ok: true }
    Orch-->>Portal: { ok: true }

    Portal->>Redis: DEL pendingCodexTokens:{memberId}

    Portal->>Portal: syncModelChange(memberId)<br/>→ config.patch 確保 openai provider<br/>  仍指向 Sidecar proxy
```

### 5.3 Provision 期間的啟動

新 Instance 建立時，若 `llm_auth_mode === "codex_oauth"`，Provision 流程特殊處理：

```mermaid
sequenceDiagram
    participant Orch as Orchestrator<br/>provision.ts
    participant Fly as Zeabur API（程式碼仍含 Fly 命名殘留）
    participant Sidecar as Sidecar
    participant CLI as openclaw CLI
    participant GW as Gateway
    participant Redis as Upstash Redis

    Note over Orch: Phase 1: 建立 Instance

    Orch->>Fly: Create Instance + Volume

    Note over Orch: Phase 2: config.patch（背景）

    Orch->>Sidecar: POST /admin/config-patch<br/>{<br/>  channels: { telegram: { enabled, botToken, ... } },<br/>  hooks: { token, enabled },<br/>  gateway: { auth: { token } },<br/>  tools: { allow: [exec, process, read, write, ...] },<br/>  agents: { defaults: buildCodexOAuthAgentsDefaults() }<br/>    // = { model: "openai/gpt-5.4",<br/>    //     models: { "openai/gpt-5.4": { agentRuntime: { id: "codex" } } } }<br/>    // 非 codex_oauth 時為 { model: resolveModelRef(provider, model) },<br/>  models: { providers: {<br/>    openai: { baseUrl: "localhost:8080/v1", apiKey: "proxy-managed", models: [] },<br/>    anthropic: { ... same ... },<br/>    google: { ... same ... }<br/>  }}<br/>}

    Sidecar->>CLI: relayConfigPatch → Gateway
    CLI->>GW: WS RPC config.patch
    GW-->>Sidecar: OK

    Note over Orch: Phase 3: 同步 Pending Codex Tokens

    Orch->>Redis: GET pendingCodexTokens:{memberId}
    Redis-->>Orch: { accessToken, refreshToken, expiresIn }

    Orch->>Sidecar: POST /admin/activate-codex-oauth<br/>{ accessToken, refreshToken, expiresIn }

    Note over Sidecar: writeAuthProfiles() → auth-profiles.json<br/>relayConfigPatch() → model hot reload

    Orch->>Redis: DEL pendingCodexTokens:{memberId}
```

**要點**：
- `configPatchPayload` 中所有標準 providers（`openai`, `anthropic`, `google`）**始終指向 Sidecar proxy**，不受 OAuth 模式影響
- Codex OAuth 不需要額外 provider entry：路由來自 `models["openai/gpt-5.4"].agentRuntime.id = "codex"` 的 per-model runtime binding，仍掛在標準 `openai` provider 下
- Pending tokens 存在 Redis 中（TTL 7 天），確保 Instance 建立前就完成 OAuth 的情況下 token 不會遺失

> 程式碼參考：provision 於 `llmAuthMode === 'codex_oauth'` 時 `agentsDefaults = buildCodexOAuthAgentsDefaults()`，否則 `{ model: resolveModelRef(...) }`；providers 由 `buildOpenClawProviderConfig` 指向 `sidecarBase localhost:8080/v1`，payload 另含 tools allow-list（`packages/orchestrator/src/services/provision.ts:459-510`）。

---

## 6. Codex OAuth 運行時推論流程

```mermaid
sequenceDiagram
    participant TG as Telegram
    participant GK as Gatekeeper
    participant GW as OpenClaw Gateway
    participant AP as auth-profiles.json
    participant Codex as ChatGPT Codex Backend

    TG->>GK: 使用者訊息
    GK->>GW: Gatekeeper → Orchestrator /instances/:id/telegram-webhook<br/>→ exec → localhost:8787/telegram-webhook

    Note over GW: Agent Engine 處理訊息<br/>model = openai/gpt-5.4 (agentRuntime.id:codex)

    GW->>AP: 讀取 openai:default OAuth profile<br/>type: oauth → access token

    GW->>Codex: POST /v1/chat/completions<br/>Authorization: Bearer {access_token}<br/>(OpenClaw 原生 Codex app-server harness)

    Codex-->>GW: streaming response

    Note over GW: Sidecar 完全不參與此路徑<br/>無 quota check（ChatGPT 訂閱自帶配額）

    GW-->>GK: AI Reply (Hooks API)
    GK-->>TG: sendMessage
```

**關鍵差異**：
- Gateway 直接連接 ChatGPT Codex backend，**不經過 Sidecar**
- Token 從 `auth-profiles.json` 的 `openai:default` profile 讀取，非環境變數或 proxy injection
- Codex 路由由 `agentRuntime.id:"codex"` 選用的 OpenClaw 原生 Codex app-server harness 處理（覆寫 `openai` provider 的一般 transport），URL 不可配置
- 配額由 ChatGPT 訂閱自帶（可由 /status 查看剩餘配額），非 Sidecar 管理

---

## 7. Codex OAuth 停用流程

```mermaid
sequenceDiagram
    actor User as 使用者
    participant Portal as Portal API
    participant DB as Supabase
    participant Orch as Orchestrator
    participant Sidecar as Sidecar
    participant FS as 檔案系統
    participant CLI as openclaw CLI
    participant GW as Gateway

    User->>Portal: DELETE /members/me/codex-oauth

    Portal->>DB: UPDATE member_configs<br/>SET llm_auth_mode = 'platform'

    Portal->>Orch: POST /instances/{id}/deactivate-codex-oauth

    Orch->>Sidecar: POST /admin/deactivate-codex-oauth<br/>{ restoreModel: "openai/gpt-4o" }

    Note over Sidecar: 1️⃣ clearAuthProfiles()<br/>移除 auth-profiles.json 中的<br/>openai:default OAuth profile<br/>+ 任何 legacy openai-codex:* profiles

    Sidecar->>FS: 寫入清理後的 auth-profiles.json

    Note over Sidecar: 2️⃣ clearTokens()<br/>清除記憶體 token + 刪除 codex-oauth.json

    Sidecar->>CLI: 3️⃣ relayConfigPatch()<br/>{ agents: { defaults: { model: "openai/gpt-4o" } } }
    CLI->>GW: WS RPC → config.patch
    GW-->>CLI: OK (hot reload)

    Note over GW: ✅ model 恢復為 openai/gpt-4o<br/>auth-profiles 中無 codex OAuth profile（openai:default 已清）<br/>→ 回到 Sidecar proxy 路徑

    Sidecar-->>Orch: { ok: true }
    Orch-->>Portal: { ok: true }
    Portal-->>User: { ok: true }
```

**要點**：
- `openai` provider 的 Sidecar proxy 配置**從未被修改**（始終為 `baseUrl: "http://localhost:8080/v1"`），停用時無需還原
- 停用只需：清 auth-profiles + 切回 default model
- `restoreModel` 默認為 `"openai/gpt-4o"`，但可由 caller 指定

---

## 8. API Key 模式運行時推論流程

```mermaid
sequenceDiagram
    participant TG as Telegram
    participant GK as Gatekeeper
    participant GW as OpenClaw Gateway
    participant SC as Sidecar Proxy :8080
    participant LLM as LLM Provider API

    TG->>GK: 使用者訊息
    GK->>GW: Gatekeeper → Orchestrator /instances/:id/telegram-webhook<br/>→ exec → localhost:8787/telegram-webhook

    Note over GW: Agent Engine 處理訊息<br/>model = openai/gpt-4o

    GW->>SC: POST http://localhost:8080/v1/chat/completions<br/>Authorization: Bearer proxy-managed

    Note over SC: 1. Sidecar daily quota check<br/>2. 替換 Authorization header<br/>   Bearer proxy-managed → Bearer sk-real-key

    SC->>LLM: POST https://api.openai.com/v1/chat/completions<br/>Authorization: Bearer sk-real-key-xxx

    LLM-->>SC: streaming response
    SC-->>GW: streaming response (pass-through)
    GW-->>GK: AI Reply (Hooks API)
    GK-->>TG: sendMessage
```

---

## 9. Token 續期機制

Codex OAuth 採用雙重續期策略：

```mermaid
flowchart TB
    subgraph primary ["🟢 主要：OpenClaw 原生續期"]
        GW["Gateway 運行時"] --> AP["讀取 auth-profiles.json"]
        AP --> Check{"token 即將過期？"}
        Check -->|"是"| Refresh1["POST auth.openai.com/oauth/token<br/>grant_type=refresh_token"]
        Refresh1 --> WriteBack["更新 auth-profiles.json<br/>(file lock 保護)"]
    end

    subgraph backup ["🔵 備份：Sidecar 續期"]
        Timer["scheduleRefresh()<br/>到期前 5 分鐘觸發"] --> Refresh2["POST auth.openai.com/oauth/token<br/>grant_type=refresh_token"]
        Refresh2 --> Store["更新記憶體 token<br/>+ $OPENCLAW_STATE_DIR/codex-oauth.json"]
        Refresh2 -->|"失敗 → clearTokens()"| Clear["清除 token<br/>回退至 platform 模式"]
    end

    Note1["OpenClaw 原生續期是 primary path<br/>Sidecar 續期保留作為<br/>status reporting 和 fallback"]

    classDef primary fill:#d4edda,stroke:#28a745
    classDef backup fill:#d1ecf1,stroke:#0c7ba1

    class GW,AP,Check,Refresh1,WriteBack primary
    class Timer,Refresh2,Store,Clear backup
```

| 層級 | 觸發時機 | 作用 |
|------|---------|------|
| **OpenClaw 原生** | Token 即將過期時自動觸發 | 更新 `auth-profiles.json`，Gateway hot reload |
| **Sidecar 備份** | `expiresAt - 5 min` 定時器 | 更新 Sidecar 記憶體 token + disk 持久化 |

---

## 10. 配置文件參考

### 10.1 auth-profiles.json

路徑：`$OPENCLAW_STATE_DIR/agents/main/agent/auth-profiles.json`

```json
{
  "profiles": {
    "openai:default": {
      "provider": "openai",
      "type": "oauth",
      "access": "<JWT access_token>",
      "refresh": "<refresh_token>",
      "expires": 1700000000000,
      "accountId": "ACCOUNT_ID"
    }
  }
}
```

> profile key 為 `openai:default`、`provider: "openai"`、`type: "oauth"`（`CODEX_OAUTH_PROFILE_KEY`、`writeAuthProfiles`，`packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts:16,173-181`）。`openai-codex:*` 僅為 pre-2026.6.x 的 legacy 形式，由 `openclaw doctor` 遷移、或在 deactivate 時清除。

| 欄位 | 類型 | 說明 |
|------|------|------|
| `provider` | string | 必須為 `"openai"`（canonical openai provider；Codex 由 per-model `agentRuntime.id:"codex"` 路由，非由 provider 名稱） |
| `type` | string | `"oauth"` |
| `access` | string | OAuth access_token（JWT 格式） |
| `refresh` | string | OAuth refresh_token |
| `expires` | number | 過期時間戳（**毫秒**，非秒） |
| `accountId` | string | 從 JWT `sub` claim 提取，用於 OpenClaw 內部追蹤 |

### 10.2 openclaw.json（Codex OAuth 模式）

```json
{
  "agents": {
    "defaults": {
      "model": "openai/gpt-5.4",
      "models": {
        "openai/gpt-5.4": { "agentRuntime": { "id": "codex" } }
      }
    }
  },
  "models": {
    "providers": {
      "openai": {
        "baseUrl": "http://localhost:8080/v1",
        "apiKey": "proxy-managed",
        "models": []
      },
      "anthropic": {
        "baseUrl": "http://localhost:8080/v1",
        "apiKey": "proxy-managed",
        "models": []
      },
      "google": {
        "baseUrl": "http://localhost:8080/v1",
        "apiKey": "proxy-managed",
        "models": []
      }
    }
  }
}
```

**重點**：
- `agents.defaults` 為 `buildCodexOAuthAgentsDefaults()` 的輸出：`{ model: "openai/gpt-5.4", models: { "openai/gpt-5.4": { agentRuntime: { id: "codex" } } } }`
- 所有標準 providers（`openai`, `anthropic`, `google`）**仍指向 Sidecar proxy**（`baseUrl: http://localhost:8080/v1`, `apiKey: proxy-managed`）— 作為 API Key fallback；Codex runtime binding 僅覆寫該 Codex 模型的 transport
- Codex 路由由 per-model `agentRuntime.id:"codex"` 提供，仍掛在標準 `openai` provider 下，**不再有獨立的 `openai-codex` 內建 provider**

### 10.3 openclaw.json（API Key 模式）

唯一差異在 `agents.defaults.model`：

```json
{
  "agents": {
    "defaults": {
      "model": {
        "primary": "openai/gpt-4o"
      }
    }
  }
}
```

其餘 `models.providers` 配置完全相同。

---

## 11. 關鍵實作檔案索引

### Sidecar（packages/iclaw-openclaw-proxy/src/）

| 檔案 | 職責 |
|------|------|
| `services/codex-oauth.ts` | OAuth token 記憶體管理、`writeAuthProfiles()` 寫入 `openai:default` OAuth profile、`clearAuthProfiles()` 清理 canonical + legacy `openai-codex:*`、`CODEX_OAUTH_DEFAULT_MODEL = "openai/gpt-5.4"`（line 239）、backup 續期定時器 |
| `routes/admin.ts` | `/admin/activate-codex-oauth`（啟動組合端點）、`/admin/deactivate-codex-oauth`（停用組合端點）、`/admin/config-patch`（config.patch 中繼） |
| `services/gateway-rpc.ts` | `relayConfigPatch()` — 透過 `openclaw` CLI 呼叫 Gateway WS RPC config.patch API（IPv6→IPv4 bridge） |
| `routes/proxy.ts` | `/v1/*` — API Key 模式的 LLM 請求代理，注入真實 API Key，配額檢查 |

### Portal API（packages/portal-api/src/）

| 檔案 | 職責 |
|------|------|
| `services/device-code.ts` | `startDeviceCode()` / `pollDeviceCode()` — OpenAI Device Code 授權流程完整實作 |
| `services/config-sync.ts` | `syncCodexOAuthTokens()` → `orch.activateCodexOAuth()`、`clearCodexOAuthTokens()` → `orch.deactivateCodexOAuth()`、`syncAuthModeChange()` 切換模式時自動停用 |
| `services/orchestrator-client.ts` | `activateCodexOAuth()` / `deactivateCodexOAuth()` — 呼叫 Orchestrator HTTP API |
| `routes/members.ts` | `POST /members/me/codex-oauth/device-start`、`GET /…/device-poll`、`DELETE /members/me/codex-oauth` |

### Orchestrator（packages/orchestrator/src/）

| 檔案 | 職責 |
|------|------|
| `clients/sidecar.ts` | `activateCodexOAuth()` / `deactivateCodexOAuth()` / `configPatch()` — 透過內部網路呼叫 Sidecar Admin API（部署目標 Zeabur，`6PN` 命名為歷史殘留） |
| `routes/instances.ts` | `/instances/:id/activate-codex-oauth`、`/instances/:id/deactivate-codex-oauth` — 經 `callSidecarApi` 中繼至 sidecar `/admin/(de)activate-codex-oauth`（line 585） |
| `services/provision.ts` | `agentsDefaults` 於 `codex_oauth` 時用 `buildCodexOAuthAgentsDefaults()`（`openai/gpt-5.4` + `agentRuntime.id:"codex"`），否則 `resolveModelRef(...)`；payload 含 tools allow-list；Phase 3 同步 Redis pending tokens（line 459-510） |

### Shared（packages/shared/src/）

| 檔案 | 用途 |
|------|------|
| `config.ts` | `OPENAI_AUTH` 常數（issuer、endpoints、scope）、`OPENCLAW_DEFAULTS`（含 `codexOAuthDefaultModel = "openai/gpt-5.4"`，line 35）、`buildCodexOAuthAgentsDefaults()`（line 210，回傳 `{model, models:{[model]:{agentRuntime:{id:"codex"}}}}`） |
| `types.ts` | `DeviceCodeSession`、`DeviceCodeStartResponse`、`DeviceCodePollResponse` |

---

## 附錄：config.patch API 的 IPv6→IPv4 Bridge

OpenClaw Gateway 綁定 IPv4（`--bind lan` 為 `0.0.0.0:18789`），而 Orchestrator 透過內部私有網路連接 Instance（部署目標為 Zeabur，原始碼/註解仍寫 `6PN`/IPv6 為歷史殘留）。由於 Gateway 不監聽 IPv6，所有配置變更都透過 Sidecar 中繼：

```
Orchestrator ──(內部網路)──► Sidecar:8080 ──(localhost/IPv4)──► openclaw CLI ──(WS)──► Gateway:18789
```

> 埠口注意：Sidecar HTTP server（admin + proxy）監聽 `PORT ?? 8080`（`packages/iclaw-openclaw-proxy/src/index.ts:75`）；另外將 gateway webhook 流量中繼至 `127.0.0.1:8787`（`OPENCLAW_WEBHOOK_PORT`，`index.ts:55`）——這兩個埠口不同。

`relayConfigPatch()` 的操作流程：
1. 呼叫 `openclaw gateway call config.get` 取得當前配置 + `baseHash`
2. 呼叫 `openclaw gateway call config.patch` 帶入 `{ raw, baseHash }` 做原子性更新
3. Gateway 自動 hot reload 變更（無需重啟）

Token 解析優先順序（`relayConfigPatch`，`packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts:66`；`GATEWAY_PORT 18789`）：
1. `$OPENCLAW_STATE_DIR/openclaw.json` → `gateway.auth.token`（最可靠）
2. `OPENCLAW_GATEWAY_TOKEN` 環境變數
3. 呼叫者顯式傳入的 `gatewayToken` 參數
