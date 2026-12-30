# NemoClaw 整合至 iClawAgent 系統計劃

## 核心認知：NemoClaw 就是 OpenClaw + Plugin，部署方式完全相同

### NemoClaw Docker 映像結構

NemoClaw 的 Dockerfile (not included in this public snapshot) 證實了它本質上就是一個包含 NemoClaw Plugin 的 OpenClaw Docker 映像：

```
FROM node:22-slim
RUN npm install -g openclaw@2026.3.11          # <-- 安裝 OpenClaw
COPY nemoclaw/ /opt/nemoclaw/                  # <-- 複製 NemoClaw Plugin
RUN openclaw plugins install /opt/nemoclaw     # <-- 註冊 Plugin
```

而 nemoclaw-start.sh (not included in this public snapshot) 啟動的就是 `openclaw gateway run`，和我們現在在 Fly.io 上跑的完全一樣。

NemoClaw Plugin 透過 OpenClaw Plugin API 做了三件事（index.ts (not included in this public snapshot)）：

1. `**registerProvider("nvidia-nim")**` — 註冊 NVIDIA NIM 為 LLM Provider
2. `**registerCommand("nemoclaw")**` — 註冊 `/nemoclaw` slash command
3. `**registerCli**` — 註冊 `openclaw nemoclaw` CLI 子命令

### 為什麼可以直接在 Fly.io 部署


| 面向                | OpenClaw 映像（現有）        | NemoClaw 映像（新增）                           |
| ----------------- | ---------------------- | ----------------------------------------- |
| **Base**          | `node:22-slim`         | `node:22-slim`                            |
| **核心進程**          | `openclaw gateway run` | `openclaw gateway run`（完全相同）              |
| **Plugin**        | 無額外 Plugin             | NemoClaw Plugin（自動註冊 nvidia-nim provider） |
| **預設 Provider**   | Anthropic / OpenAI     | NVIDIA NIM（`build.nvidia.com`）            |
| **Telegram**      | Webhook 模式             | Webhook 模式（完全相同）                          |
| **Gateway Port**  | 18789                  | 18789（完全相同）                               |
| **Config 格式**     | `openclaw.json`        | `openclaw.json`（完全相同）                     |
| **WebSocket RPC** | 支援 `config.patch` 等    | 支援（完全相同）                                  |
| **Skills**        | gog 等                  | 完全相同（OpenClaw Skills 系統）                  |


NemoClaw Dockerfile 中的 `baseUrl` 原始設定為 `inference.local`（OpenShell Privacy Router）。在 Fly.io 上，我們以 **Inference Proxy Sidecar** 替代 OpenShell Privacy Router，`baseUrl` 改為 `http://localhost:8080/v1`（指向同 VM 內的 sidecar 容器）。概念完全一致：API Key 不進入主容器，由 sidecar 負責注入。

### OpenShell 沙箱層 vs Sidecar Proxy 替代方案

OpenShell 完整堆疊（k3s + Docker-in-Docker + Landlock/seccomp/netns）需要宿主機 Docker daemon，**無法在 Fly.io Firecracker VM 上運行**。但其核心安全價值 -- **credential isolation**（API Key 不進入沙箱）-- 可以透過 Fly.io Multi-Container Machine 的 Sidecar Proxy 完全實現：


| OpenShell 功能                         | Fly.io Sidecar 替代        | Phase 1 狀態         |
| ------------------------------------ | ------------------------ | ------------------ |
| Privacy Router（credential injection） | Inference Proxy Sidecar  | Phase 1 內建         |
| Landlock/seccomp/netns 沙箱            | Fly.io Firecracker VM 隔離 | 已由 Fly.io 提供       |
| k3s Pod 管理                           | Fly.io Machines API      | 已由 Orchestrator 實現 |
| 網路策略（egress allowlist）               | Sidecar upstream 白名單     | Phase 1 內建         |


NemoClaw 的 sandbox 管理命令（`launch`、`connect`、`eject`）在 Fly.io 上不可用，但 iClawAgent 已有自己的 Orchestrator 管理實例生命週期。

---

## 整合策略：雙映像 + Sidecar Proxy 架構

### 架構概覽

