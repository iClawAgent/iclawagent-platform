# iClawAgent Agent 沙箱強化設計

> **文件日期**：2026-03-19
> **設計目標**：定義 iClawAgent 專用的 Agent 沙箱策略，限制 Agent 執行危險操作（新增 Channel、讀取敏感 Token、修改系統設定），同時保留 AI 助理的核心功能
> **設計基線**：OpenClaw 原生 sandbox 機制（`src/agents/sandbox/`）+ 現有 iClawAgent 安全稽核結果
>
> 相關文件：
> - [Channel 繞過攻擊面分析](./channel-bypass-attack-surface-analysis.md)（攻擊路徑 A1, A2, A4, A5）
> - 安全性自檢結果 (not included in this public snapshot)（sandbox=off 現狀）
> - [安全性弱點分析 §3.3](./iClawAgent-security-vulnerability-analysis.md)（Agent 任意程式碼執行風險）
>
> OpenClaw 原始碼參考：
> - `openclaw/src/agents/sandbox/config.ts` — sandbox 設定解析
> - `openclaw/src/agents/sandbox/constants.ts` — 預設 allow/deny 清單
> - `openclaw/src/agents/sandbox/tool-policy.ts` — 工具存取策略
> - `openclaw/src/security/audit.ts` — 安全稽核 checkId 清單
> - `openclaw/src/infra/exec-safe-bin-runtime-policy.ts` — exec 白名單機制

## 目錄

