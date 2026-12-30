# iClawAgent 服務託管平台重新評估（Zeabur 退場）— 成本比較

> **Snapshot notice (2026-12):** The migration analysed here was not carried out; the project was paused in December 2026.

> 日期：2026-10-20
> 狀態：Draft（方向已定，待 Phase 1 PoC 驗證）
> 價格擷取日：2026-10-20（官方價格頁 / 官方 Price API 為主；標「未驗證」者為第三方資料或推估）
> 取代 / 延伸：
> - [archive/iClawAgent-cloud-docker-platform-comparison.md](./archive/iClawAgent-cloud-docker-platform-comparison.md)（2026-02，Fly.io 基線）
> - [zeabur-server-capacity-planning.md](./zeabur-server-capacity-planning.md)（2026-04，Zeabur Dedicated Server）
> - ../financial/flyio-zeabur-openclaw-container-cost-comparison-2026-03-30.md (not included in this public snapshot)
>
> 決策輸入（2026-10-20 確認）：
> 1. Zeabur 平台即將關閉，預計 **1–3 個月內**
> 2. 會員 runtime 不限區域、以最便宜為準 → 節點主區域選 **EU（Hetzner / OVH）**
> 3. 可接受大幅重構
> 4. 控制面採「**拼免費額度**」：gatekeeper / portal-api 放 Cloudflare Workers Free、backoffice-api 放 Render Free、orchestrator 放 OVH VPS-1（見 §5.2）
>
> **後續更新（2026-10-21）：** orchestrator 改用 Oracle Cloud Always Free A1 當控制主機，OVH VPS-1 改為備援。環境架構與決策的最新狀態以 [docs/environment/](../../docs/environment/README.md) 為準。

---

## TL;DR

- **推薦方案 B：全部自管在 EU。** 會員 runtime 跑在 **EU 自管節點**（OVH VPS-4 48 GB / Hetzner AX41），以 **gVisor 隔離**，由自寫的 **node-agent** 接管容器生命週期。50–200 人規模下，單位成本約 **$1.8–2.7 / 會員 / 月**（樂觀抓每 slot 1.5 GB，保守抓每 slot 2 GB 硬預留），是唯一能守住每實例 $3 成本目標（§1.2）、成本又可預測的路線。
- **控制面：拼免費額度**（2026-10-20 決定），每月 **$5.35**：
  - **gatekeeper、portal-api**：放 Cloudflare Workers Free，沒有冷啟動，兩者之間用 Service Binding 呼叫。
  - **backoffice-api**：放 Render Free，只有管理員使用，可以接受冷啟動。
  - **orchestrator**：放 OVH VPS-1（$5.35），透過 **Cloudflare Tunnel + Access service token** 只讓上面 3 個服務呼叫；它和節點之間走 **WireGuard**。
  - **時程上分兩步**：Zeabur 關閉前，先把 4 個服務都用 Compose 放在 VPS-1 上，最快脫離 Zeabur；遷移完成後，再把 gatekeeper / portal-api 搬到 Workers、backoffice-api 搬到 Render Free（約 5.5–7 人日，見 §5.2）。
- **不需要 Fly 過橋。** Zeabur 還有 1–3 個月，足夠直接建好自管（約 15–24 人日）。`FlyProvisioner` 保留作為 **PoC 失敗時的緊急備案**（常駐約 $7–9 / 會員）。DR 改用「第二家供應商節點（OVH + Hetzner）+ R2 備份還原」。
- **排除：**
  - AI sandbox 平台：24/7 約 $36–60
  - Cloud Run：≥ $52
  - Cloudflare Containers：disk 每次啟動重置
  - Koyeb：亞洲無 volume
  - AWS Fargate / Azure ACA：隱藏固定費高
  - Northflank 全託管：$12+ / 會員
- **舊容量規劃已失效：** Hetzner Cloud 在 2026 年漲價兩次，官網目前全方案標示「currently unavailable」，舊規劃的「$19 / 16 GB」不能再用。

---

## 目錄

