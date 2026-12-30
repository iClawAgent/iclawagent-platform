# Orchestrator 託管分析（2026-10）

> **Snapshot notice (2026-12):** The migration analysed here was not carried out; the project was paused in December 2026.

> 建立日期：2026-10-27
> 決策狀態：✅ D11（2026-10-27）orchestrator **維持 Oracle Cloud Always Free Ampere A1**，不搬上 Cloudflare。下一步最優先做 **PoC-0**：申請 Oracle 帳號，並用 WireGuard 連到 OVH VPS-1 上的會員 OpenClaw，確認方案可行（§8）。
> 後續更新（2026-10-27，D13）：orchestrator 與會員節點都不放 EU。Oracle home region 改為 **US West Phoenix**，節點改用 **OVHcloud US**。§3–§6 提到的 EU / Frankfurt 是當時的分析，最新狀態見 §9。
> 相關文件：
> - [docs/environment/03-orchestrator.md](../../docs/environment/03-orchestrator.md)：orchestrator 託管評估與 Oracle 額度
> - [docs/environment/07-decisions-and-roadmap.md](../../docs/environment/07-decisions-and-roadmap.md)：決策紀錄與路線圖
> - [hosting-platform-cost-comparison-2026-10.md](./hosting-platform-cost-comparison-2026-10.md)：託管成本比較
>
> 環境架構的最新狀態以 [docs/environment/](../../docs/environment/README.md) 為準。

---

## 0. 結論

1. **orchestrator 沒放 Cloudflare，主要卡在網路，不是程式。** 目標架構裡 orchestrator 是 WireGuard 的中心，負責連到每台節點的 node-agent（D8），而 Workers 不能加入 WireGuard。其他問題（背景 loop、長時間佈建、Node 套件）都只是改寫的工作量。
2. **要搬上 Workers，等於同時改兩個決策：** 節點要從 WireGuard 改成 `cloudflared` Tunnel，orchestrator 也要大幅改寫。估計要好幾週，趕不上 Zeabur 關閉的時程。列為 Phase 4 以後的選項（§4.5）。
3. **會員節點的主力是 OVH，不是 Hetzner。** Hetzner 是第二家備援，也是之後升級 Kata 時的 bare metal 來源。10 位會員只需要 1 台節點，Hetzner 要到第 2 台節點才有作用（§5）。
4. **縮減服務商最快的做法：** orchestrator 改住 OVH VPS-1，加上先不用 Hetzner，就只剩 Cloudflare + OVH 兩家。
5. **決定：**
   - D11：維持 Oracle，但最優先完成 Oracle 帳號申請，以及 WireGuard 連通 OVH VPS-1 上會員 OpenClaw 的驗證（PoC-0）。
   - D12：會員節點先以 OVH 為主，Hetzner 延後導入。目標架構的服務商變成 Cloudflare + Oracle + OVH 三家。

---

## 1. 背景與問題

本文件要回答的三個問題：

1. 為什麼 orchestrator 要單獨住在 Oracle？
2. 為什麼會員的 OpenClaw（node-agent 節點）要建在 Hetzner？
3. 能不能再縮減服務商，例如 orchestrator 搬上 Cloudflare？

討論前的目標架構（D6–D10）用了 4 家託管商：

| 服務商 | 放什麼 |
|---|---|
| Cloudflare | Pages（portal-web / backoffice-web）、Workers（gatekeeper / portal-api / backoffice-api）、Tunnel、Access、R2、DNS |
| Oracle Cloud | 控制主機：orchestrator |
| OVH | 會員 runtime 節點（主力） |
| Hetzner | 會員 runtime 節點（第二家） |

Supabase、Upstash、GHCR 是外部依賴，不管託管怎麼改都在，所以不列入。

---

## 2. orchestrator 的需求（程式碼盤點）

以下依據 `iclawagent-app/packages/orchestrator/src`，共約 7,900 行。

