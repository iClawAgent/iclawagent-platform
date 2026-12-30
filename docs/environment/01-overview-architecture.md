# 01 全局架構

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態標記見 [README](./README.md#狀態標記)

---

## 1. 現行架構 🟢（Zeabur，即將退場）

```mermaid
flowchart LR
  TG[Telegram]
  subgraph CFP[Cloudflare Pages]
    PW[portal-web<br/>www.example.com]
    BW[backoffice-web<br/>bo.example.com]
  end
  subgraph ZCP[Zeabur control-plane project]
    PA[portal-api :8080<br/>api.example.com]
    BA[backoffice-api :8083<br/>bo-api.example.com]
    GK[gatekeeper :8082<br/>gk.example.com]
    OR[orchestrator :8081<br/>orchestrator.zeabur.internal]
  end
  subgraph ZRT[Zeabur Dedicated Server - tencent-sv]
    M1[member service<br/>OpenClaw + sidecar]
  end
  TG -->|POST /wh/:botId| GK
  PW --> PA
  BW --> BA
  GK --> PA
  GK --> OR
  PA --> OR
  BA --> OR
  OR -->|Zeabur GraphQL API<br/>exec curl localhost:8787| M1
```

| 元件 | 託管 | 位址 | 來源 |
|---|---|---|---|
| portal-web | Cloudflare Pages | `www.example.com` | `.github/workflows/deploy-portal-web.yml` |
| backoffice-web | Cloudflare Pages | `bo.example.com` | `.github/workflows/deploy-backoffice-web.yml` |
| portal-api | Zeabur | `api.example.com`（:8080）；內網 `portal-api.zeabur.internal:8080` | [zeabur-control-plane-runbook](../deployment/zeabur-control-plane-runbook.md) |
| backoffice-api | Zeabur | `bo-api.example.com`（:8083） | 同上 |
| gatekeeper | Zeabur | `gk.example.com`（:8082） | 同上 |
| orchestrator | Zeabur | `orchestrator.zeabur.internal:8081`（只有內網） | 同上 |
| 會員 runtime | Zeabur Dedicated Server pool | 每位會員一個 Zeabur service；對外 port 是 gateway 18789 | `ZEABUR_SERVER_POOL`（`packages/shared/src/config.ts`）：`tencent-sv`，Santa Clara，`maxInstances: 3` |
| 資料庫 | Supabase Cloud | — | — |
| 配額存放 | Upstash Redis（REST） | — | — |
| 備份 | Cloudflare R2，bucket `<backups-bucket>` | — | `BACKUP_DEFAULTS` |
| Image | GHCR 私有 registry：`ghcr.io/iclawagent/iclaw-{portal-api,gatekeeper,backoffice-api,orchestrator,openclaw}` | — | `.github/workflows/build-and-push-*.yml` |

**現行的已知限制：**

1. **本專案決定遷離 Zeabur**，預計 1–3 個月內。
2. **單 port 限制：** Zeabur 每個 service 只能對外開一個 HTTP port。Telegram webhook 因此只能繞 `Orchestrator → exec → localhost:8787`（[INC-2026-04-11](../incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md)）。
3. **容量：** 會員 runtime 只有一台伺服器，上限 3 個實例。

---

## 2. 目標架構 🔵

```mermaid
flowchart LR
  TG[Telegram]
  subgraph CF[Cloudflare - Free]
    PW[portal-web / backoffice-web<br/>Pages]
    GK[gatekeeper<br/>Workers]
    PA[portal-api<br/>Workers]
    BA[backoffice-api<br/>Workers]
    TUN[Tunnel + Access<br/>service token only]
    TUN2[節點 Tunnel + Access<br/>tg- 網域，只認 gatekeeper]
  end
  subgraph VPS[控制主機 - Oracle A1 Phoenix<br/>備援 OVHcloud US VPS-1]
    OR[orchestrator]
  end
  subgraph NODES[美國自管 runtime 節點 - OVHcloud US]
    NA[node-agent]
    TI[tg-ingress<br/>只有 /telegram-webhook]
    M1[member A<br/>OpenClaw + sidecar<br/>gVisor]
    M2[member B ...]
  end
  TG -->|POST /wh/:botId| GK
  PW --> PA
  PW --> BA
  GK -->|Service Binding| PA
  GK --> TUN
  GK -->|Telegram 訊息| TUN2
  PA --> TUN
  BA --> TUN
  TUN --> OR
  TUN2 --> TI
  TI --> M1
  TI --> M2
  OR -->|WireGuard + HMAC| NA
  NA --> M1
  NA --> M2
  M1 -->|via sidecar| LLM[(LLM Providers)]
  M1 -->|presigned URL| R2[(R2 backup)]
```

**重點：**

- **控制面與 runtime 分開託管。** 控制面不和會員容器同機，避免 agent 逃出容器後拿到控制面密鑰。
- **兩段網路**（詳見 [06](./06-network-and-security.md)）：
  - Cloudflare 邊緣 ↔ orchestrator：走 Tunnel + Access，屬於零信任模型，**不是私網**。
  - orchestrator ↔ 節點：走 WireGuard，是**真正的私網**。
  - 例外：gatekeeper ↔ 節點 tg-ingress 走節點自己的 Tunnel + Access，只承載 Telegram 訊息（D14）。
- **Telegram 不再走 exec，也不經 orchestrator（D14）：** 改成 Gatekeeper → 節點 Tunnel + Access → tg-ingress → sidecar `:8080/telegram-webhook` → `:8787`。控制主機停擺時，會員仍然可以聊天。管理操作仍經 orchestrator → WireGuard → node-agent。

### 2.1 過渡配置 🟡（Zeabur 關閉前）

- **控制面：** 4 個服務先全部用 Docker Compose 跑在控制主機（Oracle A1，US West Phoenix）。只有 portal-api、backoffice-api、gatekeeper 經 Cloudflare Tunnel 對外；orchestrator 只掛 Docker 內網。
- **會員：** 從 Zeabur 分批遷到自管節點。
- **之後：** 遷移完成後，再把 gatekeeper / portal-api / backoffice-api 都拆到 Workers（[07 Phase 3](./07-decisions-and-roadmap.md#2-遷移路線圖)）。

---

## 3. 元件託管總表

| 元件 | 🟢 現行 | 🟡 過渡 | 🔵 目標 | 詳細 |
|---|---|---|---|---|
| portal-web / backoffice-web | Cloudflare Pages | 不變 | 不變 | — |
| portal-api | Zeabur | 控制主機 | Workers Free | [02](./02-backend-services.md) |
| gatekeeper | Zeabur | 控制主機 | Workers Free | [02](./02-backend-services.md) |
| backoffice-api | Zeabur | 控制主機 | Workers Free | [02](./02-backend-services.md) |
| orchestrator | Zeabur | 控制主機 | 控制主機：Oracle A1，備援 OVH VPS-1 | [03](./03-orchestrator.md) |
| 會員 runtime | Zeabur Dedicated Server | Zeabur | 美國自管節點（OVHcloud US）+ gVisor | [04](./04-runtime-nodes.md) |
| node-agent | 無 | PoC | 每台節點一個 | [05](./05-node-agent.md) |
| tg-ingress + cloudflared | 無 | Phase 1 起 | 每台節點一個（D14） | [05 §9](./05-node-agent.md#9-telegram-入口tg-ingress) |
| Supabase / Upstash / R2 | 不變 | 不變 | 不變 | — |

---

## 4. 網域對照

| 網域 | 🟢 現行 | 🔵 目標 |
|---|---|---|
| `www.example.com` / `example.com` | Cloudflare Pages（portal-web） | 不變 |
| `bo.example.com` | Cloudflare Pages（backoffice-web） | 不變 |
| `api.example.com` | Zeabur portal-api | Workers custom domain（過渡期經 Tunnel 導到控制主機） |
| `gk.example.com` | Zeabur gatekeeper | Workers custom domain（過渡期經 Tunnel 導到控制主機） |
| `bo-api.example.com` | Zeabur backoffice-api | Workers custom domain，加上 Access 管理員政策（過渡期經 Tunnel 導到控制主機） |
| orchestrator | `orchestrator.zeabur.internal:8081` | Tunnel 網域，名稱待定（例如 `orch.example.com`），只接受 Access service token |
| node-agent | 無 | 只在 WireGuard 位址上（`10.8.0.x`，暫定），沒有網域 |
| `tg-<node>.example.com`（名稱暫定） | 無 | 每台節點一個 Tunnel 網域，導到該節點的 tg-ingress；只接受 gatekeeper 的 Access service token（D14） |

---

## 5. 主要流程

### 5.1 Telegram 訊息

| 步驟 | 🟢 現行 | 🔵 目標 |
|---|---|---|
| 1 | Telegram → `gk.example.com/wh/:botId`（Zeabur） | Telegram → `gk.example.com/wh/:botId`（Workers） |
| 2 | gatekeeper 檢查 webhook secret 與 Upstash 配額，解析路由 | 同左 |
| 3 | gatekeeper → `orchestrator.zeabur.internal:8081/instances/:id/telegram-webhook` | gatekeeper → Access → `tg-<node>.example.com/i/:instanceId/telegram-webhook`（節點 Tunnel） |
| 4 | orchestrator → Zeabur exec → 在會員容器內 `curl localhost:8787/telegram-webhook` | tg-ingress → 會員 sidecar `:8080/telegram-webhook` → `:8787`（**不經 orchestrator**，D14） |
| 5 | OpenClaw 直接呼叫 `api.telegram.org` 回覆 | 同左 |

> **過渡期 🟡：** 已搬到自管節點的會員，從 Phase 1 起就走 🔵 的路徑（gatekeeper 雖然還在控制主機，也經 Cloudflare 邊緣打 `tg-` 網域）。還在 Zeabur 的會員繼續走 🟢 的 exec relay，Phase 2 結束後刪除這個路由。細節見 [05 §9](./05-node-agent.md#9-telegram-入口tg-ingress)。

### 5.2 會員實例佈建

| 步驟 | 🟢 現行 | 🔵 目標 |
|---|---|---|
| 1 | portal-web → portal-api → orchestrator | 同左（走 Tunnel） |
| 2 | orchestrator 從 server pool 選伺服器（`server-placement.ts`） | orchestrator 從 node pool 選節點（沿用同一套 placement 邏輯） |
| 3 | 透過 Zeabur GraphQL 建立 prebuilt service，附帶 volume | 透過 node-agent 建立容器（gVisor、資源上限、volume） |
| 4 | 透過 exec 執行 `openclaw onboard`、seed keyring | 透過 node-agent 轉發到 sidecar admin API；onboard 改由 entrypoint 或 sidecar 執行 |
| 5 | 健康檢查：exec `curl localhost:8080/health` | 健康檢查：經 node-agent 呼叫 sidecar `/health` |

---

## 6. 外部依賴（不隨託管變動）

| 服務 | 用途 |
|---|---|
| Supabase | PostgreSQL（members、instances、users 等）與會員 Auth |
| Upstash Redis | gatekeeper 的即時配額與路由快取（REST） |
| Cloudflare | Pages、DNS、Tunnel、Access、R2；目標架構再加上 Workers |
| GHCR | 所有服務與 composite image 的私有 registry |
| Telegram Bot API | 訊息進出 |
| LLM Providers | 由會員 sidecar 代理呼叫，金鑰只存在 sidecar |
| Google APIs、ClawHub | Skills |

---

## 7. 成本摘要（目標架構，USD / 月）

| 會員數 | 控制面 | runtime 節點 | 合計 | 每位會員 |
|---|---|---|---|---|
| 10 | $0 | 1 台 OVH VPS-4 24 GB，$27.50 | **$27.50** | $2.75 |
| 50 | $0 | 2–3 台 OVH VPS-4 48 GB，$87–130.50 | **$87–130.50** | $1.74–2.61 |
| 200 | $0 | 8–9 台 OVH VPS-4 48 GB，$348–391.50 | **$348–391.50** | $1.74–1.96 |

- **未含：** R2 備份（約 $1–3）。
- **區間由來：** 低值是樂觀密度（每 slot 1.5 GB），高值是保守密度（每 slot 2 GB 硬預留）。
- **成本目標：** 每實例 runtime 每月 $3 以內。
- 完整推導見 [survey §6](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md#6-組合方案與成本情境)。