1. [背景與重新評估原因](#1-背景與重新評估原因)
2. [需求與約束（由程式碼導出）](#2-需求與約束由程式碼導出)
3. [架構拆分：控制面與 runtime 分開託管](#3-架構拆分控制面與-runtime-分開託管)
4. [會員 runtime 候選平台](#4-會員-runtime-候選平台)
5. [控制面託管比較](#5-控制面託管比較)
6. [組合方案與成本情境](#6-組合方案與成本情境)
7. [安全性比較](#7-安全性比較)
8. [遷移工作量估算](#8-遷移工作量估算)
9. [建議與路線圖](#9-建議與路線圖)
10. [後續待辦（本文件不執行）](#10-後續待辦本文件不執行)
11. [未驗證項目](#11-未驗證項目)
12. [參考來源](#12-參考來源)

---

## 1. 背景與重新評估原因

### 1.1 為什麼要重做

- **Zeabur 平台即將關閉。** 這是使用者提供的資訊。公開資訊只查到 [Zeabur AI Hub 停運公告](https://zeabur.com/changelogs/aihub-shutdown)（2026-08 資安事件後停運）；平台整體的關閉時程以官方通知為準。
- **既有文件有幾個結論已經失效：**

| 舊結論 | 出處 | 現況 |
|---|---|---|
| Gatekeeper / Orchestrator 依賴 Fly 6PN，不能搬離 runtime 平台 | [frontend-and-api-tech-stack-comparison.md](./frontend-and-api-tech-stack-comparison.md) §1.2、§5.1 | **已失效。** Zeabur 時期控制面已改用 provider API + exec 管理 runtime，控制面和 runtime 的位置早已解耦，可以分開託管 |
| 每實例 256–512 MB 即可 | archive 比較 §2.4 | Phase 0 實測 512 MB 就 OOM。實際配置 2 GB，優化目標 1 GB（unit-economics-v2.md (not included in this public snapshot) §3.1） |
| Hetzner CX/CPX $19 / 16 GB CP 值最高 | [zeabur-server-capacity-planning.md](./zeabur-server-capacity-planning.md) §1 | Hetzner Cloud 在 2026-04-01 與 2026-06-15 兩度漲價。官網全方案標「currently unavailable」，status 頁自 2026-06-26 起掛「Limited availability of cloud instances」 |
| Fly.io RAM $5 / GB | 舊 financial 文件 | 官方價格頁現為 **$6 / GB / 30d**，並新增 snapshot 費。第三方稱 2026-10-01 生效，日期未驗證 |

### 1.2 評估原則

1. **成本優先，不限區域。** 延遲主要卡在 LLM 呼叫，機房位置影響有限。
   - 成本目標：每實例 runtime **≤ $3 / 月**，控制面固定成本另計。
   - 24/7 每實例超過 $5 的方案，只適合當過橋或 DR，不能當主力。
2. **安全：**
   - 每位會員都要有強隔離。
   - LLM 密鑰只放在 sidecar。
   - 內部 API 不對外公開。
3. **降低供應商退場風險：**
   - 使用標準 OCI image。
   - provisioner 要能替換。
   - 至少保留兩個可用的 provider，不再綁死單一小型平台。
4. **可接受大幅重構。** 允許移除 exec relay、改寫 provisioner、調整 DB 欄位。

---

## 2. 需求與約束（由程式碼導出）

| 項目 | 現況 | 對託管平台的要求 | 來源 |
|---|---|---|---|
| Runtime 結構 | OpenClaw gateway（Node）與 iclaw-openclaw-proxy(sidecar)（Bun）放在同一 runtime；LLM key 只存在 sidecar | 需支援同容器多 process，或多容器共享 localhost | [C4](../system-design/iClawAgent-c4-architecture.md) Level 2 |
| 記憶體 | 閒置約 280 MB、活躍約 680 MB；heap 上限 1024 MB；目前配置 2 GB，目標 1 GB | 單實例至少 1 GB。共享主機以**平均 1.5 GB 預留 + 每台主機 2 GB 系統開銷**估算密度 | [capacity planning](./zeabur-server-capacity-planning.md) §2 |
| 持久化 | OpenClaw state dir 掛載 volume | 每會員一個獨立持久 volume（1–5 GB）。**本機磁碟優先**；EFS / Azure Files / GCS FUSE 這類網路檔案系統有延遲與檔案鎖風險 | `OPENCLAW_DEFAULTS.volumeMountPath` |
| 常駐 | OpenClaw 有 heartbeat（範例 `every: "30m"`）和 cron | **預設 24/7。** 若要 scale-to-zero，heartbeat / cron 必須改由控制面從外部喚醒 | [openclaw deep dive](./openclaw-research-deep-dive-0326.md) |
| 生命週期 API | `IProvisioner` 定義 provision / waitForReady / exec / stop / start / destroy / getStatus / updateImage | 平台必須提供程式化 API | `packages/orchestrator/src/providers/types.ts` |
| exec | orchestrator 內有 17 個 exec 呼叫點：Telegram relay、health、keyring seed、onboard（timeout 120 s）、lifecycle shell script 等 | 平台要有 exec API；**或者**重構成私網 HTTP 直連 sidecar。`clients/sidecar.ts` 原本就是 Fly 6PN 時期的 HTTP 直連實作 | `routes/instances.ts`、`services/{health,lifecycle,provision,sidecar-key}.ts` |
| Telegram ingress | Gatekeeper → Orchestrator → exec → `localhost:8787` | 平台有私網或多 port 時，可改成「Orchestrator → 私網 sidecar:8080 → 8787」，移除 exec workaround | [INC-2026-04-11](../../docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md) |
| Image | 放在 GHCR 私有 registry | 需支援 private registry pull；若用 arm64 主機要先做 multi-arch image | `iclaw-openclaw-image-ghcr` skill |
| 備份 | 已有 R2 備份（單份上限 200 MB，presigned URL） | 平台不必內建備份；**volume 不複寫的平台必須依賴 R2 備份** | `BACKUP_DEFAULTS` |
| 控制面 | 4 個 Node 22 + Hono 服務，各 256–512 MB；orchestrator 有背景 loop（health、onboarding-cleanup） | 都要常駐；**orchestrator 必須 internal-only** | `packages/*/src` |

---

## 3. 架構拆分：控制面與 runtime 分開託管

| 層 | 服務 | 可選託管 | 建議 |
|---|---|---|---|
| 前端 | portal-web、backoffice-web | Cloudflare Pages | **不變** |
| 公開 API | portal-api、backoffice-api、gatekeeper | PaaS / Cloudflare Workers / VPS | **gatekeeper、portal-api → Workers Free；backoffice-api → Render Free**（過渡期先放 VPS-1） |
| 內部控制 | orchestrator | PaaS private service / 控制專用 VPS | OVH VPS-1，只透過 Tunnel + Access service token 對外，**不放在 runtime 節點** |
| 會員 runtime | N 組 OpenClaw + sidecar | 託管 microVM / PaaS / 自管節點 | EU 自管節點（OVH + Hetzner 兩家分散）；Fly.io 只當緊急備案 |
| 資料 | Supabase、Upstash Redis、R2 | — | 不變 |

**關於「portal-api 放 Render」：** 改放 Workers。

- Render Free 閒置 15 分鐘就休眠，冷啟動約 1 分鐘。會員登入 Portal 要等一分鐘。
- 所以 Render Free 只分給**只有管理員使用的 backoffice-api**；portal-api 放沒有冷啟動的 Workers Free。
- Render Hobby workspace 最多 25 個 services，**不適合放會員 runtime**。

### 3.1 推薦拓樸（方案 B）

```mermaid
flowchart LR
  TG[Telegram]
  subgraph CF[Cloudflare - Free]
    PW[portal-web / backoffice-web<br/>Pages]
    GK[gatekeeper<br/>Workers]
    PA[portal-api<br/>Workers]
    TUN[Tunnel + Access<br/>service token only]
  end
  subgraph RD[Render - Free]
    BA[backoffice-api]
  end
  subgraph VPS[OVH VPS-1 EU - $5.35]
    OR[orchestrator]
  end
  subgraph NODES[自管 runtime 節點 - OVH / Hetzner EU]
    NA[node-agent]
    M1[member A<br/>OpenClaw + sidecar<br/>gVisor]
    M2[member B ...]
  end
  TG -->|POST /wh/:botId| GK
  PW --> PA
  PW --> BA
  GK -->|Service Binding| PA
  GK --> TUN
  PA --> TUN
  BA --> TUN
  TUN --> OR
  OR -->|WireGuard + HMAC| NA
  NA --> M1
  NA --> M2
  M1 -->|via sidecar| LLM[(LLM Providers)]
  M1 -->|presigned URL| R2[(R2 backup)]
```

- **控制面（拼免費額度，詳見 §5.2）：**
  - gatekeeper、portal-api 放 Workers Free；backoffice-api 放 Render Free；orchestrator 放 OVH VPS-1。
  - orchestrator 由 `cloudflared` 主動對外連線。它的網域套用 Cloudflare Access「只接受 service token」政策，**主機不開 80/443**。
  - orchestrator 仍保留 internal token 驗證，作為第二層防護。
  - **過渡期**（Zeabur 關閉前）：4 個服務先全部用 Compose 放在 VPS-1。主機本身沒有狀態（資料都在 Supabase / Upstash / R2），掛掉時可在約 15 分鐘內重建。
- **node-agent：** 每台節點上的小型 HTTP 服務（自寫）。底層包 Docker Engine API，但只對外提供窄 API：create / start / stop / destroy / exec / 轉發到 sidecar。**不直接暴露 Docker API**，因為 Docker API 等同 root 權限。
- **WireGuard：**
  - orchestrator VPS 與各節點之間建 WireGuard 私網。節點只對 orchestrator VPS 的 IP 開一個 UDP port。
  - node-agent 只監聽 WireGuard 介面，並驗證 HMAC。
  - 跨 OVH / Hetzner 都能用，不依賴供應商私網。
  - 若想讓節點完全不開 inbound port，也可以改走 Cloudflare Tunnel + Access service token。
- **Telegram 新路徑：** Gatekeeper（Workers）→ Tunnel + Access → Orchestrator → WireGuard → node-agent → 會員 sidecar `:8080` → `:8787`。**不再需要 exec。**

---

## 4. 會員 runtime 候選平台

### 4.1 總表

單實例每月成本，24/7 運行，含 2 GB volume；以 730 小時/月計。

| 平台 | 類型 | ≈ 1 GB | ≈ 2 GB | 平台固定費 | exec API | 私網 | 持久 volume | 隔離 | 亞洲區 | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|
| **自管節點 + gVisor**（OVH / Hetzner dedicated） | 自管 | **$1.3–2.0 / slot**（見 §4.2） | — | 節點月租 | ✅ Docker Engine API | 自建（Tunnel / WireGuard） | ✅ 本機 NVMe | gVisor（bare metal 可用 Kata） | OVH SGP ✅ | ✅ **推薦主力** |
| **Fly.io Machines** | 託管 microVM | iad **$7.09** / nrt $9.18 | iad $13.88 / nrt $18.06 | 無；年預付 compute 打 6 折（-40%） | ✅ REST；社群稱 timeout 上限 60 s | ✅ 6PN | ✅ 本機 NVMe，單機不複寫 | Firecracker | nrt、sin | ⚠ **緊急備案**（PoC 失敗時用） |
| Fly.io + suspend（每日約 4 h 活躍） | 同上 | ≈ **$1.6–2.0** | — | 同上 | 同上 | 同上 | 同上 | 同上 | 同上 | ⚠ heartbeat / cron 需外部喚醒 |
| Railway | PaaS（依實際用量計費） | ≈ $4–11.5（依實際 RSS） | ≈ $21.6（2 GB RSS） | Pro $20 / workspace（可抵用量） | ❌ 僅 `railway ssh` | ✅ 限同一 project env | ✅ | 未驗證 | 只有 Singapore | ⚠ 超過成本目標 |
| Northflank | 託管（Kata） | $12.30（0.5 vCPU） | $24.30（1 vCPU / 2 GB） | $0；BYOC 費用未驗證 | ✅ | ✅ | ✅ | Kata + Cloud Hypervisor（廠商 blog） | 有 Asia 區，位置未驗證 | ⚠ 偏貴；BYOC 可再評估 |
| Render | PaaS | $25.50（Standard 2 GB，沒有 1 GB 規格） | $85.50（Pro 4 GB / 2 CPU） | Pro workspace $25；Hobby 限 25 services | ❌ 僅 SSH | ✅ | ✅（掛 disk 會停用 zero-downtime deploy） | 未驗證 | SG（未驗證） | ❌ 規格不符 |
| Koyeb | 託管 microVM | $10.71 | $21.43 | Pro $29 | 未驗證 | 未驗證 | ❌ **亞洲沒有 volume**（preview 版僅 was / fra） | Firecracker | TYO、SIN | ❌（2026-02 被 Mistral 收購） |
| AWS ECS Fargate（台北，ARM） | 託管 | 0.5 vCPU / 1 GB $16.19 + EFS $0.65 + IPv4 $3.65 ≈ **$20.5** | 1 vCPU / 2 GB ≈ $36.7 | NAT GW 約 $45 / AZ、ALB 約 $17.7 | ✅ ECS Exec | ✅ VPC | EFS（NFS） | 每個 task 獨立 kernel | 台北、東京 | ❌ |
| Azure Container Apps | 託管 | 90% 時間閒置 ≈ $14.6 | ≈ $29.2 | 新增「Environment Management Hour」$0.155/h ≈ $113 / 月（觸發條件未驗證） | ✅ CLI | ✅ | Azure Files | 未驗證 | East Asia、Japan East | ❌ |
| Google Cloud Run | Serverless | $52.56（instance-based 至少 1 vCPU） | $105.12 | — | ❌ | 部分 | GCS FUSE 沒有檔案鎖 | gVisor（gen1） | 台灣 | ❌ |
| Cloudflare Containers（2026-04-13 GA） | 邊緣容器 | basic（1/4 vCPU / 1 GiB）≈ $9.9 | standard-1（4 GiB）≈ $30.4 | Workers Paid $5 | 部分 | 只能經由 Worker | ❌ **disk 每次啟動重置** | 每實例一個 VM | 自動放置 | ❌（除非狀態全面改存 R2） |
| E2B / Daytona / Blaxel | AI sandbox | 1 vCPU / 2 GB 24/7 **$60.44** | — | E2B Pro $150 | ✅ | — | pause / snapshot | Firecracker 等 | 多數沒有亞洲區 | ❌ |
| Fly Sprites / Vercel Sandbox / Morph | AI sandbox | 24/7 ≈ $36；每日 4 h ≈ $6 | — | — | ✅ | — | snapshot / 每次 resume 換新 VM | microVM | 部分 | ❌（不適合 24/7） |

> **Fly.io 計算方式：**
> - 單價：shared vCPU $8.465e-7/s（含 256 MB）；RAM $2.316e-6/GB-s；volume $0.15/GB-mo。
> - 區域倍率：nrt ×1.308、sin ×1.269。
> - 1 GB 機型在 iad 的 compute 為 $6.79，加 2 GB volume $0.30，合計 $7.09。
> - suspend 情境：compute × 4/24 + volume + 停機時的 rootfs 費用（約 $0.19）。
>
> **Railway：** 按實際 RSS 計費。若平均 RSS 0.5 GB、CPU 使用 0.05 vCPU，每月約 $6.3。

### 4.2 自管節點：伺服器價格與每 slot 成本

**密度公式（樂觀）：** slot 數 = floor((RAM − 2 GB) / 1.5 GB)。16 GB 約 9 slot，和 Zeabur 時期「16 GB 約 10 個」的經驗一致。這個算法等於對 2 GB 的容器上限做 memory overcommit。

**保守算法：** 每 slot 硬預留 2 GB，即 floor((RAM − 2) / 2)。24 GB 為 11 slot、48 GB 為 23、64 GB 為 31、128 GB 為 63，$/slot 約為下表的 1.3 倍。gVisor 每個 sandbox 的額外記憶體還沒量測，實際密度要以 Phase 1 PoC 為準。

| 供應商 | 區域 | 方案 | vCPU | RAM | Disk | 流量 | USD/月 | slot | **$/slot** | 備註 |
|---|---|---|---|---|---|---|---|---|---|---|
| OVH VPS-4（2027 系列） | SGP / EU | VPS | 8 | 24 GB | 200 GB | 不限 | 27.50（12 個月預付 23.37） | 14 | **1.96** | 共享 vCore，有 CPU 爭用風險 |
| OVH VPS-4（2026 系列，上一代） | SGP / EU | VPS | 12 | 48 GB | 300 GB | 不限 | 43.50 | 30 | **1.45** | SGP 能否訂購要在結帳時確認 |
| Hetzner AX41-LTD | FSN / HEL | 實體主機（限量） | 6C/12T | 64 GB | 2×512 NVMe | 不限 | 69.00（含 IPv4，免 setup） | 41 | 1.68 | bare metal，可用 Kata |
| Hetzner auction 128 GB | FSN / HEL | 實體主機（拍賣） | 6C | 128 GB ECC | 2×480 SSD | 不限 | 106.90 | 84 | **1.27** | 舊款硬體、免 setup；**每日庫存浮動，取的是當日最低價**，不能當規劃基準（64 GB 中位數約 €95） |
| OVH RISE-S | GRA / RBX | 實體主機 | 8C/16T | 64 GB DDR5 | 2×512 NVMe | 1 Gbps | 77.00 + setup $77 | 41 | 1.88 | bare metal |
| OVH RISE-2 | SGP | 實體主機 | 8C/16T | 64 GB | 2×960 NVMe | 25 TB | 156.10 | 41 | 3.81 | 亞洲 bare metal 偏貴 |
| Contabo Cloud VPS 16 | EU | VPS（24 個月約期） | 16 | 64 GB | 250 GB | fair use | ≈ 33.2 | 41 | ≈ 0.81 | **超賣風險高，不建議** |
| Hetzner Cloud CX53 | DE / FI | VPS | 16 shared | 32 GB | 320 GB | 20 TB | 35.59 | 20 | 1.78 | ⚠ **目前無法訂購** |
| Vultr vc2 32G | 東京 / SGP | VPS | 8 | 32 GB | 640 GB | 6 TB | 160 | 20 | 8.00 | 參考值 |
| GCP e2-highmem-4 | 台灣 | VM | 4 | 32 GB | PD 另計 | 另計 | 152.82（1 年 CUD 96.28） | 20 | 7.64 | 第三方 SKU 價 |
| AWS r7g.xlarge | 台北 | VM（arm64） | 4 | 32 GB | EBS 另計 | — | 169.80 | 20 | 8.49 | 不含 EBS 與 IPv4 |

- **結論：**
  - **亞洲：** OVH SGP VPS 每 slot 約 $1.5–2，大約是 Vultr / Linode / GCP / AWS 的 1/5。
  - **EU：** Hetzner 實體主機或 auction 機每 slot 約 $1.3–1.9。
  - **Taiwan 本地雲：** GCP 台灣、AWS 台北每 slot 約 $7.5–8.5，不符合「最便宜」原則。
- **OVH 漲價：** 2026-04 VPS 漲了約 44–48%，EU 高階實體主機 Q3 漲 28–51%（二手報導）。上表已是漲價後的價格。

### 4.3 自管節點的隔離技術

| 技術 | 需要 KVM / bare metal？ | 適用主機 | 開銷 / 限制 |
|---|---|---|---|
| **gVisor（runsc, systrap）** | 不需要 | 所有 Linux VM（OVH VPS、Hetzner、Vultr、GCP、AWS） | CPU / 記憶體存取沒有額外成本；每個 sandbox 有一筆小的固定記憶體開銷（官方未給數字）。syscall 密集的指令（npm install、git）會變慢，**需 PoC 量測** |
| Sysbox | 不需要（靠 user namespace） | 任何 VM | 接近原生效能。隔離比 runc 強、比 VM 弱（共用 kernel）；只有 best-effort 支援 |
| **Kata Containers** | **需要 bare metal**，或主機支援 nested virtualization | Hetzner AX / auction、OVH 實體主機、Vultr BM | 每個 pod 有獨立 guest kernel，屬 microVM 等級隔離 |
| Firecracker | 需要 `/dev/kvm` | 同 Kata | VMM 開銷 ≤ 5 MiB，但不是 Docker 原生，要自己整合 |

- **nested virtualization 支援：** GCP 部分機型支援，但 E2 不支援；AWS 只有 C8i / M8i / R8i 支援；Hetzner Cloud、Vultr、OVH VPS 依社群回報都不支援（未驗證）。
- **建議：**
  - **VPS 節點一律用 gVisor。**
  - **規模到 Hetzner 實體主機後，可升級為 Kata**，取得和 Fly.io 同等級的 microVM 隔離。

### 4.4 自管節點的編排層

| 方案 | 程式化 API | create / start / stop / destroy | exec | 費用 | 評估 |
|---|---|---|---|---|---|
| **Docker Engine API（由 node-agent 包一層）** | ✅ | ✅ | ✅ `/containers/{id}/exec`；可用 `HostConfig.Runtime` 指定 `runsc` | 免費 | **推薦 v1**：最簡單，任何 VPS 供應商都能用；placement 沿用現有 `server-placement.ts` |
| K3s | ✅ Kubernetes API | ✅ | ✅ pods/exec；可用 RuntimeClass 掛 gVisor / Kata | 免費 | 超過 5 台節點再評估；每台約 800 MB 開銷（Zeabur 時期實測） |
| Nomad | ✅ HTTP API | ✅ | ✅ alloc exec | BUSL 1.1 | 可行，但授權與生態不如 K3s |
| Coolify v4 | ✅ REST | ✅ | ❌ 沒有通用 exec | 自架免費；Cloud $5 起 | ❌ 缺 exec |
| Dokploy | ✅ | ✅ | ❌ 沒有通用 exec | 自架免費；Cloud $4.5 / 台 | ❌ 缺 exec |

### 4.5 AI sandbox 平台（補充結論）

- **24/7 常駐不划算。** 1 vCPU / 2 GB 每月約 $36–60，是傳統容器的 2–3 倍以上。
- **只有閒置時才便宜：** 若每天只活躍約 4 小時，每月約 $4–10。但持久化模型不適合長駐、有狀態的 agent：
  - E2B 的記憶體 pause：連續最多 24 h。
  - Vercel：每次 resume 都換新 VM。
  - Cloudflare：disk 是暫存的。
  - Blaxel：standby 時 cron 會被凍結。
- **地區：** 多數沒有亞洲區（Daytona、Blaxel 只有 US / EU）。
- **定位：** 列為未來「輕度用戶 tier」的選項，前提是先完成 heartbeat / cron 的外部喚醒。

---

## 5. 控制面託管比較

以 4 個服務、每個 512 MB 常駐計。

| 方案 | 每服務 | 4 服務合計 | 冷啟動 | internal-only 服務 | 亞洲區 | 備註 |
|---|---|---|---|---|---|---|
| **拼免費額度（採用）** | Workers Free $0 ×2 + Render Free $0 + OVH VPS-1 $5.35 | **$5.35** | Render Free（backoffice）冷啟動約 1 分鐘；Workers 沒有冷啟動 | orchestrator 只接受 Access service token | EU / 全球 edge | 詳見 §5.2 |
| 獨立控制 VPS（過渡期配置） | — | OVH VPS-1 2027 $5.35（2 vCore / 4 GB / 40 GB NVMe）；VPS-2 $10（4 vCore / 8 GB / 75 GB） | 無 | ✅ Docker 內網 | EU 多機房，也有 SGP | Zeabur 關閉前先用這個；也是免費額度出問題時的退路 |
| Render | Starter $7 | $28（Hobby workspace $0） | 付費方案沒有冷啟動 | ✅ Private Service | Singapore | Free 方案會休眠，不適合；2026-08 起 Hobby 每月含 5 GB 流量，超出 $0.15/GB |
| Fly.io | nrt 約 $4.83 | 約 $19–20 | 可用 auto_stop | ✅ 6PN（不配 public IP） | nrt、sin | APAC 出站流量 $0.04/GB |
| DO App Platform | $5 | $20 | 無 | ✅ `internal_ports` | SGP | 固定出口 IP $25 / app |
| Northflank | $5.40 | $21.60 | 無 | ✅ private port | Asia | — |
| Railway | 依用量計費 | 約 $21–28 | 可選 serverless | ✅ `*.railway.internal` | Singapore | — |
| Cloudflare Workers + orchestrator 另放 | 帳號 $5 + orchestrator $5–7 | 約 $10–12 | 無（isolate） | 需 Workers VPC（beta）或 Access service token | 全球 edge | 要把 `@hono/node-server` 改成 Workers；orchestrator 不能放 Workers（128 MB、不能跑長期 loop） |
| 控制 VPS（亞洲機房） | — | $12–24（DO / Lightsail SGP） | 無 | ✅ Docker 內網 | 東京 / SG | 亞洲機房參考價 |
| 與 runtime 節點同機 | — | $0 增量 | 無 | ✅ | — | ❌ 安全上不建議，見 §5.1 |

### 5.1 控制面的四種放法

背景：使用者提問「PaaS 都要 $20–28，為什麼不放 Hetzner？或拼不同平台的免費額度？或部分服務住同一台？」比較如下，**2026-10-20 決定採用 ③**。

| 放法 | 月成本 | 優點 | 缺點 / 風險 | 結論 |
|---|---|---|---|---|
| **① 4 個服務同放一台獨立小 VPS**（OVH VPS-1 / VPS-2，EU） | **$5.35–10** | • 最便宜的「正規」做法<br>• 4 個服務本來就要互相呼叫，同機走 Docker 內網，orchestrator 完全不用對外<br>• 和 runtime 節點共用同一套維運工具（cloud-init、Docker、WireGuard），邊際維運成本低<br>• 主機無狀態，可快速重建 | • 單點故障。不過 gatekeeper → orchestrator 本來就是串聯，拆到不同平台也不會比較可靠<br>• OS 修補要自己做 | 過渡期配置 / 退路 |
| ② 控制面直接放在 runtime 節點上 | $0 增量 | 完全免費 | • **爆炸半徑過大。** 控制面持有 Supabase service-role、R2 金鑰，以及每位會員的 sidecar admin token<br>• 會員容器跑的是 LLM 驅動的 shell 指令。gVisor 降低了逃逸機率但不是零；只要有一位會員逃逸，就等於整個平台淪陷<br>• 會員突發負載可能拖垮 gatekeeper | ❌ 為了省 $5–10 承擔平台級風險，不划算 |
| ③ 拼不同平台的免費額度：gatekeeper / portal-api → Workers Free，backoffice-api → Render Free，orchestrator → VPS-1 | $5.35 | • 公開 API 由 Cloudflare 全球 edge 承載，沒有冷啟動，也不依賴單一 VPS<br>• 只有 orchestrator 需要付費主機 | • **orchestrator 沒有免費的家**（要常駐 + 背景 loop），仍需 VPS-1；月費和 ① 用 VPS-1 相同<br>• orchestrator 必須經 Tunnel 對外（以 Access service token 保護），密鑰分散到 3 處<br>• Workers Free 有每日 10 萬次請求、每次 10 ms CPU 的上限<br>• gatekeeper / portal-api 要改寫成 Workers 版本（約 5.5–7 人日） | ✅ **採用**（2026-10-20），配套見 §5.2 |
| ④ PaaS（Fly / Render / DO） | $20–28 | 平台負責修補；有現成部署流程 | 比 ① 每月貴 $10–23 | 備選：不想維護控制面主機時再用 |

**Hetzner Cloud 的狀況：** 2026-06 起全方案「currently unavailable」，CX23 也缺貨，所以 orchestrator VPS 先用 OVH。等 Hetzner 恢復供貨後也可以替換。

### 5.2 採用配置：拼免費額度（2026-10-20 決定）

| 服務 | 放在 | 月費 | 理由 |
|---|---|---|---|
| gatekeeper | Cloudflare Workers Free | $0 | 沒有冷啟動、edge 延遲低；依賴只有 Upstash REST 與 supabase-js，兩者都能在 Workers 上跑 |
| portal-api | Cloudflare Workers Free | $0 | 同上；與 gatekeeper 之間用 Service Binding 呼叫（免費、不出網） |
| backoffice-api | Render Free | $0 | 只有管理員使用，可以接受約 1 分鐘冷啟動 |
| orchestrator | OVH VPS-1 2027（2 vCore / 4 GB / 40 GB，EU） | $5.35 | 要常駐並跑背景 loop（health、onboarding-cleanup），沒有免費平台放得下 |
| **合計** | | **$5.35** | |

**搬上 Workers 前必須處理的事項**（2026-10-20 從程式碼查到）：

| 項目 | 現況 | 要改成 |
|---|---|---|
| 進入點 | 三個服務都用 `@hono/node-server` | Workers 的 `export default app`（Hono 原生支援），加上 `wrangler.toml` |
| 環境變數 | 大量使用 `process.env`，包含 `packages/shared/src/config.ts` | 啟用 `nodejs_compat`，並確認 `process.env` 會不會自動填入（未驗證）；不會的話改由 env binding 注入 |
| gatekeeper webhook-guard | `services/webhook-guard.ts` 用 `setInterval` 每 30 秒呼叫一次 `setWebhook` | 改成 Workers Cron Trigger（最短間隔 1 分鐘） |
| gatekeeper `/connect_openai` | `services/device-code-telegram.ts` 用 `setTimeout` 鏈在背景輪詢好幾分鐘，Workers 撐不住 | 搬到 orchestrator（常駐 VPS）執行，或改用 Durable Object alarm |
| `node:crypto` | gatekeeper 1 處、portal-api 6 處 | 確認用到的 API 在 Workers `nodejs_compat` 有支援（未驗證）；不支援的改用 Web Crypto |
| 呼叫 orchestrator | 內網 URL + internal token | 改成 Tunnel 網域 + `CF-Access-Client-Id` / `CF-Access-Client-Secret` header，並保留 internal token |
| gatekeeper → portal-api | HTTP | Service Binding |

**免費額度上限與升級路徑：**

- **Workers Free：**
  - 上限是每日 10 萬次請求（帳號內共用）、每次請求 10 ms CPU。
  - 估算：200 位會員 × 每日約 50 則訊息 ≈ 1 萬次，加上 portal-api 的流量，仍遠低於上限。10 ms CPU 夠不夠要實測。
  - 超過就升級 Workers Paid（$5 / 月，沒有 10 ms 限制）。
- **Render Free：**
  - 每月 750 小時，閒置 15 分鐘休眠。官方不建議用在 production（措辭未驗證）。
  - 退路是 Render Starter（$7），或改回放在 VPS-1。
- **VPS-1：** 只跑 orchestrator，4 GB 記憶體綽綽有餘。過渡期 4 個服務一起跑也夠用（4 × 512 MB + OS）。

**安全補強（必做）：**

1. **orchestrator 網域：**
   - 套用 Cloudflare Access「Service Auth」政策。
   - 每個呼叫方各發一組 service token（gatekeeper / portal-api / backoffice-api），可以個別撤銷。
   - orchestrator 端同時驗證 `Cf-Access-Jwt-Assertion` 與 internal token。
2. **密鑰分散在 3 處**（wrangler secret / Render env / VPS 上 root-only 的 env 檔）：
   - 建立一份輪替清單。
   - 能縮權就縮權，例如確認 gatekeeper 是否真的需要 Supabase service-role。
3. **backoffice-api：**
   - Render 的 `*.onrender.com` 原始網址可以直接連，繞過 Cloudflare。
   - 保留既有的管理員驗證，並加驗 Access JWT。
4. **監控：** Workers Free 超額時請求會直接失敗。Telegram 會重送 webhook，但 Portal 會報錯，所以要設用量告警。

**時程：**

- 過渡期（Zeabur 關閉前）：4 個服務先全部用 Compose 放在 VPS-1。月費同樣是 $5.35，能最快脫離 Zeabur。
- Zeabur 遷移完成後（Phase 3）：再搬 Workers 與 Render Free，約 5.5–7 人日，**不在 Zeabur 截止前的關鍵路徑上**。

---

## 6. 組合方案與成本情境

### 6.1 方案定義

| 方案 | 控制面 | 會員 runtime | 說明 |
|---|---|---|---|
| **A** | Fly.io（約 $20） | Fly.io Machines 常駐（iad，1 GB） | 沿用 `FlyProvisioner`，上線最快 |
| **A'** | Fly.io | Fly.io + suspend / autostart | 要把 heartbeat / cron 改成外部喚醒 |
| **B（推薦）** | 拼免費額度：Workers Free + Render Free + OVH VPS-1（$5.35） | EU 自管節點（OVH / Hetzner）+ gVisor + node-agent | 單位成本最低；DR 靠第二家供應商節點 + R2 還原 |
| **C** | Northflank（$21.6） | Northflank（0.5 vCPU / 1 GB） | 全託管、Kata 隔離 |
| **D** | Railway（約 $25） | Railway（依用量，平均 RSS 0.5 GB） | 全託管、依用量計費 |

### 6.2 月成本情境（USD，24/7，未含 R2 備份約 $1–3 與監控免費額度）

| 會員數 | A：Fly 常駐 | A'：Fly suspend | **B：自管節點** | C：Northflank | D：Railway |
|---|---|---|---|---|---|
| **10** | $90.9（$9.09 / 人） | $36.2（$3.62） | **$32.85（$3.29）**：1 台 OVH VPS-4 24 GB（樂觀 14 / 保守 11 slot） | $144.6（$14.46） | $88（$8.80） |
| **50** | $374.5（$7.49）；年預付 $238.7（$4.77） | $101（$2.02） | **樂觀 $92.35（$1.85）**：2 台 OVH 48 GB<br>**保守 $135.85（$2.72）**：3 台 | $636.6（$12.73） | $340（$6.80） |
| **200** | $1,438（$7.19）；年預付 $894.8（$4.47） | $344（$1.72） | **樂觀 $353.35（$1.77）**：8 台 OVH 48 GB<br>**保守 $396.85（$1.98）**：9 台<br>Hetzner 備選：5 台 AX41-LTD $350.35（$1.75）；auction 機可能更低 | $2,481.6（$12.41） | $1,285（$6.43） |

> B 的控制面以「拼免費額度」$5.35 計（只有 orchestrator 的 VPS-1 要付費）。若 Workers Free 超額而升級 Paid，每列 +$5；若 backoffice 改用 Render Starter，每列 +$7。實際部署建議 OVH 與 Hetzner 節點混用，讓供應商分散。

**解讀：**

- **10 人時 B 就已經最便宜**（$32.85，A' 是 $36.2）。而且 A' 需要先完成 heartbeat 外部喚醒的重構，成本也會隨活躍時數浮動。
- **規模到 50 人以上，只剩 B 和 A' 能維持在 $3 成本目標內**（B 用保守密度算也在目標內）。B 的成本可預測，不受會員活躍時數影響；A' 的成本隨活躍時數線性上升：每日活躍 8 h 約 $2.7，接近常駐時則回到 $7.09。
- **A 只當 PoC 失敗時的緊急備案。** 常駐每人約 $7.49，超過成本目標，不適合長期承載會員。
- **C 和 D 每人都超過 $6，排除當主力。**

---

## 7. 安全性比較

| 面向 | A / A'：Fly.io | **B：自管節點** | C：Northflank | D：Railway | AI sandbox |
|---|---|---|---|---|---|
| 會員間隔離 | ✅ Firecracker microVM | ✅ gVisor 使用者空間 kernel；bare metal 可升級 Kata | ✅ Kata microVM | ⚠ 未驗證（第三方稱共用 kernel） | ✅ microVM 為主 |
| 控制面與 runtime 分離 | ✅（不同 app） | ✅ 控制面放在 Workers / Render / VPS-1，節點上不放任何控制面密鑰；但密鑰分散在 3 個平台 | ✅ | ✅ | ✅ |
| 密鑰注入 | 可走 6PN HTTP 直連 sidecar（`sidecar.ts`） | sidecar admin API 經 node-agent 私網轉發，**不經 exec argv** | 同 A | 走私網 | exec / env |
| 對外暴露面 | 依 app 設定 | ⚠ orchestrator 經 Tunnel 對外，但只接受 Access service token；VPS 不開 80/443；節點只對 orchestrator VPS 開 WireGuard UDP；backoffice 的 onrender.com 原始網址要自行防護 | 依設定 | 依設定 | 預設公開 URL（多數） |
| 出站控制 | 平台層無細緻規則（未驗證），需在容器內自行處理 | ✅ 每容器 nftables：封鎖 metadata IP、私網段、node-agent port | 平台功能（未驗證） | 無 | 部分有 |
| 修補責任 | 平台 | ⚠ **自己負責**（OS / kernel / Docker / gVisor） | 平台 | 平台 | 平台 |
| 供應商退場風險 | 中（老牌，但 2026 年調過價） | ✅ **最低**：任何 VPS 供應商都能替換，node-agent 不綁平台 | 中 | 中 | 高（新創居多） |

### 7.1 方案 B 上線前必做的安全基線

1. **runtime：** 會員容器預設使用 gVisor（`runsc`）；bare metal 節點評估 Kata。
2. **容器限制：**
   - 每容器設 `--memory`、`--cpus`、`--pids-limit`。
   - 以非 root 執行，`--cap-drop=ALL`、`no-new-privileges`。
   - rootfs 唯讀，只有 state dir 可寫。
3. **網路：**
   - 每位會員一個獨立 bridge network，或關閉 ICC（inter-container communication）。
   - 出站封鎖 `169.254.169.254`、RFC1918 私網段與 node-agent port，避免會員互打 sidecar 或打到節點管理面。
4. **node-agent：**
   - 只開放窄 API，**不轉發任意 Docker API 呼叫**。
   - 只監聽 WireGuard 介面，並驗證 HMAC（雙層），所有操作寫 audit log。
5. **密鑰：** 節點上不放 Supabase service-role、R2 寫入金鑰。備份沿用 per-member presigned URL（`BACKUP_DEFAULTS.presignedUrlTtlSec`）。
6. **主機（orchestrator VPS 與節點都適用）：**
   - SSH 只允許金鑰登入，並限制來源（或只走 WireGuard / Tailscale）。
   - 開啟 unattended-upgrades 自動安全更新。
   - 定期升級 gVisor。
7. **sidecar 管理：** sidecar admin token 維持 per-instance（沿用現行 `sidecar-key` 機制）。exec 路徑全面移除後，同步更新 [network-contract.md](../system-design/network-contract.md)。
8. **控制面（拼免費額度）：**
   - **orchestrator VPS：** 防火牆預設拒絕所有 inbound，只放 WireGuard UDP 與限定來源的 SSH。外部呼叫全部經 `cloudflared` 進來，並套用 Access「只接受 service token」政策。
   - **密鑰保存：** wrangler secret / Render env / VPS 上 root-only 的 env 檔，**不進 image、不進 repo**；三處都要列入輪替清單。
   - **backoffice-api：** 網域前面加 Cloudflare Access，並驗證 Access JWT，防止有人直接打 `*.onrender.com` 繞過 Cloudflare。

---

## 8. 遷移工作量估算

| 方案 | 主要工作 | 估計人日 | 主要風險 |
|---|---|---|---|
| **A：Fly** | • 補回 Fly 部署設定（`fly.toml` 已在 `e5855ba` 移除）<br>• 檢查 `FlyProvisioner` 與 Zeabur 專屬分支：`zeabur_service_id`、health / sidecar-key 的 exec 路徑<br>• onboard exec 的 120 s timeout 超過 Fly exec 的 60 s 上限（社群資訊），要改成非同步 | 3–5 | Fly exec timeout；nrt 價格較高 |
| A' | A 的全部工作，再加上：<br>• heartbeat / cron 外部喚醒<br>• Flycast autostart<br>• 冷啟動 UX | A + 5–8 | OpenClaw 排程語意被改變 |
| **B：自管節點** | • 過渡期控制面：VPS-1（Compose、cloudflared、GitHub Actions 部署）1–2<br>• node-agent（Docker API + gVisor + 窄 API）4–6<br>• `DockerProvisioner` 實作 `IProvisioner` 2–3<br>• Telegram relay 與 sidecar 管理改走私網 HTTP、移除 exec 2–3<br>• 節點 bootstrap（cloud-init / Ansible、gVisor、WireGuard、nftables）2–3<br>• 容量與 placement（沿用 `server-placement.ts`）1–2<br>• 監控告警 1–2<br>• 會員遷移（R2 備份 → 還原）2–3。`BACKUP_DEFAULTS.maxBackupSizeBytes` 只有 200 MB，超過的會員要嘛提高上限，要嘛改走節點對節點直接傳輸 | **15–24** | 維運人力；gVisor 相容性與密度需 PoC |
| B 的控制面拆到免費額度（Zeabur 遷移後） | • gatekeeper 改 Workers（進入點、Cron Trigger、device-code 輪詢搬到 orchestrator、Service Binding）2–3<br>• portal-api 改 Workers（進入點、`node:crypto` 相容、env binding）2–3<br>• backoffice-api 上 Render Free 0.5<br>• Access service token 與 orchestrator 驗證 1 | 5.5–7 | `nodejs_compat` 相容性；10 ms CPU 上限 |
| C：Northflank | `NorthflankProvisioner` 4–6；控制面搬遷 1–2 | 5–8 | 單位成本過高 |
| D：Railway | `RailwayProvisioner`（GraphQL）3–5；移除 exec 2–3 | 5–8 | 沒有 exec；隔離技術未驗證 |
| 所有方案共同 | • DB：`InfraProvider` 新增值，`zeabur_*` / `fly_*` 欄位泛化為 `resource_id`（migration + `packages/shared/src/types.ts`）1–2<br>• 文件更新 1 | 2–3 | migration 必須可重複執行（idempotent） |

---

## 9. 建議與路線圖

Zeabur 預計 1–3 個月內關閉，方案 B 約 15–24 人日，所以**直接建自管、不走 Fly 過橋**，並在第 5 週設一個 Go / No-Go 檢查點。

| 階段 | 時程 | 內容 | 月成本（以 10–50 人計） |
|---|---|---|---|
| **Phase 0：控制面搬家 + 泛化** | 第 1–2 週 | • 開 OVH VPS-1（EU），先用 Compose 跑全部 4 個服務（過渡期配置），加上 cloudflared、GitHub Actions 部署<br>• orchestrator 暫時繼續經 Zeabur API 管理現有實例<br>• DB / `InfraProvider` / `ZEABUR_SERVER_POOL` 泛化 | +$5.35 |
| **Phase 1：自管 PoC** | 第 2–4 週 | 1 台 OVH VPS-4 + gVisor + node-agent + WireGuard。PoC 要驗證：<br>① gVisor 下 OpenClaw 的 npm / git / skills 安裝<br>② 實際記憶體密度（含 gVisor 開銷）<br>③ Telegram 私網 relay<br>④ R2 備份還原，包含超過 200 MB 上限的會員怎麼處理 | +$27.5 |
| **Go / No-Go** | 第 5 週 | PoC 通過 → 進 Phase 2。PoC 失敗 → 啟動緊急備案，把會員遷到 **Fly.io（方案 A，3–5 人日）**；控制面要改放 Fly，或讓 orchestrator 走 Fly exec | — |
| **Phase 2：遷移** | 第 5–8 週（Zeabur 關閉前完成） | 會員分批從 Zeabur 遷到自管節點（R2 備份 → 還原）。至少用兩台節點，**OVH 與 Hetzner 各一**，讓供應商分散 | 約 $32.85–136 |
| **Phase 3：控制面拆到免費額度** | Zeabur 遷移完成後 | gatekeeper / portal-api 搬到 Workers Free、backoffice-api 搬到 Render Free，orchestrator 留在 VPS-1（§5.2，5.5–7 人日） | 不變（$5.35） |
| **Phase 4：規模化** | 超過 5 台節點或 200 人 | 評估：<br>• K3s + RuntimeClass<br>• Hetzner bare metal + Kata<br>• 用 sandbox / suspend 做「輕度用戶 tier」 | 約 $1.8 / 人 |

**決策狀態：**

1. ✅ Zeabur 關閉時程：1–3 個月 → 不走 Fly 過橋。
2. ✅ 節點區域：EU（OVH / Hetzner）。
3. ✅ 控制面：拼免費額度（§5.2）；過渡期先全部放在 VPS-1。

---

## 10. 後續待辦（本文件不執行）

- **文件：** 以下文件都寫死「Zeabur is current」，決策後要一併更新：
  - `AGENTS.md`
  - `.claude/rules/project-settings.md`
  - [C4 架構](../system-design/iClawAgent-c4-architecture.md)
  - [network-contract.md](../system-design/network-contract.md)
  - [telegram-zeabur-dual-domain-webhook-relay.md](../system-design/telegram-zeabur-dual-domain-webhook-relay.md)
- **Skills：** `zeabur-api`、`ghcr-pat-rotation`（其中的 Zeabur pull credential 步驟）、`iclaw-backend-services-image`（其中的 Zeabur 部署段落）要改寫或封存。
- **程式碼：**
  - `ZEABUR_SERVER_POOL` / `PROVIDER_REGIONS`（`packages/shared/src/config.ts`）改成 provider-agnostic 的 node pool。
  - [docs/deployment/zeabur-control-plane-runbook.md](../../docs/deployment/zeabur-control-plane-runbook.md) 改寫為新平台的 runbook。

---

## 11. 未驗證項目

- **Zeabur：** 平台整體關閉時程（公開資訊只查到 AI Hub 停運）。
- **Fly.io：**
  - exec timeout 60 s 上限（來源為社群論壇）。
  - 2026-10-01 調價的生效日。
  - volume 是否也套用區域倍率。
- **Hetzner：**
  - IPv4 價格是否已隨 2026 漲價調整。
  - Hetzner Cloud 何時恢復供貨。
- **OVH：**
  - 2026 系列在 SGP 能否訂購。
  - EU 子公司的 EUR 價格。
  - VPS 的 CPU 爭用程度。
- **Northflank：** Asia 區實際位置、BYOC 費用、出站控制能力。
- **Railway：** 建立服務的 GraphQL API 細節、單一 project 的服務數上限、隔離技術。
- **Render：** Singapore 區域（官方頁由前端渲染，只能從搜尋索引確認）、Standard $25 價格（第三方）。
- **Azure：** 「Environment Management Hour」的觸發條件。
- **Cloudflare Workers（控制面）：**
  - `nodejs_compat` 是否自動填入 `process.env`。
  - portal-api / gatekeeper 用到的 `node:crypto` API 是否都有支援。
  - Free 方案每次 10 ms CPU 是否夠用。
  - Cron Trigger 數量上限。
- **Render Free：** 是否適合 production 的官方措辭，以及能否綁 custom domain。
- **gVisor：** 實際記憶體開銷，以及對 OpenClaw shell 類指令的效能影響（需 PoC）。
- **nested virtualization：** Hetzner Cloud / Vultr / OVH VPS 是否支援。
- **AI sandbox：** E2B APAC 區、Daytona / Blaxel 的隔離技術、Sprites 是否支援自訂 Docker image。

---

## 12. 參考來源

以下皆於 2026-10-20 存取。

**會員 runtime（託管）**

- Fly.io：https://docs.fly.io/about/pricing ・ https://docs.fly.io/volumes/overview/ ・ https://docs.machines.dev/machines/Machines_exec.md ・ https://community.fly.io/t/extending-timeout-of-execute-command-machines-api-endpoint/26074 ・ 調價（第三方）https://devtoolpicks.com/blog/best-fly-io-alternatives-indie-hackers-2026
- Cloudflare Containers：https://developers.cloudflare.com/containers/pricing/ ・ https://developers.cloudflare.com/containers/platform-details/limits/ ・ https://developers.cloudflare.com/changelog/post/2026-04-13-containers-sandbox-ga/
- Railway：https://railway.com/pricing ・ https://docs.railway.com/reference/pricing/plans ・ https://docs.railway.com/reference/private-networking ・ https://docs.railway.com/cli/ssh
- Render：https://render.com/pricing ・ https://render.com/docs/disks ・ https://render.com/docs/private-network ・ https://render.com/docs/free ・ https://render.com/docs/private-services
- Northflank：https://northflank.com/pricing ・ https://northflank.com/docs/v1/api/execute-command ・ https://northflank.com/blog/kata-containers-vs-gvisor
- Koyeb：https://koyeb.com/pricing ・ https://www.koyeb.com/docs/reference/volumes ・ https://siliconangle.com/2026/02/17/mistral-ai-acquires-koyeb/
- AWS：官方 Price List API（AmazonECS / AWSELB / AmazonEFS / AmazonVPC / AmazonEC2；ap-northeast-1、ap-east-2）・ https://aws.amazon.com/fargate/pricing/
- Azure：Retail Prices API（prices.azure.com）・ https://learn.microsoft.com/en-us/azure/container-apps/billing
- Google Cloud Run：https://cloud.google.com/run/pricing ・ https://docs.cloud.google.com/run/docs/configuring/services/cloud-storage-volume-mounts

**AI sandbox**

- E2B：https://e2b.dev/pricing ・ https://docs.e2b.dev/sandbox/persistence
- Daytona：https://www.daytona.io/pricing ・ https://www.daytona.io/docs/en/limits
- Modal：https://modal.com/pricing
- Fly Sprites：https://fly.io/sprites
- Vercel：https://vercel.com/docs/sandbox/pricing
- Cloudflare Sandbox：https://developers.cloudflare.com/sandbox/concepts/lifetime/
- Blaxel：https://blaxel.ai/pricing
- Morph：https://cloud.morph.so/web/pricing

**VPS / 實體主機 / 自管**

- Hetzner：https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/ ・ https://www.hetzner.com/cloud/cost-optimized/ ・ https://status.hetzner.com ・ https://www.hetzner.com/dedicated-rootserver/ax42/
- OVHcloud：ca.api.ovh.com/1.0/order/catalog/public/vps?ovhSubsidiary=ASIA ・ https://www.ovhcloud.com/asia/vps/ ・ https://us.ovhcloud.com/lp/new-services-repricing/
- Vultr：api.vultr.com/v2/plans ・ Linode：api.linode.com/v4/linode/types ・ DigitalOcean：https://www.digitalocean.com/pricing/droplets ・ Contabo：https://contabo.com/en/vps/
- GCP 台灣（第三方）：gcloud-compute.com/asia-east1.html ・ AWS 台北：awsstatic.com EC2 on-demand pricing JSON（Asia Pacific (Taipei)）
- gVisor：https://gvisor.dev/docs/architecture_guide/platforms/ ・ Sysbox：https://github.com/nestybox/sysbox ・ GCP nested virtualization：https://docs.cloud.google.com/compute/docs/instances/nested-virtualization/overview
- Coolify：https://coolify.io/pricing/ ・ Dokploy：https://dokploy.com/pricing

**控制面**

- Fly.io：https://docs.fly.io/launch/autostop-autostart ・ https://docs.fly.io/networking/private-networking
- DigitalOcean：https://www.digitalocean.com/pricing/app-platform ・ https://docs.digitalocean.com/products/app-platform/how-to/manage-internal-routing/
- Cloudflare：https://developers.cloudflare.com/workers/platform/pricing/ ・ https://developers.cloudflare.com/workers-vpc/

**專案內部**

- unit-economics-v2.md (not included in this public snapshot)
- [iclaw-openclaw-zeabur-optimization-analysis.md](./iclaw-openclaw-zeabur-optimization-analysis.md)
- `packages/orchestrator/src/providers/types.ts`