1. [設計動機](#1-設計動機)
2. [OpenClaw Sandbox 機制分析](#2-openclaw-sandbox-機制分析)
3. [iClawAgent 沙箱策略設計](#3-iclawagent-沙箱策略設計)
4. [openclaw.json 安全設定範本](#4-openclawjson-安全設定範本)
5. [Orchestrator 佈建流程修改](#5-orchestrator-佈建流程修改)
6. [安全稽核 Baseline](#6-安全稽核-baseline)
7. [功能影響評估](#7-功能影響評估)
8. [Phase 分期路線圖](#8-phase-分期路線圖)

---

## 1. 設計動機

### 1.1 現狀問題

根據 安全性自檢結果 (not included in this public snapshot) 第 76-83 行，iClawAgent 的 OpenClaw 實例目前以以下設定運行：

| 設定 | 現值 | 風險 |
|------|------|------|
| `agents.defaults.sandbox` | `off` | Agent 在 Gateway host 上直接執行指令，無隔離 |
| `agents.defaults.runtime` | `[exec, process]` | Agent 可執行任意系統指令 |
| `agents.defaults.fs` | `[read, write, edit, apply_patch]` | Agent 可讀寫任意檔案 |
| `agents.defaults.fs.workspaceOnly` | `false` | 不限於 workspace，可存取整個檔案系統 |

這些設定使攻擊路徑 A1（`channels add` CLI）、A2（修改 `openclaw.json`）、A4（讀取 Gateway Token）、A5（讀取 Hooks Token）全部可行。

### 1.2 設計目標

在保留 AI 助理核心功能的前提下，限制以下操作：

| 需限制的操作 | 對應攻擊路徑 | 限制方式 |
|------------|-----------|---------|
| 執行 `openclaw channels *` CLI | A1 | exec 白名單排除 |
| 寫入 `~/.openclaw/openclaw.json` | A2 | fs 路徑限制 |
| 讀取 `process.env` 中的敏感 Token | A4, A5 | 環境變數過濾 |
| 讀取 `openclaw.json` 中的 Token | A4, A5 | fs 路徑限制 |
| 執行網路掃描（6PN 橫向移動） | §1.2 | 網路限制 |

---

## 2. OpenClaw Sandbox 機制分析

### 2.1 Sandbox 模式

OpenClaw 在 `src/agents/sandbox/config.ts` 中定義三種 sandbox 模式：

| 模式 | 說明 | iClawAgent 適用性 |
|------|------|:---:|
| `off` | 完全停用，Agent 在 host 上直接執行 | ❌ 不安全 |
| `non-main` | 僅非 main session 在 sandbox 中執行 | ⚠️ 主 session 仍暴露 |
| `all` | 所有 session 都在 sandbox 中執行 | ✅ 推薦 |

### 2.2 Sandbox Docker 預設值

當 sandbox 模式為 `all` 或 `non-main` 時，Docker 容器預設：

```
readOnlyRoot: true     — 根檔案系統唯讀
network: "none"        — 無網路存取
capDrop: ["ALL"]       — 移除所有 Linux capabilities
tmpfs: ["/tmp", "/var/tmp", "/run"]  — tmpfs 掛載
```

**重要**：`network: "none"` 會完全阻斷 Agent 的網路存取，包括 Telegram Bot API 呼叫。在 iClawAgent 場景中，Agent 不需要直接網路存取（LLM 請求透過 Sidecar，Telegram 回覆由 Channel plugin 處理），因此 `network: "none"` 是安全的。

### 2.3 工具存取策略（Tool Policy）

`src/agents/sandbox/constants.ts` 定義的預設工具策略：

**預設允許（Sandbox 內）**：
- `exec`, `process` — 在 sandbox 容器內執行
- `read`, `write`, `edit`, `apply_patch` — 檔案系統（受 sandbox 限制）
- `image` — 圖片處理
- `sessions_list`, `sessions_history`, `sessions_send`, `sessions_spawn`, `sessions_yield` — Session 管理
- `subagents`, `session_status` — 子 Agent

**預設拒絕（Sandbox 內）**：
- `browser`, `canvas` — 瀏覽器/畫布
- `nodes` — 節點管理
- `cron` — 排程任務
- `gateway` — Gateway 管理
- 所有 Channel ID（`whatsapp`, `telegram`, `discord` 等） — Channel 工具

### 2.4 Exec 白名單機制

`src/infra/exec-safe-bin-runtime-policy.ts` 提供精細的指令控制：

- **SafeBins**：預定義的安全二進位檔案清單（`jq`, `cut`, `uniq`, `head`, `tail`, `tr`, `wc` 等）
- **SafeBinTrustedDirs**：信任的路徑目錄（預設 `/bin`, `/usr/bin`）
- **SafeBinProfiles**：每個二進位檔案的允許參數 profile
- **Exec Allowlist**：明確允許的指令路徑/模式，支援 `allow-once` 和 `allow-always`

### 2.5 Gateway HTTP Tool Deny

`src/security/dangerous-tools.ts` 定義的 HTTP 工具拒絕清單：

```typescript
const DEFAULT_GATEWAY_HTTP_TOOL_DENY = [
  "sessions_spawn",     // RCE via remote agent spawning
  "sessions_send",      // Cross-session injection
  "cron",               // Persistent automation
  "gateway",            // Gateway reconfiguration
  "whatsapp_login",     // Interactive setup
];
```

---

## 3. iClawAgent 沙箱策略設計

### 3.1 策略總覽

```mermaid
flowchart TB
    subgraph sandboxPolicy ["iClawAgent Sandbox Policy"]
        direction TB
        MODE["sandbox.mode = all\n所有 session 都在 Docker 容器中執行"]
        
        subgraph tools ["工具存取策略"]
            ALLOW["允許：read, write, edit,\napply_patch, image,\nsession_status"]
            DENY["拒絕：gateway, cron, nodes,\nbrowser, canvas,\n所有 channel 工具"]
        end
        
        subgraph exec ["Exec 策略"]
            SAFEBINS["安全指令白名單\njq, curl, rg, head, tail..."]
            BLOCKED["封鎖指令\nopenclaw, node dist/index.js"]
        end
        
        subgraph fs ["檔案系統策略"]
            FSALLOW["允許讀寫：workspace/"]
            FSDENY["唯讀：~/.openclaw/\n禁止：openclaw.json"]
        end
    end
```

### 3.2 Sandbox 模式選擇

**推薦**：`sandbox.mode = "all"`

理由：
1. iClawAgent 的 Agent 不需要在 host 上直接執行指令
2. Sandbox Docker 容器的 `readOnlyRoot: true` + `network: "none"` 可有效限制攻擊面
3. LLM 請求透過 Sidecar（localhost:8080），不受 `network: "none"` 影響（但需要驗證 localhost 是否可達）

**注意**：如果 `network: "none"` 阻斷了 Agent 對 localhost:8080（Sidecar）的存取，需要使用 Docker `--network` 設定或 Fly.io 的容器間通訊機制。

**替代方案**：如果 `sandbox.mode = "all"` 在 Fly Multi-Container Machine 中有技術限制（Docker-in-Docker），使用 host sandbox 模式搭配嚴格的 exec/fs 限制。

### 3.3 工具存取策略

| 工具 | 策略 | 理由 |
|------|:---:|------|
| `read` | ✅ 允許 | Agent 核心功能：讀取檔案 |
| `write` | ✅ 允許（受限） | Agent 核心功能：寫入 workspace 內的檔案 |
| `edit` | ✅ 允許（受限） | Agent 核心功能：編輯 workspace 內的檔案 |
| `apply_patch` | ✅ 允許（受限） | Agent 核心功能：套用 patch |
| `exec` | ⚠️ 限制 | 允許安全指令，封鎖 `openclaw` CLI |
| `process` | ⚠️ 限制 | 同 exec |
| `image` | ✅ 允許 | 圖片處理功能 |
| `session_status` | ✅ 允許 | Agent 狀態查詢 |
| `gateway` | ❌ 拒絕 | 防止 Agent 修改 Gateway 設定 |
| `cron` | ❌ 拒絕 | 防止 Agent 建立持久排程 |
| `nodes` | ❌ 拒絕 | 防止節點管理 |
| `browser` | ❌ 拒絕 | 非核心功能，減少攻擊面 |
| `canvas` | ❌ 拒絕 | 非核心功能 |
| `sessions_spawn` | ❌ 拒絕 | 防止遠端 Agent spawning |
| `sessions_send` | ❌ 拒絕 | 防止跨 session 注入 |
| `telegram` | ❌ 拒絕 | Channel 工具由 plugin 管理，Agent 不應直接操作 |
| `discord` | ❌ 拒絕 | 同上 |
| （所有其他 channel） | ❌ 拒絕 | 同上 |

### 3.4 Exec 指令限制策略

**方案**：使用 OpenClaw 的 `exec.security = "allowlist"` 模式，僅允許白名單中的指令。

**允許的指令（safeBins + 自訂）**：

```
# 文字處理
jq, cut, uniq, head, tail, tr, wc, sort, grep, awk, sed

# 搜尋
rg (ripgrep), find, which

# 檔案操作
cat, ls, cp, mv, mkdir, rm, touch, chmod, file, stat

# 網路工具（受限）
curl（僅限 localhost:8080，用於 LLM 測試）

# 開發工具
git, python3, node（受限模式）
```

**封鎖的指令**：

| 指令 | 封鎖理由 |
|------|---------|
| `openclaw` | 防止 `channels add`、`config` 等管理指令 |
| `node dist/index.js` | OpenClaw CLI 的替代呼叫方式 |
| `env`, `printenv` | 防止讀取環境變數中的敏感 Token |
| `set` | bash 的 `set` 可顯示環境變數 |
| `nmap`, `nc`, `netcat` | 防止網路掃描（6PN 橫向移動） |
| `wget` | 外部下載控制 |
| `ssh`, `telnet` | 防止遠端連線 |
| `docker`, `podman` | 防止容器操作 |

### 3.5 檔案系統限制策略

| 路徑 | 權限 | 說明 |
|------|:---:|------|
| `~/.openclaw/workspace/` | 讀寫 | Agent 的工作目錄 |
| `~/.openclaw/openclaw.json` | **禁止** | 防止 Agent 讀取 Token 或修改 Channel 設定 |
| `~/.openclaw/credentials/` | **禁止** | 防止 Agent 讀取 OAuth Token |
| `~/.openclaw/` (其他) | 唯讀 | 允許讀取日誌等 |
| `/home/node/` | 讀寫 | Node.js 使用者目錄 |
| `/tmp/` | 讀寫 | 暫存檔案 |
| `/proc/*/environ` | **禁止** | 防止透過 /proc 讀取環境變數 |

**實作方式**：

當 `sandbox.mode = "all"` 時，透過 Docker bind mount 控制：
- Workspace 目錄以 `rw` 掛載
- `openclaw.json` 和 `credentials/` 不掛載到 sandbox 容器中

當 `sandbox.mode = "off"`（fallback）時，透過 `fs.workspaceOnly = true` + 自訂路徑限制。

### 3.6 環境變數保護

**現有風險**：Agent 可透過 `process.env` 讀取以下敏感變數：

| 變數 | 內容 | 風險 |
|------|------|------|
| `OPENCLAW_GATEWAY_TOKEN` | Gateway 認證 Token | 攻擊路徑 A4 |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot Token | 攻擊路徑 A6 |

**防護方案**：

1. **Sandbox 模式**：Docker 容器啟動時不注入敏感環境變數。Sidecar 已處理 LLM API Key 隔離，Gateway Token 和 Bot Token 同樣不應注入到 sandbox 容器
2. **Host 模式 Fallback**：如果使用 host sandbox，透過 OpenClaw 的工具策略限制 `exec` 工具不允許執行 `env`、`printenv`、讀取 `/proc/*/environ`

---

## 4. openclaw.json 安全設定範本

以下為 iClawAgent 佈建時應注入的安全相關設定：

```json5
{
  agents: {
    defaults: {
      // Sandbox 模式：所有 session 都在 Docker 容器中執行
      sandbox: "all",

      // 工具存取策略
      tools: {
        sandbox: {
          tools: {
            allow: [
              "read", "write", "edit", "apply_patch",
              "exec", "process",
              "image", "session_status"
            ],
            deny: [
              "gateway", "cron", "nodes",
              "browser", "canvas",
              "sessions_spawn", "sessions_send",
              "telegram", "discord", "slack", "whatsapp",
              "signal", "line", "irc", "matrix",
              "msteams", "googlechat", "mattermost",
              "feishu", "imessage", "bluebubbles",
              "nextcloud-talk", "nostr", "tlon",
              "synology-chat", "zalo", "zalouser"
            ]
          }
        }
      },

      // 檔案系統策略
      fs: {
        workspaceOnly: true
      },

      // 模型設定
      model: "claude-sonnet-4-20250514",
      thinking: "brief"
    }
  },

  // Gateway 安全設定
  gateway: {
    controlUi: {
      enabled: false,
      dangerouslyDisableDeviceAuth: false
    },
    auth: {
      rateLimit: {
        maxAttempts: 10,
        windowMs: 60000,
        lockoutMs: 300000
      }
    }
  },

  // Hooks 安全設定
  hooks: {
    enabled: true,
    allowedAgentIds: ["iclawagent-1"],
    allowRequestSessionKey: false
  },

  // Channel 設定（僅 Telegram）
  channels: {
    telegram: {
      dmPolicy: "open",
      allowFrom: ["*"]
    }
  }
}
```

### 4.1 Sandbox Docker 覆寫設定（如果支援 Docker-in-Docker）

```json5
{
  agents: {
    defaults: {
      sandbox: "all",
      sandboxDocker: {
        readOnlyRoot: true,
        network: "none",
        capDrop: ["ALL"],
        tmpfs: ["/tmp", "/var/tmp", "/run"],
        // 工作目錄掛載
        binds: [
          "/home/node/.openclaw/workspace:/workspace:rw"
        ]
        // 注意：不掛載 openclaw.json 和 credentials/
      }
    }
  }
}
```

### 4.2 Host Sandbox Fallback 設定（不支援 Docker-in-Docker 時）

如果 Fly Multi-Container Machine 不支援 Docker-in-Docker，使用以下 host sandbox 設定：

```json5
{
  agents: {
    defaults: {
      sandbox: "off",
      
      // 嚴格的 exec 策略
      tools: {
        exec: {
          security: "allowlist",
          allowlist: [
            "/usr/bin/jq", "/usr/bin/rg", "/usr/bin/git",
            "/usr/bin/head", "/usr/bin/tail", "/usr/bin/cat",
            "/usr/bin/ls", "/usr/bin/find", "/usr/bin/wc",
            "/usr/bin/sort", "/usr/bin/uniq", "/usr/bin/cut",
            "/usr/bin/tr", "/usr/bin/grep", "/usr/bin/sed",
            "/usr/bin/awk", "/usr/bin/mkdir", "/usr/bin/cp",
            "/usr/bin/mv", "/usr/bin/rm", "/usr/bin/touch",
            "/usr/bin/file", "/usr/bin/stat", "/usr/bin/chmod"
          ]
        },

        // 工具 deny list
        sandbox: {
          tools: {
            deny: [
              "gateway", "cron", "nodes",
              "browser", "canvas",
              "sessions_spawn", "sessions_send",
              "telegram", "discord", "slack", "whatsapp",
              "signal", "line", "irc", "matrix",
              "msteams", "googlechat", "mattermost",
              "feishu", "imessage", "bluebubbles",
              "nextcloud-talk", "nostr", "tlon",
              "synology-chat", "zalo", "zalouser"
            ]
          }
        }
      },

      fs: {
        workspaceOnly: true
      }
    }
  }
}
```

---

## 5. Orchestrator 佈建流程修改

### 5.1 佈建時序圖修改

```mermaid
sequenceDiagram
    participant ORCH as Orchestrator
    participant FLY as Fly API
    participant MC as Machine
    participant SP as Sidecar

    Note over ORCH,MC: 現有流程（不變）
    ORCH->>FLY: Create Volume + Create Machine
    ORCH->>MC: exec onboard + channels add telegram

    Note over ORCH,MC: 新增：安全設定注入
    ORCH->>MC: config.patch — 注入安全設定
    Note over MC: 設定 sandbox、tool policy、<br/>fs 限制、gateway 安全選項

    Note over ORCH,SP: 新增：Sidecar 配額初始化
    ORCH->>SP: POST /admin/quota-sync
    
    ORCH->>MC: restart + health check
```

### 5.2 config.patch 安全設定注入

在佈建流程的 Step 7（Config patch）中，合併安全設定：

```typescript
const securityConfigPatch = {
  agents: {
    defaults: {
      sandbox: "all",  // 或 "off"（fallback）
      tools: {
        sandbox: {
          tools: {
            deny: [
              "gateway", "cron", "nodes", "browser", "canvas",
              "sessions_spawn", "sessions_send",
              // 所有 channel 工具 ID
              ...ALL_CHANNEL_IDS,
            ]
          }
        }
      },
      fs: { workspaceOnly: true }
    }
  },
  gateway: {
    controlUi: { enabled: false, dangerouslyDisableDeviceAuth: false },
    auth: { rateLimit: { maxAttempts: 10, windowMs: 60000, lockoutMs: 300000 } }
  }
};

const configPatch = {
  ...existingConfigPatch,     // 現有的 webhook + hooks + models
  ...securityConfigPatch,     // 新增的安全設定
};
```

### 5.3 環境變數清理

修改 Machine 建立時的環境變數注入：

```typescript
env: {
  HOME: "/home/node",
  OPENCLAW_GATEWAY_TOKEN: gatewayToken,
  // 移除：TELEGRAM_BOT_TOKEN（Phase 1 Sidecar 代發後不再需要）
  // 注意：gatewayToken 仍需注入（Gateway 自身需要），
  // 但 sandbox 容器不應繼承此變數
}
```

---

## 6. 安全稽核 Baseline

### 6.1 iClawAgent 安全稽核目標

佈建完成後，`openclaw security audit --deep` 應滿足以下 baseline：

| checkId | 期望結果 | 說明 |
|---------|---------|------|
| `sandbox.docker_config_mode_off` | ❌ 不應觸發 | sandbox 應啟用 |
| `gateway.control_ui.device_auth_disabled` | ❌ 不應觸發 | Control UI 應停用 |
| `gateway.auth_no_rate_limit` | ❌ 不應觸發 | 應設定 rate limit |
| `hooks.allowed_agent_ids_unrestricted` | ❌ 不應觸發 | 應限制 Agent ID |
| `hooks.request_session_key_enabled` | ❌ 不應觸發 | 應停用外部 session key |
| `security.trust_model.multi_user_heuristic` | ⚠️ 允許（info） | Telegram DM open 是設計需求 |
| `tools.exec.host_sandbox_no_sandbox_defaults` | ❌ 不應觸發 | sandbox=all 時不適用 |
| `config.insecure_or_dangerous_flags` | ❌ 不應觸發 | 不應有危險 flag |

### 6.2 Orchestrator 佈建後驗證

在佈建流程的 Health Check 階段加入安全稽核驗證：

```typescript
async function verifySecurityBaseline(machineId: string) {
  const auditResult = await flyExec(FLY_APP, machineId, [
    "node", "dist/index.js", "security", "audit", "--json"
  ]);
  const report = JSON.parse(auditResult);
  
  const criticalFindings = report.findings.filter(
    (f: any) => f.severity === "critical"
  );
  if (criticalFindings.length > 0) {
    throw new Error(
      `Security baseline failed: ${criticalFindings.map((f: any) => f.checkId).join(", ")}`
    );
  }
}
```

---

## 7. 功能影響評估

### 7.1 Agent 核心功能的影響

| 功能 | 影響 | 緩解措施 |
|------|:---:|---------|
| AI 對話 | ✅ 無影響 | LLM 請求透過 Sidecar，不受 sandbox 影響 |
| 檔案讀寫 | ⚠️ 受限 | 僅限 workspace 目錄；如需讀取其他路徑，可透過 Skill 機制 |
| 程式碼執行 | ⚠️ 受限 | 白名單模式，僅允許安全指令 |
| Google Calendar Skill | ✅ 無影響 | Skill 由 OpenClaw 主容器直接執行，不受 sandbox 限制 |
| 網頁搜尋 | ⚠️ 受限 | `browser` 工具被拒絕；可透過 Skill 或 Tool plugin 提供 |
| 圖片處理 | ✅ 無影響 | `image` 工具允許 |

### 7.2 已知限制

1. **Docker-in-Docker 問題**：Fly Multi-Container Machine 本身已是容器化的 Firecracker VM，sandbox 的 Docker 容器可能需要特殊配置
2. **localhost 存取**：sandbox 容器的 `network: "none"` 可能阻斷對 Sidecar（localhost:8080）的存取，需要測試
3. **Skill 執行**：某些 Skill 可能需要 exec 權限，需要在白名單中加入 Skill 的執行路徑

### 7.3 Phase 0 最小可行方案

如果 Docker sandbox 有技術限制，Phase 0 可先使用以下最小限制：

```json5
{
  agents: {
    defaults: {
      sandbox: "off",
      fs: { workspaceOnly: true },
      tools: {
        sandbox: {
          tools: {
            deny: ["gateway", "cron", "nodes", "sessions_spawn", "sessions_send",
                   "telegram", "discord", "slack", "whatsapp", "signal",
                   "line", "irc", "matrix", "msteams", "googlechat",
                   "mattermost", "feishu", "imessage", "bluebubbles",
                   "nextcloud-talk", "nostr", "tlon", "synology-chat",
                   "zalo", "zalouser"]
          }
        }
      }
    }
  },
  gateway: {
    controlUi: { enabled: false }
  }
}
```

這至少能：
- 透過 `fs.workspaceOnly=true` 阻斷 A2（修改 openclaw.json）
- 透過 tool deny list 阻斷 Channel 工具的直接使用
- 停用 Control UI 阻斷 A3

但 A1（exec `openclaw channels add`）和 A4/A5（env 讀取）仍需額外限制。

---

## 8. Phase 分期路線圖

### Phase 0：最小安全加固

| 項目 | 說明 | 複雜度 |
|------|------|:------:|
| `gateway.controlUi.enabled = false` | 停用 Control UI | 低 |
| `fs.workspaceOnly = true` | 限制檔案系統存取 | 低 |
| Tool deny list（Channel 工具） | 拒絕所有 Channel 工具 | 低 |
| `gateway.auth.rateLimit` 設定 | Gateway 認證 rate limit | 低 |
| `hooks.allowedAgentIds` 限制 | 限制可觸發的 Agent ID | 低 |

### Phase 1：完整沙箱化

| 項目 | 說明 | 複雜度 |
|------|------|:------:|
| Sandbox 模式評估 | 測試 Fly Machine 的 Docker-in-Docker 支援 | 中 |
| Exec allowlist 設定 | 白名單模式 + 安全指令清單 | 中 |
| 環境變數保護 | sandbox 容器不繼承敏感 env | 中 |
| 安全稽核 Baseline 驗證 | 佈建後自動驗證 | 中 |
| Orchestrator 佈建流程修改 | 注入安全設定 | 低 |

### Phase 2：進階隔離

| 項目 | 說明 |
|------|------|
| seccomp/AppArmor profile | 系統呼叫層級的限制 |
| Per-user Fly App 隔離 | 6PN 網路級隔離（防止橫向移動） |
| 動態 Skill 權限 | Skill 安裝時的安全審查 |
