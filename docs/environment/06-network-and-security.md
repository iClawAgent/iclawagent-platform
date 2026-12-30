# 06 網路與安全

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態標記見 [README](./README.md#狀態標記)
> 本文描述🔵目標架構。🟢現行的 Zeabur 網路見 [01 §1](./01-overview-architecture.md#1-現行架構-zeabur即將退場)。

---

## 1. 網路分段

目標架構有**兩段**機制不同的網路。**管理操作**只能經 orchestrator 這座橋；唯一的例外是 **Telegram 訊息**（D14），它走節點自己的 Tunnel 直達 `tg-ingress`，不經過 orchestrator（見下方第二張圖）。

```
                    ┌──── Cloudflare 邊緣 ────┐
Telegram / 會員 ──▶ │ gatekeeper (Workers)    │
                    │ portal-api (Workers)    │──┐  帶 service token
管理員 ───────────▶ │ backoffice-api (Workers)│  │
                    │                         │  ▼
                    │  Access：沒有 token 就擋 │◀─ orchestrator 的 Tunnel 網域（公開網域）
                    └───────────┬─────────────┘
                                │ Tunnel：由控制主機主動往外連（不開任何 port）
                       ┌────────▼────────┐
                       │ orchestrator    │  控制主機（Oracle A1 Phoenix）
                       │ wg0: 10.8.0.1   │
                       └───┬─────────┬───┘
              WireGuard 私網│         │（hub-and-spoke）
                  ┌────────▼──┐   ┌──▼────────┐
                  │ node-agent│   │ node-agent│  只監聽 wg0
                  │ 10.8.0.2  │   │ 10.8.0.3  │  對外只開 1 個 WireGuard UDP port
                  └───────────┘   └───────────┘
```

**Telegram 訊息（D14，不經 orchestrator）：**

```
Telegram ─▶ gatekeeper (Workers) ─▶ Access：只認 gatekeeper 的 service token
         ─▶ tg-<node> 網域 ─ Tunnel（節點上的 cloudflared 主動往外連，不開任何 port）
         ─▶ tg-ingress（只綁 127.0.0.1，只有一條路由）─▶ 會員 sidecar :8080/telegram-webhook ─▶ :8787
```

| 網路段 | 機制 | 性質 | 外部能不能連到 |
|---|---|---|---|
| Cloudflare 邊緣 ↔ orchestrator | Cloudflare Tunnel + Access | **零信任模型，不是私網** | 網域是公開的，但沒有 service token 的請求會在 Cloudflare 邊緣被擋下，到不了控制主機。控制主機不開 80/443，直接打 IP 也不通 |
| orchestrator ↔ 節點 | WireGuard | **真正的私網**（類似 Tailscale） | node-agent 只綁在 `wg0`，從 internet 完全連不到 |
| gatekeeper ↔ 節點 `tg-ingress` | Cloudflare Tunnel（每台節點一條）+ Access | **零信任模型，不是私網**；只承載 Telegram 訊息 | `tg-` 網域是公開的，但沒有 gatekeeper 的 service token 會在邊緣被擋下。節點不開 80/443；tg-ingress 只綁 `127.0.0.1`，只轉 `POST /i/:instanceId/telegram-webhook` |
| gatekeeper ↔ portal-api | Workers Service Binding | Cloudflare 內部呼叫，不出網 | 不能從外部呼叫這條路徑 |

### 1.1 過渡期 🟡

- 4 個服務在控制主機的同一個 Compose 網路裡互相呼叫。
- `cloudflared` 只把 `api.` / `gk.` / `bo-api.` 三個網域導進來；**orchestrator 完全不對外**。
- 自管節點上的會員：gatekeeper 雖然還在控制主機，Telegram 訊息也走 `tg-` 網域（經 Cloudflare 邊緣），和目標架構相同。還在 Zeabur 的會員繼續走 orchestrator 的 exec relay。

---

## 2. Port 矩陣（目標）

| 主機 / 平台 | 監聽 | 誰能連 |
|---|---|---|
| Workers（gatekeeper、portal-api、backoffice-api） | Cloudflare 管理，HTTPS | 公開：`gk.` / `api.` / `bo-api.` 網域（`bo-api.` 另外套 Access）。三個 Worker 都關掉 `workers.dev` 路由，只留 custom domain |
| 控制主機（Oracle A1） | orchestrator `:8081` 綁 localhost 或 Docker 網路；`cloudflared` 只有出站連線 | 只能經 Tunnel |
| 控制主機（Oracle A1） | WireGuard：**由控制主機主動連節點**（`PersistentKeepalive`），不需要開 inbound UDP | — |
| 控制主機（Oracle A1） | SSH `:22`（OCI Security List / NSG + 主機 iptables） | 限定來源 IP，或只走 WireGuard |
| runtime 節點 | WireGuard UDP | 只放行控制主機的 public IP（建議用 reserved IP） |
| runtime 節點 | node-agent（例如 `10.8.0.x:7070`，暫定） | 只能從 `wg0` 連 |
| runtime 節點 | tg-ingress（`127.0.0.1:<port>`，暫定）；`cloudflared` 只有出站連線 | 只能經 Tunnel；只接受 `POST /i/:instanceId/telegram-webhook` |
| runtime 節點 | 會員容器 `18789` / `8787` / `8080` | 只開在容器自己的網路上，**不 publish 到 host**。node-agent 經容器網路反向代理到 `8080`；tg-ingress 只轉 `8080/telegram-webhook` 這一個路徑 |

---

## 3. Cloudflare Tunnel + Access

| 網域 | 用途 | Access 政策 |
|---|---|---|
| orchestrator 的 Tunnel 網域（名稱待定） | gatekeeper / portal-api / backoffice-api 呼叫 orchestrator | **Service Auth only**。每個呼叫方各一組 service token，可以個別撤銷 |
| `tg-<node>.example.com`（每台節點一個，名稱暫定） | gatekeeper 把 Telegram 訊息送到節點的 tg-ingress（D14） | **Service Auth only**，只允許 gatekeeper 的 service token。用第一層子網域，才在 Universal SSL 的涵蓋範圍內 |
| `bo-api.example.com` | backoffice-api | 管理員身分（Email / IdP）。backoffice-api 驗證 `Cf-Access-Jwt-Assertion` 當第二層（建議），並保留既有的管理員驗證 |
| 過渡期的 `api.` / `gk.` | 經 Tunnel 導到控制主機 | 不套 Access（屬於公開 API）；gatekeeper 仍驗證 Telegram `secret_token` |

**orchestrator 端的雙層驗證：**

1. Cloudflare Access 在邊緣驗證 service token。
2. orchestrator 自己驗證 `ORCHESTRATOR_INTERNAL_TOKEN`；建議也驗證 Access JWT，防止 Tunnel 設定錯誤時被繞過。

**節點 tg-ingress 的驗證**（細節見 [05 §9.4](./05-node-agent.md#94-認證三層)）：

1. Cloudflare Access 在邊緣驗證 gatekeeper 的 service token。
2. 節點上的 cloudflared（`originRequest.access`）或 tg-ingress 驗證 Access JWT。
3. OpenClaw 驗證 per-instance 的 `X-Telegram-Bot-Api-Secret-Token`（`hooks_token`）。

**更進一步的選項：** Cloudflare Workers VPC（beta）可以讓 Workers 不經公開網域，直接連到 Tunnel 後面的服務，orchestrator 和節點的 `tg-` 網域都適用。三個呼叫方都在 Workers 上之後可以評估；它還在 beta，所以目前先用 Tunnel 公開網域 + Access。

---

## 4. WireGuard

| 項目 | 設計（暫定） |
|---|---|
| 子網段 | `10.8.0.0/24` |
| 拓樸 | hub-and-spoke：orchestrator 是 `10.8.0.1`，節點從 `.2` 開始。**節點之間不互連**，這也是一種隔離 |
| 對外暴露 | 控制主機主動連線（`PersistentKeepalive`），**不開任何 inbound port**。節點只開一個 WireGuard UDP port，並限定控制主機的 IP。WireGuard 對沒通過驗證的封包完全不回應，從外面掃描看起來就像沒開 |
| 金鑰 | 每台主機一組 keypair。私鑰只存在本機，不進 repo |
| 擴充 | 節點變多時，可以改用 Tailscale 或自架的 Headscale，換取自動化的金鑰管理、ACL 與 NAT 穿透。Tailscale 本身就是建在 WireGuard 上 |
| 不在私網內的平台 | Workers 不能跑 WireGuard，所以管理操作只能經 Tunnel 連到 orchestrator。Telegram 訊息改走節點自己的 Tunnel 到 tg-ingress（D14），但 Workers 仍然碰不到 node-agent |

---

## 5. 出站控制（會員容器）

會員容器跑的是 LLM 驅動的 shell 指令，出站規則必須在節點上用 nftables 強制套用：

| 目的地 | 規則 | 理由 |
|---|---|---|
| `169.254.169.254` 等 cloud metadata 位址 | 封鎖 | 防止竊取主機憑證 |
| RFC1918 私網段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`） | 封鎖 | 涵蓋 WireGuard 子網段與 Docker 網段，防止打到 node-agent、其他會員的 sidecar、orchestrator |
| 其他會員的容器 | 封鎖（每位會員獨立網路或關閉 ICC） | 會員之間互相隔離 |
| Internet（LLM providers、Telegram、Google、ClawHub、npm 等） | 允許 | 功能需要 |

---

## 6. 密鑰分佈

| 密鑰 | 🟢 現行 | 🔵 目標 |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Zeabur env（4 個服務） | Workers secret（gatekeeper、portal-api、backoffice-api）、控制主機 env（orchestrator） |
| `UPSTASH_REDIS_REST_TOKEN` | Zeabur env（4 個服務） | 同上 |
| `ORCHESTRATOR_INTERNAL_TOKEN` | Zeabur env（4 個服務） | 同上 |
| `INTERNAL_SERVICE_TOKEN` | Zeabur env（portal-api、gatekeeper） | Workers secret（兩者） |
| `ENCRYPTION_MASTER_KEY` | Zeabur env（portal-api、orchestrator） | Workers secret（portal-api）、控制主機 env（orchestrator） |
| `PLATFORM_BOT_TOKEN` | Zeabur env（gatekeeper、orchestrator） | Workers secret（gatekeeper）、控制主機 env（orchestrator） |
| `TELEGRAM_WEBHOOK_SECRET` | Zeabur env（gatekeeper） | Workers secret（gatekeeper） |
| `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` | Zeabur env（orchestrator） | 控制主機 env（orchestrator） |
| `ZEABUR_API_TOKEN` | Zeabur env（orchestrator） | **退場後撤銷並移除** |
| `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`（新增） | — | Workers secret（gatekeeper、portal-api、backoffice-api），各自一組。gatekeeper 那組同時用於節點的 `tg-` 網域 |
| `NODE_AGENT_HMAC_KEYS`（新增） | — | 控制主機 env（全部）；每台節點只存自己那把 |
| cloudflared tunnel token（新增，每台節點一個） | — | 節點本機。只能讓這台節點提供自己的 `tg-` 網域，不是控制面密鑰 |
| WireGuard 私鑰（新增） | — | 每台主機本機 |
| GHCR pull token | Zeabur service 設定 | 控制主機與節點上的 `docker login`（唯讀權限） |
| 會員 LLM API key / OAuth token | 會員 sidecar | 不變（只存在 sidecar；Supabase 裡的是加密後的值） |
| sidecar admin token（per-instance） | Supabase（加密）+ sidecar | 不變 |

**原則：**

- 節點上**不放**任何控制面密鑰：Supabase service-role、R2 寫入金鑰、`ORCHESTRATOR_INTERNAL_TOKEN`。
- 密鑰只放在平台的 secret 機制，或 root-only 權限的 env 檔；**不進 image、不進 repo**。
- **後續縮權：** gatekeeper 目前也持有 `SUPABASE_SERVICE_ROLE_KEY`，評估能否改用權限較小的 Postgres role，或改透過 orchestrator / portal-api 讀取。

### 6.1 輪替清單

| 密鑰 | 存放位置數（目標） | 輪替時要同步更新的地方 |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | 2 個平台 | wrangler secret ×3、控制主機 env |
| `ORCHESTRATOR_INTERNAL_TOKEN` | 2 個平台 | 同上 |
| `UPSTASH_REDIS_REST_TOKEN` | 2 個平台 | 同上 |
| Access service token | 每個呼叫方各一組 | 可以個別輪替，不影響其他服務 |
| `NODE_AGENT_HMAC_KEYS` | 控制主機 + 各節點 | 可以逐台輪替 |
| 節點 cloudflared tunnel token | 各節點 | 可以逐台輪替（在 Cloudflare 重新產生後更新節點設定） |
| GHCR PAT | 控制主機 + 各節點 | 見 `ghcr-pat-rotation` skill（Zeabur 步驟要改寫） |

---

## 7. 威脅與對策

| 威脅 | 影響 | 對策 |
|---|---|---|
| 會員 agent 逃出容器 | 可能存取同一節點上其他會員的資料 | gVisor（bare metal 節點可升級 Kata）；節點上不放控制面密鑰；出站封鎖私網段 |
| 會員容器打 node-agent 或其他 sidecar | 冒用管理操作 | 出站封鎖 RFC1918；node-agent 只綁 `wg0` 並驗證 HMAC；sidecar admin token 是 per-instance |
| Access service token 外洩 | 可以呼叫 orchestrator；gatekeeper 那組還能送請求到節點的 tg-ingress | orchestrator 仍要過 `ORCHESTRATOR_INTERNAL_TOKEN`；tg-ingress 後面仍要過 per-instance 的 `hooks_token`，而且只碰得到 `/telegram-webhook`；每個呼叫方的 token 可以個別撤銷；在 Access 稽核紀錄上設告警 |
| tg-ingress 設定錯誤，把 sidecar 其他路徑開出去 | sidecar `:8080` 的 `/v1/*`（LLM proxy）不驗證呼叫方、只檢查配額，`/internal/*` 的驗證也不是為公開網路設計的，會員的 LLM 金鑰可能被盜用 | tg-ingress 只轉固定路徑 `/telegram-webhook`，其他一律 404；Phase 1 驗收要測試 `/v1/*`、`/admin/*`、`/internal/*` 從 `tg-` 網域都打不到（見 [05 §9.5](./05-node-agent.md#95-必守的約束)） |
| 有人經 `*.workers.dev` 繞過 Access | 存取 backoffice-api | 關掉 `workers.dev` 路由；backoffice-api 驗證 Access JWT，並保留既有的管理員驗證 |
| 控制主機被入侵 | 控制面淪陷 | 防火牆預設拒絕所有 inbound；SSH 只能用金鑰並限定來源；自動安全更新；主機無狀態，可以快速重建並輪替密鑰 |
| Oracle 回收實例、停權帳號，或修改 Always Free 規則 | 控制面停擺：orchestrator 離線，佈建、設定同步、健康檢查等實例操作中斷。**Telegram 訊息不受影響**（D14，不經 orchestrator） | 主機無狀態；用同一份 cloud-init / Compose 切回 OVH VPS-1，目標 1 小時內完成；更新節點白名單與 Tunnel（見 [03 §5.5](./03-orchestrator.md#55-什麼時候切回-ovh-vps-1)） |
| Workers Free 額度用完 | gatekeeper / portal-api / backoffice-api 請求失敗 | 設用量告警；可以升級 Paid（$5 / 月）；Telegram 會自動重送 webhook |
| 單一雲端供應商停擺 | 初期只用 OVH（D12），OVH 停擺時全部會員離線；之後混用兩家時只影響部分會員 | 從 R2 還原到另一家；節點變多後混用 OVH 與 Hetzner |

---

## 8. 和現行架構相比的安全改善

1. **移除 exec relay：** sidecar 密鑰改走 HTTP over WireGuard，Telegram 訊息改走 gatekeeper → 節點 Tunnel → tg-ingress，兩者都不再經過 shell、暫存檔或 argv（見 [05 §8](./05-node-agent.md#8-exec-呼叫點的遷移)、[05 §9](./05-node-agent.md#9-telegram-入口tg-ingress)）。
2. **不再依賴託管平台的 API token：** 移除 `ZEABUR_API_TOKEN` 這類對所有會員實例都有全權的單一憑證，改成每台節點一把 HMAC 金鑰。
3. **隔離有明確保證：** 會員之間的隔離由 gVisor 明確保證，不再依賴託管平台未公開的隔離實作。
4. **Telegram 不依賴控制主機：** 會員聊天不再經過沒有 SLA 的控制主機，控制主機停擺只影響管理操作（D14）。
