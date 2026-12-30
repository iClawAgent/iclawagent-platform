# 事件報告：Config Sync 失敗 — 6PN IPv6 與 Gateway IPv4 不相容

> 事件編號：INC-2026-03-22  
> 日期：2026-03-22 ~ 2026-03-23  
> 嚴重等級：P1（Telegram Bot 完全無回應）  
> 狀態：**已解決**  
> 撰寫人：AI Agent  
> 關聯對話：Config Sync 6PN修復

---

## 目錄

1. [事件摘要](#1-事件摘要)
2. [事件時間線](#2-事件時間線)
3. [問題描述](#3-問題描述)
4. [問題原因分析](#4-問題原因分析)
5. [調查過程關鍵發現](#5-調查過程關鍵發現)
6. [最終解決方案](#6-最終解決方案)
7. [完整功能流程圖](#7-完整功能流程圖)
8. [變更清單](#8-變更清單)
9. [後續改進建議](#9-後續改進建議)

---

## 1. 事件摘要

使用者在 Portal 上成功設定 Codex OAuth 後，Telegram Bot 回應 **"No API key found for provider 'anthropic'"** 錯誤。經調查發現，Portal 上的 config 變更（LLM Provider、Model、Telegram 設定）無法送達 OpenClaw Instance，原因是 Orchestrator 透過 Fly 6PN 內網連線 Gateway:18789 時，因 **IPv6（6PN）與 IPv4（Gateway）不相容** 導致所有 `config.patch` 請求 `ECONNREFUSED`。

解決方案為實作 **Sidecar Relay 架構**：Orchestrator 透過 6PN 連線到 Sidecar:8080（IPv6 dual-stack），Sidecar 再透過 localhost 呼叫 `openclaw gateway call` CLI 將 config.patch 傳遞給 Gateway:18789（IPv4）。

---

## 2. 事件時間線

| 時間 | 事件 |
|------|------|
| 03-22 T1 | 使用者回報：Portal 設定 Codex OAuth 成功，但 Telegram Bot 回覆 "No API key found for provider 'anthropic'" |
| 03-22 T2 | 初步診斷：Portal → Orchestrator → Gateway 的 `config.patch` 呼叫失敗（`ECONNREFUSED`） |
| 03-22 T3 | 確認根因：Gateway `--bind lan` 綁定 `0.0.0.0`（IPv4 only），6PN 使用 IPv6 `fdaa:...` |
| 03-22 T4 | 設計 Sidecar Relay 方案：Sidecar 作為 IPv6→IPv4 bridge |
| 03-22 T5 | 首版 Sidecar Relay 實作：自行實作 WS RPC v3 協議 |
| 03-22 T6 | WS RPC 握手失敗："invalid request frame" — 訊息格式不正確 |
| 03-22 T7 | 逆向分析 OpenClaw binary，發現正確的 WS RPC v3 協議格式 |
| 03-22 T8 | WS RPC 連線成功，但 "missing scope: operator.admin" — token-only auth 權限不足 |
| 03-22 T9 | 改用 `openclaw gateway call` CLI（含 device-identity auth） |
| 03-22 T10 | CLI 呼叫失敗："gateway token mismatch" — config 中缺少 token 設定 |
| 03-22 T11 | 確認需要 `--url` + `--token` 明確傳遞參數，CLI config.get 成功 |
| 03-23 T12 | 完整 Sidecar Relay 實作（CLI subprocess）驗證成功：config.patch 回傳 `200 OK` |
| 03-23 T13 | 修復 `/data/identity/` 權限問題（onboard 以 root 執行，sidecar 以 node 執行） |
| 03-23 T14 | 全服務部署完成，文件更新 |

---

## 3. 問題描述

### 使用者可見症狀

```
⚠️ Agent failed before reply:
No API key found for provider "anthropic".
Auth store: /data/agents/main/agent/auth-profiles.json
```

Telegram Bot 完全無回應，無論在 Portal 上如何切換 LLM Provider（OpenAI/Anthropic）或重新儲存設定。

### 技術層面問題

```
Orchestrator                    OpenClaw Machine
     │                              │
     ├──(6PN/IPv6)──►:18789 ─── ECONNREFUSED
     │   fdaa:…          Gateway 僅綁定 0.0.0.0 (IPv4)
     │                              │
     └── config.patch 永遠無法送達  ──┘
```

Portal 上的所有設定變更（LLM Provider、Model、Telegram Channel、Hooks Token）都需要透過 Orchestrator 的 `config.patch` RPC 傳達到 OpenClaw Gateway。由於連線中斷，OpenClaw 始終維持初始空白設定，導致：
- 找不到 LLM Provider credentials
- Telegram channel 未啟用
- Webhook port (8787) 未開放

---

## 4. 問題原因分析

### 根本原因：6PN IPv6 與 Gateway IPv4 綁定不相容

```
┌─────────────────────────────────────────────────────────┐
│  Fly 6PN 內網                                            │
│                                                         │
│  Orchestrator (iad)              OpenClaw Machine (iad)  │
│  fdaa:…       fdaa:… │
│       │                               │                  │
│       │  6PN 全部走 IPv6               │                  │
│       │                               │                  │
│       └──────── IPv6 ──────────►  Gateway :18789         │
│                                   bind: 0.0.0.0 (IPv4)  │
│                                   ⛔ 不監聽 IPv6         │
│                                                         │
│                                   Sidecar :8080          │
│                                   bind: :: (dual-stack)  │
│                                   ✅ IPv4 + IPv6 皆可    │
└─────────────────────────────────────────────────────────┘
```

| 元件 | 綁定位址 | IPv4 | IPv6 | 6PN 可達 |
|------|---------|:----:|:----:|:--------:|
| Gateway :18789 | `0.0.0.0` (lan mode) | ✅ | ❌ | ❌ |
| Gateway :8787 | `0.0.0.0` | ✅ | ❌ | ❌* |
| Sidecar :8080 | `::` (dual-stack) | ✅ | ✅ | ✅ |

> *Gatekeeper → Gateway:8787 之所以能運作，是因為 Fly Proxy / DNS round-robin 在某些情境下會 fallback 到 IPv4 routing，但 WS RPC 直連不走 Fly Proxy，所以無此 fallback。

### 衍生問題鏈

```
6PN IPv6 不可達 (根因)
  └→ config.patch ECONNREFUSED
       └→ OpenClaw 維持空白設定
            ├→ 無 LLM Provider credentials → "No API key" error
            ├→ Telegram channel 未啟用 → Bot 無回應
            └→ Webhook port 未開放 → Gatekeeper 無法轉發
```

---

## 5. 調查過程關鍵發現

### 5.1 OpenClaw WS RPC v3 協議格式

舊有 `ws-rpc.ts` 實作的訊息格式**完全不正確**：

```
❌ 舊格式（不被 Gateway 接受）:
→ { type: "connect", auth: { token }, challengeResponse: nonce }
← connect.ok
→ { type: "request", id, method, params }
← { type: "response", id, result }

✅ 正確 WS RPC v3 格式:
← { type: "event", event: "connect.challenge", payload: { nonce, ts } }
→ { type: "req", id, method: "connect", params: { minProtocol:3, maxProtocol:3, client:{id:"gateway-client",...}, auth:{token}, scopes:["operator.admin"] } }
← { type: "res", id, ok: true, payload: { type: "hello-ok" } }
→ { type: "req", id, method: "config.patch", params: { raw, baseHash } }
← { type: "res", id, ok, payload }
```

**來源**：逆向分析 OpenClaw binary 中的 `RequestFrameSchema`、`ConnectParamsSchema`、`GatewayClientIdSchema`。

### 5.2 Token-only Auth 不授予 operator.admin 權限

```
Token-only auth     → scopes: ["basic"]        → ❌ config.patch 需要 operator.admin
Device-identity auth → scopes: ["operator.admin"] → ✅ 可執行 config.patch
```

`openclaw gateway call` CLI 會自動使用 `/data/identity/device.json` 中的 device-identity 進行認證，這是取得 `operator.admin` scope 的唯一方式。

### 5.3 Gateway Token 環境變數不一致

```
DB (Orchestrator)          : gateway_token = <TOKEN_A>
Machine env                : OPENCLAW_GATEWAY_TOKEN = <TOKEN_B>
Gateway process (PID 711)  : OPENCLAW_GATEWAY_TOKEN = <TOKEN_B>
Sidecar process (PID 670)  : OPENCLAW_GATEWAY_TOKEN = <TOKEN_B>
```

Orchestrator DB 中的 token 與實際 Machine 環境變數不同。Machine 上兩個進程（Gateway + Sidecar）共享同一個 token，但與 DB 記錄不一致。Sidecar relay 需要使用 **Machine 上的實際 token**，而非 DB 中的 token。

### 5.4 config.patch 需要 baseHash

`config.patch` 使用樂觀並發控制，必須先 `config.get` 取得當前 hash，再帶入 `baseHash` 參數：

```
Step 1: config.get → { ..., hash: "4d6fd816aa82..." }
Step 2: config.patch({ raw: "...", baseHash: "4d6fd816aa82..." }) → OK
```

### 5.5 machines.exec 以 root 執行導致權限問題

Fly `machines.exec`（用於 onboard）以 **root** 身份執行，建立的 `/data/identity/device.json` 歸 root 所有。但 Sidecar 進程以 **node (UID 1000)** 執行，無法讀取：

```
-rw------- 1 root root  428  device-auth.json   ← Sidecar 無法讀取
-rw------- 1 root root  416  device.json        ← Sidecar 無法讀取
```

修復：onboard 後執行 `chown -R 1000:1000 /data/`。

---

## 6. 最終解決方案

### 架構：Sidecar Config Relay

```
Orchestrator ──(6PN/IPv6)──► Sidecar:8080 ──(localhost/IPv4)──► Gateway:18789
                                  │
                                  ├─ POST /admin/config-patch
                                  │    Body: { raw: "{...}" }
                                  │
                                  └─ 內部執行:
                                       1. openclaw gateway call config.get
                                          → 取得 baseHash
                                       2. openclaw gateway call config.patch
                                          --params { raw, baseHash }
                                          → 套用設定 + SIGUSR1 restart
```

### 實作要點

| 要點 | 說明 |
|------|------|
| **CLI Subprocess** | 使用 `openclaw gateway call` 而非手動 WS RPC，自動處理 device-identity auth + baseHash |
| **Token 來源** | 從 Sidecar 自身 `OPENCLAW_GATEWAY_TOKEN` env 取得（與 Gateway 進程共享） |
| **IPv6 Bridge** | Sidecar bind `::` (dual-stack) → 可被 6PN IPv6 存取；Gateway bind `0.0.0.0` → 僅 localhost 可達 |
| **權限修復** | Provisioning 後 `chown -R 1000:1000 /data/`，確保 node 進程可讀寫 |
| **重試機制** | Orchestrator 端 3 次重試（間隔 5s/10s/15s），配合 Gateway 啟動時間 |

### 核心程式碼

**Sidecar Relay** (`packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts`):

```typescript
export async function relayConfigPatch(raw: string): Promise<unknown> {
  const wsUrl = `ws://127.0.0.1:${OPENCLAW_DEFAULTS.gatewayPort}`;
  const token = process.env.OPENCLAW_GATEWAY_TOKEN;
  const baseArgs = ["--url", wsUrl, "--token", token, "--json", "--timeout", "35000"];

  // Step 1: 取得 baseHash
  const getResult = await execFileAsync("openclaw",
    ["gateway", "call", "config.get", ...baseArgs], { env });
  const { hash: baseHash } = JSON.parse(getResult.stdout);

  // Step 2: 套用 config.patch
  const params = JSON.stringify({ raw, baseHash });
  const patchResult = await execFileAsync("openclaw",
    ["gateway", "call", "config.patch", "--params", params, ...baseArgs], { env });
  return JSON.parse(patchResult.stdout);
}
```

---

## 7. 完整功能流程圖

### 7.1 Config Sync 完整流程（Portal → OpenClaw）

```mermaid
sequenceDiagram
    autonumber
    participant User as 使用者
    participant Portal as Portal Web
    participant API as Portal API
    participant DB as Supabase
    participant Orch as Orchestrator
    participant SC as Sidecar :8080<br/>(IPv6 dual-stack)
    participant CLI as openclaw CLI<br/>(localhost)
    participant GW as Gateway :18789<br/>(IPv4 only)

    User->>Portal: 切換 LLM Provider / Model / 設定
    Portal->>API: PATCH /members/me/config
    API->>DB: UPDATE member_configs
    API->>Orch: syncModelChange(memberId)

    Note over Orch: 查詢 instance 資訊<br/>(machine_id, sidecar_admin_token)

    rect rgb(230, 245, 255)
        Note over Orch,GW: 6PN IPv6 → Sidecar Relay → localhost IPv4
        Orch->>SC: POST /admin/config-patch<br/>Header: X-Admin-Token<br/>Body: { raw: "{...}" }
        Note over SC: 驗證 admin token

        SC->>CLI: execFile("openclaw gateway call config.get"<br/>--url ws://127.0.0.1:18789<br/>--token $OPENCLAW_GATEWAY_TOKEN)
        CLI->>GW: WS RPC v3: config.get
        GW-->>CLI: { hash: "4d6fd8..." }
        CLI-->>SC: stdout → JSON parse → baseHash

        SC->>CLI: execFile("openclaw gateway call config.patch"<br/>--params { raw, baseHash })
        CLI->>GW: WS RPC v3: config.patch
        GW->>GW: 驗證 baseHash → 合併 config<br/>→ 寫入 /data/openclaw.json<br/>→ SIGUSR1 restart
        GW-->>CLI: { ok: true, restart: { signal: "SIGUSR1" } }
        CLI-->>SC: stdout → JSON parse

        SC-->>Orch: 200 { ok: true, result: {...} }
    end

    Orch-->>API: ok
    API-->>Portal: 更新成功
    Portal-->>User: ✅ 設定已套用
```

### 7.2 Provisioning 完整流程

```mermaid
sequenceDiagram
    autonumber
    participant API as Portal API
    participant Orch as Orchestrator
    participant Fly as Fly Machines API
    participant Machine as OpenClaw Machine
    participant SC as Sidecar
    participant GW as Gateway

    API->>Orch: POST /instances (provision)

    Note over Orch: Step 1: Deep Link Token

    Orch->>Fly: Create Volume
    Fly-->>Orch: volume_id

    Orch->>Fly: Create Machine<br/>(image, env, processes, mounts)
    Fly-->>Orch: machine_id
    Note over Machine: 兩個進程啟動:<br/>1. OpenClaw Gateway (IPv4)<br/>2. Sidecar (IPv6 dual-stack)

    Orch->>Fly: Wait for "started" state
    Fly-->>Orch: started

    rect rgb(255, 245, 230)
        Note over Orch,GW: Step 4: Onboard (machines.exec as root)
        Orch->>Fly: exec(onboard --non-interactive)
        Fly->>Machine: onboard<br/>→ 建立 /data/identity/device.json<br/>→ 初始化 config
        Machine-->>Fly: exit 0
        Fly-->>Orch: ok

        Note over Orch: chown -R 1000:1000 /data/<br/>(修復 root 權限問題)
        Orch->>Fly: exec(chown -R 1000:1000 /data/)
    end

    rect rgb(230, 245, 255)
        Note over Orch,GW: Step 5: Config Patch via Sidecar Relay
        loop 最多 3 次重試 (間隔 5s/10s/15s)
            Orch->>SC: POST /admin/config-patch<br/>{ raw: configPatchPayload }
            SC->>GW: openclaw gateway call<br/>config.get → config.patch
            GW->>GW: 合併設定 + SIGUSR1 restart
            GW-->>SC: ok
            SC-->>Orch: 200 OK
        end
    end

    Orch->>SC: POST /admin/quota-sync
    Orch-->>API: ProvisionResponse<br/>{ instanceId, machineId, deepLinkToken }
```

### 7.3 整體網路架構圖

```mermaid
flowchart TB
    subgraph internet ["公網"]
        TgAPI["Telegram API"]
        LLM["LLM Providers<br/>(OpenAI/Anthropic/Google)"]
        User["使用者 Telegram App"]
    end

    subgraph flyProxy ["Fly Proxy (TLS 終止)"]
        GKProxy["gk.iclawagent.com"]
        PortalProxy["api.iclawagent.com"]
    end

    subgraph fly6PN ["Fly 6PN WireGuard 內網 (IPv6)"]
        GK["Gatekeeper :8082"]
        API["Portal API :8080"]
        Orch["Orchestrator :8081"]

        subgraph ocMachine ["OpenClaw Machine (Per-User)"]
            direction TB
            SC["Sidecar :8080<br/>bind :: (IPv6 dual-stack)<br/>━━━━━━━━━━━━━<br/>LLM Proxy + Admin API"]
            GW["Gateway :18789<br/>bind 0.0.0.0 (IPv4 only)<br/>━━━━━━━━━━━━━<br/>WS RPC + Control UI"]
            WH["Webhook :8787<br/>bind 0.0.0.0 (IPv4 only)<br/>━━━━━━━━━━━━━<br/>Telegram Webhook"]
            SC -->|"localhost:18789<br/>openclaw gateway call"| GW
            GW -.->|"localhost:8080/v1/*<br/>LLM API 呼叫"| SC
        end
    end

    User -->|"訊息"| TgAPI
    TgAPI -->|"POST /wh/{botId}"| GKProxy
    GKProxy --> GK
    GK -->|"HTTP :8787<br/>6PN IPv6"| WH
    PortalProxy --> API
    API -->|"HTTP :8081"| Orch
    Orch -->|"HTTP :8080<br/>6PN IPv6<br/>config-patch relay"| SC
    Orch -.->|"WS :18789<br/>6PN IPv6<br/>⛔ ECONNREFUSED<br/>(IPv4 only)"| GW
    SC -->|"HTTPS"| LLM

    style GW fill:#ffcccc,stroke:#cc0000
    style SC fill:#ccffcc,stroke:#00cc00
    style Orch fill:#cce5ff,stroke:#0066cc
```

---

## 8. 變更清單

### 程式碼變更

| 檔案 | 變更類型 | 說明 |
|------|---------|------|
| `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` | **重寫** | 從手動 WS RPC 改為 `openclaw gateway call` CLI subprocess |
| `packages/iclaw-openclaw-proxy/src/routes/admin.ts` | 新增 | `POST /admin/config-patch` endpoint |
| `packages/orchestrator/src/clients/sidecar.ts` | 新增 | `configPatch()` client function |
| `packages/orchestrator/src/services/provision.ts` | 修改 | config.patch 改用 sidecar relay；onboard 後 chown /data |
| `packages/orchestrator/src/routes/instances.ts` | 修改 | telegram-bind 和 config routes 改用 sidecar relay |

### 文件變更

| 檔案 | 變更內容 |
|------|---------|
| `iclawagent-spec/system-design/network-contract.md` | 新增 §3.1b Sidecar 端口、§4.4 ADR、§7 Sidecar Relay 契約 |
| `iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md` | 更新 Credential Isolation 架構圖 + 檔案索引 |
| `docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md` | 本事件報告 |

### 部署記錄

| 服務 | Image Tag | 版本 |
|------|-----------|:----:|
| Orchestrator | `deployment-<id>` | v29 |
| Sidecar | `sidecar-relay-v3` | v16 |
| Instance `fly-machine-0002` | `sidecar-relay-v3` (手動更新) | — |

---

## 9. 後續改進建議

### 短期（P1）

| 項目 | 說明 |
|------|------|
| **Sidecar Health Relay** | 新增 `GET /admin/health-relay` endpoint，讓 Orchestrator 透過 Sidecar 做 Gateway 深度健康檢查（目前 WS RPC health check 因 IPv6 問題永遠失敗） |
| **Gateway Token 同步** | 調查 `machines.exec` 建立的 `OPENCLAW_GATEWAY_TOKEN` 與 DB 不一致問題，確保 Orchestrator DB 記錄的 token 與 Machine env 一致 |
| **Telegram Bot Token 流程** | 驗證 Portal → Orchestrator → OpenClaw 的 Telegram Bot Token 傳遞流程，確保新 provision 的 instance 正確啟用 Telegram channel |

### 中期（P2）

| 項目 | 說明 |
|------|------|
| **Gateway IPv6 支援** | 調查 OpenClaw `--bind` 選項是否支援 IPv6 dual-stack，若可支援則可省去 Sidecar relay |
| **E2E Provision 測試** | 建立自動化測試：provision → config.patch → telegram-bind → webhook verify，防止回歸 |
| **Provision 中的 image 版本管理** | 確保新 provision 的 instance 自動使用最新 sidecar image，而非固定 tag |
