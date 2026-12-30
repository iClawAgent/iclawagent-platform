# NemoClaw 深度研究：架構分析、NVIDIA NIM 評估、Sidecar 替代方案

> **調查日期**：2026-03-18
> **狀態**：Phase 1 結論已確定 — 不整合 NemoClaw Plugin，NVIDIA NIM 以 baseUrl 覆寫模式支援
> **關聯文件**：
> - `system-design/iClawAgent-system-design-feasibility.md` §3.11 — Inference Proxy Sidecar 設計
> - `system-design/iClawAgent-c4-architecture.md` — Multi-Container Machine 架構
> - `security/iClawAgent-security-vulnerability-analysis.md` — Sidecar credential isolation 緩解方案

---

## 目錄

1. [NemoClaw 架構分析](#1-nemoclaw-架構分析)
2. [OpenShell Privacy Router 分析](#2-openshell-privacy-router-分析)
3. [Sidecar Proxy 替代方案推導](#3-sidecar-proxy-替代方案推導)
4. [NVIDIA NIM API 相容性分析](#4-nvidia-nim-api-相容性分析)
5. [NVIDIA NIM 模型清單與定價參考](#5-nvidia-nim-模型清單與定價參考)
6. [Phase 1 不整合 NemoClaw 的理由](#6-phase-1-不整合-nemoclaw-的理由)
7. [Phase 2 評估標準](#7-phase-2-評估標準)
8. [參考來源](#8-參考來源)

---

## 1. NemoClaw 架構分析

### 1.1 專案定位

NemoClaw 是 NVIDIA 開源專案（Apache 2.0），功能為 OpenClaw Plugin + 獨立 CLI，設計目的是在 NVIDIA OpenShell 沙箱環境中運行 OpenClaw，並以 NVIDIA NIM 模型提供推論服務。

- **GitHub**: `NVIDIA/NemoClaw`
- **版本**: 0.1.0
- **核心依賴**: `openclaw@2026.3.11`

### 1.2 Docker 映像結構

NemoClaw 的 `Dockerfile` 證實其本質就是一個包含 NemoClaw Plugin 的 OpenClaw Docker 映像：

```
FROM node:22-slim
├── apt-get: python3, git, curl, iproute2
├── npm install -g openclaw@2026.3.11          ← 安裝 OpenClaw CLI
├── pip3 install pyyaml                         ← Blueprint runner 依賴
├── COPY nemoclaw/ → /opt/nemoclaw/             ← NemoClaw Plugin
├── COPY nemoclaw-blueprint/ → /opt/nemoclaw-blueprint/
├── openclaw plugins install /opt/nemoclaw      ← 註冊 Plugin
└── openclaw.json 預設配置：
    ├── model: nvidia/nemotron-3-super-120b-a12b
    ├── baseUrl: https://inference.local/v1     ← OpenShell 內部代理
    ├── apiKey: openshell-managed               ← 由 OpenShell 管理
    └── api: openai-completions                 ← OpenAI 相容 API 格式
```

啟動腳本 `nemoclaw-start.sh` 最終執行的是 `openclaw gateway run`，與獨立部署的 OpenClaw 完全相同。

### 1.3 NemoClaw Plugin 功能

Plugin 透過 OpenClaw Plugin API（`openclaw.plugin.json`）註冊三項功能：

| 功能 | 說明 | iClawAgent 可用性 |
|------|------|-------------------|
| `registerProvider("nvidia-nim")` | 註冊 NVIDIA NIM 為 LLM Provider，含 4 個 Nemotron 模型 | 可用，但非必要（見 §4） |
| `registerCommand("nemoclaw")` | `/nemoclaw` slash command（status、eject 等） | 價值低 — iClawAgent 用戶透過 Telegram 操作 |
| `registerCli("nemoclaw")` | `openclaw nemoclaw` CLI 子命令（launch、connect、eject） | 不可用 — 依賴 OpenShell，Fly.io 上無法運行 |

### 1.4 OpenShell 完整堆疊

NemoClaw 設計在 OpenShell 沙箱內運行，完整堆疊如下：

```
Host（需要 Docker daemon）
  └── Docker
       └── OpenShell gateway container
            └── k3s（embedded Kubernetes）
                 └── sandbox pod
                      ├── OpenClaw agent + NemoClaw plugin
                      ├── Landlock / seccomp / netns 沙箱隔離
                      └── 網路策略（egress allowlist）
```

**關鍵限制**：此堆疊需要宿主機的 Docker daemon + k3s，無法在 Fly.io Firecracker Micro VM 中運行（不支援 Docker-in-Docker）。DGX Spark 安裝文件明確記錄了 cgroup v2 相容性問題和 Docker 權限需求。

### 1.5 沙箱安全策略

`openclaw-sandbox.yaml` 定義了嚴格的安全策略：

- **Filesystem**: read-only `/usr`, `/lib`, `/etc`；read-write 僅 `/sandbox`, `/tmp`
- **Landlock**: best-effort 模式
- **Network egress allowlist**: 僅允許特定 host + port + HTTP method
  - `api.anthropic.com:443`（Claude）
  - `integrate.api.nvidia.com:443`（NVIDIA NIM）
  - `api.telegram.org:443`（Telegram Bot）
  - `github.com:443`, `registry.npmjs.org:443`
  - `clawhub.com:443`, `openclaw.ai:443`

---

## 2. OpenShell Privacy Router 分析

### 2.1 功能概述

OpenShell Gateway 內建 Privacy Router，是沙箱與外部 LLM Provider 之間的推論代理。其核心價值為 **credential isolation**。

### 2.2 運作機制

```
sandbox pod                  OpenShell Gateway              LLM Provider
  OpenClaw                     Privacy Router
    │                              │                            │
    │ POST inference.local/v1/     │                            │
    │   Authorization: openshell   │                            │
    │ ──────────────────────────►  │                            │
    │                              │ 1. 剝除 sandbox credential │
    │                              │ 2. 注入真實 API Key         │
    │                              │ 3. 轉發到 upstream         │
    │                              │ ──────────────────────────► │
    │                              │                            │
    │                              │ ◄───────────── response ── │
    │ ◄──────────── stream back ── │                            │
```

- `inference.local` 是 OpenShell 內部的虛擬端點，由 Gateway 攔截
- API Key 永遠不進入沙箱 pod，僅存在於 Gateway 進程中
- 沙箱內的 `apiKey: openshell-managed` 是 placeholder，被 Gateway 替換

### 2.3 對 iClawAgent 的啟示

Privacy Router 的核心價值（credential isolation）可以在 Fly.io 上以 **Inference Proxy Sidecar** 實現，概念完全一致：

| Privacy Router | Sidecar Proxy |
|----------------|---------------|
| `inference.local` | `localhost:8080` |
| OpenShell Gateway 進程 | 獨立 sidecar 容器 |
| `openshell-managed` placeholder | `proxy-managed` placeholder |
| Gateway 注入 API Key | Sidecar 注入 API Key |
| k3s network namespace 隔離 | Fly.io Multi-Container 容器隔離 |

---

## 3. Sidecar Proxy 替代方案推導

### 3.1 為什麼不用 OpenShell 完整堆疊

| OpenShell 需求 | Fly.io 現狀 | 結論 |
|----------------|-------------|------|
| 宿主機 Docker daemon | Firecracker VM，無 Docker | 不可行 |
| k3s embedded Kubernetes | 無 Kubernetes | 不可行 |
| cgroup v1 相容 | cgroup v2（Ubuntu 24.04） | 需 workaround |
| Docker-in-Docker | 不支援 | 不可行 |

### 3.2 Fly.io Multi-Container Machine 替代

Fly.io 原生支援 Multi-Container Machines，每個 Machine 可運行多個容器，共享 VM 網路但有獨立的進程樹和檔案系統。這提供了 Sidecar 模式的基礎設施。

### 3.3 Sidecar 設計（概念）

輕量 Hono proxy（約 80 行核心程式碼），Bun 運行：

- **`/v1/*`** — reverse proxy，剝除主容器的 `Authorization` header，注入真實 `Bearer <API_KEY>`
- **`/admin/rotate-key`** — 管理端點，Orchestrator 透過 Fly.io 6PN 內網呼叫，`X-Admin-Token` 驗證，in-memory 熱更新 API Key 或 upstream URL
- **`/health`** — 健康檢查，主容器 `depends_on` sidecar healthy

**Codex OAuth 支援**：Codex OAuth access_token 每 ~55 分鐘過期。Portal cron 換發後透過 `/admin/rotate-key` 零停機注入新 token，無需重啟 sidecar。

**Credential isolation 邊界**：

| 認證類型 | 隔離方式 | 說明 |
|----------|----------|------|
| LLM API Key（所有 Provider） | Sidecar 完全隔離 | 主容器無法存取 |
| Codex OAuth access_token | Sidecar 完全隔離 | `/admin/rotate-key` 零停機輪替 |
| Telegram Bot Token | 可移至 Sidecar | Phase 1 評估代發模式 |
| Google OAuth token | DEK 加密 + Volume | gog Skill 直接讀取 `oauth.json`，不經 sidecar（Google SDK 不使用可配置 baseUrl） |

> Sidecar 設計的完整技術規格見 `system-design/iClawAgent-system-design-feasibility.md` §3.11。

---

## 4. NVIDIA NIM API 相容性分析

### 4.1 關鍵發現：NVIDIA NIM 是 OpenAI-compatible API

NemoClaw Dockerfile 中的配置直接證實：

```python
'api': 'openai-completions',        # ← OpenAI 相容 API 格式
'baseUrl': 'https://inference.local/v1',
```

NemoClaw 的 `onboard.ts` 也使用標準的 OpenAI 環境變數：

```typescript
OPENAI_API_KEY=nvapi-xxx
OPENAI_BASE_URL=https://integrate.api.nvidia.com/v1
```

這與 iClawAgent 現有的 MiniMax 整合模式（`system-design/iClawAgent-system-design-feasibility.md` §3.9）完全一致：不需要額外 plugin，透過 `baseUrl` 覆寫即可。

### 4.2 與 MiniMax 整合模式的對比

| 面向 | MiniMax（已驗證） | NVIDIA NIM |
|------|-----------------|------------|
| API 格式 | OpenAI-compatible | OpenAI-compatible（`openai-completions`） |
| baseUrl | `https://api.minimax.io/v1` | `https://integrate.api.nvidia.com/v1` |
| API Key 格式 | MiniMax API Key | `nvapi-xxx` |
| API Key 環境變數 | `OPENAI_API_KEY` | `OPENAI_API_KEY`（或 `NVIDIA_API_KEY`） |
| 需要額外 Plugin？ | 否 | 否 |
| config.patch 整合 | `providers.openai.baseUrl` 覆寫 | `providers.openai.baseUrl` 覆寫（完全相同） |

### 4.3 整合方式

透過 Sidecar 的 upstream routing：

```
Sidecar env:
  LLM_API_KEY=nvapi-xxx
  LLM_UPSTREAM_URL=https://integrate.api.nvidia.com

OpenClaw config.patch:
  models.providers.openai.baseUrl = http://localhost:8080/v1
  models.providers.openai.apiKey = proxy-managed
  agents.defaults.model = nvidia/nemotron-3-super-120b-a12b
```

---

## 5. NVIDIA NIM 模型清單與定價參考

### 5.1 模型清單

來源：NemoClaw Plugin `index.ts` 模型註冊 + `build.nvidia.com` 模型卡。

| 模型 ID | 名稱 | Context Window | Max Output | 備註 |
|---------|------|----------------|------------|------|
| `nvidia/nemotron-3-super-120b-a12b` | Nemotron 3 Super 120B | 131,072 | 8,192 | March 2026，旗艦模型 |
| `nvidia/llama-3.1-nemotron-ultra-253b-v1` | Nemotron Ultra 253B | 131,072 | 4,096 | 最大參數模型 |
| `nvidia/llama-3.3-nemotron-super-49b-v1.5` | Nemotron Super 49B v1.5 | 131,072 | 4,096 | 中型高效模型 |
| `nvidia/nemotron-3-nano-30b-a3b` | Nemotron 3 Nano 30B | 131,072 | 4,096 | 輕量模型 |

### 5.2 定價參考

> **快照日期**：2026-03-18。NVIDIA NIM 定價因供應商不同而異。以下為透過第三方 API 供應商的參考價格。`build.nvidia.com` 本身提供免費試用額度（用量限制未公開）。

| 模型 | Input / 1M tokens | Output / 1M tokens | 備註 |
|------|-------------------|---------------------|------|
| Nemotron 3 Super 120B | $0.10 – $0.30 | $0.50 – $0.80 | 依供應商（DeepInfra $0.10/$0.50 最低） |
| Nemotron Ultra 253B | ~$0.60 | ~$1.80 | 參考 `build.nvidia.com` |
| Nemotron Super 49B v1.5 | ~$0.10 | ~$0.40 | 參考第三方供應商 |
| Nemotron 3 Nano 30B | ~$0.05 | ~$0.20 | 參考第三方供應商 |

**與其他 Provider 的定價比較**：

| Provider | 代表模型 | Input / 1M tokens | Output / 1M tokens |
|----------|---------|-------------------|---------------------|
| Anthropic | Claude Sonnet 4 | $3.00 | $15.00 |
| OpenAI | GPT-4o | $2.50 | $10.00 |
| OpenAI | GPT-4.1 nano | $0.10 | $0.40 |
| **NVIDIA NIM** | **Nemotron 3 Super 120B** | **$0.10 – $0.30** | **$0.50 – $0.80** |
| DeepSeek | DeepSeek V3 | $0.27 (hit) | $1.10 |

Nemotron 3 Super 120B 的定價與 GPT-4.1 nano 相當，但提供 131K context window 和更大的模型規模（120B 參數）。

---

## 6. Phase 1 不整合 NemoClaw 的理由

### 6.1 NemoClaw Plugin 的不可替代功能分析

| NemoClaw 功能 | 可否不用 Plugin 實現 | 替代方式 |
|---------------|---------------------|----------|
| `nvidia-nim` provider 註冊 | 可 | `baseUrl` 覆寫（MiniMax 模式） |
| 模型清單預配置 | 可 | Portal + `config.patch` |
| `/nemoclaw` slash command | 不需要 | iClawAgent 用戶透過 Telegram 操作 |
| CLI 子命令（launch/connect/eject） | 不可用 | 依賴 OpenShell，Fly.io 上無法運行 |
| Credential isolation | 已替代 | Inference Proxy Sidecar |

**結論**：NemoClaw Plugin 的核心功能（`nvidia-nim` provider 註冊）僅是語法糖，底層 NVIDIA NIM 使用 `openai-completions` API，可用與 MiniMax 完全相同的 `baseUrl` 覆寫模式整合。

### 6.2 不整合帶來的簡化

| 面向 | 整合 NemoClaw | 不整合（純 Sidecar） |
|------|--------------|---------------------|
| Docker Image | 3（openclaw + nemoclaw + sidecar） | 2（openclaw + sidecar） |
| 外部依賴 | NemoClaw upstream + NVIDIA NIM API | 僅 NVIDIA NIM API |
| Portal 資料模型 | 需 `engineType` 欄位 | 不變，僅 `llmProvider` 新增選項 |
| Portal UI | 需引擎選擇步驟 | 僅在 Provider 下拉加入 NVIDIA NIM |
| 維護成本 | 追蹤 NemoClaw + OpenClaw 兩個 upstream | 僅追蹤 OpenClaw |
| Provider 整合一致性 | NemoClaw Plugin 是特例 | 所有 Provider 統一用 `baseUrl` 覆寫 |

---

## 7. Phase 2 評估標準

未來若以下條件成立，可重新評估整合 NemoClaw Plugin：

1. **NVIDIA NIM 推出 OpenAI-incompatible 的專屬功能** — 如特殊推論模式、模型管理 API 等，無法透過 `baseUrl` 覆寫使用
2. **NemoClaw Plugin 提供不可替代的 Skills 或功能** — 如沙箱管理、藍圖系統等在 Fly.io 上可用的新功能
3. **NVIDIA 生態形成更緊密的整合價值** — NIM + OpenShell + NemoClaw 的組合提供顯著的安全或效能優勢
4. **用戶明確需求** — iClawAgent 用戶要求 NemoClaw 品牌或特定功能

若上述條件不成立，NVIDIA NIM 持續以 `baseUrl` 覆寫模式運行即可。

---

## 8. 參考來源

| 來源 | 說明 |
|------|------|
| `NemoClaw/Dockerfile` | NemoClaw Docker 映像結構，確認 `api: openai-completions` |
| `NemoClaw/nemoclaw/src/index.ts` | NemoClaw Plugin 入口，provider 註冊和模型清單 |
| `NemoClaw/nemoclaw/openclaw.plugin.json` | Plugin manifest |
| `NemoClaw/scripts/nemoclaw-start.sh` | 啟動腳本，確認核心進程為 `openclaw gateway run` |
| `NemoClaw/nemoclaw-blueprint/policies/openclaw-sandbox.yaml` | OpenShell 沙箱安全策略 |
| `NemoClaw/spark-install.md` | DGX Spark 安裝指南，OpenShell 架構和限制 |
| [build.nvidia.com](https://build.nvidia.com) | NVIDIA NIM 模型卡和 API 端點 |
| [pricepertoken.com](https://pricepertoken.com/pricing-page/provider/nvidia) | NVIDIA NIM 第三方定價參考 |
| `system-design/iClawAgent-system-design-feasibility.md` §3.9 | MiniMax baseUrl 覆寫整合模式（對照參考） |