每個 Per-User Machine 都是 Fly.io Multi-Container Machine，包含主容器（OpenClaw 或 NemoClaw）和 Inference Proxy Sidecar。API Key 僅存在於 Sidecar 容器中，主容器透過 `localhost:8080` 存取推論服務。

```mermaid
flowchart TB
    subgraph portal ["iClawAgent Portal"]
        PortalUI["Portal UI<br/>用戶選擇引擎類型"]
    end

    subgraph orch ["Orchestrator"]
        OrcAPI["Orchestrator API"]
        ImageSelector["Image Selector<br/>iclaw-openclaw / iclaw-nemoclaw"]
        FlyAdapter["Fly Machines Adapter<br/>Multi-Container"]
    end

    subgraph flyMachines ["Fly.io Multi-Container Machines"]
        subgraph machineA ["User-A Machine"]
            OC1["OpenClaw"]
            SC1["Sidecar Proxy"]
        end
        subgraph machineB ["User-B Machine"]
            OC2["NemoClaw"]
            SC2["Sidecar Proxy"]
        end
        subgraph machineN ["User-N Machine"]
            OCN["NemoClaw"]
            SCN["Sidecar Proxy"]
        end
    end

    subgraph providers ["LLM Providers"]
        Anthropic["Anthropic"]
        OpenAI["OpenAI"]
        NVIDIA["NVIDIA NIM"]
        MiniMax["MiniMax"]
        OpenRouter["OpenRouter"]
    end

    PortalUI -->|"engineType + llmProvider"| OrcAPI
    OrcAPI --> ImageSelector
    ImageSelector --> FlyAdapter
    FlyAdapter --> machineA
    FlyAdapter --> machineB
    FlyAdapter --> machineN

    OC1 -->|"localhost:8080"| SC1
    OC2 -->|"localhost:8080"| SC2
    OCN -->|"localhost:8080"| SCN

    SC1 -->|"inject API Key"| Anthropic
    SC2 -->|"inject API Key"| NVIDIA
    SCN -->|"inject API Key"| NVIDIA
```



### 核心設計：Orchestrator 管理三個 Docker Image（雙主容器 + 共用 Sidecar）


| Image                                        | 用途      | 說明                                         |
| -------------------------------------------- | ------- | ------------------------------------------ |
| `registry.fly.io/iclaw-openclaw:v1.0`        | 主容器     | OpenClaw + iClawAgent 配置                   |
| `registry.fly.io/iclaw-nemoclaw:v1.0`        | 主容器     | OpenClaw + NemoClaw Plugin + iClawAgent 配置 |
| `registry.fly.io/iclaw-inference-proxy:v1.0` | Sidecar | 輕量 Hono proxy，credential injection（所有引擎共用） |


每個 Per-User Machine 包含一個主容器 + 一個 sidecar，部署方式相同：相同的 VM 規格、相同的 Volume 掛載、相同的 Gatekeeper 路由、相同的 auto stop/start。**API Key 僅注入 sidecar 容器**，主容器的 `baseUrl` 統一指向 `http://localhost:8080/v1`。

### 需要修改的元件

**1. 建立 iClawAgent 客製化的 NemoClaw Docker 映像**

基於 NemoClaw 的 Dockerfile (not included in this public snapshot)，調整以下內容：

- `baseUrl` 從 `inference.local` 改為 `http://localhost:8080/v1`（指向 sidecar）
- `apiKey` 從 `openshell-managed` 改為 `proxy-managed`（placeholder，sidecar 會替換）
- 移除 OpenShell 相關的 auto-pair 和 sandbox 管理邏輯
- 加入 iClawAgent 的 Telegram Webhook 配置（與 OpenClaw 映像相同）
- 加入 iClawAgent Skill（`iclaw-agent` SKILL.md）

```dockerfile
# iclaw-nemoclaw Dockerfile（概念）
FROM node:22-slim
RUN npm install -g openclaw@2026.3.11
COPY nemoclaw-plugin/ /opt/nemoclaw/
RUN openclaw plugins install /opt/nemoclaw

# 與 iclaw-openclaw 映像相同的 iClawAgent 配置
COPY skills/iclaw-agent/ /opt/skills/iclaw-agent/
COPY scripts/iclaw-start.sh /usr/local/bin/
ENTRYPOINT ["iclaw-start.sh"]
```

