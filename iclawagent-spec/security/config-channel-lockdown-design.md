# OpenClaw 設定與 Channel 鎖定機制設計

> **文件日期**：2026-03-19
> **設計目標**：防止未經授權的 Channel 新增和設定變更，確保 OpenClaw 實例僅使用 iClawAgent 授權的 Channel（Telegram）
> **設計基線**：OpenClaw config.patch 機制（`src/gateway/server-methods/config.ts`）+ Fly Volume 掛載
>
> 相關文件：
> - [Channel 繞過攻擊面分析](./channel-bypass-attack-surface-analysis.md)（攻擊路徑 A1-A4）
> - [Agent 沙箱強化設計](./agent-sandbox-hardening-design.md)（sandbox 層防護）
> - [系統設計可行性分析 §3.3](../system-design/archive/iClawAgent-system-design-feasibility.md)（config.patch 流程）
> - [C4 架構](../system-design/iClawAgent-c4-architecture.md)（Orchestrator → OpenClaw config.patch RPC）
>
> OpenClaw 原始碼參考：
> - `openclaw/src/gateway/server-methods/config.ts` — config.patch/set/apply handlers
> - `openclaw/src/config/config.ts` — writeConfigFile 流程
> - `openclaw/src/config/merge-patch.ts` — merge-patch 語意
> - `openclaw/src/config/io.ts` — 設定檔 I/O
> - `openclaw/src/config/types.channels.ts` — Channel 設定型別
> - `openclaw/src/commands/channels/add.ts` — channels add CLI

## 目錄

