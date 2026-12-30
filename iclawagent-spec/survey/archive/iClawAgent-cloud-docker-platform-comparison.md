# iClawAgent 雲端 Docker 平台比較分析

> 報告日期：2026-02-27
> 基於 需求分析文件（未收錄於此公開版本） 與 [iClawAgent-system-design-feasibility.md](../../system-design/archive/iClawAgent-system-design-feasibility.md)
> 規格基線（2026-02-28）：Runtime 主線 `Fly.io`；Bot 策略為 `預設共用 Bot + 可選 BYOB`。

---

## 目錄

1. [為什麼 MVP 應直接採用雲端 Docker](#1-為什麼-mvp-應直接採用雲端-docker)
2. [iClawAgent 的雲端 Docker 需求摘要](#2-iclawagent-的雲端-docker-需求摘要)
3. [候選平台總覽](#3-候選平台總覽)
4. [各平台深度分析](#4-各平台深度分析)（14 個平台）
5. [核心需求對照矩陣](#5-核心需求對照矩陣)
6. [成本情境估算](#6-成本情境估算)
7. [推薦方案與策略](#7-推薦方案與策略)
8. [對原始路線圖的修訂建議](#8-對原始路線圖的修訂建議)
9. [結論](#9-結論)
10. [參考來源](#參考來源)

---

## 1) 為什麼 MVP 應直接採用雲端 Docker

原始路線圖建議 Phase 0-1 使用 Cloudflare Moltworker，Phase 2 再遷移至 Docker/VPS。但直接從雲端 Docker 平台起步有明顯優勢：

### 1.1 避免遷移成本

| 面向 | Moltworker → Docker 遷移 | 直接雲端 Docker |
|------|-------------------------|----------------|
| **架構重寫** | Orchestrator 需從 Moltworker Adapter 改為 Docker Adapter | 一次到位，無遷移 |
| **資料遷移** | R2 → Volume/Object Storage，格式可能不同 | 儲存方案從 Day 1 確定 |
| **測試回歸** | 遷移後需全面回歸測試 | 無此成本 |
| **用戶影響** | 遷移期間可能有停機或體驗降級 | 無此風險 |
| **團隊學習曲線** | 需先學 Moltworker/Cloudflare Sandbox SDK，再學 Docker 編排 | 只需學一套 |
| **預估浪費工時** | 2-4 週遷移工程 | 節省 2-4 週 |

### 1.2 Moltworker 的根本風險

原始報告已指出 Moltworker 為 **Proof of Concept，非正式 Cloudflare 產品**：

- 可能在未經通知的情況下中斷或大幅變更 API
- 冷啟動需 1-2 分鐘（Docker 容器通常 5-15 秒）
- 社群支援有限，生產級問題排查困難
- WebSocket 在 `wrangler dev` 下有已知限制

### 1.3 Docker 的生態優勢

- **標準化**：Docker 是容器化的產業標準，人才、工具、文件資源豐富
- **可攜性**：同一 Docker Image 可在任何雲端平台運行，零供應商鎖定
- **OpenClaw 原生支援**：官方已提供完整的 `docker-compose.yml` 與 `docker-setup.sh`
- **漸進式升級**：Docker Compose → Docker Swarm → Kubernetes，平滑升級路徑
- **成本彈性**：可隨時在不同雲端平台間遷移，追求最優成本

### 1.4 結論

> **直接從雲端 Docker 平台起步是更務實的選擇**。省去一次架構遷移、消除 POC 產品風險、且與 Phase 2-3 的規模化路徑完全一致。

---

## 2) iClawAgent 的雲端 Docker 需求摘要

根據商業分析與系統設計文件，雲端 Docker 平台需滿足以下核心需求：

### 2.1 必須（Must-Have）

| 需求 | 說明 | 來源 |
|------|------|------|
| **Per-User 容器隔離** | One User = One OpenClaw 容器，安全信任模型的基石 | 需求分析 §2.3, §3.1 |
| **WebSocket 支援** | Gateway 透過 WebSocket（port 18789）與客戶端/Portal 通訊 | 系統設計 §1.1 |
| **持久化儲存** | 每用戶需獨立的 config（~10MB）+ workspace（~100MB-1GB）目錄 | 系統設計 §1.4 |
| **自訂 Docker Image** | 預建 Base Image 含 OpenClaw + gog CLI + iClawAgent Skill | 需求分析 §10.2 |
| **容器 API 管理** | Orchestrator 需透過 API 建立/啟動/停止/銷毀容器 | 系統設計 §4.3 |
| **環境變數注入** | API Key、Gateway Token、Bot Token 等需在啟動時注入 | 系統設計 §1.4, §5.3 |
| **HTTP Webhook 入口** | Telegram Webhook 需從外部可達容器的 HTTP endpoint | 系統設計 §2.2 |
| **Hybrid Bot 路由支援** | 平台共用 Bot 以 telegramUserId 路由；BYOB 以 botId 路由 | Telegram 方案 §架構總覽 |

### 2.2 重要（Should-Have）

| 需求 | 說明 | 來源 |
|------|------|------|
| **休眠/喚醒（Scale to Zero）** | 閒置容器停止以節省成本，需要時快速喚醒 | 需求分析 §4.1, §6.2 |
| **健康監控** | 容器存活/就緒探針，異常自動重啟 | 系統設計 §4.3 |
| **Port/域名路由** | 每個容器需有可尋址的 endpoint（IP:Port 或子域名） | 系統設計 §4.2 |
| **資源限制** | CPU/Memory 上限防止單一容器耗盡主機資源 | 系統設計 §技術風險 |
| **自動備份** | 用戶資料定期備份至物件儲存 | 需求分析 §9.2 |

### 2.3 加分（Nice-to-Have）

| 需求 | 說明 |
|------|------|
| **全球多區域** | 降低延遲，提升可用性 |
| **自動擴縮** | 依用戶量自動增減主機/容器 |
| **內建 CI/CD** | Image 建置與部署自動化 |
| **內建監控/日誌** | 減少第三方工具整合成本 |
| **DDoS 防護** | 保護 Webhook endpoint |

### 2.4 關鍵規格參考

| 參數 | 數值 | 說明 |
|------|------|------|
| 單一 OpenClaw 容器 Memory | ~256-512 MB | 閒置 ~100MB，活躍 ~256-512MB |
| 單一容器 CPU | 0.25-0.5 vCPU | 閒置極低，LLM 呼叫期間偶爾突發 |
| 單一容器 Disk | ~500MB-2GB | config + workspace + logs |
| Gateway Port | 18789 (WebSocket) | Portal/Orchestrator 管理介面 |
| Webhook Port | 8787 (HTTP) | Telegram webhook 接收 |
| 佈建時間目標 | < 30 秒 | 用戶註冊到可用的體感時間 |
| 評估規模（小） | 10-100 | Phase 0-1 |
| 評估規模（大） | 1,000-10,000+ | Phase 2-3 |

---

## 3) 候選平台總覽

根據 iClawAgent 的需求特性，篩選出以下候選平台，分為三大類：

### 類別 A：託管容器平台（Managed Container Platforms）

平台方負責基礎設施，用戶透過 API/CLI 管理容器。

| 平台 | 廠商 | 定位 |
|------|------|------|
| **AWS ECS + Fargate** | Amazon | 企業級無伺服器容器 |
| **Google Cloud Run** | Google | Serverless 容器（支援 always-on） |
| **Azure Container Apps** | Microsoft | Serverless 容器（支援 scale-to-zero） |
| **Cloudflare Containers** | Cloudflare | 邊緣容器（2025 新產品） |

### 類別 B：開發者友好容器平台（Developer-Friendly Platforms）

簡化部署流程，適合中小規模。

| 平台 | 定位 |
|------|------|
| **Fly.io** | 全球邊緣 Micro VM + Docker |
| **Railway** | 極簡 Docker 部署 + 按量計費 |
| **Render** | Docker 部署 + 持久化磁碟 |
| **DigitalOcean App Platform** | 簡易容器 PaaS |

### 類別 C：VPS + 部署工具（VPS + Deployment Tools）

在 VPS 上搭配部署工具/PaaS 介面，兼顧成本與管理便利性。

| 平台 | 定位 |
|------|------|
| **Sliplane** | Pay-per-Server 模式的 Docker PaaS（Hetzner 底層） |
| **Blossom** | Bring-Your-Own-Server 的 Docker 部署平台 |
| **Kamal** | 開源 Docker 部署工具（Basecamp 出品） |
| **Dokku** | 開源自架 Heroku 替代品（git push 部署） |
| **Coolify** | 開源自架 PaaS（視覺化管理） |

### 類別 D：VPS + 純自管 Docker（Self-Managed Docker on VPS）

自行管理 Docker 環境，成本最低但維運最重。

| 平台 | 定位 |
|------|------|
| **Hetzner Cloud + Docker** | 歐洲高性價比 VPS |

---

## 4) 各平台深度分析

### 4.1 AWS ECS + Fargate

**概述**：AWS 的旗艦容器服務，Fargate 提供無伺服器容器運行環境，無需管理 EC2 實例。

| 面向 | 說明 |
|------|------|
| **容器隔離** | 每個 Fargate Task 運行在獨立的 micro-VM 中，硬體級隔離 |
| **WebSocket** | 透過 ALB（Application Load Balancer）支援 WebSocket，需設定 idle timeout |
| **持久化儲存** | EFS（Elastic File System）掛載至 Task，支援跨 AZ 持久化；20GB 臨時儲存免費 |
| **休眠/喚醒** | 原生不支援 scale-to-zero（Task 非 0 即 1）；需自建調度器 stop/start Task |
| **API 管理** | 完整 ECS API / SDK，可程式化管理 Task 定義、Service、Task 生命週期 |
| **健康檢查** | ALB + ECS Service 層級健康檢查，不健康自動替換 |
| **多區域** | 全球 30+ Region |
| **Image Registry** | ECR（Elastic Container Registry），與 ECS 無縫整合 |

**最小配置定價（US East, Linux/ARM）：**

| 規格 | 月費（24/7 運行） | 月費（4hr/day 運行） |
|------|-------------------|---------------------|
| 0.25 vCPU + 0.5 GB | ~$6.62/mo | ~$1.10/mo |
| 0.25 vCPU + 1 GB | ~$8.96/mo | ~$1.49/mo |
| 0.5 vCPU + 1 GB | ~$14.61/mo | ~$2.44/mo |

> 以上不含 ALB 費用（~$16/mo 固定 + 流量費）、EFS 費用、ECR 費用。

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 企業級穩定性與 SLA | ALB 固定成本高（$16/mo），小規模不划算 |
| 完整的 API 與 SDK | 學習曲線陡峭，設定繁瑣（VPC/Subnet/SG/IAM） |
| 硬體級容器隔離 | 無原生 scale-to-zero，需自建 |
| 全球多區域 | 總體成本較高 |
| 成熟的生態系統 | 帳單複雜，多項隱藏費用 |

**適合階段**：Phase 3（規模化，1000+ 用戶）或企業客戶需求。

---

### 4.2 Google Cloud Run

**概述**：Google 的 Serverless 容器平台，支援 Request-based 和 Instance-based（always-on）兩種計費模式。

| 面向 | 說明 |
|------|------|
| **容器隔離** | 每個 Revision 的 Instance 獨立運行，gVisor sandbox 隔離 |
| **WebSocket** | 原生支援，但受限於 request timeout（最長 60 分鐘），需定期重連 |
| **持久化儲存** | 無內建持久磁碟；需外接 Cloud Storage、Firestore 或 Memorystore |
| **休眠/喚醒** | Request-based 模式天然 scale-to-zero；Instance-based 模式需設 min-instances=0 |
| **API 管理** | Cloud Run Admin API，可程式化管理 Service/Revision |
| **健康檢查** | 支援 startup/liveness/readiness probe |
| **多區域** | 全球 30+ Region |

**定價（Instance-based, us-central1）：**

| 資源 | 費率 | 每月估算（24/7, 0.5vCPU + 512MB） |
|------|------|-----------------------------------|
| vCPU | $0.0000180/vCPU-sec | $23.33/mo (1 vCPU) |
| Memory | $0.0000020/GiB-sec | $5.18/mo (1 GiB) |
| **合計（0.5vCPU + 512MB）** | | **~$14.26/mo** |
| **合計（1vCPU + 512MB, 4hr/day 運行）** | | **~$3.80/mo** |

> 免費方案包含每月 360,000 GiB-sec + 180,000 vCPU-sec（約可運行一個小容器 50 小時）。

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 原生 scale-to-zero，閒置零成本 | **WebSocket 60 分鐘 timeout** — Gateway 長連線受限 |
| 免費方案慷慨 | **無持久磁碟** — OpenClaw config/workspace 無法直接掛載 |
| 全球部署、自動 HTTPS | 需外接儲存（增加延遲與複雜度） |
| 按秒計費，極度精確 | 冷啟動延遲（scale from zero 時） |

**關鍵限制**：Cloud Run **無持久化本機磁碟** 且 **WebSocket 有 60 分鐘 timeout**，這兩點與 OpenClaw 架構不完全相容。OpenClaw 依賴本機 `~/.openclaw` 目錄存放 config/transcript/identity，且 Gateway WebSocket 為長存活連線。

**適合階段**：不推薦作為 OpenClaw 實例運行平台。可用於 Portal/Gatekeeper 等無狀態服務。

---

### 4.3 Azure Container Apps

**概述**：Microsoft 基於 Kubernetes + Dapr + KEDA 建構的 Serverless 容器平台，支援 scale-to-zero。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Kubernetes Pod 層級隔離 |
| **WebSocket** | 支援，透過 HTTP/2 + WebSocket，無硬性 timeout |
| **持久化儲存** | 支援 Azure Files 掛載（SMB/NFS），持久化跨重啟 |
| **休眠/喚醒** | 原生 scale-to-zero（KEDA），支援 HTTP/TCP/Custom trigger 喚醒 |
| **API 管理** | Azure Resource Manager API / SDK |
| **健康檢查** | Kubernetes 式 liveness/readiness/startup probe |
| **多區域** | 全球 40+ Region |

**定價（Consumption Plan, US Central）：**

| 狀態 | vCPU 費率 | Memory 費率 | 月估算（0.25vCPU + 0.5GiB, 4hr/day） |
|------|----------|-------------|--------------------------------------|
| Active | $0.000024/vCPU-sec | $0.000003/GiB-sec | ~$1.17/mo |
| Idle | $0.000003/vCPU-sec | $0.000003/GiB-sec | ~$0.23/mo |
| Scale to Zero | $0 | $0 | $0 |

> 免費方案：每月 180,000 vCPU-sec + 360,000 GiB-sec。

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 原生 scale-to-zero + idle pricing | Azure Files 掛載效能較差（延遲高於本機磁碟） |
| WebSocket 無 timeout 限制 | Azure 生態學習曲線 |
| 免費方案慷慨 | 小規模下 Azure Files 最低費用（~$1/mo/share）累積 |
| KEDA 自動擴縮靈活 | 冷啟動延遲（scale from zero 時需拉取 image） |

**適合階段**：Phase 2-3（若團隊有 Azure 經驗）。Scale-to-zero 適合大量閒置用戶。

---

### 4.4 Cloudflare Containers

**概述**：Cloudflare 2025 年推出的容器產品，運行在全球邊緣網路，與 Workers 生態深度整合。

| 面向 | 說明 |
|------|------|
| **容器隔離** | 每個容器獨立運行，由 Workers 觸發 |
| **WebSocket** | 透過 Workers 代理支援 |
| **持久化儲存** | 僅臨時磁碟（2-4 GB），無持久化；需搭配 R2 物件儲存 |
| **休眠/喚醒** | 原生 scale-to-zero，idle 自動休眠，請求觸發喚醒 |
| **API 管理** | 透過 Workers 綁定管理容器生命週期 |
| **健康檢查** | 基本（依賴 Workers 層） |
| **多區域** | 全球邊緣（自動就近部署） |

**定價（Workers Paid $5/mo 基礎）：**

| Instance 類型 | Memory | vCPU | Disk | 月估算（24/7） | 月估算（4hr/day） |
|--------------|--------|------|------|---------------|------------------|
| dev | 256 MiB | 1/16 | 2 GB | ~$2-4/mo | ~$0.50/mo |
| basic | 1 GiB | 1/4 | 4 GB | ~$8-12/mo | ~$1.50/mo |
| standard | 4 GiB | 1/2 | 4 GB | ~$25-35/mo | ~$5/mo |

> 含免費額度：25 GiB-hours memory、375 vCPU-minutes、200 GB-hours disk。

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 原生 scale-to-zero，閒置用戶成本極低 | **無持久化磁碟** — 需用 R2 做備份/還原 |
| 全球邊緣，低延遲 | 產品較新（2025），生態不如 Docker Compose 成熟 |
| 與 AI Gateway / R2 / Workers 深度整合 | 容器規格固定（dev/basic/standard），彈性低 |
| 定價有含免費額度 | Debug / 日誌工具較原始 |
| Workers $5/mo 基礎費可由所有用戶分攤 | 不是標準 Docker，需透過 Workers 綁定管理 |

**與 Moltworker 的關係**：Cloudflare Containers 是 Moltworker 底層 Sandbox 的正式產品化版本。相較 Moltworker POC，Containers 有正式定價、文件與支援，風險大幅降低。

**適合階段**：Phase 1-2（若願意接受 Cloudflare 生態鎖定）。特別適合大量閒置用戶（scale-to-zero 成本優勢明顯）。

---

### 4.5 Fly.io

**概述**：以 Micro VM 運行 Docker Image（非傳統容器），全球邊緣部署，原生支援 auto stop/start。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Firecracker Micro VM，硬體級隔離（比 Docker 更強） |
| **WebSocket** | 原生支援，無 timeout 限制 |
| **持久化儲存** | Fly Volumes（本機 NVMe），1:1 綁定 Machine，持久化跨重啟 |
| **休眠/喚醒** | 原生 auto stop/start（`fly.toml` 設定），停止後僅收磁碟費 |
| **API 管理** | Fly Machines API（REST），可程式化管理 Machine 生命週期 |
| **健康檢查** | HTTP/TCP checks，自動重啟不健康 Machine |
| **多區域** | 全球 35+ Region |
| **Private Network** | 所有 Machine 自動加入 WireGuard private network（6PN） |

**定價：**

| 規格 | 月費（24/7 運行） | 月費（停止，僅 Disk） | Volume 費用 |
|------|-------------------|---------------------|------------|
| shared-cpu-1x, 256MB | $1.94/mo | $0.15/GB/mo（根磁碟） | $0.15/GB/mo |
| shared-cpu-1x, 512MB | $3.57/mo | $0.15/GB/mo | $0.15/GB/mo |
| shared-cpu-2x, 1GB | $10.70/mo | $0.15/GB/mo | $0.15/GB/mo |

> Volume（1GB）= $0.15/mo。停止的 Machine 僅收根磁碟儲存費。

**Per-User 成本估算（shared-cpu-1x, 256MB + 1GB Volume）：**

| 使用模式 | 月費 |
|---------|------|
| 24/7 運行 | ~$2.09/mo ($1.94 + $0.15) |
| 4hr/day（auto stop/start） | ~$0.48/mo ($0.32 + $0.15 + root FS) |
| 1hr/day | ~$0.23/mo |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| **原生 auto stop/start** — 完美對應休眠/喚醒需求 | Volume 為本機 NVMe，綁定單一硬體/Region |
| **Fly Machines API** — RESTful，可直接作為 Orchestrator backend | Volume 不跨 Region 複製，需自建備份至 S3/R2 |
| **Micro VM 隔離** — 安全性優於 Docker 容器 | 小規模下免費額度有限 |
| **WebSocket 無限制** — 完美支援 OpenClaw Gateway | Fly.io 偶有穩定性波動（社群反饋） |
| **Private Network** — Machine 間安全通訊 | Volume snapshot 自 2026/01 起開始收費 |
| **全球邊緣** — 低延遲 | 沒有免費方案（$0 起跳但需信用卡） |
| **成本極低** — $1.94/mo 起跳 | |

**適合階段**：**Phase 0-2（強烈推薦 MVP）**。Fly Machines API + auto stop/start + Volume + WebSocket 的組合幾乎完美匹配 iClawAgent 的所有核心需求。

---

### 4.6 Railway

**概述**：極簡 Docker 部署平台，按實際 CPU/Memory 用量計費。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器隔離 |
| **WebSocket** | 支援 |
| **持久化儲存** | Railway Volumes（最大 50GB/Pro），$0.15/GB/mo |
| **休眠/喚醒** | 無原生 auto stop/start；Pro 方案支援 sleep after inactivity |
| **API 管理** | Railway API（GraphQL），可管理 Service/Deployment |
| **健康檢查** | 基本 HTTP 健康檢查 |
| **多區域** | 有限（US/EU） |

**定價：**

| 方案 | 基礎費 | CPU | Memory | Volume |
|------|--------|-----|--------|--------|
| Hobby | $5/mo | $20/vCPU/mo | $10/GB/mo | $0.15/GB/mo |
| Pro | $20/mo | $20/vCPU/mo | $10/GB/mo | $0.15/GB/mo |

**Per-User 成本估算（0.25 vCPU + 512MB + 1GB Volume）：**

| 使用模式 | 月費 |
|---------|------|
| 24/7 運行 | ~$10.15/mo ($5 CPU + $5 Memory + $0.15 Volume) |
| 低用量 | 取決於實際 CPU/Memory 秒數 |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 部署極簡（git push 或 Docker Image） | **CPU/Memory 單價偏高**（$20/vCPU 和 $10/GB） |
| 開發者體驗優秀 | 無原生 auto stop/start（Per-User 成本無法降至極低） |
| Railway API 可程式化管理 | Region 有限 |
| 內建 Private Network | 不適合大量閒置用戶 |

**適合階段**：適合 Portal/Gatekeeper 等服務部署，但 **不推薦作為 Per-User OpenClaw 實例平台**（單價過高且無 scale-to-zero）。

---

### 4.7 Render

**概述**：支援 Docker 部署與持久化磁碟的 PaaS 平台。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器 |
| **WebSocket** | 所有方案均支援 |
| **持久化儲存** | Persistent Disks（SSD，加密），可指定掛載路徑 |
| **休眠/喚醒** | Free 方案 15 分鐘閒置後自動休眠；付費方案無此機制 |
| **API 管理** | Render API（REST） |
| **健康檢查** | HTTP 健康檢查 |
| **多區域** | US/EU（有限） |

**定價：**

| 方案 | 月費 | 說明 |
|------|------|------|
| Free | $0 | 750 instance-hours/mo，15 分鐘閒置休眠 |
| Starter | $7/mo/service | 512 MB RAM, 0.5 CPU |
| Standard | $25/mo/service | 2 GB RAM, 1 CPU |
| Pro | $85/mo/service | 4 GB RAM, 2 CPU |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 持久化磁碟原生支援 | **Per-Service 固定月費** — 100 用戶 × $7 = $700/mo |
| WebSocket 支援完善 | 無 scale-to-zero（付費方案） |
| 部署簡單 | API 功能較 Fly.io 有限 |
| 持久化磁碟加密 | Region 有限 |

**適合階段**：**不推薦作為 Per-User 實例平台**（固定月費模式下，用戶越多成本線性增長無法優化）。可用於 Portal 等少量服務。

---

### 4.8 DigitalOcean App Platform

**概述**：DigitalOcean 的容器 PaaS，部署簡單但功能較基礎。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器 |
| **WebSocket** | 支援 |
| **持久化儲存** | **不支援 Volume**，僅 4GB 臨時磁碟，重啟即失 |
| **休眠/喚醒** | 無 |
| **API 管理** | DigitalOcean API |
| **多區域** | 有限 |

**定價：** 最小 $5/mo（1 vCPU, 512MB）。

**iClawAgent 適配評估：不推薦。** 無持久化儲存是致命缺陷，OpenClaw 必須將 config/workspace/transcript 持久保存。

---

### 4.9 Sliplane（VPS PaaS）

**概述**：基於 Hetzner 底層的 Docker PaaS，採用 Pay-per-Server 模式，每台伺服器可部署無限量容器。由德國團隊開發。

> 參考：[sliplane.io](https://sliplane.io) / [5 Cheap Ways to Deploy Docker Containers](https://sliplane.io/blog/5-cheap-ways-to-deploy-docker-containers-in-2025)

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器（共享同一 VPS） |
| **WebSocket** | 支援（Docker 容器原生能力） |
| **持久化儲存** | Sliplane Volumes，支援每日自動備份，多容器可共享 Volume |
| **休眠/喚醒** | 支援 Service pause/unpause（透過 API） |
| **API 管理** | REST API v0.3.0（2025/06 推出），支援 Server/Service CRUD、環境變數、域名管理 |
| **健康檢查** | 內建健康檢查 + 即時停機通知 |
| **多區域** | 德國、芬蘭、美國、新加坡（Hetzner 機房） |
| **CI/CD** | GitHub 整合，push-to-deploy |

**定價（Pay-per-Server，含無限容器）：**

| 方案 | 規格 | 月費 | 可承載 Per-User 容器 |
|------|------|------|---------------------|
| Base | 2 vCPU, 2 GB, 40 GB | €9/mo (~$9.80) | 3-5 個 |
| Medium | 3 vCPU, 4 GB, 80 GB | €24/mo (~$26) | 6-10 個 |
| Large | 4 vCPU, 8 GB, 160 GB | €44/mo (~$48) | 15-25 個 |
| X-Large | 8 vCPU, 16 GB, 240 GB | €76/mo (~$83) | 30-50 個 |
| XX-Large | 16 vCPU, 32 GB, 360 GB | €224/mo (~$244) | 60-100 個 |

**Per-User 成本估算：**

| Server 方案 | 承載用戶 | Per-User 月費 |
|------------|---------|--------------|
| Base (€9) | ~5 | ~$1.96 |
| Medium (€24) | ~10 | ~$2.60 |
| Large (€44) | ~25 | ~$1.92 |
| X-Large (€76) | ~50 | ~$1.66 |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| **無限容器/Server** — 固定月費，用戶越多越划算 | 與純 Hetzner 比有溢價（€9 vs €3.79） |
| **REST API** — 可程式化管理 Service 生命週期 | API 較新（v0.3.0），功能不如 Fly Machines API 完整 |
| Volume 自動備份 | 無原生 auto stop/start（需透過 API pause/unpause） |
| 零停機部署、健康檢查 | Region 有限（僅 Hetzner 機房） |
| GitHub push-to-deploy 簡化 CI/CD | 單一 Server 為共享資源，無 Micro VM 級隔離 |

**適合階段**：Phase 0-1（若偏好固定月費 + 簡化維運）。比純 Hetzner 省去 DevOps 負擔，但比 Fly.io 少了 auto stop/start 和 Micro VM 隔離。

---

### 4.10 Blossom（Bring-Your-Own-Server）

**概述**：Bring-Your-Own-Server 模式的 Docker 部署平台。你提供 VPS，Blossom 負責部署和管理。由 BoltOps 開發。

> 參考：[blossom88.com](https://www.blossom88.com) / [Heroku vs Render vs Fly.io: Meet Blossom](https://blog.boltops.com/2025/05/01/heroku-vs-render-vs-vercel-vs-fly-io-vs-railway-meet-blossom-an-alternative/)

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器（在你自己的 VPS 上） |
| **WebSocket** | 支援（Docker 容器原生能力） |
| **持久化儲存** | VPS 本機磁碟 + Docker Volume |
| **休眠/喚醒** | 需自建 |
| **API 管理** | Blossom CLI 為主，API 能力待確認 |
| **健康檢查** | 內建 |
| **多區域** | 取決於你的 VPS 供應商 |
| **CI/CD** | 內建 CI/CD + SSL |

**定價：**

| 項目 | 費用 |
|------|------|
| Blossom 平台費 | $10/server/mo |
| VPS 費用（自付） | 取決於供應商（如 Hetzner €3.79/mo 起） |
| 5 天免費試用 | 無需信用卡 |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 零供應商鎖定 — 可使用任何 VPS | 每台 Server $10/mo 管理費，成本高於 Coolify/Kamal |
| 支援 Docker Compose | 缺乏程式化 REST API（Orchestrator 整合困難） |
| 支援多雲（AWS/GCP/Hetzner/DO 等） | 較新的產品，社群規模小 |
| 內建 CI/CD 和 SSL | 無原生 auto stop/start |

**適合階段**：不推薦作為 Per-User 實例平台。缺乏程式化 API 和 auto stop/start，不適合管理數百個獨立容器。可考慮作為 Portal 等少量服務的部署工具。

---

### 4.11 Kamal（開源部署工具）

**概述**：由 Basecamp (37signals) 開發的開源 Docker 部署工具，設計理念為「不需要 Kubernetes 也能部署 Docker 容器到任何伺服器」。

> 參考：[kamal-deploy.org](https://kamal-deploy.org) / [5 Awesome Fly.io Alternatives](https://dev.to/code42cate/5-awesome-flyio-alternatives-3cea)

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器（在你的 VPS 上） |
| **WebSocket** | 支援（kamal-proxy 處理路由） |
| **持久化儲存** | Docker Volume 掛載至主機目錄 |
| **休眠/喚醒** | 不支援（設計用於 always-on Web App） |
| **API 管理** | CLI 命令式操作（無 REST API） |
| **健康檢查** | kamal-proxy 內建 |
| **多區域** | 取決於你的 VPS |
| **CI/CD** | 需自建（搭配 GitHub Actions 等） |
| **零停機部署** | 內建（rolling restart + asset bridging） |
| **部署速度** | ~20 秒 |

**定價：免費開源。僅 VPS 費用。**

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 完全免費 | **無 REST API** — Orchestrator 無法程式化管理容器 |
| 零停機部署、rolling restart | **無 auto stop/start** — 不適合大量閒置用戶 |
| 支援多伺服器部署 | CLI 命令式操作，需 SSH 存取 |
| Docker Compose 式的 YAML 配置 | 設計用於 Web App 部署，非 per-user 多租戶場景 |

**適合階段**：**不推薦作為 Per-User 實例管理方案。** Kamal 設計用於部署「一個 App 到多台 Server」，而非「多個獨立 App（per-user）在 Server 上」。缺乏 REST API 使 Orchestrator 無法整合。可考慮用於部署 Portal/Gatekeeper 等基礎服務。

---

### 4.12 Dokku（自架 Heroku）

**概述**：開源的自架 PaaS，被稱為「你見過最小的 PaaS」。支援 Heroku buildpack 和 Dockerfile 部署。

> 參考：[dokku.com](https://dokku.com) / [Reddit Fly.io Alternatives 討論](https://www.reddit.com/r/elixir/comments/thvtnv/flyio_alternatives_whats_your_deployment_setup/)

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器 |
| **WebSocket** | 支援（Nginx 反向代理） |
| **持久化儲存** | Docker Volume + 持久化儲存插件 |
| **休眠/喚醒** | 不支援原生；可手動 `dokku ps:stop` / `dokku ps:start` |
| **API 管理** | CLI 為主；Dokku Pro ($849 一次性授權) 提供 REST API + Web UI |
| **健康檢查** | 內建 zero-downtime deploy 健康檢查 |
| **多區域** | 取決於你的 VPS |
| **CI/CD** | git push 部署（如 Heroku） |

**定價：**

| 版本 | 費用 | API 支援 |
|------|------|---------|
| Dokku OSS | 免費 | 僅 CLI |
| Dokku Pro | $849（一次性） | REST API + Web UI |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| git push 部署，開發者體驗佳 | **設計為單伺服器 PaaS** — 不支援多伺服器叢集 |
| Heroku buildpack 相容 | 無 auto stop/start |
| 免費開源（OSS 版） | REST API 需購買 Dokku Pro ($849) |
| 插件生態豐富 | 管理 100+ 個 per-user App 的規模性未驗證 |

**適合階段**：**不推薦作為 Per-User 實例平台。** Dokku 為單伺服器 PaaS，缺乏跨伺服器編排能力和 auto stop/start。適合小型團隊部署少量服務。

---

### 4.13 Hetzner Cloud + Docker（自管）

**概述**：在 Hetzner VPS 上自行安裝 Docker，手動管理容器編排。

| 面向 | 說明 |
|------|------|
| **容器隔離** | Docker 容器（自行管理） |
| **WebSocket** | 完全支援（自行設定反向代理） |
| **持久化儲存** | VPS 本機磁碟（40GB-320GB），可加掛 Block Storage |
| **休眠/喚醒** | 需自建（docker stop/start 調度器） |
| **API 管理** | Docker Engine API（local socket），Hetzner Cloud API 管理 VPS |
| **健康檢查** | 需自建 |
| **多區域** | 歐洲（德國/芬蘭）、美國（Ashburn/Hillsboro）、新加坡 |

**定價（2026，漲價前）：**

| 規格 | 月費 | 可承載 Per-User 容器（含休眠） |
|------|------|-------------------------------|
| CX23 (2vCPU/4GB) | €3.49/mo (~$3.80) | 3-5 個 |
| CAX11 ARM (2vCPU/4GB) | €3.79/mo (~$4.10) | 3-5 個 |
| CAX21 ARM (4vCPU/8GB) | €6.49/mo (~$7.10) | 6-10 個 |
| CAX31 ARM (8vCPU/16GB) | €12.49/mo (~$13.60) | 15-25 個 |
| CAX41 ARM (16vCPU/32GB) | €24.49/mo (~$26.70) | 30-50 個 |

> 2026/04/01 起漲價：CAX11 → €4.49，CAX21 → €7.99。

**Per-User 成本估算（含休眠機制，平均 4hr/day 活躍）：**

| VPS 規格 | 可承載用戶 | Per-User 月費 |
|---------|-----------|--------------|
| CAX11 (4GB) | ~5 | ~$0.82/mo |
| CAX21 (8GB) | ~10 | ~$0.71/mo |
| CAX31 (16GB) | ~25 | ~$0.54/mo |
| CAX41 (32GB) | ~50 | ~$0.53/mo |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| **成本最低** — Per-User < $1/mo | **維運負擔最重** — 需自建一切（編排、監控、備份、安全更新） |
| 完全自主掌控 | 需自建休眠/喚醒調度器 |
| Docker Compose 直接使用 | 單點故障（VPS 掛掉影響所有用戶） |
| ARM 效能/價格比優秀 | 擴縮需手動加 VPS |
| OpenClaw 官方 docker-compose.yml 可直接沿用 | 需自建反向代理（Traefik/Nginx） |

**適合階段**：Phase 0-1（成本敏感的 MVP）或 Phase 2-3（搭配 Kubernetes）。

---

### 4.14 Hetzner Cloud + Coolify（自管 + PaaS 介面）

**概述**：在 Hetzner VPS 上安裝 Coolify（開源 PaaS），獲得類似 Railway/Render 的部署體驗，但成本為 VPS 價格。

| 面向 | 說明 |
|------|------|
| **Coolify 功能** | Docker Compose 部署、自動 SSL、Git 整合、監控、API/Webhook、團隊管理 |
| **持久化儲存** | VPS 本機磁碟 + Docker Volume |
| **休眠/喚醒** | 需自建 |
| **API 管理** | Coolify API（REST）+ Docker Engine API |
| **健康檢查** | Coolify 內建 |
| **費用** | Coolify 自架免費；僅 VPS 費用 |

**iClawAgent 適配評估：**

| 優點 | 缺點 |
|------|------|
| 成本 = 純 Hetzner VPS | Coolify 的 per-user 容器管理 API 可能不夠靈活 |
| 有視覺化管理介面 | 仍需自建多用戶編排邏輯 |
| 自動 SSL、監控、備份 | Coolify 生態與社群相對小 |
| 280+ 一鍵服務可用 | 大量容器（100+）時 Coolify 穩定性未驗證 |

**適合階段**：Phase 0（快速驗證，減輕 DevOps 負擔）。但 Phase 1+ 可能需要超越 Coolify 的管理能力。

---

## 5) 核心需求對照矩陣

### 5.1 Must-Have 需求

| 需求 | AWS Fargate | Cloud Run | Azure CA | CF Containers | Fly.io | Railway | Render | Sliplane | Hetzner+Docker |
|------|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Per-User 容器隔離 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| WebSocket 支援 | ✅ | ⚠️ 60min | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 持久化儲存 | ✅ EFS | ❌ | ✅ Azure Files | ⚠️ R2 | ✅ Volume | ✅ Volume | ✅ Disk | ✅ Volume | ✅ 本機 |
| 自訂 Docker Image | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 容器 API 管理 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ API | ✅ |
| 環境變數注入 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| HTTP Webhook 入口 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

> **已排除的平台**：DigitalOcean App Platform（無持久化儲存）、Blossom（無程式化 API）、Kamal（無 REST API，設計用途不符）、Dokku（單伺服器限制）。這些平台不適合作為 Per-User OpenClaw 實例平台，但可用於部署 Portal/Gatekeeper 等服務。

### 5.2 Should-Have 需求

| 需求 | AWS Fargate | Cloud Run | Azure CA | CF Containers | Fly.io | Railway | Render | Sliplane | Hetzner+Docker |
|------|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| 休眠/喚醒 | ⚠️ 自建 | ✅ | ✅ | ✅ | ✅ 原生 | ⚠️ Pro | ⚠️ Free only | ⚠️ API pause | ⚠️ 自建 |
| 健康監控 | ✅ | ✅ | ✅ | ⚠️ | ✅ | ⚠️ | ✅ | ✅ | ⚠️ 自建 |
| Port/域名路由 | ✅ ALB | ✅ 自動 | ✅ 自動 | ✅ Workers | ✅ 自動 | ✅ 自動 | ✅ 自動 | ✅ 自動 | ⚠️ 自建 |
| 資源限制 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ 共享 | ⚠️ 自建 |
| 自動備份 | ⚠️ 自建 | N/A | ⚠️ | ⚠️ R2 | ⚠️ snapshot | ⚠️ | ⚠️ | ✅ 每日 | ⚠️ 自建 |

### 5.3 綜合評分（加權）

評分標準：Must-Have 40% / Should-Have 30% / 成本效益 20% / 維運負擔 10%

| 平台 | Must-Have | Should-Have | 成本效益 | 維運負擔 | **加權總分** |
|------|:---:|:---:|:---:|:---:|:---:|
| **Fly.io** | 10/10 | 9/10 | 9/10 | 8/10 | **9.3** |
| **CF Containers** | 8/10 | 8/10 | 9/10 | 8/10 | **8.3** |
| **Azure Container Apps** | 9/10 | 9/10 | 7/10 | 7/10 | **8.3** |
| **Sliplane** | 10/10 | 7/10 | 8/10 | 8/10 | **8.3** |
| **Hetzner+Docker** | 10/10 | 5/10 | 10/10 | 3/10 | **7.8** |
| **AWS ECS/Fargate** | 10/10 | 8/10 | 5/10 | 6/10 | **7.7** |
| **Railway** | 10/10 | 6/10 | 5/10 | 9/10 | **7.5** |
| **Cloud Run** | 7/10 | 7/10 | 8/10 | 9/10 | **7.4** |
| **Render** | 10/10 | 6/10 | 4/10 | 9/10 | **7.2** |
| **DO App Platform** | 7/10 | 4/10 | 6/10 | 9/10 | **6.2** |

### 5.4 部署工具層平台評估（非直接 Per-User Runtime）

以下平台更適合部署 Portal、Gatekeeper 等基礎服務，而非 Per-User OpenClaw 實例：

| 平台 | 適合用途 | 不適合 Per-User 的原因 |
|------|---------|----------------------|
| **Kamal** | Portal/Gatekeeper 部署到 VPS | 無 REST API、無 auto stop/start、設計為 App→Servers 非 Users→Containers |
| **Dokku** | 小型團隊 Portal 部署 | 單伺服器 PaaS、無跨伺服器編排、REST API 需付費 |
| **Blossom** | 多雲 Portal 部署 | 無程式化 API、$10/server 管理費、無 auto stop/start |
| **Coolify** | Phase 0 快速驗證 | 大量容器（100+）穩定性未驗證、編排 API 不夠靈活 |

---

## 6) 成本情境估算

### 6.1 Per-User 月費比較（24/7 運行 vs 4hr/day 活躍）

假設每用戶容器規格：0.25 vCPU + 512 MB Memory + 1 GB Persistent Storage

| 平台 | 24/7 運行 | 4hr/day（休眠模式） | 1hr/day | 備註 |
|------|----------|-------------------|---------|------|
| **Fly.io** | ~$3.72 | ~$0.78 | ~$0.38 | auto stop/start 原生支援 |
| **Hetzner+Docker** | ~$0.71-0.82 | ~$0.71-0.82 | ~$0.71-0.82 | VPS 固定費用均攤，不因休眠省錢 |
| **CF Containers** | ~$8-12 | ~$1.50 | ~$0.50 | scale-to-zero 極度節省 |
| **Azure Container Apps** | ~$5-8 | ~$1.17 | ~$0.30 | idle pricing + scale-to-zero |
| **AWS Fargate** | ~$6.62 | ~$1.10 | ~$0.28 | 不含 ALB 費用 |
| **Railway** | ~$10.15 | ~$8-10 | ~$8-10 | 無 scale-to-zero，節省有限 |
| **Render** | ~$7.00 | ~$7.00 | ~$7.00 | 固定月費 |

### 6.2 規模情境估算（含平台固定成本）

#### 10 用戶（Phase 0 MVP）

| 平台 | Per-User×10 | 平台固定成本 | 合計月費 | Per-User 實際 |
|------|-------------|-------------|---------|--------------|
| **Hetzner CAX11** | $4.10 (整台) | $0 | **~$4.10** | **$0.41** |
| **Fly.io** (4hr/day) | $7.80 | ~$0 | **~$7.80** | **$0.78** |
| **Sliplane Base** | $9.80 (整台) | $0 | **~$9.80** | **$0.98** |
| **CF Containers** (4hr/day) | $15.00 | $5 (Workers) | **~$20.00** | **$2.00** |
| **Azure CA** (4hr/day) | $11.70 | ~$5 | **~$16.70** | **$1.67** |
| **AWS Fargate** (4hr/day) | $11.00 | ~$16 (ALB) | **~$27.00** | **$2.70** |
| **Render** | $70.00 | $0 | **~$70.00** | **$7.00** |

#### 100 用戶（Phase 1）

| 平台 | 容器成本 | 平台固定成本 | 合計月費 | Per-User 實際 |
|------|---------|-------------|---------|--------------|
| **Hetzner CAX31×5** | $68.00 | $0 | **~$68** | **$0.68** |
| **Fly.io** (4hr/day) | $78.00 | ~$0 | **~$78** | **$0.78** |
| **Sliplane Large×4** | $192.00 | $0 | **~$192** | **$1.92** |
| **Azure CA** (4hr/day) | $117.00 | ~$10 | **~$127** | **$1.27** |
| **AWS Fargate** (4hr/day) | $110.00 | ~$20 | **~$130** | **$1.30** |
| **CF Containers** (4hr/day) | $150.00 | $5 | **~$155** | **$1.55** |

#### 1,000 用戶（Phase 2-3）

| 平台 | 容器成本 | 平台固定成本 | 合計月費 | Per-User 實際 |
|------|---------|-------------|---------|--------------|
| **Hetzner CAX41×20** | $534 | $0 | **~$534** | **$0.53** |
| **Fly.io** (4hr/day) | $780 | ~$0 | **~$780** | **$0.78** |
| **Azure CA** (4hr/day) | $1,170 | ~$20 | **~$1,190** | **$1.19** |
| **AWS Fargate** (4hr/day) | $1,100 | ~$30 | **~$1,130** | **$1.13** |
| **CF Containers** (4hr/day) | $1,500 | $5 | **~$1,505** | **$1.51** |
| **Sliplane XL×20** | $1,660 | $0 | **~$1,660** | **$1.66** |

### 6.3 成本效益排名

| 排名 | 平台 | 10 用戶 | 100 用戶 | 1,000 用戶 | 維運負擔 | 綜合性價比 |
|:---:|------|---------|---------|-----------|---------|:---:|
| 1 | **Hetzner+Docker** | $4.10 | $68 | $534 | 高 | ⭐⭐⭐⭐ |
| 2 | **Fly.io** | $7.80 | $78 | $780 | 低 | ⭐⭐⭐⭐⭐ |
| 3 | **Sliplane** | $9.80 | $192 | $1,660 | 低-中 | ⭐⭐⭐⭐ |
| 4 | **CF Containers** | $20 | $155 | $1,505 | 低-中 | ⭐⭐⭐⭐ |
| 5 | **Azure CA** | $16.70 | $127 | $1,190 | 低-中 | ⭐⭐⭐ |
| 6 | **AWS Fargate** | $27 | $130 | $1,130 | 中 | ⭐⭐⭐ |

> **補充說明**：Sliplane 在小規模（10-50 用戶）時性價比優秀（固定月費 + 無限容器），但大規模（1000+）時因 Server 數量線性增長，成本優勢不如 Fly.io 的 auto stop/start 或 Hetzner 的密集排列。Kamal/Dokku/Blossom 未列入排名，因其不適合 Per-User 多容器管理場景。

---

## 7) 推薦方案與策略

### 7.1 推薦方案：Fly.io（MVP 首選）+ Hetzner Docker（規模化備援）

```mermaid
flowchart TB
    subgraph phase01 ["Phase 0-1: MVP"]
        Fly["Fly.io Machines"]
        FlyNote["Fly Machines API + auto stop/start\n原生 Volume + WebSocket\n~$0.78/user/mo (4hr/day)"]
    end

    subgraph phase2 ["Phase 2: 規模化準備"]
        FlyScale["Fly.io (主力)"]
        Hetzner["Hetzner + Docker (備援)"]
        HetznerNote["~$0.53/user/mo\n大量閒置用戶備援"]
    end

    subgraph phase3 ["Phase 3: 規模化"]
        FlyProd["Fly.io (活躍用戶)"]
        HetznerK8s["Hetzner + K8s (大量閒置用戶)"]
        CF["CF Containers (特定場景)"]
    end

    phase01 --> phase2
    phase2 --> phase3
```

### 7.2 為什麼是 Fly.io

| 決策因素 | Fly.io 的表現 |
|---------|--------------|
| **Must-Have 全覆蓋** | WebSocket 無限制 + Volume 持久化 + Machines API + Docker Image |
| **休眠/喚醒原生支援** | `auto_stop_machines` / `auto_start_machines` 開箱即用 |
| **API 即 Orchestrator** | Fly Machines API（REST）可直接作為 Orchestrator backend，減少自建 |
| **成本極低** | Per-User $0.78/mo（4hr/day），比 Moltworker 的 $10-11/mo 低 93% |
| **無遷移風險** | Docker Image 標準化，未來可無縫遷至 K8s/Hetzner |
| **Micro VM 隔離** | Firecracker VM 隔離強於 Docker，契合 One User One OpenClaw 安全模型 |
| **全球部署** | 35+ Region，可就近部署降低延遲 |

### 7.3 Fly.io 上的 iClawAgent 架構

```mermaid
flowchart TB
    subgraph userDevices ["用戶裝置"]
        TGUser["Telegram"]
        MemberBrowser["會員瀏覽器"]
        AdminBrowser["管理員瀏覽器"]
    end

    subgraph cfPages ["Cloudflare Pages"]
        PortalWeb["Portal Website\n(www.iclawagent.com)"]
        BOWeb["Backoffice Website\n(bo.iclawagent.com)"]
    end

    subgraph portalApiLayer ["Portal API (Fly.io)"]
        PortalAPI["Portal API (Hono)"]
        DB["Database (Supabase)"]
        Auth["Auth (Supabase Auth)"]
    end

    subgraph boApiLayer ["Backoffice API (Fly.io)"]
        BackofficeAPI["Backoffice API (Hono)"]
    end

    subgraph gatekeeper ["Gatekeeper (Fly.io)"]
        GK["Telegram Gatekeeper"]
        QuotaStore["Quota Store (Upstash Redis)"]
    end

    subgraph flyMachines ["Fly.io Machines (Per-Member)"]
        OC1["Member-A Machine\n(auto stop/start)"]
        OC2["Member-B Machine\n(auto stop/start)"]
        OCN["Member-N Machine\n(auto stop/start)"]
    end

    subgraph flyVolumes ["Fly.io Volumes (Per-Member)"]
        V1["Member-A Volume\n(config + workspace)"]
        V2["Member-B Volume"]
        VN["Member-N Volume"]
    end

    subgraph services ["外部服務"]
        LLM["LLM Providers"]
        GoogleAPI["Google APIs"]
    end

    TGUser --> GK
    MemberBrowser --> PortalWeb
    AdminBrowser --> BOWeb
    PortalWeb --> PortalAPI
    BOWeb --> BackofficeAPI
    PortalAPI --> DB
    PortalAPI --> Auth
    BackofficeAPI --> DB

    GK --> QuotaStore
    GK -->|"forward webhook"| OC1
    GK -->|"forward webhook"| OC2

    PortalAPI -->|"Fly Machines API"| OC1
    PortalAPI -->|"Fly Machines API"| OC2
    PortalAPI -->|"Fly Machines API"| OCN

    OC1 --- V1
    OC2 --- V2
    OCN --- VN

    OC1 --> LLM
    OC1 --> GoogleAPI
    OC2 --> LLM
    OC2 --> GoogleAPI
```

### 7.4 Fly.io Orchestrator 簡化

由於 Fly Machines API 已提供容器生命週期管理，iClawAgent 的 Orchestrator 大幅簡化：

| 傳統 Orchestrator 職責 | 在 Fly.io 上的實現 |
|----------------------|-------------------|
| 建立容器 | `POST /apps/{app}/machines` — Fly API |
| 銷毀容器 | `DELETE /apps/{app}/machines/{id}` — Fly API |
| 停止/休眠 | `POST /apps/{app}/machines/{id}/stop` — Fly API，或原生 auto stop |
| 啟動/喚醒 | `POST /apps/{app}/machines/{id}/start` — Fly API，或原生 auto start |
| 健康檢查 | Fly 內建 HTTP/TCP checks，自動重啟 |
| Port 路由 | Fly Proxy 自動處理（`{machine}.fly.dev`） |
| 持久化儲存 | Fly Volumes，1:1 綁定 Machine |
| Private Network | Fly 6PN WireGuard，Machine 間自動互通 |
| 環境變數 | Machine config 中設定 `env` |

**Orchestrator 僅需處理**：

1. 呼叫 Fly Machines API 建立/管理 Machine
2. Bot Pool 分配邏輯
3. OpenClaw config 模板渲染
4. Telegram setWebhook
5. 佈建失敗回滾

### 7.5 Fly.io 佈建流程

```mermaid
sequenceDiagram
    participant Portal
    participant FlyAPI as Fly Machines API
    participant Machine as User Machine
    participant Volume as Fly Volume
    participant TgAPI as Telegram API

    Portal->>FlyAPI: 1. Create Volume (1GB, region=iad)
    FlyAPI-->>Portal: volume_id

    Portal->>FlyAPI: 2. Create Machine (image=iclaw-openclaw:v1, volume, env vars)
    Note over FlyAPI: image 含 OpenClaw + gog CLI + iClawAgent Skill
    FlyAPI->>Machine: 3. Boot Machine
    Machine->>Volume: 4. Mount /home/node/.openclaw
    Machine->>Machine: 5. openclaw onboard (if first boot)

    Portal->>FlyAPI: 6. Wait for Machine started
    FlyAPI-->>Portal: Machine running

    Portal->>Machine: 7. WebSocket health check
    Machine-->>Portal: healthy

    Portal->>TgAPI: 8. setWebhook(url=gk.iclawagent.com/wh/{botId})
    TgAPI-->>Portal: ok

    Portal->>Machine: 9. config.patch (webhook config)
    Machine-->>Portal: ok

    Note over Portal: 佈建完成 (~10-15s)
```

---

## 8) 對原始路線圖的修訂建議

### 8.1 原始 vs 修訂路線圖

| 階段 | 原始方案 | 修訂方案 | 變更理由 |
|------|---------|---------|---------|
| **Phase 0** | Cloudflare Moltworker | **Fly.io Machines** | 避免 POC 風險，直接用正式產品 |
| **Phase 1** | Moltworker + Portal | **Fly.io + Portal** | 相同架構，更穩定的底層 |
| **Phase 2** | 開發 Docker/VPS 方案 | **Fly.io（主力）+ Hetzner Docker（備援）** | 省去 Moltworker → Docker 遷移成本 |
| **Phase 3** | Kubernetes | **Fly.io + Hetzner K8s（混合）** | 漸進式規模化 |

### 8.2 修訂後的 Phase 0 任務

| 任務 | 說明 | 交付物 |
|------|------|--------|
| Fly.io 單實例部署 | 用 Fly Machines API 部署 OpenClaw Docker Image | 可運作的 Fly Machine |
| Volume 掛載驗證 | 確認 config/workspace 持久化跨重啟 | Volume 方案驗證 |
| auto stop/start 測試 | 設定 `auto_stop_machines`，驗證休眠/喚醒延遲 | 休眠策略報告 |
| Telegram Webhook 驗證 | 經 Gatekeeper → Fly Machine，完整收發訊息 | E2E 驗證 |
| Fly Machines API 整合 | 用 API 程式化建立/停止/啟動/銷毀 Machine | Orchestrator PoC |
| gog OAuth 流程驗證 | 在 Machine 內完成 Google OAuth 設定 | OAuth 設定腳本 |
| 成本實測 | 記錄 10 個 Machine 的實際用量與費用 | 成本實測報告 |

### 8.3 節省的工程時間

| 省去的工作 | 原始估計工時 |
|-----------|------------|
| 學習 Moltworker / Cloudflare Sandbox SDK | 1-2 週 |
| 開發 Moltworker Adapter | 1-2 週 |
| Moltworker → Docker 遷移 | 2-4 週 |
| 遷移回歸測試 | 1 週 |
| **合計節省** | **5-9 週** |

---

## 9) 結論

### 核心結論

1. **直接採用雲端 Docker 平台是正確策略**，避免 Moltworker POC 風險與遷移成本，節省 5-9 週工程時間。

2. **Fly.io 是 MVP 最佳選擇**，在所有評估維度上表現最均衡：
   - Must-Have 需求全覆蓋（WebSocket 無限制 + Volume 持久化 + Machines API）
   - 原生 auto stop/start，完美對應休眠/喚醒需求
   - Per-User 成本 ~$0.78/mo（4hr/day），比 Moltworker 低 93%
   - Firecracker Micro VM 隔離，安全性優於 Docker 容器
   - 無供應商鎖定（標準 Docker Image）

3. **Hetzner + Docker 作為 Phase 2+ 備援/規模化方案**，Per-User 成本可壓到 ~$0.53/mo，但需自建編排/監控/備份。

4. **Cloudflare Containers 值得觀察**，作為 Moltworker 的正式產品化版本，scale-to-zero 成本優勢明顯，適合大量閒置用戶。但生態成熟度尚待驗證。

5. **Cloud Run 和 DigitalOcean App Platform 不適合**作為 OpenClaw 實例平台（前者 WebSocket timeout + 無持久磁碟，後者無持久儲存）。

6. **AWS ECS/Fargate 和 Azure Container Apps 適合 Phase 3 規模化**，但 MVP 階段門檻過高、成本結構不利小規模。

### 推薦技術堆疊（修訂版）

> 2026-03-20 更新：前端統一遷移至 Cloudflare Pages；後端拆分為 Portal API（會員端）與 Backoffice API（管理端）兩個獨立 Fly.io 容器。

| 層級 | 技術選型 | 部署位置 |
|------|---------|---------|
| Portal Website | Next.js + Tailwind CSS | Cloudflare Pages（`www.iclawagent.com`） |
| Backoffice Website | Next.js + Tailwind CSS | Cloudflare Pages（`bo.iclawagent.com`） |
| Portal API | Hono + TypeScript | Fly.io（`api.iclawagent.com`） |
| Backoffice API | Hono + TypeScript | Fly.io（`bo-api.iclawagent.com`） |
| 資料庫 | Supabase (PostgreSQL) | Supabase Cloud |
| 認證 | Supabase Auth | Supabase Cloud（內建於 DB 服務） |
| Quota 儲存 | Upstash Redis | Upstash Cloud |
| Gatekeeper | Hono on Fly.io | Fly.io |
| **Per-User Runtime** | **Fly.io Machines** | **Fly.io (35+ Regions)** |
| **Per-User Storage** | **Fly.io Volumes** | **同 Machine Region** |
| 備份儲存 | Cloudflare R2 / AWS S3 | 雲端物件儲存 |
| 監控 | Grafana Cloud / Fly Metrics | 雲端 |

### 額外考量：部署工具層

上述推薦聚焦 Per-User OpenClaw 實例的 Runtime 平台。對於 Portal / Backoffice / Gatekeeper 等基礎服務的部署，可額外採用：

| 基礎服務 | 推薦部署方式 | 說明 |
|---------|------------|------|
| Portal Website | Cloudflare Pages | 靜態 + SSR，免費方案充足 |
| Backoffice Website | Cloudflare Pages | 靜態 + SSR，免費方案充足 |
| Portal API | Fly.io | 與 Per-User Runtime 同平台，簡化網路 |
| Backoffice API | Fly.io | 與 Per-User Runtime 同平台，簡化網路 |
| Gatekeeper | Fly.io | 需低延遲 + 高可用 |
| Database | Supabase / Neon | 託管 PostgreSQL |
| Redis (Quota) | Upstash | Serverless Redis |

---

> **最終建議**：將原始路線圖的 Phase 0-1 底層從 Cloudflare Moltworker 替換為 Fly.io Machines，Phase 2 同步驗證 Hetzner Docker 方案，Phase 3 視規模決定是否引入 Kubernetes 或維持 Fly.io + Hetzner 混合架構。這條路徑風險最低、成本最優、且無遷移損耗。

---

## 參考來源

### 平台官方文件

- [AWS Fargate Pricing](https://aws.amazon.com/fargate/pricing/)
- [Google Cloud Run Pricing](https://cloud.google.com/run/pricing)
- [Azure Container Apps Pricing](https://azure.microsoft.com/en-us/pricing/details/container-apps)
- [Cloudflare Containers Pricing](https://developers.cloudflare.com/containers/pricing/)
- [Fly.io Pricing](https://fly.io/docs/about/pricing/)
- [Fly.io Autostop/Autostart](https://fly.io/docs/launch/autostop-autostart/)
- [Railway Pricing](https://docs.railway.com/reference/pricing/plans)
- [Render Pricing](https://render.com/pricing)
- [Sliplane Pricing](https://sliplane.io/docker-hosting)
- [Sliplane API](https://ctrl.sliplane.io/)
- [Blossom Pricing](https://www.blossom88.com/pricing)
- [Kamal Deploy](https://kamal-deploy.org/)
- [Dokku](https://dokku.com/)
- [Coolify Pricing](https://coolify.io/pricing)
- [Hetzner Cloud Pricing](https://www.hetzner.com/cloud/pricing/)

### 社群比較文章

- [5 Cheap Ways to Deploy Docker Containers (2025)](https://sliplane.io/blog/5-cheap-ways-to-deploy-docker-containers-in-2025) — Sliplane
- [Heroku vs Render vs Vercel vs Fly.io vs Railway: Meet Blossom](https://blog.boltops.com/2025/05/01/heroku-vs-render-vs-vercel-vs-fly-io-vs-railway-meet-blossom-an-alternative/) — BoltOps
- [5 Awesome Fly.io Alternatives](https://dev.to/code42cate/5-awesome-flyio-alternatives-3cea) — DEV Community
- [Fly.io Alternatives: What's your deployment setup?](https://www.reddit.com/r/elixir/comments/thvtnv/flyio_alternatives_whats_your_deployment_setup/) — Reddit r/elixir
- [Containers & Compute Compared: Cloudflare vs AWS vs Azure vs Google](https://inventivehq.com/blog/cloudflare-containers-vs-aws-ecs-eks-vs-azure-aks-vs-google-gke-comparison) — InventiveHQ