**1b. 更新 iclaw-openclaw 映像（同步升級為 sidecar 架構）**

現有 OpenClaw 映像也需更新 `baseUrl` 指向 sidecar：

- `baseUrl` 改為 `http://localhost:8080/v1`
- `apiKey` 改為 `proxy-managed`
- API Key 不再以環境變數注入主容器

**1c. 建立 Inference Proxy Sidecar Docker 映像**

輕量 Hono proxy（約 60 行核心程式碼），所有引擎共用同一個 sidecar image：

```dockerfile
# iclaw-inference-proxy Dockerfile（概念）
FROM oven/bun:1-alpine
WORKDIR /app
COPY package.json bun.lockb ./
RUN bun install --production
COPY src/ ./src/
EXPOSE 8080
CMD ["bun", "run", "src/proxy.ts"]
```

**2. Orchestrator 更新** — [iClawAgent-system-design-feasibility.md](../system-design/archive/iClawAgent-system-design-feasibility.md) Topic 5

`provisionInstance()` 改為建立 **Multi-Container Machine**，包含主容器 + sidecar：

```typescript
async function provisionInstance(params: {
  userId: string;
  engineType: "openclaw" | "nemoclaw";
  llmProvider: "anthropic" | "openai" | "openrouter" | "minimax" | "nvidia-nim";
  llmApiKey: string;
  // ...
}): Promise<ProvisionResult> {
  const mainImage = params.engineType === "nemoclaw"
    ? "registry.fly.io/iclaw-nemoclaw:v1.0"
    : "registry.fly.io/iclaw-openclaw:v1.0";

  const containers = [
    {
      name: "openclaw",
      image: mainImage,
      env: { HOME: "/home/node", OPENCLAW_GATEWAY_TOKEN: gatewayToken },
      depends_on: { "inference-proxy": { condition: "healthy" } },
    },
    {
      name: "inference-proxy",
      image: "registry.fly.io/iclaw-inference-proxy:v1.0",
      env: buildSidecarEnvVars(params),
      checks: { health: { type: "http", port: 8080, path: "/health" } },
    },
  ];
  // Create Multi-Container Machine via Fly Machines API
}
```

`buildSidecarEnvVars()` 取代原有的 `buildLlmEnvVars()`，API Key 改為注入 sidecar：

```typescript
function buildSidecarEnvVars(params) {
  const upstreamMap = {
    "anthropic": "https://api.anthropic.com",
    "openai": "https://api.openai.com",
    "nvidia-nim": "https://integrate.api.nvidia.com",
    "minimax": "https://api.minimax.chat",
    "openrouter": "https://openrouter.ai/api",
  };
  return {
    LLM_API_KEY: params.llmApiKey,           // 靜態 API Key 或 Codex OAuth access_token
    LLM_UPSTREAM_URL: upstreamMap[params.llmProvider],
    LISTEN_PORT: "8080",
    ADMIN_TOKEN: crypto.randomUUID(),         // 用於 /admin/rotate-key 驗證
  };
}
```

**Codex OAuth token 輪替流程（與 sidecar 整合）：**

```mermaid
sequenceDiagram
    participant Cron as Portal Cron
    participant DB as Supabase
    participant OpenAI as auth.openai.com
    participant Orch as Orchestrator
    participant Sidecar as Sidecar Proxy

    Cron->>DB: 1. 查詢即將過期的 Codex OAuth tokens
    DB-->>Cron: 2. { userId, refreshToken, expiresAt, adminToken }
    Cron->>OpenAI: 3. POST /oauth/token (refresh_token)
    OpenAI-->>Cron: 4. { new access_token, expires_in }
    Cron->>DB: 5. 更新 access_token + expiresAt
    Cron->>Orch: 6. rotateKey(userId, newAccessToken)
    Orch->>Sidecar: 7. POST /admin/rotate-key (via 6PN)
    Note over Orch,Sidecar: X-Admin-Token 驗證<br/>in-memory 熱更新，零停機
    Sidecar-->>Orch: 8. { status: ok }
```