| 需求 | 程式碼依據 | 對託管的要求 |
|---|---|---|
| 常駐背景任務 | `services/health.ts`：啟動 30 秒後開始，之後每 60 秒依序檢查所有實例<br>`services/onboarding-cleanup.ts`：啟動 15 秒後開始，之後每小時一次 | 要有常駐 process |
| 長時間佈建 | `services/provision.ts:646`：回應請求後在背景輪詢 gateway 是否就緒，最長 720 秒、每 30 秒一次；之後再執行 onboard，最長 120 秒 | 背景工作要能跑十幾分鐘 |
| 連到會員 runtime | 🟢 Zeabur GraphQL + exec<br>🔵 經 WireGuard 呼叫 node-agent（D8） | 🔵 要能加入 WireGuard |
| Node 專屬套件 | `clients/ws-rpc.ts` 用 `ws` 連 gateway WebSocket；`clients/r2.ts` 用 `@aws-sdk/client-s3` 產生 presigned URL；`services/crypto.ts` 用 `node:crypto` 的 `createDecipheriv` / `createHmac` | Node runtime，或改寫 |
| 狀態 | one-time token、佈建進度等都已存在 Upstash Redis；只有 `services/health.ts` 的 `byokDegradedState` 存在記憶體 | 大致無狀態，主機可以隨時重建 |
| 持有的密鑰 | `SUPABASE_SERVICE_ROLE_KEY`、`ENCRYPTION_MASTER_KEY`（`routes/telegram.ts` 用它解密 BYOB bot token）、`R2_*`、`PLATFORM_BOT_TOKEN`、🔵 `NODE_AGENT_HMAC_KEYS` | **不能和會員容器放同一台** |
| 資源 | 約 256–512 MB RAM，CPU 大部分時間閒置 | 小主機就夠 |

---

## 3. 候選託管比較

