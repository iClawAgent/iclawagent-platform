# iClawAgent Multi-Agent 技術架構設計

> Review timestamp: 2026-06-04
> Review result: Future proposal retained, but it assumes Fly.io, 6PN, and /data in many sections. Refresh before any development handoff.
> Primary code references: packages/shared/src/config.ts; packages/orchestrator/src/lib/bootstrap-cmd.ts; packages/gatekeeper/src/routes/webhook.ts


> **文件日期**：2026-03-25
> **狀態**：設計草案（Design Draft）
> **適用系統**：iClawAgent Platform — Multi-Agent 能力擴展
> **關聯文件**：
> - [`iClawAgent-c4-architecture.md`](../iClawAgent-c4-architecture.md) — C4 系統架構圖
> - [`network-contract.md`](../network-contract.md) — 網路介面契約
> - [`iClawAgent-llm-integration-overview.md`](../iClawAgent-llm-integration-overview.md) — LLM 整合總覽
> - [`../survey/openclaw-research-multi-agent-building-0325.md`](../../survey/openclaw-research-multi-agent-building-0325.md) — Multi-Agent 建置研究
> - `../financial/flyio-openclaw-billing-analysis-2026-03.md` (not included in this public snapshot) — Fly.io 計費分析

---

## 目錄

1. [設計目標](#1-設計目標)
2. [現行架構基線](#2-現行架構基線)
3. [Multi-Agent 總體架構](#3-multi-agent-總體架構)
4. [Phase 1 — Bindings Routing（多身份路由）](#4-phase-1--bindings-routing多身份路由)
5. [Phase 2 — Sub-Agent Spawn（子代理產生）](#5-phase-2--sub-agent-spawn子代理產生)
6. [Phase 3 — Agent-to-Agent（跨代理通訊）](#6-phase-3--agent-to-agent跨代理通訊)
7. [Phase 4 — 混合模型成本優化](#7-phase-4--混合模型成本優化)
8. [資料流與序列圖](#8-資料流與序列圖)
9. [設定同步機制](#9-設定同步機制)
10. [成本影響分析](#10-成本影響分析)
11. [風險與緩解](#11-風險與緩解)
12. [附錄：OpenClaw 設定 Schema 參考](#12-附錄openclaw-設定-schema-參考)

---

## 1. 設計目標

### 1.1 核心目標

在 iClawAgent 現有的 per-user OpenClaw 實例架構上，**不新增獨立的 Multi-Agent 微服務**，而是充分利用 OpenClaw Gateway 內建的 Multi-Agent 機制，透過 Sidecar Config Relay 管理 Agent 設定。

### 1.2 設計原則

| 原則 | 說明 |
|------|------|
| **零新服務** | Multi-Agent 能力由 OpenClaw Gateway 原生提供，iClawAgent 僅負責設定遞送與 UI 管理 |
| **漸進式啟用** | 四個 Phase 獨立交付，每個 Phase 可單獨上線 |
| **單 Machine 承載** | 所有 Agent 共用同一個 Fly Machine（共用 Gateway 進程），不因 Agent 數量增加而增加 Machine |
| **Sidecar Relay 一致性** | 所有 config 變更延續現有 Orchestrator → Sidecar → Gateway CLI 路徑（`§7` network-contract.md） |
| **成本可控** | 透過混合模型策略與 Token 限制，避免 Multi-Agent 的 "Chatter Tax" 成本失控 |

### 1.3 非目標

- 不實作外部 Multi-Agent 框架（LangGraph、CrewAI 等）
- 不建立 Agent 間的跨 Machine 通訊（跨用戶 Agent 協作）
- 不在 Phase 1-2 提供 Agent 自訂工具能力

---

## 2. 現行架構基線

以下為目前 iClawAgent 的簡化架構，Multi-Agent 設計將基於此基線擴展：

```mermaid
flowchart TB
    subgraph user ["使用者端"]
        TG["Telegram"]
        Portal["Portal Website"]
    end

    subgraph fly6PN ["Fly 6PN 內網"]
        GK["Gatekeeper\n:8082"]
        Orch["Orchestrator\n:8081"]
        subgraph machine ["Per-User Fly Machine"]
            SC["Sidecar\n:8080"]
            GW["OpenClaw Gateway\n:18789"]
            VOL[("Fly Volume\n/data")]
        end
    end

    subgraph platform ["平台服務"]
        API["Portal API"]
        DB[("Supabase")]
        Redis[("Redis")]
    end

    TG -->|"POST /wh/{botId}"| GK
    GK -->|":8080/hooks/telegram"| SC
    SC -->|"localhost:18789/hooks/agent"| GW
    GW -->|"Bot API"| TG
    GW -->|"localhost:8080/v1"| SC
    SC -->|"HTTPS"| LLM["LLM Providers"]
    GW --- VOL

    Portal --> API
    API -->|":8081"| Orch
    Orch -->|":8080/admin/config-patch"| SC
    SC -->|"openclaw gateway call\nlocalhost:18789"| GW
    API --- DB
    GK --- Redis
```

**現狀**：每個 Member 的 OpenClaw 實例內僅運行 **1 個 Agent**（default agent），處理所有 Telegram 訊息。

---

## 3. Multi-Agent 總體架構

### 3.1 架構層次圖

Multi-Agent 能力分為三個功能層 + 一個成本優化層，逐步疊加於現有架構：

```mermaid
flowchart TB
    subgraph layers ["iClawAgent Multi-Agent 四層架構"]
        direction TB
        L4["<b>Layer 4: 混合模型成本優化</b>\nBrain Agent → GPT-4o / Claude Sonnet\nWorker Agent → Gemini Flash / DeepSeek\n<i>Phase 4</i>"]
        L3["<b>Layer 3: Agent-to-Agent 通訊</b>\ntools.agentToAgent.enabled = true\nallowlist 控管 + maxPingPongTurns\n<i>Phase 3</i>"]
        L2["<b>Layer 2: Sub-Agent Spawn</b>\nsessions_spawn 工具\nmaxSpawnDepth 控制巢狀深度\n<i>Phase 2</i>"]
        L1["<b>Layer 1: Bindings Routing</b>\n多 Agent 身份 + 綁定路由\nchannel / peer / account 路由\n<i>Phase 1</i>"]
        L0["<b>Layer 0: 現有基線</b>\n單 Agent + Sidecar + Fly Machine\n<i>已上線</i>"]
    end

    L4 --> L3 --> L2 --> L1 --> L0
```

### 3.2 容器圖（Multi-Agent 啟用後）

以下展示 Multi-Agent 完全啟用後，一個 Member 的 Fly Machine 內部結構：

```mermaid
C4Container
    title iClawAgent Multi-Agent — Per-User Machine（Phase 1-3 完整啟用）

    Container_Boundary(machine, "Fly Multi-Container Machine (Per-User)") {

        Container_Boundary(gateway, "OpenClaw Gateway :18789") {
            Component(router, "Bindings Router", "TypeScript", "依 channel/peer/account 路由訊息到對應 Agent")
            Component(agentA, "Agent: Assistant", "Default Agent", "通用助理，model: claude-sonnet-4")
            Component(agentB, "Agent: Researcher", "Spawnable", "研究專員，model: gemini-2.5-pro")
            Component(agentC, "Agent: Coder", "Spawnable", "程式助理，model: gpt-4o")
            Component(spawnMgr, "Spawn Manager", "sessions_spawn", "管理 Sub-Agent 生命週期")
            Component(a2aBus, "A2A Message Bus", "sessions_send", "跨 Agent 訊息傳遞")
        }

        Container(sidecar, "Inference Proxy Sidecar :8080", "Bun/Hono", "LLM credential isolation + Admin API + Hooks relay")
        ContainerDb(volume, "Fly Volume /data", "NVMe", "openclaw.json + agents/ workspaces + sessions")
    }

    System_Ext(tg, "Telegram", "Messaging")
    System_Ext(llm, "LLM Providers", "Multiple models")

    Rel(tg, router, "Telegram Update via Gatekeeper → Sidecar → Hooks")
    Rel(router, agentA, "Default route")
    Rel(router, agentB, "Peer-specific binding")
    Rel(router, agentC, "Topic-specific binding")
    Rel(agentA, spawnMgr, "sessions_spawn")
    Rel(spawnMgr, agentB, "Spawn sub-agent session")
    Rel(agentA, a2aBus, "sessions_send")
    Rel(a2aBus, agentC, "A2A message delivery")
    Rel(agentA, sidecar, "LLM inference (claude-sonnet-4)")
    Rel(agentB, sidecar, "LLM inference (gemini-2.5-pro)")
    Rel(agentC, sidecar, "LLM inference (gpt-4o)")
    Rel(sidecar, llm, "HTTPS to providers")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

### 3.3 關鍵設計決策

| 決策 | 選項 | 決定 | 理由 |
|------|------|------|------|
| Agent 運行位置 | 跨 Machine / 同 Machine | **同一 Machine 內** | OpenClaw Gateway 原生支援；不增加 Fly Machine 成本 |
| Agent 設定遞送 | WS RPC / Sidecar Relay | **Sidecar Relay** | 延續 IPv6→IPv4 bridge 架構決策（ADR-2026-03-23） |
| Agent 身份存儲 | DB / Volume | **Volume（`/data/agents/`）** | OpenClaw 原生使用 filesystem workspace |
| Agent 工具權限 | 全域共享 / Per-Agent | **Per-Agent 設定** | 安全隔離，透過 `agents.defaults.tools` 控管 |
| LLM Provider 路由 | 統一 Provider / Per-Agent | **Per-Agent model 設定** | 支援混合模型策略，降低成本 |

---

## 4. Phase 1 — Bindings Routing（多身份路由）

### 4.1 概念

讓一個 OpenClaw 實例內存在多個 Agent 身份，每個 Agent 擁有獨立的 workspace、人格設定（SOUL.md）和工具權限。Telegram 訊息透過 **Bindings** 規則路由到對應 Agent。

### 4.2 架構圖

```mermaid
sequenceDiagram
    participant User as Telegram User
    participant GK as Gatekeeper
    participant SC as Sidecar :8080
    participant GW as Gateway :18789
    participant AgentA as Agent: Assistant
    participant AgentB as Agent: Researcher

    User->>GK: POST /wh/{botId} (message in topic "研究")
    GK->>SC: POST /hooks/telegram
    SC->>GW: POST /hooks/agent
    
    Note over GW: Bindings Router 檢查：<br/>channel=telegram + topic=研究<br/>→ 匹配 Agent "Researcher"
    
    GW->>AgentB: 路由到 Researcher Agent
    AgentB->>SC: LLM inference (gemini-2.5-pro)
    SC-->>AgentB: Response
    AgentB->>User: Telegram reply (via Bot API)
```

### 4.3 Bindings 路由規則

OpenClaw Bindings 採用 **最具體匹配勝出** 原則，優先級由高到低：

```
peer + account + channel    → 最高優先級（指定用戶 + 指定帳號 + 指定頻道）
peer + channel              → 指定用戶 + 指定頻道
account + channel           → 指定帳號（如 Telegram group）+ 指定頻道
channel                     → 僅指定頻道
(none)                      → Default Agent（兜底）
```

**iClawAgent Telegram Topic Routing 範例**：

| Telegram Topic | Binding 規則 | 路由至 Agent | 使用模型 |
|----------------|-------------|-------------|---------|
| （預設/無 Topic） | `channel: telegram` | **Assistant**（default） | claude-sonnet-4 |
| 「研究」 | `channel: telegram, account: topic-研究` | **Researcher** | gemini-2.5-pro |
| 「寫程式」 | `channel: telegram, account: topic-寫程式` | **Coder** | gpt-4o |
| 「翻譯」 | `channel: telegram, account: topic-翻譯` | **Translator** | deepseek-v3.2 |

### 4.4 Volume 目錄結構

```
/data/
├── openclaw.json                  # Gateway 主設定
├── agents/
│   ├── assistant/                 # Default Agent workspace
│   │   ├── SOUL.md               # 人格定義
│   │   ├── IDENTITY.md           # 身份資訊
│   │   └── sessions/             # 對話記錄
│   ├── researcher/                # Researcher Agent workspace
│   │   ├── SOUL.md
│   │   ├── IDENTITY.md
│   │   └── sessions/
│   ├── coder/                     # Coder Agent workspace
│   │   ├── SOUL.md
│   │   ├── IDENTITY.md
│   │   └── sessions/
│   └── translator/
│       ├── SOUL.md
│       ├── IDENTITY.md
│       └── sessions/
└── shared/                        # 跨 Agent 共享資料
    ├── context.md                 # 共享上下文
    └── knowledge/                 # 共享知識庫
```

### 4.5 iClawAgent 平台整合

Multi-Agent 設定透過現有的 Config Sync 路徑遞送：

```mermaid
sequenceDiagram
    participant Portal as Portal Website
    participant API as Portal API
    participant Orch as Orchestrator
    participant SC as Sidecar :8080
    participant GW as Gateway :18789

    Portal->>API: PUT /members/{id}/agents<br/>(新增 Researcher Agent)
    API->>API: 驗證 Agent 設定<br/>（名稱、model、bindings）
    API->>Orch: PATCH /instances/{id}/config<br/>{ agents, bindings }
    Orch->>SC: POST /admin/config-patch<br/>X-Admin-Token: {token}<br/>{ "raw": "{agents: {...}, bindings: [...]}" }
    SC->>SC: openclaw gateway call config.get<br/>→ 取得 baseHash
    SC->>GW: openclaw gateway call config.patch<br/>--params '{"raw":"...","baseHash":"..."}'
    GW->>GW: 套用 config<br/>→ SIGUSR1 restart
    GW-->>SC: { ok: true }
    SC-->>Orch: 200 OK
    Orch-->>API: 200 OK
    API-->>Portal: Agent 建立成功
```

### 4.6 Portal API 新增端點

| 方法 | 路徑 | 說明 |
|------|------|------|
| `GET` | `/members/{id}/agents` | 列出會員的所有 Agent |
| `POST` | `/members/{id}/agents` | 新增 Agent（名稱、model、SOUL.md） |
| `PUT` | `/members/{id}/agents/{agentId}` | 更新 Agent 設定 |
| `DELETE` | `/members/{id}/agents/{agentId}` | 刪除 Agent |
| `PUT` | `/members/{id}/agents/{agentId}/bindings` | 設定 Agent 的 Bindings 路由規則 |

### 4.7 Supabase Schema 擴展

```sql
CREATE TABLE member_agents (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    agent_name  TEXT NOT NULL,
    model       TEXT NOT NULL DEFAULT 'claude-sonnet-4',
    soul_md     TEXT,
    is_default  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(member_id, agent_name)
);

CREATE TABLE member_agent_bindings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id    UUID NOT NULL REFERENCES member_agents(id) ON DELETE CASCADE,
    channel     TEXT NOT NULL DEFAULT 'telegram',
    account     TEXT,
    peer        TEXT,
    priority    INT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 4.8 等級限制

| 等級（由管理員指定） | 最大 Agent 數 | Bindings 規則數 |
|------|:------------:|:--------------:|
| `free` | 1 | 0（僅 default） |
| `plus` | 3 | 6 |
| `pro` | 10 | 30 |

---

## 5. Phase 2 — Sub-Agent Spawn（子代理產生）

### 5.1 概念

Agent 在處理複雜任務時，可動態產生（spawn）子 Agent 來處理子任務。子 Agent 完成後透過 announce 機制回報結果。

### 5.2 架構圖

```mermaid
sequenceDiagram
    participant User as Telegram User
    participant GW as Gateway
    participant Main as Agent: Assistant
    participant Sub1 as SubAgent: Researcher
    participant Sub2 as SubAgent: Summarizer
    participant SC as Sidecar

    User->>GW: "幫我研究 LangGraph vs CrewAI，寫一份比較報告"
    GW->>Main: 路由到 Assistant

    Note over Main: 任務分解：<br/>1. 研究 LangGraph<br/>2. 研究 CrewAI<br/>3. 彙整比較報告

    Main->>GW: sessions_spawn("researcher", {task: "研究 LangGraph"})
    GW->>Sub1: 建立 SubAgent session<br/>key: agent:assistant:subagent:{uuid1}
    Sub1->>SC: LLM inference (gemini-2.5-pro)
    SC-->>Sub1: Research results
    Sub1->>GW: announce(results) → 回報 Main

    Main->>GW: sessions_spawn("summarizer", {task: "彙整比較報告", context: [results]})
    GW->>Sub2: 建立 SubAgent session<br/>key: agent:assistant:subagent:{uuid2}
    Sub2->>SC: LLM inference (deepseek-v3.2)
    SC-->>Sub2: Summary
    Sub2->>GW: announce(summary) → 回報 Main

    Main->>User: 回覆完整比較報告
```

### 5.3 Spawn 設定

```json5
// openclaw.json 片段
{
  "agents": {
    "defaults": {
      "subagents": {
        "maxSpawnDepth": 2,
        "concurrencyLane": "subagent",
        "announceTarget": "requester"
      }
    }
  },
  "tools": {
    "subagents": {
      "enabled": true,
      "tools": {
        "sessions_spawn": { "enabled": true }
      }
    }
  }
}
```

### 5.4 深度控制

| 深度 | 說明 | 適用場景 |
|:----:|------|---------|
| 0 | 禁止 Spawn | 簡單問答 Agent |
| 1 | Agent 可 Spawn 子 Agent，子 Agent 不可再 Spawn | 一般任務拆分 |
| **2**（建議預設） | 子 Agent 可再 Spawn 孫 Agent | 多步驟研究、Orchestrator 模式 |
| 3+ | 更深巢狀 | 不建議：成本倍增、延遲增加 |

### 5.5 等級限制

| 等級 | maxSpawnDepth | 並行 SubAgent 上限 |
|------|:------------:|:-----------------:|
| `free` | 0（禁用） | 0 |
| `plus` | 1 | 2 |
| `pro` | 2 | 5 |

---

## 6. Phase 3 — Agent-to-Agent（跨代理通訊）

### 6.1 概念

啟用 Agent-to-Agent (A2A) 後，Agent 可主動向其他 Agent 發送訊息，而非只能透過 Spawn 的父子關係。適用於對等協作場景。

### 6.2 架構圖

```mermaid
sequenceDiagram
    participant User as Telegram User
    participant GW as Gateway
    participant Asst as Agent: Assistant
    participant Coder as Agent: Coder
    participant Review as Agent: Reviewer

    User->>GW: "寫一個 React 元件並 Review"
    GW->>Asst: 路由到 Assistant

    Asst->>GW: sessions_send("coder", "寫一個 React 登入表單")
    GW->>Coder: A2A 訊息傳遞
    Coder->>GW: 完成程式碼，回覆 Assistant

    Note over GW: maxPingPongTurns 計數: 1/3

    Asst->>GW: sessions_send("reviewer", "Review 這段程式碼: ...")
    GW->>Review: A2A 訊息傳遞
    Review->>GW: 回覆審查結果

    Note over GW: maxPingPongTurns 計數: 1/3

    Asst->>User: 回覆：程式碼 + 審查結果
```

### 6.3 A2A 設定

```json5
// openclaw.json 片段
{
  "tools": {
    "agentToAgent": {
      "enabled": true,
      "allow": ["assistant", "coder", "reviewer"]
    }
  },
  "session": {
    "agentToAgent": {
      "maxPingPongTurns": 3
    }
  }
}
```

### 6.4 安全控管

| 控管項目 | 設定 | 預設值 | 說明 |
|---------|------|:------:|------|
| 啟用開關 | `tools.agentToAgent.enabled` | `false` | 預設關閉，需明確啟用 |
| 允許清單 | `tools.agentToAgent.allow` | `[]` | 明確列出可通訊的 Agent |
| 來回限制 | `session.agentToAgent.maxPingPongTurns` | `3` | 防止 Agent 無限對話 |
| Token 上限 | Per-session token budget | `10,000` | 單次 A2A 對話的 Token 上限 |

### 6.5 等級限制

| 等級 | A2A 啟用 | maxPingPongTurns |
|------|:-------:|:----------------:|
| `free` | 不可用 | — |
| `plus` | 可啟用 | 2 |
| `pro` | 可啟用 | 5 |

---

## 7. Phase 4 — 混合模型成本優化

### 7.1 概念

透過 Brain/Worker 模型分離策略，讓不同角色的 Agent 使用不同價位的 LLM 模型，在維持品質的同時大幅降低成本。

### 7.2 架構圖

```mermaid
flowchart TB
    subgraph brain ["Brain Layer（規劃 + 決策）"]
        Asst["Agent: Assistant\n<b>claude-sonnet-4</b>\n$3 / $15 per 1M tokens"]
    end

    subgraph worker ["Worker Layer（執行 + 產出）"]
        Res["Agent: Researcher\n<b>gemini-2.5-pro</b>\n$1.25 / $10 per 1M tokens"]
        Code["Agent: Coder\n<b>gpt-4o</b>\n$2.50 / $10 per 1M tokens"]
        Trans["Agent: Translator\n<b>deepseek-v3.2</b>\n$0.28 / $0.42 per 1M tokens"]
        Review["Agent: Reviewer\n<b>gemini-2.0-flash</b>\n$0.10 / $0.40 per 1M tokens"]
    end

    Asst -->|"sessions_spawn\n(任務拆分)"| Res
    Asst -->|"sessions_spawn"| Code
    Asst -->|"sessions_send\n(A2A 請求)"| Trans
    Code -->|"sessions_send\n(Code Review)"| Review

    subgraph cost ["成本效益"]
        direction LR
        C1["Brain 佔比: ~20% 呼叫\n使用高階模型"]
        C2["Worker 佔比: ~80% 呼叫\n使用低/中階模型"]
        C3["<b>預估成本降低: 50-80%</b>"]
    end
```

### 7.3 模型指派策略

| Agent 角色 | 推薦模型 | Token 定價（Input/Output per 1M） | 選擇理由 |
|-----------|---------|:-------------------------------:|---------|
| **Supervisor / Brain** | Claude Sonnet 4 | $3 / $15 | 複雜推理與任務拆分 |
| **Research** | Gemini 2.5 Pro | $1.25 / $10 | 長 context 研究分析 |
| **Coding** | GPT-4o | $2.50 / $10 | 程式碼產生品質高 |
| **Translation** | DeepSeek V3.2 | $0.28 / $0.42 | 多語言能力強，極低成本 |
| **Review / QA** | Gemini 2.0 Flash | $0.10 / $0.40 | 速度快、成本極低 |
| **Simple Q&A** | GPT-5 Nano | $0.05 / $0.40 | 簡單問答不需高階模型 |

### 7.4 Sidecar 路由擴展

Sidecar 需支援 Per-Agent 的 LLM Provider 路由。OpenClaw 設定中每個 Agent 可指定不同的 `model`，Sidecar 根據 model 名稱將請求路由到對應的 Provider：

```mermaid
flowchart LR
    subgraph gateway ["OpenClaw Gateway"]
        A1["Agent A\nmodel: claude-sonnet-4"]
        A2["Agent B\nmodel: gemini-2.5-pro"]
        A3["Agent C\nmodel: deepseek-v3.2"]
    end

    subgraph sidecar ["Sidecar :8080"]
        Router["Model Router\n(基於 model 名稱路由)"]
        AnthropicProxy["Anthropic Proxy\napi.anthropic.com"]
        GoogleProxy["Google Proxy\ngenerativelanguage.googleapis.com"]
        DeepSeekProxy["DeepSeek Proxy\napi.deepseek.com"]
    end

    A1 -->|"/v1/chat/completions"| Router
    A2 -->|"/v1/chat/completions"| Router
    A3 -->|"/v1/chat/completions"| Router
    Router --> AnthropicProxy
    Router --> GoogleProxy
    Router --> DeepSeekProxy
```

> **實作備註**：OpenClaw extensions 已原生支援多 Provider 路由（`openclaw/extensions/` 下有 Anthropic、Google、OpenRouter 等），Per-Agent model 設定會自動路由到對應 Provider。Sidecar 的 LLM Proxy 僅需確保對應 Provider 的 API Key 已配置。

---

## 8. 資料流與序列圖

### 8.1 完整 Multi-Agent 訊息處理流程

以下展示一個完整的 Multi-Agent 訊息處理流程（Phase 1-3 完全啟用）：

```mermaid
sequenceDiagram
    actor User
    participant TG as Telegram
    participant GK as Gatekeeper
    participant SC as Sidecar :8080
    participant GW as Gateway :18789
    participant BR as Bindings Router
    participant Main as Agent: Assistant<br/>(claude-sonnet-4)
    participant Sub as SubAgent: Researcher<br/>(gemini-2.5-pro)
    participant Peer as Agent: Coder<br/>(gpt-4o)

    User->>TG: 發送訊息（在「一般」Topic）
    TG->>GK: POST /wh/{botId}

    Note over GK: Quota Check ✓<br/>Rate Limit ✓

    GK->>SC: POST :8080/hooks/telegram<br/>(6PN IPv6)
    SC->>GW: POST localhost:18789/hooks/agent<br/>Authorization: Bearer {hooksToken}
    GW->>BR: 解析 Bindings

    Note over BR: channel=telegram<br/>account=topic-一般<br/>→ 匹配 Default Agent

    BR->>Main: 路由到 Assistant

    Note over Main: 分析任務：<br/>"幫我寫 API 然後研究競品"<br/>→ 需 Spawn + A2A

    Main->>GW: sessions_spawn("researcher",<br/>{task: "研究競品"})
    GW->>Sub: 建立 SubAgent session

    Main->>GW: sessions_send("coder",<br/>"寫 REST API")
    GW->>Peer: A2A 訊息

    par 平行執行
        Sub->>SC: LLM (gemini-2.5-pro)
        SC-->>Sub: 研究結果
        Sub->>GW: announce(研究結果)
    and
        Peer->>SC: LLM (gpt-4o)
        SC-->>Peer: API 程式碼
        Peer->>GW: reply(程式碼)
    end

    GW->>Main: 彙整結果
    Main->>SC: LLM (claude-sonnet-4)<br/>組織最終回覆
    SC-->>Main: 最終回覆
    Main->>TG: sendMessage(最終回覆)
    TG->>User: 顯示回覆
```

### 8.2 Gatekeeper 多 Agent 路由（Phase 1 無需變更）

**關鍵設計**：Gatekeeper 無需感知 Multi-Agent。Gatekeeper 只負責將 Telegram Update 轉發到正確的 Member Machine，**Agent 路由在 OpenClaw Gateway 內部完成**。

```
Telegram Update
    ↓
Gatekeeper（按 botId 查 memberId → 轉發到 Machine）
    ↓
Sidecar（透傳到 Gateway Hooks API）
    ↓
Gateway Bindings Router（按 channel/account/peer 路由到 Agent）
    ↓
Target Agent（處理訊息）
```

---

## 9. 設定同步機制

### 9.1 Config Patch 擴展

Multi-Agent 設定透過現有的 Sidecar Config Relay 路徑同步，符合 `network-contract.md §7.1` 定義：

```
Portal → Portal API → Orchestrator → Sidecar:8080/admin/config-patch → openclaw CLI → Gateway:18789
```

### 9.2 Config Patch Payload 範例

以下為 Phase 1-3 完全啟用時的 config patch payload：

```json5
{
  "raw": {
    // Phase 1: Agent 定義與 Bindings
    "agents": {
      "list": {
        "assistant": {
          "model": "claude-sonnet-4",
          "workspace": "/data/agents/assistant"
        },
        "researcher": {
          "model": "gemini-2.5-pro",
          "workspace": "/data/agents/researcher"
        },
        "coder": {
          "model": "gpt-4o",
          "workspace": "/data/agents/coder"
        }
      },
      "default": "assistant",
      "defaults": {
        // Phase 2: SubAgent 設定
        "subagents": {
          "maxSpawnDepth": 2
        }
      }
    },
    "bindings": [
      { "channel": "telegram", "account": "topic-研究", "agent": "researcher" },
      { "channel": "telegram", "account": "topic-寫程式", "agent": "coder" }
    ],
    // Phase 2: Spawn 工具啟用
    "tools": {
      "subagents": {
        "enabled": true,
        "tools": {
          "sessions_spawn": { "enabled": true }
        }
      },
      // Phase 3: A2A 啟用
      "agentToAgent": {
        "enabled": true,
        "allow": ["assistant", "researcher", "coder"]
      }
    },
    "session": {
      "agentToAgent": {
        "maxPingPongTurns": 3
      }
    }
  }
}
```

### 9.3 SOUL.md 同步

Agent 的人格定義（`SOUL.md`）透過 Fly Volume 上的 filesystem 管理。新增 Agent 時：

1. Portal API 接收 `soul_md` 內容
2. Orchestrator 透過 Sidecar 的 `/admin/workspace-write` 端點寫入 Volume
3. Config Patch 指定 Agent 的 `workspace` 路徑

> **需新增 Sidecar 端點**：`POST /admin/workspace-write` — 將檔案內容寫入指定的 Agent workspace 路徑。

---

## 10. 成本影響分析

### 10.1 Fly.io Hosting 成本（不變）

Multi-Agent **不增加 Fly Machine 數量**。所有 Agent 共用同一個 Gateway 進程：

| 項目 | 單 Agent（現狀） | Multi-Agent（Phase 1-3） | 差異 |
|------|:---------------:|:----------------------:|:----:|
| Fly Machine 數 | 1 | 1 | **0** |
| Machine 規格 | shared-cpu-2x, 2GB | shared-cpu-2x, 2GB | **不變** |
| Volume | 1GB | 2-5GB（Agent workspace） | +$0.15-$0.60/月 |
| Compute 月費 | ~$11.83 | ~$11.83 | **不變** |
| **Hosting 總計** | **~$12/月** | **~$12.60/月** | **+$0.60** |

### 10.2 LLM Token 成本影響

| 場景 | 單 Agent | Multi-Agent（無優化） | Multi-Agent（混合模型） |
|------|:-------:|:-------------------:|:--------------------:|
| 每日 LLM 呼叫次數 | 500 | 2,500（5x Chatter Tax） | 2,500 |
| 平均每次 Token 數 | ~1,000 | ~1,000 | ~1,000 |
| 使用模型 | Claude Sonnet 4 | Claude Sonnet 4（全部） | 混合（見 §7.3） |
| Input 成本/月 | ~$45 | ~$225 | ~$60 |
| Output 成本/月 | ~$225 | ~$1,125 | ~$180 |
| **LLM 月費** | **~$270** | **~$1,350** | **~$240** |

> **計算假設**：500 次用戶請求/日 × 30 天，平均每次 1,000 input + 1,000 output tokens。Multi-Agent 的 Chatter Tax 為 5x 內部呼叫。混合模型策略中 80% 呼叫使用低成本模型（平均 $0.30/$1.00 per 1M tokens）。

## 11. 風險與緩解

### 11.1 風險矩陣

| # | 風險 | 可能性 | 影響 | 緩解措施 |
|:-:|------|:-----:|:----:|---------|
| 1 | **Chatter Tax 成本失控** — Agent 間無限對話消耗大量 Token | 高 | 高 | `maxPingPongTurns` 限制 + Per-session Token Budget + 即時用量告警 |
| 2 | **Gateway 記憶體壓力** — 多 Agent 共用進程，Agent 數增加導致 OOM | 中 | 高 | 監控 Memory 使用，Agent 數上限（`pro` 等級：10），必要時升級 Machine 規格 |
| 3 | **Config Patch 衝突** — 多個 Agent 設定同時變更導致 baseHash 衝突 | 低 | 中 | Sidecar CLI 已有樂觀並發控制（baseHash），失敗後重試 |
| 4 | **SubAgent Spawn Storm** — Agent 無限制 Spawn 子 Agent | 中 | 高 | `maxSpawnDepth` 限制 + 並行 SubAgent 上限 + concurrency lane |
| 5 | **LLM Provider 不可用** — 混合模型中某 Provider 故障 | 中 | 中 | OpenClaw extensions 支援 fallback model 設定；Sidecar 健康檢查 |
| 6 | **Volume 空間不足** — 多 Agent workspace + sessions 佔滿 | 低 | 中 | 監控 Volume 使用量；Session 自動清理策略；Volume 擴容 |

### 11.2 監控指標（新增）

| 指標 | 來源 | 告警閾值 |
|------|------|---------|
| Per-Agent Token 使用量/日 | Sidecar 計量 | > 日額度 80% |
| A2A PingPong 次數/session | Gateway metrics | = maxPingPongTurns |
| SubAgent Spawn 數/分鐘 | Gateway metrics | > 10/min |
| Gateway Memory 使用 | Fly Machine metrics | > 1.5GB（2GB Machine） |
| Volume 使用率 | Fly Volume metrics | > 80% |

---

## 12. 附錄：OpenClaw 設定 Schema 參考

### 12.1 Agent 相關設定路徑

以下設定路徑基於 OpenClaw 原始碼（`openclaw/src/config/`）：

| 設定路徑 | 類型 | 說明 | 原始碼 |
|---------|------|------|--------|
| `agents.list` | `Record<string, AgentConfig>` | Agent 定義清單 | `zod-schema.agent-runtime.ts` |
| `agents.default` | `string` | 預設 Agent 名稱 | `types.agent-defaults.ts` |
| `agents.defaults.model` | `string` | 預設模型 | `types.agent-defaults.ts` |
| `agents.defaults.subagents.maxSpawnDepth` | `number` | Sub-Agent 最大巢狀深度 | `types.agent-defaults.ts` |
| `bindings` | `Binding[]` | 路由綁定規則 | `bindings.ts` |
| `tools.subagents.enabled` | `boolean` | 啟用 Sub-Agent 工具 | `types.tools.ts` |
| `tools.agentToAgent.enabled` | `boolean` | 啟用 A2A 通訊 | `types.tools.ts` |
| `tools.agentToAgent.allow` | `string[]` | A2A 允許清單 | `types.tools.ts` |
| `session.agentToAgent.maxPingPongTurns` | `number` | A2A 最大來回次數 | `schema.labels.ts` |

### 12.2 關鍵原始碼索引

| 功能 | 檔案路徑 |
|------|---------|
| Agent 身份與目錄 | `openclaw/src/agents/agent-scope.ts` |
| Bindings 路由邏輯 | `openclaw/src/routing/bindings.ts` |
| Bindings 設定解析 | `openclaw/src/config/bindings.ts` |
| Sub-Agent Spawn 工具 | `openclaw/src/agents/tools/sessions-spawn-tool.ts` |
| A2A 發送工具 | `openclaw/src/agents/tools/sessions-send-tool.a2a.ts` |
| Gateway Agent RPC | `openclaw/src/gateway/server-methods/agents.ts` |
| Config Schema | `openclaw/src/config/zod-schema.agent-runtime.ts` |
| Sidecar Config Relay | `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` |
| Orchestrator Sidecar Client | `iclawagent-app/packages/orchestrator/src/clients/sidecar.ts` |