**3. Portal 資料模型更新** — [iClawAgent-system-design-feasibility.md](../system-design/archive/iClawAgent-system-design-feasibility.md) Topic 4

`instances` 表新增：


| 欄位           | 類型   | 說明                      |
| ------------ | ---- | ----------------------- |
| `engineType` | enum | `openclaw` / `nemoclaw` |


`user_configs` 表更新：


| 欄位            | 變更   | 說明                                                                   |
| ------------- | ---- | -------------------------------------------------------------------- |
| `llmProvider` | 新增選項 | `anthropic` / `openai` / `openrouter` / `minimax` / `**nvidia-nim`** |


**4. Portal Frontend 更新** — Web Portal

- 建立 Agent 時新增「引擎選擇」步驟：OpenClaw 或 NemoClaw
- NemoClaw 引擎預設 LLM Provider 為 NVIDIA NIM
- API Key 輸入欄位提示 `nvapi-` 格式（從 [build.nvidia.com](https://build.nvidia.com) 取得）
- 模型選擇下拉清單顯示 4 個 Nemotron 模型

**5. C4 架構圖更新** — [iClawAgent-c4-architecture.md](../system-design/iClawAgent-c4-architecture.md)

- Level 1: `LLM Providers` 新增 `NVIDIA NIM`
- Level 2: `OpenClaw Instances` 重命名為 `Agent Instances (OpenClaw / NemoClaw)`
- Orchestrator Component: 新增 `Image Selector` 元件

---

## 用戶體驗流程

### 選擇 NemoClaw 引擎的佈建流程

```mermaid
sequenceDiagram
    participant User
    participant Portal as iClawAgent Portal
    participant Orch as Orchestrator
    participant FlyAPI as Fly Machines API
    participant Machine as NemoClaw Machine
    participant NIM as NVIDIA NIM API

    User->>Portal: 1. 註冊 + 選擇方案
    User->>Portal: 2. 選擇引擎 = NemoClaw
    User->>Portal: 3. 填入 NVIDIA API Key (nvapi-xxx)
    User->>Portal: 4. 選擇模型 (Nemotron 3 Super 120B)
    Portal->>Orch: 5. provision(engineType="nemoclaw", llmProvider="nvidia-nim")
    Orch->>FlyAPI: 6. Create Multi-Container Machine
    Note over Machine: Container 1: iclaw-nemoclaw（主容器）
    Note over Machine: Container 2: iclaw-inference-proxy（Sidecar）
    Note over Machine: nvidia-nim provider 自動註冊
    Machine-->>Orch: 7. health check pass
    Orch-->>Portal: 8. instance ready + Deep Link
    Portal-->>User: 9. 顯示 Telegram Bot 連結

    User->>Machine: 10. 透過 Telegram 發送訊息
    Machine->>Machine: 11. POST localhost:8080/v1/chat/completions
    Note over Machine: Sidecar 注入 NVIDIA API Key 並轉發
    Machine->>NIM: 12. POST integrate.api.nvidia.com/v1/chat/completions
    NIM-->>Machine: 13. Nemotron 模型回覆（經 Sidecar 串流回傳）
    Machine-->>User: 14. 在 Telegram 收到回覆
```



### 與現有 OpenClaw 流程的差異


| 步驟               | OpenClaw 引擎                         | NemoClaw 引擎                      |
| ---------------- | ----------------------------------- | -------------------------------- |
| 主容器映像            | `iclaw-openclaw:v1.0`               | `iclaw-nemoclaw:v1.0`            |
| Sidecar 映像       | `iclaw-inference-proxy:v1.0`（共用）    | `iclaw-inference-proxy:v1.0`（共用） |
| Plugin           | 無                                   | NemoClaw Plugin 自動註冊             |
| Provider         | Anthropic/OpenAI/MiniMax/OpenRouter | NVIDIA NIM（也可切換為其他 Provider）     |
| API Key 位置       | Sidecar 容器（credential isolation）    | Sidecar 容器（credential isolation） |
| Gatekeeper 路由    | 完全相同                                | 完全相同                             |
| Telegram Webhook | 完全相同                                | 完全相同                             |
| WebSocket RPC    | 完全相同                                | 完全相同                             |
| auto stop/start  | 完全相同                                | 完全相同                             |


### NemoClaw 用戶也可使用其他 Provider

NemoClaw 映像雖然預設使用 NVIDIA NIM，但用戶可以在 Portal 中切換到其他 Provider（透過 `config.patch` 更新 `baseUrl` 和 `apiKey`）。NemoClaw Plugin 只是額外提供了 `nvidia-nim` provider 的註冊，不會限制其他 Provider 的使用。

---

## NVIDIA NIM 模型清單


| 模型 ID                                      | 名稱                                 | Context Window | Max Output |
| ------------------------------------------ | ---------------------------------- | -------------- | ---------- |
| `nvidia/nemotron-3-super-120b-a12b`        | Nemotron 3 Super 120B (March 2026) | 131,072        | 8,192      |
| `nvidia/llama-3.1-nemotron-ultra-253b-v1`  | Nemotron Ultra 253B                | 131,072        | 4,096      |
| `nvidia/llama-3.3-nemotron-super-49b-v1.5` | Nemotron Super 49B v1.5            | 131,072        | 4,096      |
| `nvidia/nemotron-3-nano-30b-a3b`           | Nemotron 3 Nano 30B                | 131,072        | 4,096      |


---

## NemoClaw 額外帶來的能力

NemoClaw Plugin 除了 NVIDIA NIM provider，還提供：

- `**/nemoclaw` slash command**：用戶可在 Telegram 中執行 `/nemoclaw status` 查看引擎狀態
- **NVIDIA 模型生態**：未來 NVIDIA 新增的 NIM 模型可透過 Plugin 更新直接可用
- **NemoClaw Plugin 版本管理**：透過 `openclaw.plugin.json` 中的 `blueprintVersion` 追蹤

---

## Phase 1 內建：Inference Proxy Sidecar（替代 OpenShell Privacy Router）

### 設計動機

OpenShell 的核心安全價值是 **credential isolation**：API Key 永遠不進入沙箱，只存在於 Gateway 的 Privacy Router 中。由於 OpenShell 完整堆疊無法在 Fly.io 上運行（需要宿主機 Docker daemon + k3s），我們在 Phase 1 即以 **Inference Proxy Sidecar** 替代 Privacy Router，實現等價的 credential isolation。

這同時解決了 [iClawAgent-security-vulnerability-analysis.md](../security/iClawAgent-security-vulnerability-analysis.md) 識別的 API Key 洩漏風險：API Key 從未進入主容器環境變數。

### 設計方案：Fly.io Multi-Container Machine + Inference Proxy Sidecar

Fly.io 原生支援 [Multi-Container Machines](https://fly.io/docs/machines/guides-examples/multi-container-machines/)，每個 Machine 可運行多個容器，共享 VM 但有獨立的進程樹和檔案系統。

```mermaid
flowchart TB
    subgraph flyMachine ["Fly.io Machine（Per-User VM）"]
        subgraph mainContainer ["Container 1: OpenClaw / NemoClaw（主容器）"]
            OC["OpenClaw Gateway<br/>Port 18789"]
            OCConfig["openclaw.json:<br/>baseUrl = http://localhost:8080/v1<br/>apiKey = proxy-managed"]
        end

        subgraph sidecarContainer ["Container 2: Inference Proxy（Sidecar）"]
            Proxy["Hono HTTP Proxy<br/>Port 8080"]
            KeyStore["API Key<br/>(Fly Secret 注入<br/>僅此容器可存取)"]
        end

        subgraph volume ["Fly Volume"]
            Vol["NVMe SSD<br/>config + workspace"]
        end

        OC -->|"推論請求<br/>localhost:8080"| Proxy
        OC --- Vol
    end

    subgraph external ["外部 LLM Provider"]
        NVIDIA["NVIDIA NIM"]
        Anthropic["Anthropic"]
        OpenAI["OpenAI"]
        MiniMax["MiniMax"]
    end

    Proxy -->|"注入真 API Key + 轉發"| NVIDIA
    Proxy -->|"注入真 API Key + 轉發"| Anthropic
    Proxy -->|"注入真 API Key + 轉發"| OpenAI
    Proxy -->|"注入真 API Key + 轉發"| MiniMax
```



### Sidecar Proxy 功能（對應 OpenShell Privacy Router）


| OpenShell Privacy Router 功能               | Sidecar Proxy 對應實作                                                                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Credential Isolation** — API Key 不進入沙箱  | API Key 以 Fly Secret 注入 sidecar 容器環境變數，主容器無法存取                                                                                                           |
| **Credential Injection** — 替換假 Key 為真 Key | 剝除主容器傳來的 `Authorization` header，注入真實 `Bearer <API_KEY>`                                                                                                  |
| **Upstream Routing** — 轉發到正確的 Provider    | 根據 `LLM_UPSTREAM_URL` 環境變數轉發（支援 NVIDIA/Anthropic/OpenAI/MiniMax）                                                                                         |
| **Model Rewriting** — 使用配置的模型             | 可選：驗證或覆寫 request body 中的 model ID                                                                                                                        |
| **Hot Reload** — 變更不需重建沙箱                 | Sidecar 暴露 `/admin/rotate-key` 端點，Orchestrator POST 新 token 即 in-memory 熱更新，零停機（適用 Codex OAuth 每 ~55 分鐘的 token 輪替）；靜態 API Key 變更亦可透過更新 sidecar 環境變數 + 重啟 |


### Fly.io Multi-Container Machine 配置

```json
{
  "config": {
    "containers": [
      {
        "name": "openclaw",
        "image": "registry.fly.io/iclaw-openclaw:v1.0",
        "env": {
          "HOME": "/home/node",
          "OPENCLAW_GATEWAY_TOKEN": "${gatewayToken}"
        },
        "mounts": [{ "volume": "${volumeId}", "path": "/home/node/.openclaw" }],
        "depends_on": {
          "inference-proxy": { "condition": "healthy" }
        }
      },
      {
        "name": "inference-proxy",
        "image": "registry.fly.io/iclaw-inference-proxy:v1.0",
        "env": {
          "LLM_API_KEY": "${encryptedApiKey}",
          "LLM_UPSTREAM_URL": "https://integrate.api.nvidia.com",
          "LISTEN_PORT": "8080",
          "ADMIN_TOKEN": "${adminToken}"
        },
        "checks": {
          "health": { "type": "http", "port": 8080, "path": "/health" }
        }
      }
    ]
  }
}
```

### Inference Proxy 實作（輕量 Hono 服務）

```typescript
// iclaw-inference-proxy — 約 80 行核心程式碼
import { Hono } from "hono";

const app = new Hono();
let upstream = process.env.LLM_UPSTREAM_URL!;
let apiKey = process.env.LLM_API_KEY!;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN!;

// Health check
app.get("/health", (c) => c.json({ status: "ok" }));

// Admin: hot-rotate key/upstream（零停機 token 輪替）
// Orchestrator 透過 Fly 6PN 內網呼叫，ADMIN_TOKEN 驗證防止主容器存取
app.post("/admin/rotate-key", async (c) => {
  if (c.req.header("X-Admin-Token") !== ADMIN_TOKEN) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const body = await c.req.json<{ apiKey?: string; upstreamUrl?: string }>();
  if (body.apiKey) apiKey = body.apiKey;
  if (body.upstreamUrl) upstream = body.upstreamUrl;
  return c.json({ status: "ok", rotatedAt: new Date().toISOString() });
});

// Proxy all inference requests
app.all("/v1/*", async (c) => {
  const upstreamPath = new URL(c.req.url).pathname;
  const upstreamUrl = `${upstream}${upstreamPath}`;

  const headers = new Headers(c.req.raw.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.delete("host");

  const resp = await fetch(upstreamUrl, {
    method: c.req.method,
    headers,
    body: c.req.method !== "GET" ? c.req.raw.body : undefined,
    // @ts-ignore - duplex needed for streaming
    duplex: "half",
  });

  return new Response(resp.body, {
    status: resp.status,
    headers: resp.headers,
  });
});

export default { port: Number(process.env.LISTEN_PORT || 8080), fetch: app.fetch };
```

`**/admin/rotate-key` 端點設計要點：**


| 項目            | 說明                                                                    |
| ------------- | --------------------------------------------------------------------- |
| **用途**        | Codex OAuth access_token 每 ~55 分鐘過期，Portal cron 換發後透過此端點零停機注入新 token  |
| **驗證**        | `X-Admin-Token` header 驗證，ADMIN_TOKEN 僅存於 sidecar 環境變數，主容器不知道         |
| **呼叫方**       | Orchestrator 透過 Fly.io 6PN 內網（`[fdaa::]`）直接呼叫 sidecar port 8080，不經過公網 |
| **可更新項目**     | `apiKey`（token 輪替）、`upstreamUrl`（Provider 切換），均為 in-memory 即時生效       |
| **靜態 Key 場景** | Anthropic/NVIDIA/MiniMax 等靜態 API Key 不需頻繁輪替，但 Key 變更時同樣可用此端點          |


### OpenClaw 端配置（主容器）

`openclaw.json` 中 provider 的 `baseUrl` 指向 localhost sidecar：

```json5
{
  models: {
    providers: {
      openai: {
        baseUrl: "http://localhost:8080/v1",   // 指向 sidecar
        apiKey: "proxy-managed"                // placeholder，會被 sidecar 替換
      }
    }
  }
}
```

### 安全效果（Phase 1 即生效）


| 面向                | 效果                                                                |
| ----------------- | ----------------------------------------------------------------- |
| LLM API Key 位置    | 僅 sidecar 容器 in-memory，主容器完全無法存取（完全隔離）                            |
| Codex OAuth token | Portal cron 換發 → `/admin/rotate-key` 熱注入 sidecar，零停機，主容器不接觸 token |
| 容器被入侵影響           | 攻擊者無法提取 LLM API Key 或 Codex OAuth token                           |
| Bot Token 保護      | 可同步將 Bot Token 移至 sidecar（代發模式），解決最嚴重風險                           |
| 推論流量監控            | Sidecar 統一收集推論用量指標（token 計數、延遲、錯誤率）                               |
| Provider 切換       | `/admin/rotate-key` 同時更新 `upstreamUrl`，零停機切換 Provider             |


### 適用範圍與邊界

**Sidecar 完全隔離（credential isolation）-- LLM 推論鏈路：**

所有 LLM 推論請求都經過 sidecar 的可控 `baseUrl`，credential 永遠不進入主容器：

- Anthropic Claude → sidecar 注入 `ANTHROPIC_API_KEY`
- OpenAI GPT → sidecar 注入 `OPENAI_API_KEY`
- OpenAI Codex OAuth → sidecar 注入 access_token（`/admin/rotate-key` 零停機輪替）
- NVIDIA NIM → sidecar 注入 `NVIDIA_API_KEY`
- MiniMax → sidecar 注入 MiniMax API Key + 覆寫 baseUrl
- OpenRouter → sidecar 注入 OpenRouter API Key

**Sidecar 不涵蓋 -- Google OAuth（gog Skill）：**

Google OAuth token 用於 `gog` Skill 直接呼叫 `googleapis.com`（Calendar、Gmail 等），不經過 sidecar：

- gog 從 `~/.openclaw/credentials/oauth.json` 讀取 token，直接發出 HTTPS 請求
- 無法透過 `baseUrl` 攔截（Google SDK 不使用可配置的推論端點）
- 維持現有設計：DEK 加密儲存於 Volume（[security-key-management.md](../system-design/security-key-management.md) §3.1）
- Portal 管理 Google OAuth refresh token 續期，透過 Orchestrator 寫入 Volume

**為什麼此邊界可接受：**

- LLM API Key 是最高價值目標（直接 $ 成本），已完全隔離
- Google OAuth token scope 較窄（僅 Calendar/Gmail），且有 Google 自身的 token 撤銷機制
- Google OAuth token 已有 DEK 加密保護（AES-256-GCM）
- 若未來需更強隔離，可評估 HTTPS_PROXY forward proxy 模式（複雜度顯著增加）

### Phase 1 即內建的理由

- NemoClaw 本身就依賴 `inference.local` 代理概念，Sidecar 是其自然替代，無需額外改造 baseUrl
- OpenClaw 映像同步升級，所有用戶從第一天起享受 credential isolation
- 避免 Phase 1 用環境變數注入、Phase 2 再遷移到 sidecar 的重複工程
- 從第一天起解決 [security-vulnerability-analysis.md](../security/iClawAgent-security-vulnerability-analysis.md) §1.1 識別的 API Key 洩漏風險
- 可同步將 `PLATFORM_BOT_TOKEN` 移至 sidecar，一次解決最嚴重的安全風險

---

## 需更新的規格文件


| 文件                                                                                                                                      | 修改內容                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [iClawAgent-system-design-feasibility.md](../system-design/archive/iClawAgent-system-design-feasibility.md)             | 新增 Topic 6: NemoClaw 引擎整合 + Inference Proxy Sidecar（Phase 1 內建）；Orchestrator 改為 Multi-Container 佈建；buildLlmEnvVars() 改為 buildSidecarEnvVars()；新增 NemoClaw Dockerfile 客製化 |
| [iClawAgent-c4-architecture.md](../system-design/iClawAgent-c4-architecture.md)                                 | Level 1/2 新增 NVIDIA NIM；Per-User Machine 更新為 Multi-Container（主容器 + Sidecar）；Instances 更新為雙引擎支援                                                                           |
| [iClawAgent-security-vulnerability-analysis.md](../security/iClawAgent-security-vulnerability-analysis.md) | Inference Proxy Sidecar 標記為 Phase 1 內建緩解方案（非 Phase 2）；更新 §1.1 API Key 洩漏和 Bot Token 保護方案                                                                                 |
| 新建 NemoClaw 深度研究文件                                                                                                                      | NemoClaw 架構分析、Docker 映像結構、OpenShell Privacy Router 分析、Sidecar 替代方案設計、整合策略、NVIDIA NIM 模型清單                                                                                |


---

## 關鍵風險與緩解


| 風險                                           | 嚴重度 | 緩解策略                                                                                                                                      |
| -------------------------------------------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| NemoClaw Docker 映像體積較大（含 Python + PyYAML）    | 低   | 可精簡映像，移除 blueprint runner 等 iClawAgent 不需要的部分                                                                                             |
| NemoClaw Plugin 的 OpenShell 相關命令在 Fly.io 上失敗 | 低   | 這些命令（launch/connect/eject）在 iClawAgent 環境中不會被呼叫，由 Orchestrator 統一管理                                                                       |
| NVIDIA NIM API 穩定性                           | 中   | OpenAI-compatible 端點，切換成本低；用戶可隨時在 Portal 換到其他 Provider                                                                                    |
| 維護三個 Docker Image（兩主容器 + sidecar）            | 中   | 主容器共享 `node:22-slim` base layer；sidecar 極輕量（Bun + Hono，< 15MB image）                                                                      |
| NVIDIA API Key 格式驗證                          | 低   | Portal 端驗證 `nvapi-` 前綴 + 呼叫 `/models` 端點確認有效                                                                                              |
| NemoClaw 上游版本更新                              | 中   | 鎖定 NemoClaw Plugin 版本於 Docker image tag；定期追蹤 upstream changelog                                                                           |
| Sidecar 容器故障導致推論不可用                          | 中   | `depends_on` 確保主容器啟動前 sidecar 已 healthy；sidecar health check 失敗時 Fly.io 自動重啟                                                              |
| Sidecar 增加 Per-User 資源消耗                     | 低   | Proxy 極輕量（< 20MB RAM）；相比推論本身的延遲，localhost 代理延遲可忽略（< 1ms）                                                                                  |
| Multi-Container Machine API 成熟度              | 中   | Fly.io Multi-Container 已 GA；若有問題可回退為單容器 + 環境變數注入模式                                                                                        |
| Phase 1 複雜度增加（sidecar 提前加入）                  | 中   | Sidecar 本身極簡（約 80 行）；Multi-Container Machine 配置已有成熟文件；回退方案明確                                                                              |
| `/admin/rotate-key` 端點被主容器呼叫                 | 低   | ADMIN_TOKEN 僅存於 sidecar 環境變數，主容器不知道；Orchestrator 透過 6PN 呼叫而非 localhost                                                                    |
| Codex OAuth refresh_token 集中儲存風險             | 中   | 同現有設計：AES-256 加密 + Envelope Encryption（[security-key-management.md](../system-design/security-key-management.md)） |