1. [設計動機](#1-設計動機)
2. [OpenClaw Config 機制分析](#2-openclaw-config-機制分析)
3. [Channel Whitelist 機制設計](#3-channel-whitelist-機制設計)
4. [Config 寫入保護設計](#4-config-寫入保護設計)
5. [Control UI 與 Hooks API 鎖定](#5-control-ui-與-hooks-api-鎖定)
6. [Orchestrator 佈建與設定同步修改](#6-orchestrator-佈建與設定同步修改)
7. [Phase 分期路線圖](#7-phase-分期路線圖)

---

## 1. 設計動機

### 1.1 為什麼需要設定鎖定

即使有 Agent 沙箱（[文件 3](./agent-sandbox-hardening-design.md)）和 Sidecar 配額（[文件 2](./sidecar-quota-gateway-design.md)），仍有以下場景需要設定層的保護：

1. **Sandbox 繞過**：如果 sandbox 有技術限制（如 Fly Machine 不支援 Docker-in-Docker），Agent 可能仍有 exec 權限
2. **Orchestrator 協議攻擊**：如果攻擊者取得 Gateway Token，可透過 WebSocket RPC 發送 config.patch
3. **設定漂移**：即使正常使用，config.patch 也可能意外改變 channel 設定
4. **縱深防禦**：多層防護確保單一層失效時仍有保護

### 1.2 防禦目標

| 攻擊路徑 | 設定鎖定的防禦機制 |
|---------|----------------|
| A1 — `channels add` CLI | Channel whitelist 驗證 + config 寫入攔截 |
| A2 — 修改 `openclaw.json` | 檔案寫入保護（Volume 掛載策略或 config 簽名） |
| A3 — Control UI | 停用 Control UI |
| A4 — config.patch RPC | Channel whitelist 驗證 |

---

## 2. OpenClaw Config 機制分析

### 2.1 config.patch 處理流程

根據 `src/gateway/server-methods/config.ts` 第 354-475 行：

```mermaid
flowchart TD
    REQ["config.patch 請求\n{raw: JSON5 string, baseHash}"]
    
    REQ --> VALIDATE["assertValidParams\n驗證 RPC 參數格式"]
    VALIDATE --> SNAPSHOT["readConfigFileSnapshotForWrite\n讀取當前 config + baseHash"]
    SNAPSHOT --> BASEHASH["requireConfigBaseHash\n樂觀鎖檢查（防並行衝突）"]
    BASEHASH --> PARSE["parseConfigJson5\n解析 JSON5 字串"]
    PARSE --> MERGE["applyMergePatch\n合併 patch 到現有 config"]
    MERGE --> RESTORE["restoreRedactedValues\n還原被遮蔽的敏感值"]
    RESTORE --> MIGRATE["applyLegacyMigrations\n套用遷移"]
    MIGRATE --> SCHEMA["validateConfigObjectWithPlugins\nJSON Schema 驗證"]

    SCHEMA -->|"驗證失敗"| REJECT["回傳錯誤"]
    SCHEMA -->|"驗證通過"| WRITE["writeConfigFile\n寫入 openclaw.json"]
    WRITE --> RESTART["scheduleGatewaySigusr1Restart\n重啟 Gateway"]
```

**安全缺口所在**：`validateConfigObjectWithPlugins()` 只做 JSON Schema 結構驗證。它檢查：
- 欄位型別是否正確
- 必填欄位是否存在
- 值是否在允許範圍內

**它不檢查**：
- 是否允許新增此 Channel
- Channel 設定是否由授權的 Orchestrator 發起
- config 變更是否經過簽名驗證

### 2.2 writeConfigFile 流程

`src/config/config.ts` 中的 `writeConfigFile()`：

1. 序列化 config 物件為 JSON
2. 寫入 `~/.openclaw/openclaw.json`（由 `resolveConfigPath()` 解析）
3. 觸發 config 變更事件

**寫入無條件成功**：只要程序有檔案寫入權限，config 就會被覆寫。沒有任何簽名或完整性驗證。

### 2.3 channels add CLI 流程

`src/commands/channels/add.ts` 的流程最終也是呼叫 `writeConfigFile()`，同樣沒有 Channel 限制。

### 2.4 ChannelsConfig 型別

`src/config/types.channels.ts`：

```typescript
export type ChannelsConfig = {
  defaults?: ChannelDefaultsConfig;
  modelByChannel?: ChannelModelByChannelConfig;
  whatsapp?: WhatsAppConfig;
  telegram?: TelegramConfig;
  discord?: DiscordConfig;
  irc?: IrcConfig;
  googlechat?: GoogleChatConfig;
  slack?: SlackConfig;
  signal?: SignalConfig;
  imessage?: IMessageConfig;
  msteams?: MSTeamsConfig;
  [key: string]: any;  // 動態 key — 任何 channel 都可以加入
};
```

`[key: string]: any` 允許任何動態 Channel key，JSON Schema 驗證不會阻止新增未知的 Channel。

---

## 3. Channel Whitelist 機制設計

### 3.1 設計概念

在 `openclaw.json` 中新增 `security.allowedChannels` 欄位，在 config 寫入前驗證 channel 設定是否在白名單中。

### 3.2 Config Schema 擴充

```json5
{
  security: {
    // Channel 白名單：僅允許這些 Channel 被配置
    // 空陣列 = 不允許任何 Channel
    // 未設定 = 不限制（向後相容）
    allowedChannels: ["telegram"],

    // Config 保護模式
    // "none" = 不限制（向後相容）
    // "whitelist" = 僅允許白名單中的 Channel
    // "locked" = 完全鎖定，不允許任何 Channel 變更
    channelPolicy: "whitelist",

    // 鎖定的 config 路徑（不允許透過 config.patch 修改）
    lockedPaths: [
      "security",           // 防止修改安全設定本身
      "gateway.controlUi",  // 防止重新啟用 Control UI
      "hooks.token",        // 防止變更 Hooks Token
      "hooks.enabled"       // 防止停用 Hooks（如果需要）
    ]
  }
}
```

### 3.3 驗證邏輯插入點

在 `config.patch` handler 的 `validateConfigObjectWithPlugins()` 之後、`writeConfigFile()` 之前，加入 Channel whitelist 驗證：

```mermaid
flowchart TD
    SCHEMA["validateConfigObjectWithPlugins\n（現有 Schema 驗證）"]
    SCHEMA --> CHANNEL["validateChannelWhitelist\n（新增：Channel 白名單驗證）"]
    CHANNEL --> LOCKED["validateLockedPaths\n（新增：鎖定路徑驗證）"]
    
    CHANNEL -->|"新增未授權 Channel"| REJECT["回傳錯誤:\nchannel 'discord' is not allowed\nby security.allowedChannels"]
    
    LOCKED -->|"修改鎖定路徑"| REJECT2["回傳錯誤:\npath 'security' is locked"]
    
    LOCKED -->|"驗證通過"| WRITE["writeConfigFile"]
```

### 3.4 驗證邏輯實作設計

```typescript
function validateChannelWhitelist(
  prevConfig: OpenClawConfig,
  nextConfig: OpenClawConfig,
): { ok: true } | { ok: false; error: string } {
  const policy = nextConfig.security?.channelPolicy;
  if (!policy || policy === "none") {
    return { ok: true };
  }

  const allowedChannels = new Set(nextConfig.security?.allowedChannels ?? []);
  if (allowedChannels.size === 0 && policy === "whitelist") {
    return { ok: true }; // 未設定白名單，不限制
  }

  const prevChannelKeys = new Set(Object.keys(prevConfig.channels ?? {}));
  const nextChannelKeys = new Set(Object.keys(nextConfig.channels ?? {}));

  // 檢查是否有新增的 Channel
  for (const key of nextChannelKeys) {
    if (!prevChannelKeys.has(key) && !allowedChannels.has(key)) {
      return {
        ok: false,
        error: `channel '${key}' is not allowed by security.allowedChannels; `
             + `allowed: [${Array.from(allowedChannels).join(", ")}]`
      };
    }
  }

  // 如果 policy 是 "locked"，連現有 Channel 的設定也不允許變更
  if (policy === "locked") {
    for (const key of nextChannelKeys) {
      const prev = JSON.stringify((prevConfig.channels as any)?.[key]);
      const next = JSON.stringify((nextConfig.channels as any)?.[key]);
      if (prev !== next) {
        return {
          ok: false,
          error: `channel '${key}' configuration is locked by security.channelPolicy`
        };
      }
    }
  }

  return { ok: true };
}

function validateLockedPaths(
  prevConfig: OpenClawConfig,
  nextConfig: OpenClawConfig,
): { ok: true } | { ok: false; error: string } {
  const lockedPaths = prevConfig.security?.lockedPaths ?? [];
  if (lockedPaths.length === 0) {
    return { ok: true };
  }

  for (const path of lockedPaths) {
    const prevValue = getNestedValue(prevConfig, path);
    const nextValue = getNestedValue(nextConfig, path);
    if (JSON.stringify(prevValue) !== JSON.stringify(nextValue)) {
      return {
        ok: false,
        error: `path '${path}' is locked by security.lockedPaths and cannot be modified via config.patch`
      };
    }
  }

  return { ok: true };
}
```

### 3.5 Channel Whitelist 的保護

**問題**：如果攻擊者可以先修改 `security.allowedChannels`（加入 Discord），再新增 Discord Channel，白名單就失效了。

**解法**：`security` 路徑本身必須在 `lockedPaths` 中，形成自我保護：

```json5
{
  security: {
    allowedChannels: ["telegram"],
    channelPolicy: "whitelist",
    lockedPaths: [
      "security"  // 保護 security 設定本身不被修改
    ]
  }
}
```

**額外保護**：`security.lockedPaths` 的驗證應使用 `prevConfig`（修改前的設定）中的值，而非 `nextConfig`（修改後的設定）。這樣即使 patch 嘗試修改 `lockedPaths`，驗證仍使用原始的鎖定路徑。

### 3.6 實作選項：OpenClaw 上游 vs iClawAgent 層

| 實作方式 | 優點 | 缺點 |
|---------|------|------|
| **OpenClaw 上游 PR** | 所有 OpenClaw 用戶受益；config.patch handler 中原生支援 | 需要上游合併，時間不可控 |
| **iClawAgent Orchestrator 層** | 完全可控；不依賴上游 | 僅保護 config.patch RPC，不保護 channels add CLI 和直接檔案寫入 |
| **OpenClaw Plugin** | 利用 plugin 機制擴充驗證邏輯 | 需要研究 plugin 是否能攔截 config 寫入 |

**建議**：Phase 1 優先在 Orchestrator 層實作（搭配 sandbox 限制阻斷 CLI 和檔案寫入），Phase 2 向 OpenClaw 上游提交 PR。

---

## 4. Config 寫入保護設計

### 4.1 方案 A：Fly Volume 掛載策略

利用 Fly Multi-Container Machine 的 Volume 掛載機制，將 `openclaw.json` 對主容器設為唯讀：

```mermaid
flowchart LR
    subgraph volume ["Fly Volume (NVMe SSD)"]
        CONFIG["openclaw.json"]
        WORKSPACE["workspace/"]
        CREDS["credentials/"]
    end

    subgraph main ["主容器：OpenClaw"]
        OC_CONFIG["~/.openclaw/openclaw.json\n(read-only bind mount)"]
        OC_WS["~/.openclaw/workspace/\n(read-write bind mount)"]
    end

    subgraph sidecar ["Sidecar"]
        SP["Inference Proxy"]
    end

    CONFIG -->|"ro"| OC_CONFIG
    WORKSPACE -->|"rw"| OC_WS
```

**限制**：Fly.io Multi-Container Machine 的 Volume 掛載是整個 Volume 掛載到指定路徑，無法對單一檔案做不同的權限控制。需要重新設計 Volume 目錄結構。

**目錄結構重設計**：

```
/data/                      # Fly Volume 掛載點
├── config/                 # Config 目錄（主容器 ro，Orchestrator rw）
│   └── openclaw.json
├── workspace/              # Workspace 目錄（主容器 rw）
│   └── ...
└── credentials/            # Credentials 目錄（主容器 ro）
    └── oauth.json
```

主容器掛載：
- `/data/config` → `~/.openclaw/` (ro)
- `/data/workspace` → `~/.openclaw/workspace/` (rw)

**可行性**：需要測試 Fly Multi-Container Machine 是否支援對同一 Volume 的不同子目錄做不同權限的掛載。

### 4.2 方案 B：Config 簽名機制

Orchestrator 在寫入 config 時加入數位簽名，OpenClaw Gateway 在載入 config 時驗證簽名：

```mermaid
sequenceDiagram
    participant ORCH as Orchestrator
    participant OC as OpenClaw Gateway
    
    Note over ORCH: 設定變更時
    ORCH->>ORCH: 產生 config patch
    ORCH->>ORCH: 計算 signature = HMAC-SHA256(config_json, SIGNING_KEY)
    ORCH->>OC: config.patch { raw: config_json, signature: "abc123..." }
    
    Note over OC: config.patch handler
    OC->>OC: 驗證 signature
    alt 簽名有效
        OC->>OC: writeConfigFile()
    else 簽名無效或缺失
        OC-->>ORCH: 拒絕：invalid config signature
    end
```

**實作要點**：
- Signing Key 存在 Sidecar 環境變數或 Orchestrator 的 Fly Secret 中
- OpenClaw Gateway 從環境變數讀取 `CONFIG_SIGNING_KEY`
- 簽名驗證在 `writeConfigFile()` 前執行
- `channels add` CLI 也需要簽名（或直接禁用）

**限制**：需要 OpenClaw 上游修改以支援 config 簽名驗證，短期內不可行。

### 4.3 方案 C：Config 變更監控（偵測 + 修復）

不阻止 config 變更，而是透過監控偵測未授權的變更並自動修復：

```mermaid
sequenceDiagram
    participant OC as OpenClaw
    participant ORCH as Orchestrator
    
    Note over OC: config 被未授權修改<br/>（如 Agent 加入 Discord channel）
    
    loop 每 30 秒健康檢查
        ORCH->>OC: WebSocket RPC: config.get
        OC-->>ORCH: 返回當前 config
        ORCH->>ORCH: 比對 config 與期望狀態
        alt 偵測到未授權變更
            ORCH->>OC: config.patch — 還原為期望狀態
            ORCH->>ORCH: 記錄安全事件告警
        end
    end
```

**優點**：不需要 OpenClaw 上游修改；純粹在 Orchestrator 層實作。

**缺點**：有時間窗口（最多 30 秒）攻擊者可以使用未授權的 Channel。搭配 Sidecar 配額閘道可緩解此問題。

**建議**：Phase 1 使用方案 C（監控 + 修復），搭配 sandbox 限制和 Sidecar 配額作為多層防護。Phase 2 推動方案 A 或 B。

---

## 5. Control UI 與 Hooks API 鎖定

### 5.1 Control UI 停用

**設定**：

```json5
{
  gateway: {
    controlUi: {
      enabled: false
    }
  }
}
```

**額外保護**：將 `gateway.controlUi` 路徑加入 `security.lockedPaths`，防止透過 config.patch 重新啟用。

**驗證**：安全稽核 checkId `gateway.control_ui.device_auth_disabled` 不應觸發（因為 UI 已停用）。

### 5.2 Hooks API 安全強化

**現有問題**：
- Hooks Token 存在 `openclaw.json` 和環境變數中，Agent 可讀取
- 取得 Token 後可無限觸發 Agent

**Phase 1 強化措施**：

1. **限制 Hooks 的允許 Agent ID**：

```json5
{
  hooks: {
    enabled: true,
    token: "${HOOKS_TOKEN}",
    allowedAgentIds: ["iclawagent-1"],
    allowRequestSessionKey: false,
    allowedSessionKeyPrefixes: ["hook:gatekeeper:"]
  }
}
```

2. **Session Key 前綴限制**：僅允許 `hook:gatekeeper:` 前綴的 session key，阻止來自非 Gatekeeper 的 Hooks 呼叫。

3. **Hooks Token 移至 Sidecar**（Phase 2）：

```mermaid
flowchart LR
    GK["Gatekeeper"] -->|"POST /hooks/agent\nAuth: Bearer HOOKS_TOKEN"| OC["OpenClaw\nGateway"]
    
    subgraph phase2 ["Phase 2：Hooks Token 隔離"]
        GK2["Gatekeeper"] -->|"POST /v1/hooks/agent\nAuth: Bearer HOOKS_TOKEN"| SP["Sidecar\n(驗證 Token)"]
        SP -->|"轉發到 Gateway\n(內部 Token)"| OC2["OpenClaw\nGateway"]
    end
```

### 5.3 Gateway 公開端口移除

**Fly Machine 設定修改**：

```json
{
  "services": []
}
```

移除所有公開端口映射。Gateway 和 Webhook 僅透過 Fly 6PN 內網可達。

**健康檢查路徑**：

| 現有方式 | 修改後 |
|---------|--------|
| 公開 HTTPS `/health` | 6PN 內網 `{machine}.vm.{app}.internal:18789/health` |
| Fly Proxy health check | Fly Machine state API 替代 |

---

## 6. Orchestrator 佈建與設定同步修改

### 6.1 佈建流程安全設定注入

在現有佈建流程的 config.patch 步驟中，合併安全設定：

```typescript
const securityConfig = {
  security: {
    allowedChannels: ["telegram"],
    channelPolicy: "whitelist",
    lockedPaths: [
      "security",
      "gateway.controlUi",
      "hooks.token",
      "hooks.enabled"
    ]
  },
  gateway: {
    controlUi: { enabled: false },
    auth: {
      rateLimit: {
        maxAttempts: 10,
        windowMs: 60000,
        lockoutMs: 300000
      }
    }
  },
  hooks: {
    enabled: true,
    token: hooksToken,
    allowedAgentIds: ["iclawagent-1"],
    allowRequestSessionKey: false,
    allowedSessionKeyPrefixes: ["hook:gatekeeper:"]
  }
};
```

### 6.2 Config 漂移監控

Orchestrator Health Monitor 擴充 config 漂移檢查：

```typescript
async function checkConfigDrift(instance: Instance): Promise<ConfigDriftResult> {
  const ws = await connectGateway(instance);
  const currentConfig = await ws.send("config.get", {});
  
  const expectedChannels = new Set(["telegram"]);
  const actualChannels = new Set(
    Object.keys(currentConfig.config.channels ?? {})
      .filter(key => key !== "defaults" && key !== "modelByChannel")
  );

  const unauthorizedChannels = [...actualChannels]
    .filter(ch => !expectedChannels.has(ch));

  if (unauthorizedChannels.length > 0) {
    return {
      drifted: true,
      unauthorizedChannels,
      action: "restore"
    };
  }

  // 檢查安全設定是否被修改
  const securityIntact = 
    currentConfig.config.gateway?.controlUi?.enabled === false &&
    currentConfig.config.security?.channelPolicy === "whitelist";

  if (!securityIntact) {
    return {
      drifted: true,
      securityTampered: true,
      action: "restore"
    };
  }

  return { drifted: false };
}
```

### 6.3 自動修復流程

```mermaid
sequenceDiagram
    participant MON as Health Monitor
    participant ORCH as Orchestrator
    participant OC as OpenClaw
    participant ALERT as Alert System

    loop 每 30 秒
        MON->>OC: config.get (WebSocket RPC via 6PN)
        OC-->>MON: currentConfig
        MON->>MON: checkConfigDrift()

        alt Config 漂移偵測到
            MON->>ALERT: 發送安全告警<br/>unauthorizedChannels: ["discord"]
            MON->>ORCH: requestConfigRestore(instanceId)
            ORCH->>OC: config.patch — 還原安全設定
            ORCH->>OC: config.patch — 移除未授權 Channel
            Note over OC: Gateway restart
        end
    end
```

---

## 7. Phase 分期路線圖

### Phase 0：最小安全加固（立即執行）

| 項目 | 說明 | 複雜度 | 防禦效果 |
|------|------|:------:|---------|
| 移除公開端口映射 | Fly Machine services 設為空 | 低 | 阻斷 A3 外部存取 |
| 停用 Control UI | `gateway.controlUi.enabled=false` | 低 | 阻斷 A3 |
| Hooks 安全限制 | `allowedAgentIds` + `allowedSessionKeyPrefixes` | 低 | 限制 A5 |
| Gateway auth rate limit | `auth.rateLimit` 設定 | 低 | 防暴力猜測 |

### Phase 1：Config 保護（MVP）

| 項目 | 說明 | 複雜度 | 防禦效果 |
|------|------|:------:|---------|
| Config 漂移監控 | Orchestrator Health Monitor 擴充 | 中 | 偵測 A1-A4 |
| 自動修復機制 | 偵測到漂移後自動還原 | 中 | 修復 A1-A4 |
| Channel whitelist 驗證邏輯 | 在 Orchestrator 或 OpenClaw plugin 中實作 | 中 | 阻斷 A1-A4 |
| Security lockedPaths | 保護安全設定不被修改 | 中 | 防止白名單繞過 |
| 安全告警整合 | 漂移事件通知管理員 | 低 | 可觀測性 |

### Phase 2：深度防護

| 項目 | 說明 |
|------|------|
| OpenClaw 上游 PR：Channel whitelist | 在 config.patch handler 中原生支援 `security.allowedChannels` |
| OpenClaw 上游 PR：Config 簽名 | 支援 HMAC 簽名驗證 |
| Hooks Token 隔離至 Sidecar | Sidecar 代理 Hooks 認證 |
| Volume 子目錄權限控制 | config 目錄唯讀掛載 |
| Config 變更審計日誌 | 記錄所有 config.patch 的來源和變更內容 |