| 候選 | 月費 | 服務商總數（不用 Hetzner 時） | 要改程式 | 主要風險 | 結論 |
|---|---|---|---|---|---|
| **Oracle A1（1 OCPU / 6 GB，arm64，Phoenix〔D13，原為 Frankfurt〕，PAYG）** | $0 | 3 家（Cloudflare + Oracle + OVH） | 只要做 arm64 多架構建置 | 閒置回收、規則可能被單方面修改、容量不足、帳號風險（見 [03 §5.3](../../docs/environment/03-orchestrator.md#53-風險與緩解)） | ✅ **採用（D9，D11 再確認）** |
| OVH VPS-1（2 vCore / 4 GB，amd64） | $5.35 | **2 家**（Cloudflare + OVH） | 無 | OVH 一出事，控制面和 runtime 會一起受影響（可靠 R2 還原到別家） | 備援；也是縮減服務商最快的做法 |
| 和會員擠同一台 OVH 節點 | $0 | 2 家 | 無 | 違反「控制面不和會員同機」的隔離原則；會員 agent 逃出容器後就能拿到所有控制面密鑰 | ❌ 不建議 |
| Cloudflare Workers（+ Cron Trigger + DO / Workflows） | $0–5 | 2 家 | 大幅改寫，且節點要改走 Tunnel（推翻 D8） | 好幾週的改寫；趕不上 Zeabur 關閉的時程；綁定 Cloudflare | Phase 4 以後再評估（§4） |
| Cloudflare Containers | 約 $9.9 起（basic 常駐）+ Workers Paid $5 | 2 家 | 中等 | 比 VPS 貴；容器能不能建 WireGuard 介面未驗證 | 不採用 |

---

## 4. 搬上 Cloudflare Workers 的可行性

### 4.1 硬限制：Workers 不能加入 WireGuard

D8 的網路設計是：orchestrator ↔ 節點走 WireGuard，node-agent 只監聽 WireGuard 位址，節點上沒有任何公開的 HTTP port。Workers 沒辦法建 WireGuard 介面，所以 **orchestrator 搬上 Workers 的前提是先推翻 D8**：

- 每台節點跑 `cloudflared`（只有出站連線），node-agent 改成經 Tunnel 對外，由 Access service token 保護，或改用 Workers VPC（beta）走私有連線。
- node-agent 的 HMAC 驗證保留。

### 4.2 要改寫的部分

| 項目 | 現況 | Workers 版 |
|---|---|---|
| 健康檢查 | `setInterval` 每 60 秒依序檢查所有實例 | Cron Trigger（最短間隔 1 分鐘）；實例數多時要拆給 Queues / Durable Object 分散執行，或改成由 node-agent 主動回報（見 §4.3） |
| 背景佈建（720 秒輪詢） | 回應後繼續在背景跑 | `waitUntil` 只能在回應後再跑 30 秒，所以要改成 Durable Object alarm，或 Cloudflare Workflows（`step.sleep`） |
| `clients/ws-rpc.ts` | `ws` 套件 | 改用 `fetch` 加 `Upgrade: websocket` header。node-agent 代理 sidecar `/health` 之後，這段可能可以直接拿掉 |
| R2 presign | `@aws-sdk/client-s3` | 改用 R2 binding 或 `aws4fetch` |
| `services/crypto.ts` | `node:crypto` | 開 `nodejs_compat`，或改用 Web Crypto（AES-GCM、HMAC 都原生支援） |
| 記憶體內狀態 | `byokDegradedState` Map | 改存 KV 或 Durable Object |
| 啟動流程 | `src/index.ts`：`bootstrapServerPool()` 完成後才 `serve()` | 改成 Cron 或在第一個請求時處理 |
| 誰能呼叫它 | 公開 Tunnel 網域 + Access + `ORCHESTRATOR_INTERNAL_TOKEN` | 只用 Service Binding，**完全不需要公開網域** |

### 4.3 額度試算

數字來自 Cloudflare 官方 limits 頁面，2026-10-27 查證（見 §9）。

| 限制 | Workers Free | Workers Paid（$5 / 月） |
|---|---|---|
| 每次執行的 subrequest | 50 | 10,000（可調到 1,000 萬） |
| Cron Trigger 每次的 CPU | 10 ms | 30 秒（間隔小於 1 小時） |
| 回應後 `waitUntil` 還能跑多久 | 30 秒 | 30 秒 |
| 每日請求數 | 10 萬（帳號內共用） | 每月 1,000 萬內含 |
| Workflows | 可用：每個 step 10 ms CPU，每個 instance 50 次 subrequest | 每個 step 30 秒 CPU，每個 instance 10,000 次 subrequest |

**健康檢查的 subrequest：** 以現行 Zeabur 版本計，每個 running 實例每次檢查約 5 次：查狀態、sidecar health、更新 `last_health_at`、查 `member_configs`、查 keyring 狀態。

| 做法 | 10 個實例 | 50 個實例 | 200 個實例 |
|---|---|---|---|
| 單一 Cron 依序檢查 | 約 51 次，**超過 Free 的 50 次上限** | 約 251 次，Paid 才行 | 約 1,001 次，Paid 才行 |
| 每個實例拆成一次執行 | 每天 14,400 次 | 每天 72,000 次，吃掉 Free 每日額度的 72%（和 gatekeeper / portal-api 共用） | 每天 288,000 次，超過 Free |
| node-agent 本機檢查、每台節點每分鐘回報一次 | 每天 1,440 × 節點數 | 同左 | 同左 |

**背景佈建：** 一次佈建要輪詢最多 24 次，再加上 seed keyring、config patch、onboard 等呼叫。用 Free 方案的 Workflows（每個 instance 50 次 subrequest）會很吃緊。

**結論：** 實際上要用 Workers Paid（$5 / 月，三個 Worker 共用），並把健康檢查改成由 node-agent 主動回報。

### 4.4 好處與代價

**好處：**
- 不用維護主機，沒有 OS 更新、SSH 與防火牆要管。
- orchestrator 只靠 Service Binding 被呼叫，沒有任何公開網域。
- 節點只靠 `cloudflared` 對外連線，連 WireGuard 的 UDP port 都不用開。
- 不用擔心 Oracle 回收主機。

**代價：**
- 整個控制面都依賴 Cloudflare 一家。不過 Telegram 入口 gatekeeper 本來就在 Cloudflare，這部分的依賴沒有增加。
- Durable Object / Workflows 的寫法綁定 Cloudflare，之後要搬回 VPS 就得再改。
- Tunnel 的 TLS 在 Cloudflare 邊緣解開，節點流量（包含 `/admin/rotate-key` 傳的 LLM 金鑰）在 Cloudflare 那裡是明文；WireGuard 則是端對端加密。
- 要好幾週改寫，還要同步改節點網路。

### 4.5 什麼時候值得重新評估

下列條件都成立時，再評估搬上 Workers：

1. 會員都已遷離 Zeabur，exec 呼叫點全部移除（[05 §8](../../docs/environment/05-node-agent.md#8-exec-呼叫點的遷移)）。
2. node-agent 已穩定，而且健康檢查已改成由 node-agent 主動回報。
3. Oracle 出現回收或改規則的跡象，或維護控制主機的成本明顯變高。
4. 願意推翻 D8，節點改用 `cloudflared`。

---

## 5. 會員節點的供應商：OVH 與 Hetzner

| 項目 | 說明 |
|---|---|
| 主力 | **OVH VPS-4**。每 GB RAM 最便宜：24 GB 的每月 $27.50 可以放 10 位會員；48 GB 的每月 $43.50（[04 §2](../../docs/environment/04-runtime-nodes.md#2-節點-)） |
| Hetzner 的角色 | ① 第二家供應商，分散單一廠商倒掉的風險（D4）<br>② bare metal 主機（AX41-LTD，64 GB，$69），之後可以升級 Kata 隔離 |
| Hetzner 現況 | Hetzner Cloud 從 2026-06 起全部方案都標示缺貨 |
| 什麼時候需要 Hetzner | 10 位會員只需要 1 台節點，Hetzner 要到第 2 台節點才有作用。Phase 1–2 先不用 Hetzner 不會有損失；萬一 OVH 出事，可以從 R2 備份還原到別家 |
| 為什麼不放 Cloudflare Containers | 容器每次重啟 disk 就重置，但會員的 `/root/.openclaw` 需要持久化 volume；最小規格每人每月約 $9.9，常駐成本高於 VPS 方案（[survey §4.1](./hosting-platform-cost-comparison-2026-10.md#41-總表)） |
| 為什麼不用 PaaS | Fly.io 常駐每人約 $7–9、Railway 每人 $6 以上、Northflank 每人 $12 以上，都高於 VPS 方案（D3） |

---

## 6. 縮減服務商的選項

| 做法 | 服務商 | 月費變化 | 改程式 | 風險 |
|---|---|---|---|---|
| 先不用 Hetzner | 3 家 | $0 | 無 | 會員 runtime 只靠 OVH 一家，靠 R2 備份當災難復原 |
| orchestrator 改住 OVH VPS-1，加上不用 Hetzner | **2 家** | +$5.35 | 無 | 沒有 Oracle 回收的風險；但 OVH 一出事，控制面和 runtime 會一起受影響 |
| orchestrator 和會員擠同一台 OVH 節點 | 2 家 | $0 | 無 | 打破控制面與會員的隔離 |
| orchestrator 搬上 Workers，節點改走 Tunnel | 2 家 | $0–5 | 好幾週 | 趕不上 Zeabur 關閉的時程 |
| 會員放 Oracle A1 剩下的額度 | — | $0 | arm64 image | 上游 OpenClaw 有沒有 arm64 image 未確認；而且和控制主機同一個帳號、同一家，不建議 |

D9 選 Oracle，等於是為了每月省 $5.35 多加一家服務商，同時接受被回收的風險。D11 維持這個取捨，但要求先完成 PoC-0，確認 Oracle 真的申請得到、也連得通。

---

## 7. 決策（D11，2026-10-27）

| 項目 | 內容 |
|---|---|
| 決策 | orchestrator **維持 Oracle Cloud Always Free A1**；OVH VPS-1 仍是備援 |
| 不採用 | • Workers：要推翻 D8 並大幅改寫，趕不上時程，Phase 4 以後再評估<br>• OVH VPS-1 當主機：每月 $5.35，選擇維持免費額度方案<br>• 和會員同機：打破隔離 |
| 附帶要求 | **最優先執行 PoC-0**：申請 Oracle 帳號，並用 WireGuard 連到 OVH VPS-1 上的會員 OpenClaw，確認方案可行 |
| Hetzner | 2026-10-27 決定先以 OVH 為主，Hetzner 延到需要第 2 台節點、或要升級 bare metal + Kata 時再導入（D12） |

---

## 8. 可行性驗證計畫（PoC-0）

### 8.1 目標與範圍

**要回答的問題：**「Oracle A1 控制主機 ↔ WireGuard ↔ OVH 節點上的會員 OpenClaw」這條路是否申請得到、連得通、穩定，而且對外沒有暴露。

| 範圍內 | 範圍外（留給 Phase 0 / Phase 1） |
|---|---|
| Oracle 帳號申請、升級 PAYG、quota、budget、建 A1 主機 | orchestrator 程式部署（需要先做 arm64 多架構 image） |
| OVH VPS-1 訂購與基本防護 | node-agent（還沒寫）；PoC-0 直接把 sidecar port 綁在 WireGuard 位址上 |
| WireGuard 連通：由 A1 主動連線，A1 不開 inbound port | 密度驗證（VPS-1 只有 4 GB，只放得下 1 個實例；密度在 Phase 1 用 VPS-4 驗證） |
| 用 gVisor 在 VPS-1 跑會員 composite image | 經 Tunnel 的 Telegram 端對端流程 |
| 從 A1 經 WireGuard 呼叫 sidecar；確認公網連不到 | Cloudflare Tunnel 設定 |

### 8.2 拓樸

```
┌──────────────────────────────┐                ┌────────────────────────────────────┐
│ Oracle A1（US West Phoenix）  │                │ OVHcloud US VPS（amd64）             │
│ wg0: 10.8.0.1                │  WireGuard     │ wg0: 10.8.0.2  UDP 51820            │
│ 不開 inbound（只有限定 SSH）   │ ─────────────▶ │ （只放行 A1 的 reserved IP）          │
│ PersistentKeepalive = 25     │  A1 主動連線    │                                     │
│                              │                │ docker --runtime=runsc              │
│ curl 10.8.0.2:8080/health    │ ─────────────▶ │  └ poc-member（composite image）     │
└──────────────────────────────┘                │     sidecar :8080 → 只綁 10.8.0.2    │
                                                │     gateway :18789 / webhook :8787  │
                                                │     （不 publish）                   │
                                                └────────────────────────────────────┘
```

### 8.3 步驟

**步驟 1：Oracle 帳號與 A1 主機**

設定細節沿用 [03 §5.6](../../docs/environment/03-orchestrator.md#56-採用後的設定清單phase-0) 與 [03 §5.8](../../docs/environment/03-orchestrator.md#58-確保不超出免費額度資源也夠用)：

1. 註冊帳號，home region 選 **US West (Phoenix)**。⚠ 之後不能改。
2. 升級 PAYG。
3. 設 $1 budget 告警，以及 compartment quota：A1 ≤ 2 OCPU / 12 GB、block storage ≤ 200 GB。
4. 建 A1 Flex 1 OCPU / 6 GB，Ubuntu 24.04 arm64，並綁 reserved public IP。
   - 容量不足時，三個 AD 輪流試，並記錄嘗試過的日期。
5. 防火牆：
   - Security List / NSG 的 ingress 只留限定來源的 SSH，egress 保持預設全開。WireGuard 是 A1 主動連出，OCI 的規則是 stateful，回程封包會自動放行。
   - 主機上用 nftables / iptables，**不要用 UFW**。

**步驟 2：OVHcloud US VPS**

1. 先開 OVHcloud US 帳號：訂美國機房必須用 US 帳號，開立條件待確認，必要時問客服。再依庫存訂 VPS：US-EAST-VA 的 VPS-1（$5.35）或 US-WEST-OR 的 VPS-2（$10），系統裝 Ubuntu 24.04。庫存可用 `scripts/poc-0/ovh-vps1/00-check-stock.sh` 查（§9.3）。
2. SSH 只允許金鑰登入，nftables 預設拒絕所有 inbound，只放行：
   - UDP 51820，來源限 A1 的 reserved IP。
   - SSH，來源限管理者 IP。

   ⚠ Docker 與 nftables 的兩個陷阱：
   - Docker 發佈的 port 走 PREROUTING → FORWARD（`DOCKER` chain），**不經過 INPUT**，所以在 INPUT 寫「8080 只限 `wg0`」不會生效。真正的保護是步驟 4 把 port 綁在 `10.8.0.2`；要再限制只有 `10.8.0.1` 能連，規則要寫在 `DOCKER-USER` chain。
   - 自己的 nftables 設定只管自己的 table，**`/etc/nftables.conf` 開頭不要寫 `flush ruleset`**。否則 reload 時會把 Docker 的 chain 一起清掉，容器網路就斷了。
   - Ubuntu 的 `nftables.service` 預設 `ExecStop=nft flush ruleset`，`systemctl restart nftables` 或套件升級也會清掉 Docker 的 chain。要用 systemd drop-in 把 `ExecStop` 改成只刪自己的 table。
3. 安裝 Docker Engine 與 gVisor，執行 `runsc install` 把 `runsc` 註冊成 Docker runtime。VPS 上沒有 KVM，所以用預設的 systrap 模式。
4. 對 GHCR 執行 `docker login`，使用唯讀的 pull 憑證。

**步驟 3：WireGuard**

兩邊各自用 `wg genkey` 產生 keypair。私鑰只存在本機的 `/etc/wireguard/`（權限 600），**不進 repo**。

A1 的 `/etc/wireguard/wg0.conf`：

```ini
[Interface]
Address = 10.8.0.1/24
PrivateKey = <A1 私鑰>
# 不設 ListenPort：A1 只主動連出，不需要開 inbound

[Peer]
# OVH VPS-1（PoC 節點）
PublicKey = <VPS-1 公鑰>
Endpoint = <VPS-1 public IP>:51820
AllowedIPs = 10.8.0.2/32
PersistentKeepalive = 25
```

VPS-1 的 `/etc/wireguard/wg0.conf`：

```ini
[Interface]
Address = 10.8.0.2/24
ListenPort = 51820
PrivateKey = <VPS-1 私鑰>

[Peer]
# Oracle A1 控制主機
PublicKey = <A1 公鑰>
AllowedIPs = 10.8.0.1/32
# 不設 Endpoint：由 A1 主動連入
```

兩邊都執行 `systemctl enable --now wg-quick@wg0`，讓重開機後自動連上。

**步驟 4：在 VPS-1 跑會員 composite image**

啟動指令與 env 沿用現行 `ZeaburProvisioner`：

- 啟動指令：`providers/zeabur-provisioner.ts:241-248`，先跑 state-root prep，背景啟動 sidecar，再啟動 gateway supervisor loop。
- env：`services/provision.ts:234-255`，包括 `SIDECAR_ADMIN_TOKEN`、`OPENCLAW_GATEWAY_TOKEN`、`OPENCLAW_HOOKS_TOKEN`、`PORT=8080`、`LLM_AUTH_MODE`、`LLM_PROVIDER`、`LLM_BASE_URL`、`MEMBER_ID`、`LLM_API_KEY=proxy-managed`、`TOKEN_CALLBACK_BASE_URL`、`OPENCLAW_STATE_DIR`、`OPENCLAW_CONFIG_PATH` 等。
- PoC 一律用測試值：token 用 `openssl rand -hex 32` 產生，`MEMBER_ID` 用測試 UUID，存在 VPS-1 上權限 600 的 env 檔。

```sh
docker run -d --name poc-member --restart unless-stopped \
  --runtime=runsc \
  --memory=2g --cpus=1 --pids-limit=512 \
  -v poc-member-state:/root/.openclaw \
  -p 10.8.0.2:8080:8080 \
  --env-file /root/poc-member.env \
  ghcr.io/iclawagent/iclaw-openclaw:<目前正式版 tag> \
  sh -c '<與 ZeaburProvisioner 相同的啟動指令>'
```

⚠ `-p` **一定要綁 `10.8.0.2`**，不要寫成 `-p 8080:8080`。Docker 發佈的 port 會繞過 nftables / UFW 的規則，寫成後者等於把 sidecar 開在公網上。

⚠ **開機順序：** port 綁在 `10.8.0.2`，所以 Docker 必須等 `wg0` 起來才能啟動容器，否則會出現 `cannot assign requested address`，容器起不來。做法二選一：
- 替 `docker.service` 加 systemd drop-in：`After=wg-quick@wg0.service`、`Requires=wg-quick@wg0.service`。
- 比較簡單的退路：設定 `net.ipv4.ip_nonlocal_bind=1`，允許綁定還不存在的位址。

P0-5 的重開機測試就是要抓這個問題。

**步驟 5：驗證**

從 A1 執行：

1. `wg show`：看到最近的 handshake 時間。
2. `ping 10.8.0.2`：記錄延遲。
3. `curl -s http://10.8.0.2:8080/health`：回傳 `{"status":"healthy",...}`。
4. 帶 `X-Admin-Token` 呼叫一個 sidecar admin API（例如 gateway 狀態），確認 gateway 有起來。

從外部網路（例如筆電）執行：

5. 對 VPS-1 public IP 掃 TCP 全部 port：只看得到 SSH（而且只有來源 IP 符合時才看得到），8080、18789、8787 都看不到。
6. 對 A1 public IP 掃：只看得到限定來源的 SSH。

韌性與穩定度：

7. 分別重開 VPS-1 與 A1：WireGuard 自動重連，容器自動重啟，不用手動介入。
8. 在 A1 上用 cron 每分鐘打一次 `/health` 並記錄結果，連續觀察 24 小時以上，看有沒有斷線。

加做項目（建議，可以提早降低 Phase 1 的風險）：

9. 在 gVisor 裡跑 `npm install`、`git clone`、安裝 OpenClaw skills，確認相容性（對應 Phase 1 驗收條件 ①）。
10. 套用容器安全基線（`--cap-drop=ALL`、`--security-opt no-new-privileges`），看會不會有功能壞掉（[04 §4](../../docs/environment/04-runtime-nodes.md#4-容器安全基線-上線前必做)）。
11. 觀察 7 天以上：Oracle console 沒有出現閒置回收通知、主機仍標示 Always Free-eligible、Cost Analysis 顯示 $0.00。

### 8.4 驗收條件

| # | 條件 | 必要 |
|---|---|---|
| P0-1 | Oracle 帳號已升級 PAYG；Phoenix 的 A1 1 OCPU / 6 GB 已建好並綁定 reserved IP；quota 與 budget 已生效 | ✅ |
| P0-2 | A1 不開任何 inbound port（SSH 除外），也能和 VPS-1 建立 WireGuard handshake | ✅ |
| P0-3 | 會員 composite image 在 VPS-1 的 gVisor 裡啟動，sidecar `/health` 正常，gateway 有起來 | ✅ |
| P0-4 | 從 A1 經 `wg0` 能呼叫 sidecar；從公網掃不到 8080 / 18789 / 8787 | ✅ |
| P0-5 | 兩台各自重開機後都會自動恢復；連續 24 小時沒有斷線 | ✅ |
| P0-6 | 記錄 A1 ↔ VPS 的延遲，預期西岸約 37 ms、東岸約 58 ms（§9.2） | 記錄即可 |
| P0-7 | gVisor 下 npm / git / skills 安裝正常 | 建議（Phase 1 必要） |
| P0-8 | 觀察 7 天沒有被回收，費用 $0.00 | 建議 |

P0-1 到 P0-5 全部通過，就確認「Oracle 控制主機 + WireGuard + OVH 節點」可行，繼續 Phase 0 的其他工作。

### 8.5 失敗時的退路

| 失敗情況 | 退路 |
|---|---|
| Oracle 註冊被拒、帳號被停，或 Phoenix 的 A1 一直沒有容量 | orchestrator 改住 OVHcloud US 的 VPS-1（每月 $5.35，原本的備援方案）。這樣服務商也會順勢縮成 Cloudflare + OVH 兩家 |
| OVHcloud US 帳號開不了 | PoC-0 節點改用其他美國供應商（只需要一台 4 GB 以上的 x86 VM）；會員節點的供應商在 PoC-0 後重新評估 |
| 7 天內被判定閒置或被回收 | 同上，並把這次經驗記錄到 [03 §5.5](../../docs/environment/03-orchestrator.md#55-什麼時候切回-ovh-vps-1) |
| WireGuard 經常斷線 | 先檢查 keepalive 與防火牆；仍不穩就評估 Tailscale / Headscale，或改用 `cloudflared`（相當於 §4.1 的網路改法） |
| 會員 image 在 gVisor 下跑不起來 | 屬於 Phase 1 的風險，提早發現：先找出相容問題；不行就改用 runc 加強化設定，或走 bare metal + Kata |

### 8.6 準備項目、成本與時程

| 項目 | 內容 |
|---|---|
| 帳號 | 註冊 Oracle 與 OVH；準備 SSH 公鑰與管理者 IP |
| 準備項目 | VPS-1 bootstrap 腳本（Docker、gVisor、nftables、WireGuard）、兩邊的 WireGuard 設定範本、會員容器 env 範本與驗證腳本。已放在 [`scripts/poc-0/`](../../scripts/poc-0/README.md)，Oracle 部分建議在 OCI Cloud Shell 執行 |
| 成本 | Oracle $0；OVH VPS-1 每月 $5.35。PoC 結束後 VPS-1 可以留著，當 Phase 0「OVH 重建演練」的目標機 |
| 時程 | 帳號與主機開好之後，約 1–2 人日；P0-8 需要再觀察 7 天 |

---

## 9. 後續更新：區域改為美國（D13）

2026-10-27 討論 home region 時，決定 **orchestrator 與會員節點都不放 EU**，region 改為美國。

### 9.1 決定

| 項目 | 內容 |
|---|---|
| Oracle home region | **US West Phoenix**（us-phoenix-1，3 個 AD） |
| 會員節點與備援 VPS | **OVHcloud US**：US-WEST-OR（Hillsboro）、US-EAST-VA（Vint Hill） |
| PoC-0 節點 | 先確認 OVHcloud US 帳號可以開立，再依庫存選 |
| 會員節點規格缺貨 | PoC-0 做完再處理 |

### 9.2 為什麼是 Phoenix

延遲來自 WonderNetwork 公開 ping 數據（2026-10-13～10-27）。以 Portland 代表 OVH Hillsboro，以 Washington DC 代表 Ashburn 與 OVH Vint Hill：

| Oracle region | 到 OVH 西岸（OR） | 到 OVH 東岸（VA） | 最差情況 |
|---|---|---|---|
| **Phoenix** | 約 37 ms | 約 58 ms | **58 ms** |
| Ashburn | 約 81 ms | 個位數 ms | 81 ms |

節點之後放東岸或西岸，要看哪邊有貨，現在還不確定。Phoenix 到兩邊都不遠，所以選它。

**當時的對照：** 節點若放 EU，Phoenix 到 Frankfurt 約 159 ms；節點若放新加坡，Phoenix 約 177 ms、Frankfurt 約 158 ms。也就是說，如果節點不在美國，Phoenix 不管放哪個洲都比較慢。D13 把節點也移到美國，這個問題就消失了。

### 9.3 OVHcloud US 的價格與庫存

用 OVH 官方 API 查詢（2026-10-27 09:22 UTC）：

| 方案 | 規格 | 月費 | US-WEST-OR | US-EAST-VA |
|---|---|---|---|---|
| VPS-1 2027 | 2c / 4 GB | $5.35 | ❌ | ✅ |
| VPS-2 2027 | 4c / 8 GB | $10 | ✅ | ❌ |
| VPS-3 / VPS-4 2027 | 12 / 24 GB | $14.5 / $27.5 | ❌ | ❌ |
| 2026 系列全部 | — | — | ❌ | ❌ |

- 價格和 ASIA 子公司相同；catalog 標示稅率 0%，各州可能另收銷售稅。
- 同一時間查 EU 與亞太機房：VPS-1 只有 DE、SBG、UK、BHS、SGP 有貨，VPS-4 2027 與整個 2026 系列**全球缺貨**。
- 庫存隨時會變，可用 [`scripts/poc-0/ovh-vps1/00-check-stock.sh`](../../scripts/poc-0/ovh-vps1/00-check-stock.sh) 重新查詢。

### 9.4 提醒

1. **OVHcloud US 帳號：** OVH 表示訂美國機房的服務要用 OVHcloud US 帳號（獨立的美國法人）。開立條件沒有官方說明，必要時問客服。
2. **GDPR：** GDPR 是否適用主要看是否鎖定或處理 EU 居民的資料（第 3(2) 條）。依 EDPB 對適用範圍的指引，非 EU 公司只是使用 EU 機房，並不會因此適用 GDPR 全部規範；反過來，服務若對 EU 使用者開放，機房在美國也一樣要遵守。建議法務確認（列在 07 的待驗證）。

### 9.5 來源

- 延遲：https://wondernetwork.com/pings/Phoenix/Portland 、https://wondernetwork.com/pings/Phoenix/Washington 、https://wondernetwork.com/pings/Portland/Washington 、https://wondernetwork.com/pings/Phoenix/Frankfurt 、https://wondernetwork.com/pings/Phoenix/Singapore 、https://wondernetwork.com/pings/Frankfurt/Singapore
- OVH API：`https://api.us.ovhcloud.com/1.0/order/catalog/public/vps?ovhSubsidiary=US`、`/1.0/vps/order/rule/datacenter`
- OVHcloud US 帳號：https://support.us.ovhcloud.com/hc/en-us/articles/115001286870-Creating-an-OVHcloud-account 、https://community.ovhcloud.com/t/welcome-to-the-us/48339
- A1 容量（軼聞）：https://blog.easecloud.io/ai-cloud/launch-oracle-cloud-llms-in/ 、https://community.oracle.com/customerconnect/discussion/738457/ampere-out-of-capacity-eu-frankfurt-1

---

## 10. 參考來源

以下皆於 2026-10-27 存取。

- Cloudflare Workers limits：https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Workflows limits：https://developers.cloudflare.com/workflows/reference/limits/
- Cloudflare Containers 定價與限制：見 [hosting-platform-cost-comparison-2026-10.md](./hosting-platform-cost-comparison-2026-10.md) §12
- Oracle Always Free 額度、PAYG、quota、budget：見 [03 §7](../../docs/environment/03-orchestrator.md#7-參考來源)
- WireGuard quick start：https://www.wireguard.com/quickstart/
- gVisor 安裝：https://gvisor.dev/docs/user_guide/install/
- Docker 發佈 port 與防火牆的關係：https://docs.docker.com/engine/network/packet-filtering-firewalls/
- 程式碼依據：`iclawagent-app/packages/orchestrator/src`（`services/health.ts`、`services/provision.ts`、`providers/zeabur-provisioner.ts`、`clients/ws-rpc.ts`、`clients/r2.ts`、`services/crypto.ts`、`routes/telegram.ts`、`src/index.ts`）
