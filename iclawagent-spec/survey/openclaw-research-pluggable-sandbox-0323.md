# OpenClaw Pluggable Sandbox 技術研究

> **調查日期**：2026-03-23
> **狀態**：已完成
> **適用系統**：iClawAgent — Agent 沙箱執行環境
> **關聯文件**：
> - `security/agent-sandbox-hardening-design.md` — Agent 沙箱強化設計
> - `security/iClawAgent-security-vulnerability-analysis.md` — 安全弱點分析
> - `security/channel-bypass-attack-surface-analysis.md` — Channel 繞過攻擊面分析
> - `system-design/iClawAgent-c4-architecture.md` — C4 系統架構圖

---

## 目錄

1. [研究背景](#1-研究背景)
2. [技術架構](#2-技術架構)
3. [Pluggable Sandbox 帶來的好處](#3-pluggable-sandbox-帶來的好處)
4. [對 iClawAgent 系統的優化潛力](#4-對-iclawagent-系統的優化潛力)
5. [實際案例分析](#5-實際案例分析)
6. [原始碼來源與技術細節](#6-原始碼來源與技術細節)

---

## 1. 研究背景

### 1.1 動機

OpenClaw 在 v2026.3.22 版本正式引入 **Pluggable Sandbox Backends** 機制，將原本硬編碼的 Docker-only 沙箱抽象為可插拔的後端架構。此變更記錄於 Release Note：

> **Sandbox/runtime**: add pluggable sandbox backends, ship an OpenShell backend with `mirror` and `remote` workspace modes, and make sandbox list/recreate/prune backend-aware instead of Docker-only.
>
> **Sandbox/SSH**: add a core SSH sandbox backend with secret-backed key, certificate, and known_hosts inputs, move shared remote exec/filesystem tooling into core, and keep OpenShell focused on sandbox lifecycle plus optional `mirror` mode.

iClawAgent 目前在 Fly.io 上為每位使用者部署獨立的 OpenClaw 實例，但根據 `security/agent-sandbox-hardening-design.md` 記載，現行沙箱設定為 `sandbox: off`，Agent 在 Gateway host 上直接執行指令，缺乏隔離。Pluggable sandbox 機制為 iClawAgent 提供了從 Docker 到 SSH/OpenShell 等多種隔離策略的選擇空間。

### 1.2 研究範圍

| 項目 | 來源 |
|------|------|
| OpenClaw Release Notes | `github.com/openclaw/openclaw/releases` (v2026.3.22) |
| OpenClaw 原始碼 | `openclaw/src/agents/sandbox/` 核心模組 |
| OpenShell Extension | `openclaw/extensions/openshell/` 插件實作 |
| Plugin SDK | `openclaw/src/plugin-sdk/sandbox.ts` |
| 官方文件 | `openclaw/docs/gateway/sandboxing.md` |
| iClawAgent 系統 | `iclawagent-app/packages/orchestrator/` |

---

## 2. 技術架構

### 2.1 架構總覽

```
┌──────────────────────────────────────────────────────────────────┐
│                     OpenClaw Gateway (Host)                      │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              Agent Runtime (Pi / Embedded Runner)         │   │
│  │                                                          │   │
│  │  resolveSandboxContext()                                  │   │
│  │       │                                                  │   │
│  │       ▼                                                  │   │
│  │  requireSandboxBackendFactory(cfg.backend)               │   │
│  │       │                                                  │   │
│  │       ▼                                                  │   │
│  │  ┌────────────────────────────────────────────┐          │   │
│  │  │     Sandbox Backend Registry (Map)          │          │   │
│  │  │                                            │          │   │
│  │  │  "docker"    → DockerSandboxBackend        │          │   │
│  │  │  "ssh"       → SshSandboxBackend           │          │   │
│  │  │  "openshell" → OpenShellSandboxBackend     │          │   │
│  │  │  "<custom>"  → (第三方插件註冊)              │          │   │
│  │  └──────────────┬─────────────────────────────┘          │   │
│  │                 │                                         │   │
│  │                 ▼                                         │   │
│  │  ┌──────────────────────────────────────────┐            │   │
│  │  │       SandboxBackendHandle (統一介面)       │            │   │
│  │  │                                          │            │   │
│  │  │  • buildExecSpec()    — 產生執行規格       │            │   │
│  │  │  • runShellCommand()  — 執行 shell 指令    │            │   │
│  │  │  • createFsBridge()   — 檔案系統橋接       │            │   │
│  │  │  • finalizeExec()     — 執行後清理         │            │   │
│  │  └──────────────────────────────────────────┘            │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                  │
│        ┌──────────┐     ┌──────────┐     ┌──────────────────┐   │
│        │  Docker   │     │   SSH    │     │    OpenShell     │   │
│        │ Container │     │  Remote  │     │  Managed Sandbox │   │
│        └──────────┘     └──────────┘     └──────────────────┘   │
└──────────────────────────────────────────────────────────────────┘
```

### 2.2 核心介面設計

Pluggable sandbox 的核心是 **策略模式（Strategy Pattern）**，透過 `SandboxBackendHandle` 介面定義統一的沙箱操作契約：

```typescript
// openclaw/src/agents/sandbox/backend.ts

type SandboxBackendHandle = {
  id: SandboxBackendId;
  runtimeId: string;
  runtimeLabel: string;
  workdir: string;
  env?: Record<string, string>;
  capabilities?: { browser?: boolean };

  buildExecSpec(params: {
    command: string;
    workdir?: string;
    env: Record<string, string>;
    usePty: boolean;
  }): Promise<SandboxBackendExecSpec>;

  finalizeExec?: (params: {
    status: "completed" | "failed";
    exitCode: number | null;
    timedOut: boolean;
    token?: unknown;
  }) => Promise<void>;

  runShellCommand(params: SandboxBackendCommandParams): Promise<SandboxBackendCommandResult>;
  createFsBridge?: (params: { sandbox: SandboxContext }) => SandboxFsBridge;
};
```

### 2.3 註冊與工廠機制

後端透過模組級 `Map` 進行註冊，並採用 **Factory + Manager** 雙重模式：

```typescript
// 註冊結構
type SandboxBackendRegistration = {
  factory: SandboxBackendFactory;   // 建立 sandbox handle
  manager?: SandboxBackendManager;  // 生命週期管理 (describe/remove)
};

// 內建後端在模組載入時自動註冊
registerSandboxBackend("docker", { factory, manager });
registerSandboxBackend("ssh",    { factory, manager });

// 插件後端在 plugin.register() 中註冊
registerSandboxBackend("openshell", { factory, manager });
```

### 2.4 後端解析流程

組態 `agents.defaults.sandbox.backend` 決定使用哪個後端，`context.ts` 中的 `resolveSandboxContext()` 負責完整的解析流程：

```
1. resolveSandboxSession()         — 判斷是否需要沙箱
2. resolveSandboxConfigForAgent()  — 合併 agent/defaults 設定
3. ensureSandboxWorkspaceLayout()  — 確保工作空間目錄
4. requireSandboxBackendFactory()  — 取得對應後端工廠
5. backendFactory(params)          — 建立 SandboxBackendHandle
6. updateRegistry()                — 更新 runtime 登錄檔
7. ensureSandboxBrowser()          — 可選：啟動瀏覽器沙箱
```

### 2.5 三種內建後端比較

| 特性 | Docker | SSH | OpenShell |
|------|--------|-----|-----------|
| **執行位置** | 本地 Docker container | 任意 SSH 可達主機 | OpenShell 託管沙箱 |
| **安裝需求** | Docker daemon | SSH key + 目標主機 | OpenShell 插件 |
| **工作區模型** | bind-mount / copy | Remote-canonical (seed once) | `mirror` / `remote` 兩種模式 |
| **網路控制** | `docker.network`（預設 `none`） | 取決於遠端主機 | 取決於 OpenShell |
| **瀏覽器沙箱** | ✅ 支援 | ❌ 不支援 | ❌ 尚未支援 |
| **Bind mounts** | `docker.binds` | N/A | N/A |
| **適用場景** | 本地開發、完整隔離 | 卸載到遠端主機 | 託管遠端沙箱 + 雙向同步 |

---

## 3. Pluggable Sandbox 帶來的好處

### 3.1 環境適應性（Environment Flexibility）

不再強制依賴 Docker daemon——SSH 後端可在任何 Linux 主機運行，OpenShell 後端適用於託管雲端沙箱。對於 Fly.io 等輕量 VM 環境（無法輕易執行 Docker-in-Docker），SSH 和 OpenShell 後端提供了可行的隔離路徑。

### 3.2 關注點分離（Separation of Concerns）

核心的 Agent runtime、工具執行、沙箱管理三者透過介面解耦：
- **Agent runtime** 只需呼叫 `buildExecSpec()` 取得執行規格
- **沙箱後端** 負責實際的隔離實作（Docker / SSH / OpenShell）
- **Plugin SDK** 讓第三方開發者可擴充新後端，無需修改核心程式碼

### 3.3 統一的生命週期管理

`SandboxBackendManager` 介面讓 `openclaw sandbox list / recreate / prune` 等 CLI 操作能跨後端統一運作，不再只能管理 Docker container。

### 3.4 安全性分層

不同後端提供不同層級的隔離強度：
- **Docker**：namespace + cgroup + seccomp + 網路隔離（最強）
- **SSH**：程序級隔離 + 遠端檔案系統（中等）
- **OpenShell**：託管沙箱 + policy + GPU 支援（彈性最高）

營運者可根據威脅模型選擇適當的隔離等級。

### 3.5 可測試性與可擴充性

工廠模式讓單元測試可注入 mock 後端；第三方透過 `registerSandboxBackend()` 即可新增後端，無需 fork 核心。

---

## 4. 對 iClawAgent 系統的優化潛力

### 4.1 現狀問題

根據 `security/agent-sandbox-hardening-design.md`，iClawAgent 目前的關鍵風險：

| 設定 | 現值 | 風險 |
|------|------|------|
| `agents.defaults.sandbox` | `off` | Agent 在 host 上直接執行指令，無隔離 |
| `agents.defaults.runtime` | `[exec, process]` | Agent 可執行任意系統指令 |
| `agents.defaults.fs` | `[read, write, edit, apply_patch]` | Agent 可讀寫任意檔案 |
| `agents.defaults.fs.workspaceOnly` | `false` | 不限於 workspace，可存取整個檔案系統 |

iClawAgent Orchestrator 在 `provision.ts` 的 `config.patch` 中**未注入 sandbox 相關設定**，完全依賴 OpenClaw 映像檔的預設值。

### 4.2 可行的優化方案

#### 方案 A：SSH Sandbox Backend（推薦短期方案）

iClawAgent 每台 Fly Machine 本身就是獨立 VM，但 Agent 程序與 Gateway 共用同一程序空間。透過 SSH sandbox backend，可以：

1. 在同一 VM 內以不同 user/chroot 執行 Agent 指令
2. 限制 Agent 的檔案系統存取範圍
3. 無需額外的 Docker daemon 開銷

```jsonc
// Orchestrator config.patch 新增
{
  "agents": {
    "defaults": {
      "sandbox": {
        "mode": "all",
        "backend": "ssh",
        "scope": "session",
        "workspaceAccess": "rw",
        "ssh": {
          "target": "sandbox-user@localhost:22",
          "workspaceRoot": "/data/sandboxes"
        }
      }
    }
  }
}
```

#### 方案 B：OpenShell Backend（推薦中長期方案）

若 iClawAgent 未來需要 GPU 支援或更精細的資源管理，OpenShell 後端提供：
- 託管的沙箱生命週期管理
- `mirror` 模式實現本地 ↔ 遠端雙向同步
- `remote` 模式完全在遠端執行
- 可自訂 policy 和 provider

#### 方案 C：Docker Backend（需架構調整）

若未來 Fly Machine 支援 Docker-in-Docker 或改用支援 nested container 的平台，Docker 後端提供最完整的隔離，包含網路隔離（`network: "none"`）和瀏覽器沙箱。

### 4.3 優化帶來的好處

| 維度 | 優化前（sandbox: off） | 優化後（pluggable sandbox） |
|------|----------------------|--------------------------|
| **安全性** | Agent 可存取整個檔案系統、環境變數、系統指令 | Agent 限制在沙箱工作區內，敏感路徑不可達 |
| **攻擊面** | A1(channels add)、A2(config 竄改)、A4/A5(Token 洩漏) 全部可行 | 所有攻擊路徑被沙箱阻斷 |
| **多租戶隔離** | 僅 VM 層隔離 | VM 層 + 沙箱層雙重隔離 |
| **靈活部署** | 固定於 Fly VM 環境 | 可依環境選擇 Docker / SSH / OpenShell |
| **營運成本** | 每台 VM 需要足夠記憶體跑完整 Agent | SSH 後端零額外 daemon 開銷 |
| **合規性** | 難以證明隔離邊界 | 明確的沙箱邊界可供稽核 |

### 4.4 Orchestrator 修改建議

在 `packages/orchestrator/src/services/provision.ts` 的 `configPatchPayload` 中加入 sandbox 設定：

```typescript
const configPatchPayload = {
  // ... 現有設定 ...
  agents: {
    defaults: {
      model: defaultModel,
      sandbox: {
        mode: "all",
        backend: "ssh",
        scope: "session",
        workspaceAccess: "rw",
        ssh: {
          target: `sandbox@localhost:22`,
          workspaceRoot: "/data/sandboxes",
        },
      },
    },
  },
};
```

---

## 5. 實際案例分析

### 案例 1：Agent 惡意讀取 Gateway Token（有 vs 無 Sandbox）

**情境**：使用者透過 Telegram 指示 Agent「幫我看 openclaw.json 裡的設定」，Agent 試圖讀取 `~/.openclaw/openclaw.json` 取得 Gateway Token。

| 維度 | 無 Sandbox | 有 Sandbox（SSH Backend） |
|------|-----------|--------------------------|
| Agent 執行環境 | Gateway host，與 OpenClaw 程序共用 FS | SSH 遠端隔離的 `/data/sandboxes/<session>/workspace` |
| 檔案可見範圍 | 整個 VM 檔案系統 (`/root/.openclaw/*`) | 僅沙箱 workspace 目錄 |
| 結果 | ✅ 成功讀取 `gateway.auth.token` | ❌ 路徑不存在，操作失敗 |
| 風險 | Token 洩漏 → 攻擊者可偽造 Gateway API 請求 | 無風險 |

### 案例 2：Agent 橫向移動嘗試（6PN 網路掃描）

**情境**：Agent 被誘導執行 `nmap -sP fd00:db8::/48` 掃描 Fly.io 私有網路中其他使用者的 VM。

| 維度 | 無 Sandbox | 有 Sandbox（Docker Backend） |
|------|-----------|------------------------------|
| 網路存取 | 可存取 6PN 私有網路 | `network: "none"` 完全隔離 |
| exec 權限 | Agent 可執行 `nmap` | Docker `capDrop: ["ALL"]` + 唯讀根 FS 限制 |
| 結果 | 可掃描並發現相鄰 VM | ❌ 網路不可達，指令無法執行 |
| 風險 | 發現其他使用者的 sidecar 端口 → 可能進一步攻擊 | 無風險 |

### 案例 3：多環境部署的靈活性

**情境**：iClawAgent 需要在三種不同環境部署——開發者本機、Fly.io 生產環境、以及配備 GPU 的雲端機器用於 AI 模型推理。

| 環境 | 無 Pluggable（Docker-only） | 有 Pluggable Sandbox |
|------|--------------------------|---------------------|
| 開發者本機 (macOS/Windows) | 需安裝 Docker Desktop | ✅ Docker backend |
| Fly.io VM (無 Docker daemon) | ❌ 無法啟用 sandbox | ✅ SSH backend（零額外依賴） |
| GPU 雲端主機 | ❌ Docker GPU passthrough 設定複雜 | ✅ OpenShell backend（`--gpu` 原生支援） |

**結論**：Pluggable sandbox 消除了環境限制，讓同一套 orchestration 邏輯能根據部署目標自動選擇合適的隔離後端。

### 案例 4：Sandbox Runtime 管理 — Prune 陳舊容器

**情境**：長期運行的 iClawAgent 實例累積大量 session 級沙箱，需要自動清理。

| 維度 | 無 Pluggable（Docker-only） | 有 Pluggable Sandbox |
|------|--------------------------|---------------------|
| CLI 操作 | `openclaw sandbox list/prune` 僅檢查 Docker | 透過 `SandboxBackendManager.describeRuntime()` 跨後端查詢 |
| 清理機制 | 寫死 `docker rm` | 呼叫 `manager.removeRuntime()` 委派給各後端 |
| SSH runtime 清理 | 不支援 | SSH 後端：刪除遠端 runtime 目錄 |
| OpenShell runtime 清理 | 不支援 | OpenShell 後端：呼叫 `openshell sandbox delete` |

### 案例 5：檔案系統橋接的後端適配

**情境**：Agent 需要在沙箱內建立檔案，並在沙箱外的 Gateway 層面讀取（例如附件發送到 Telegram）。

| 維度 | 無 Pluggable | 有 Pluggable Sandbox |
|------|-------------|---------------------|
| Docker | bind-mount 直接共享 | `createSandboxFsBridge()` — 走 Docker 預設路徑 |
| SSH | 不支援 | `createRemoteShellSandboxFsBridge()` — SSH 下載 |
| OpenShell mirror | 不支援 | `createOpenShellFsBridge()` — mirror 同步回本地 |
| OpenShell remote | 不支援 | `createRemoteShellSandboxFsBridge()` — SSH 下載 |

每個後端透過 `SandboxBackendHandle.createFsBridge()` 提供自己的檔案橋接實作，上層程式碼無需關心後端差異。

---

## 6. 原始碼來源與技術細節

### 6.1 核心模組：Sandbox Backend 抽象層

| 檔案 | 用途 |
|------|------|
| `openclaw/src/agents/sandbox/backend.ts` | **核心介面定義**：`SandboxBackendHandle`、`SandboxBackendFactory`、`SandboxBackendManager`、`registerSandboxBackend()`、內建 docker/ssh 註冊 |
| `openclaw/src/agents/sandbox/context.ts` | **沙箱上下文解析**：`resolveSandboxContext()` — 工廠調度、workspace 佈局、browser 啟動、registry 更新 |
| `openclaw/src/agents/sandbox/config.ts` | **設定合併**：`resolveSandboxConfigForAgent()` — 合併 agent 級與 defaults 級設定 |
| `openclaw/src/agents/sandbox/types.ts` | 型別定義：`SandboxContext`、`SandboxConfig`、`SandboxDockerConfig` |
| `openclaw/src/agents/sandbox/registry.ts` | Runtime 登錄檔：追蹤 container/runtime 建立時間、最後使用時間 |
| `openclaw/src/agents/sandbox/prune.ts` | 自動清理：根據 `sandbox.prune` 設定清除閒置 runtime |

### 6.2 內建後端實作

| 檔案 | 後端 | 關鍵技術細節 |
|------|------|------------|
| `openclaw/src/agents/sandbox/docker-backend.ts` | Docker | `ensureSandboxContainer()` 建立 Docker container；`buildDockerExecArgs()` 產生 `docker exec` 指令；`capabilities.browser = true` |
| `openclaw/src/agents/sandbox/docker.ts` | Docker (輔助) | `execDocker()` / `execDockerRaw()`：Docker CLI 封裝；container state 查詢 |
| `openclaw/src/agents/sandbox/ssh-backend.ts` | SSH | `SshSandboxBackendImpl` 類別；`ensureRuntime()` 檢查遠端目錄並 seed workspace；`createSshSandboxSessionFromSettings()` 建立 SSH session |
| `openclaw/src/agents/sandbox/ssh.ts` | SSH (輔助) | `buildSshSandboxArgv()` / `buildExecRemoteCommand()` / `buildRemoteCommand()`：SSH 指令建構；`uploadDirectoryToSshTarget()`：workspace 上傳 |
| `openclaw/src/agents/sandbox/remote-fs-bridge.ts` | SSH (FS 橋接) | `createRemoteShellSandboxFsBridge()`：遠端檔案系統讀寫橋接 |

### 6.3 OpenShell 插件實作

| 檔案 | 用途 |
|------|------|
| `openclaw/extensions/openshell/index.ts` | 插件入口：`plugin.register()` 中呼叫 `registerSandboxBackend("openshell", ...)` |
| `openclaw/extensions/openshell/src/backend.ts` | 後端實作：`OpenShellSandboxBackendImpl` 類別；`mirror`/`remote` 兩種模式；`ensureSandboxExists()` 透過 OpenShell CLI 管理沙箱生命週期 |
| `openclaw/extensions/openshell/src/cli.ts` | OpenShell CLI 封裝：`runOpenShellCli()`、`createOpenShellSshSession()` |
| `openclaw/extensions/openshell/src/fs-bridge.ts` | Mirror 模式的檔案橋接：`createOpenShellFsBridge()` |
| `openclaw/extensions/openshell/src/mirror.ts` | Mirror 同步：`replaceDirectoryContents()` — 本地 ↔ 遠端目錄同步 |
| `openclaw/extensions/openshell/src/config.ts` | 插件設定：`resolveOpenShellPluginConfig()` — `from`、`mode`、`gpu`、`policy` 等 |

### 6.4 Plugin SDK 公開介面

| 檔案 | 用途 |
|------|------|
| `openclaw/src/plugin-sdk/sandbox.ts` | **第三方可用的 API surface**：re-export `registerSandboxBackend`、`getSandboxBackendFactory`、`requireSandboxBackendFactory` 等核心函式，以及所有 SSH 輔助工具函式 |
| `openclaw/src/plugin-sdk/run-command.ts` | `runPluginCommandWithTimeout()`：插件指令執行工具 |

### 6.5 組態與驗證

| 檔案 | 用途 |
|------|------|
| `openclaw/src/config/types.agents-shared.ts` | `AgentSandboxConfig` 型別：`mode`、`backend`、`scope`、`workspaceAccess`、`docker`、`ssh`、`browser`、`prune` |
| `openclaw/src/config/types.sandbox.ts` | Docker/SSH/Browser/Prune 子設定型別 |
| `openclaw/src/config/zod-schema.agent-runtime.ts` | `AgentSandboxSchema`：Zod schema 驗證，含 `backend` 欄位 |
| `openclaw/src/security/audit.ts` | 安全稽核：檢查 sandbox mode、exec host 設定、Docker/browser sandbox 狀態 |

### 6.6 第三方開發者最小實作範例

要建立自訂 sandbox backend，只需實作 `SandboxBackendFactory` 並呼叫 `registerSandboxBackend()`：

```typescript
import {
  registerSandboxBackend,
  type SandboxBackendFactory,
  type SandboxBackendManager,
} from "openclaw/plugin-sdk/sandbox";

const myFactory: SandboxBackendFactory = async (params) => ({
  id: "my-backend",
  runtimeId: `my-${params.scopeKey}`,
  runtimeLabel: `my-${params.scopeKey}`,
  workdir: "/workspace",
  async buildExecSpec({ command, workdir, env, usePty }) {
    return { argv: ["my-exec", command], env: process.env, stdinMode: "pipe-closed" };
  },
  async runShellCommand({ script, args, stdin, allowFailure, signal }) {
    // 在自訂環境中執行 shell 指令
  },
});

const myManager: SandboxBackendManager = {
  async describeRuntime({ entry }) { /* ... */ },
  async removeRuntime({ entry }) { /* ... */ },
};

// 在 plugin register() 中呼叫
registerSandboxBackend("my-backend", { factory: myFactory, manager: myManager });
```

使用者只需設定 `agents.defaults.sandbox.backend = "my-backend"` 即可啟用。

---

> **結論**：OpenClaw 的 Pluggable Sandbox 機制透過策略模式 + 工廠註冊模式，將沙箱隔離從 Docker 單一實作擴展為可插拔的多後端架構。對 iClawAgent 而言，最直接的收益是能在 Fly.io VM 環境中啟用 SSH sandbox backend，以零額外基礎設施成本實現 Agent 程序隔離，封堵現有的 Token 洩漏、config 竄改等攻擊路徑。中長期可進一步評估 OpenShell 後端以獲取 GPU 支援和託管式沙箱管理能力。
