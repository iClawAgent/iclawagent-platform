# 03 Orchestrator 託管評估

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27 ・ 狀態標記見 [README](./README.md#狀態標記)
> 決策狀態：✅ 2026-10-21 決定採用 **Oracle Cloud Always Free Ampere A1** 當控制主機（1 OCPU / 6 GB，arm64，帳號升級 PAYG）；home region 2026-10-27 從 Frankfurt 改為 **US West Phoenix**（D13）。**OVHcloud US 的 VPS-1**（$5.35 / 月）是備援，切換條件見 §5.5。
> 2026-10-27 再確認（D11）：維持 Oracle，不搬上 Cloudflare Workers；最優先執行 PoC-0（Oracle 帳號 + WireGuard 連通 OVH VPS-1 上的會員 OpenClaw）。完整分析與驗證計畫見 [orchestrator-hosting-analysis-2026-10.md](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md)。

---

## 1. orchestrator 是什麼

| 項目 | 內容 | 來源 |
|---|---|---|
| 職責 | 會員實例的生命週期（佈建、啟停、銷毀、升級）、設定同步、Telegram relay、健康檢查、onboarding 清理 | `packages/orchestrator` |
| Port | 8081 | `SERVICE_PORTS.orchestrator` |
| 背景工作 | • `startHealthMonitor`：啟動 30 秒後開始，之後每 60 秒一次<br>• `startOnboardingCleanupScheduler`：啟動 15 秒後開始，之後每小時一次 | `services/health.ts`、`services/onboarding-cleanup.ts` |
| 誰會呼叫它 | gatekeeper、portal-api、backoffice-api，以 `ORCHESTRATOR_INTERNAL_TOKEN` 驗證 | `src/index.ts` |
| 它會呼叫誰 | runtime provider（🟢 Zeabur GraphQL / 🔵 node-agent）、Supabase、Upstash、R2、Telegram | — |
| 持有的密鑰 | `SUPABASE_SERVICE_ROLE_KEY`、`ENCRYPTION_MASTER_KEY`、`R2_*`、`PLATFORM_BOT_TOKEN`、provider token（🔵 `NODE_AGENT_HMAC_KEYS`），以及每位會員的 sidecar admin token（存在 DB，由它取用） | [02 §3](./02-backend-services.md#3-環境變數只列名稱) |
| 資源 | 約 256–512 MB RAM，CPU 大部分時間閒置 | — |
| Provider 抽象 | `IProvisioner`（provision / waitForReady / exec / stop / start / destroy / getStatus / updateImage）；目前有 Fly 與 Zeabur 兩個實作 | `src/providers/types.ts` |

---

## 2. 為什麼 orchestrator 一定要放在 VM / VPS 上

| orchestrator 的需求 | Workers Free | Render Free | 會員 runtime 節點 | VPS |
|---|---|---|---|---|
| 常駐並跑背景 loop（每 60 秒健康檢查、每小時清理） | ❌ 不能跑長期 loop；Cron Trigger 每次的 CPU：Free 10 ms、Paid 30 秒 | ❌ 閒置 15 分鐘就休眠，loop 會停 | ✅ | ✅ |
| 加入 WireGuard 私網去連 node-agent | ❌（這是最主要的限制，見 [分析 §4.1](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#41-硬限制workers-不能加入-wireguard)） | ❌ 容器裡沒辦法建 WireGuard 介面 | ✅ | ✅ |
| 用到 Node 專屬套件（`ws`、`@aws-sdk/client-s3`） | ⚠ 要改寫 | ✅ | ✅ | ✅ |
| 長時間的呼叫（例如 onboard 最長 120 秒） | ❌ 單次請求有時間與子請求上限 | ✅ | ✅ | ✅ |
| 握有全平台最敏感的密鑰 | — | — | ❌ 只要一位會員逃出容器，整個平台就淪陷 | ✅ |

4 個控制面服務裡，只有 orchestrator 找不到免費的地方放（[02 §4](./02-backend-services.md#4-託管選擇與理由)）。

---

## 3. 備援方案：OVH VPS-1

| 考量 | 說明 |
|---|---|
| 規格與價格 | VPS-1 2027 系列：2 vCore / 4 GB / 40 GB NVMe / 不限流量（500 Mbps），**$5.35 / 月**（2026-10-20 OVH 官方 catalog，ASIA subsidiary，未稅；2026-10-27 查 OVHcloud US catalog 同價） |
| 為什麼夠用 | orchestrator 本身約 256–512 MB；🟡 過渡期 4 個服務一起跑（4 × 512 MB + OS）也撐得住 |
| 為什麼不選 Hetzner | 平常更便宜的 Hetzner Cloud，從 2026-06 起全部方案都標「currently unavailable」，CX23 也缺貨。恢復供貨後可以換過去，程式碼不用改 |
| 和節點同區 | 每則 Telegram 訊息都會經過 orchestrator → node-agent 這一跳。切換時選和節點同一岸的 OVHcloud US 機房，延遲最低 |
| 分散供應商 | ⚠ 初期節點只用 OVH（D12），切回 VPS-1 時控制面和節點會在同一家；可以選不同機房降低影響 |
| 為什麼不選 VPS-2（$10） | 只跑 orchestrator 用不到 8 GB |
| 機房 | OVHcloud US：US-WEST-OR（Hillsboro）或 US-EAST-VA（Vint Hill），和 runtime 節點同一岸（D13）。⚠ 要另開 OVHcloud US 帳號 |

---

## 4. 候選比較

| 候選 | 月費 | 架構 | 優點 | 缺點 / 風險 | 狀態 |
|---|---|---|---|---|---|
| **OVH VPS-1** | $5.35 | amd64 | 現在就買得到；和節點同區；不用改 image | 要付費 | **備援** |
| **Oracle Cloud Always Free（Ampere A1）** | $0（升級 PAYG 後在額度內仍為 $0） | arm64 | 免費；2026-06 砍半後仍有 2 OCPU / 12 GB | 閒置回收、規則可能被單方面修改、容量不足、帳號風險、需要 arm64 image（見 §5） | ✅ **採用**（2026-10-21） |
| Oracle Cloud Always Free（AMD E2.1.Micro） | $0 | amd64 | 免費，不用改 image | 只有 1 GB；🟡 過渡期 4 個服務擠不下 | 不建議 |
| GCP e2-micro（Free Tier） | $0 | amd64 | 免費 | 1 GB 記憶體，過渡期 4 個服務擠不下（2026-10-21 時另一個理由是到 EU 節點約 100 ms；D13 改放美國後這個理由已不適用） | 不採用 |
| Hetzner Cloud CX | 約 $6–7 | amd64 / arm64 | 價格和 OVH 相近 | 目前無法訂購 | 恢復供貨後可替換 |

---

## 5. Oracle Cloud Always Free 評估

> 資料查證日：2026-10-21。來源見 §7。

### 5.1 結論

- **orchestrator：有條件可行**，可以做到 $0。條件有五個：
  1. 帳號升級成 PAYG。
  2. 設定 $1 budget 告警。
  3. 用 compartment quota 把用量鎖在免費額度內。
  4. home region 選 **US West Phoenix**（原為 Frankfurt，2026-10-27 依 D13 改）。
  5. 建好 arm64 image，並且 OVH VPS-1 隨時可以接手（fallback）。
- **runtime 節點：不建議放正式會員。** 免費額度扣掉 orchestrator 後，只剩 1 OCPU / 6 GB，大約只放得下 2–3 個閒置 agent，而且上游 OpenClaw 還沒確認有 arm64 image。最多拿來當 dev / staging 節點。
- **能省多少：** 每月 $5.35，一年約 $64。代價是接受「沒有 SLA、規則可能隨時被單方面修改」的風險。

### 5.2 Always Free 現況（2026-10）

| 項目 | 現值 | 驗證 |
|---|---|---|
| **Ampere A1（arm64）** | **2026-06 起砍半：2 OCPU / 12 GB**（每月 1,500 OCPU-hr、9,000 GB-hr），最多切成 2 台。原本是 4 OCPU / 24 GB，Oracle 只改了文件、沒有公告；據轉述，2026-08-18 起超額的實例會被停用 | ✓ 額度與砍半；強制執行日只有部分驗證 |
| AMD E2.1.Micro（amd64） | 最多 2 台，每台 1/8 OCPU（可 burst）、1 GB RAM、50 Mbps | ✓ |
| Block + boot volume | 合計 200 GB | ✓ |
| 對外流量 | 每月 10 TB 免費 | ✓ |
| **閒置回收** | 7 天內 CPU p95、網路、記憶體（記憶體只看 A1）**三項同時低於 20%**，就判定閒置並回收。orchestrator 這種大部分時間閒置的服務**幾乎一定會被判定** | ✓ |
| 升級 PAYG 能否避開回收 | Oracle 2023 年的通知寫「只回收 Always Free 帳號」，並建議升級 PAYG 避免回收 | 部分驗證（現行文件沒寫） |
| 升級 PAYG 後還有沒有免費資源 | 有（FAQ 明寫）。升級後不能降級 | ✓ |
| 升級 PAYG 後的 A1 免費額度 | 官方文件寫「All tenancies：2 OCPU / 12 GB」，但官方價目 API 仍寫 4 / 24 免費。兩份官方資料互相矛盾 | ⚠ 衝突 |
| 超過額度的單價 | $0.01 / OCPU-hr、$0.0015 / GB-hr | ✓ |
| Budget | soft limit：每 24 小時評估一次，只寄 email，**不會停掉資源** | ✓ |
| Compartment quota | 管理員設定的硬上限（例如 A1 核心數、記憶體） | ✓（機制） |
| Home region | **不能更改**。Always Free 的運算資源只能開在 home region | ✓ |
| AD 數量 | Frankfurt、London 各 3 個；Amsterdam、Paris、Milan、Stockholm、Madrid、Zurich、Tokyo、Osaka、Singapore、Seoul 都只有 1 個；美國的 Phoenix、Ashburn 各 3 個 | ✓ |
| 容量 | 常見「Out of host capacity」，只有 1 個 AD 的 region 沒有退路；升級 PAYG 後的容量限制不同（社群回報有改善） | 軼聞 |
| 帳號風險 | 閒置 30 天以上的帳號可能被視為棄置而停權；每人只能有一個帳號；沒有 SLA；只用免費資源的帳號不能開 support 工單 | ✓ |
| 技術相容 | Docker 支援 arm64 Ubuntu；gVisor 支援 ARM64（systrap 模式不需要硬體虛擬化）；預設 iptables 只放 SSH，Ubuntu 不要用 UFW；對外 port 25 被封鎖 | ✓ |

### 5.3 風險與緩解

| # | 風險 | 嚴重度 | 緩解 |
|---|---|---|---|
| 1 | **閒置回收**：orchestrator 的 CPU、網路、記憶體都會低於 20% | 高 | 升級 PAYG（部分驗證）；不要靠燒 CPU 的 keep-alive 腳本 |
| 2 | **Oracle 單方面改規則而且不通知**（2026-06 砍半就是例子） | 高 | 用 IaC 管理，並準備好 OVH VPS-1 fallback，**1 小時內能切換**；主機無狀態 |
| 3 | 帳號被停權或終止，沒有 SLA | 中 | 升級 PAYG 取得 support；只開一個帳號；把它當成可以隨時丟棄的主機 |
| 4 | 容量不足，開不出 A1 | 中 | home region 選 **US West Phoenix**（3 個 AD；到 OVHcloud US 西岸約 37 ms、東岸約 58 ms，見 D13）；升級 PAYG。注意 resize 等同重新開機器，也可能碰到容量不足 |
| 5 | PAYG 帳單驚喜 | 低 | 設 $1 budget 告警；用 compartment quota 把 A1 硬性鎖在 2 OCPU / 12 GB、storage 鎖在 200 GB |
| 6 | 技術陷阱：arm64、防火牆、WireGuard | 低 | 4 個 backend image 改多架構建置；WireGuard 改由 OCI 端主動連各節點並開 `PersistentKeepalive`，**OCI 端完全不需要開 inbound**；cloudflared 本來就是 outbound-only |

### 5.4 主機規格選擇

| 選項 | 規格 | 優點 | 缺點 |
|---|---|---|---|
| **A1 切出 1 台：1 OCPU / 6 GB（arm64）** | 剩下 1 OCPU / 6 GB 可以當 dev / staging 節點 | 🟡 過渡期 4 個服務一起跑也夠用；餘裕大 | 4 個 backend image 要改成多架構建置（約 0.5 人日） |
| E2.1.Micro（amd64，1 GB） | 完整的 A1 額度留給其他用途 | 不用改 image | 1 GB 要擠 dockerd、Node、cloudflared，必須開 swap；**過渡期 4 個服務擠不下**；免費帳號一樣會被判定閒置，也要升級 PAYG |

**建議：A1 1 OCPU / 6 GB**，因為它能同時撐住 🟡 過渡期與 🔵 目標期。

### 5.5 什麼時候切回 OVH VPS-1

符合任一條件就切換：

- 實例被回收、停用，或帳號被停權。
- Oracle 再次修改 Always Free 規則，且影響到目前的用量。
- 連續 24 小時開不出 A1（容量不足）。
- 正式會員增加到需要 SLA 的程度（建議 50 人以上時重新評估）。

### 5.6 採用後的設定清單（Phase 0）

> 第 1–5 項會在 PoC-0 先完成，步驟與驗收條件見 [分析 §8](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#8-可行性驗證計畫poc-0)。

1. **帳號：**
   - 建立 Oracle Cloud 帳號，home region 選 **US West Phoenix**（之後不能改）。
   - 升級成 PAYG（要綁信用卡）。
2. **防超支：**
   - Budget：設 $1 告警（只會寄 email）。
   - Compartment quota：A1 鎖在 2 OCPU / 12 GB、block storage 鎖在 200 GB。
3. **主機：** A1 Flex 1 OCPU / 6 GB，Ubuntu LTS arm64。
4. **防火牆：**
   - 用 iptables / nftables，**不要用 UFW**（Ubuntu 上可能導致無法開機）。
   - Security List / NSG 只放行限定來源的 SSH。
5. **網路：**
   - `cloudflared`：outbound-only，不需要開 inbound。
   - WireGuard：由控制主機主動連各節點，並開 `PersistentKeepalive`，所以控制主機不需要開 inbound UDP。
   - 節點端的防火牆只放行控制主機的 public IP。建議用 reserved IP，因為實例重建時 IP 會變，節點的白名單也得跟著改。
6. **Image：** 4 個 backend image 改成多架構建置（amd64 + arm64），見 [02 §6](./02-backend-services.md#6-部署流程)。
7. **備援演練：** 用同一份 cloud-init / Compose 在 OVH VPS-1 實際演練重建一次，確認 1 小時內能切換。演練完就把 VPS 關掉，不要一直付費。
8. **剩下的 A1 額度（1 OCPU / 6 GB）：** 可以選擇拿來當 dev / staging 節點。前提是上游 OpenClaw 有 arm64 image；**不放正式會員**。

### 5.8 確保不超出免費額度、資源也夠用

**(1) 額度試算**（以一個月 744 小時計，是最長的月份）

| 資源 | 免費額度（2026-10） | 控制主機用量 | 使用率 |
|---|---|---|---|
| A1 OCPU-hr | 1,500 / 月 | 1 OCPU × 744 = 744 | 50% |
| A1 GB-hr | 9,000 / 月 | 6 GB × 744 = 4,464 | 50% |
| Block + boot volume | 200 GB 合計 | boot volume 約 50 GB | 25% |
| 對外流量 | 10 TB / 月 | 估計 < 10 GB（健康檢查與 Telegram relay 都是小封包） | < 0.1% |
| Load Balancer | 1 個免費 | 不用（走 Tunnel） | 0 |
| Object Storage | 20 GB | 不用（備份在 R2） | 0 |

**注意：**

- **第二台 A1 會吃滿額度。** 若再開一台 1 OCPU / 6 GB 的 dev 節點，用量會變成 1,488 / 8,928（約 99%），只要重建時兩台短暫同時存在就會小額超支。所以 dev 節點**平常保持關機，只在需要時開**：關機的實例不計 OCPU / 記憶體時數，只計 boot volume。
- **超支的金額：** $0.01 / OCPU-hr、$0.0015 / GB-hr。例如多開 1 OCPU / 6 GB 一整天，約 $0.46。

**(2) 三道防線**

| 防線 | 性質 | 設定 |
|---|---|---|
| **Compartment quota** | **硬上限**：超過就開不出資源 | • A1 OCPU ≤ 2、A1 記憶體 ≤ 12 GB、block storage ≤ 200 GB。語法格式是 `set compute-core quota <quota-name> to 2 in compartment <name>`<br>• **quota 的精確名稱要先查**：用 `oci limits definition list --service-name compute --compartment-id <tenancy-ocid> --all`，或到 console 的「Limits, Quotas and Usage」頁面看<br>• ⚠ AD 層級的 quota 會**分別套用到每個 AD**。Phoenix 有 3 個 AD，要限定只在一個 AD 使用，或確認三個 AD 加總不超過免費額度 |
| **Budget 告警** | 軟性：每 24 小時評估一次，只寄 email | 預算 $1；實際花費超過 1% 就告警，預測花費超過 100% 也告警 |
| **每月檢查** | 人工 | • 看 Cost Analysis，費用應該是 $0.00<br>• 用 Usage Report 確認 A1 時數<br>• 確認控制主機在 console 上仍標示「Always Free-eligible」 |

**(3) 資源夠不夠用**

| 項目 | 需求 | 控制主機 | 餘裕 |
|---|---|---|---|
| 記憶體 | orchestrator 約 256–512 MB；過渡期 4 個服務約 2 GB；另加 dockerd、cloudflared、OS 約 0.5–1 GB | 6 GB | 3 倍以上 |
| CPU | 每 60 秒健康檢查所有實例（200 位會員 ≈ 每分鐘 200 個小型 HTTP 請求）、每小時清理一次、每則 Telegram 訊息轉發一次 | 1 OCPU | I/O 密集，負載很低 |
| 網路頻寬 | 小封包為主 | A1 每個 OCPU 有 1 Gbps | 綽綽有餘 |

**驗證方式：**

- **上線前：** 在現行 Zeabur 上量 orchestrator 的實際 RSS 與 CPU，或在控制主機上用 `docker stats` 觀察一週。
- **上線後：** 在 Compose 裡設定每個容器的 `mem_limit`，並設告警：主機記憶體超過 70%、或 CPU p95 超過 70%。

**不夠用時的升級順序：**

1. 把控制主機調大到 2 OCPU / 12 GB，也就是整份免費額度，前提是不保留 dev 節點。resize 等同重新開機器，可能碰到容量不足。
2. 切到 OVH VPS-2（$10 / 月，8 GB）。

### 5.9 目前已知的程式碼影響

- **orchestrator image 只有 amd64：** `build-and-push-backend-services.yml` 沒有指定 `platforms`。改放 Ampere（arm64）時要加 `platforms: linux/amd64,linux/arm64` 與 QEMU / buildx。base image `node:22-slim` 本身支援多架構，風險低。
- **composite image 只有 amd64：** 若要在 Oracle 上同時放一台小型 runtime 節點，上游 `ghcr.io/openclaw/openclaw` 必須有 arm64 版本（目前 tag 帶 `-amd64` 後綴，未確認）。Dockerfile 裡的 gog 已經支援 arm64。

---

## 6. 不管放哪裡都要做的事

1. **主機無狀態：** 資料都在 Supabase / Upstash / R2，主機上只放 Compose 檔、env 檔與 cloudflared / WireGuard 設定。
2. **重建流程版本控制：** 用 cloud-init 或 Ansible 管理，目標是 15 分鐘內可以在另一家供應商重建（換主機時要輪替 WireGuard peer）。
3. **安全：** 防火牆預設拒絕所有 inbound，只放行 WireGuard UDP 與限定來源的 SSH；外部呼叫一律經 Tunnel + Access（見 [06](./06-network-and-security.md)）。
4. **監控：** 至少要有外部 uptime 監控，例如經 Tunnel 打一個受 Access 保護的 health 端點，或由 orchestrator 主動送 heartbeat 到監控服務。

---

## 7. 參考來源

以下皆於 2026-10-21 存取。

**Oracle 官方**

- Always Free 資源：https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- FAQ：https://www.oracle.com/cloud/free/faq/
- Free Tier 總覽：https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm
- Budgets：https://docs.oracle.com/en-us/iaas/Content/Billing/Concepts/budgetsoverview.htm
- Compartment quotas：https://docs.oracle.com/en-us/iaas/Content/General/Concepts/resourcequotas.htm
- Quota policy 語法：https://docs.oracle.com/iaas/Content/Quotas/Concepts/quota_policy_syntax.htm 、範例：https://docs.cloud.oracle.com/iaas/Content/Quotas/Concepts/sample_quotas.htm
- 價目 API（lastUpdated 2026-10-08）：https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD
- Home region：https://docs.oracle.com/en-us/iaas/Content/Identity/regions/managingregions.htm
- Region 與 AD：https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm
- Platform image：https://docs.oracle.com/en-us/iaas/Content/Compute/References/images.htm

**2026-06 砍半的報導**

- https://www.heise.de/en/news/Oracle-halves-free-cloud-resources-11334516.html （2026-06-16）
- https://www.infoq.com/news/2026/07/oracle-cloud-free-tier-limits/ （2026-07-03）
- https://linuxiac.com/oracle-quietly-cuts-free-tier-ampere-a1-resources-in-half/ （2026-06-14）

**社群轉述**

- 強制執行日：https://news.ycombinator.com/item?id=49183750 、https://site2us.com/en/servers/oracle-cloud-free-tier
- PAYG 可避開閒置回收：https://news.ycombinator.com/item?id=36010572 （2023 年通知信的轉述）

**技術相容**

- gVisor：https://gvisor.dev/docs/user_guide/install/ 、https://gvisor.dev/docs/architecture_guide/platforms/
- Docker：https://docs.docker.com/engine/install/ubuntu/

**未驗證 / 衝突**

- 升級 PAYG 後保留的 A1 免費額度是 2 / 12 還是 4 / 24。
- 升級 PAYG 能否避開閒置回收（只有 2023 年通知信的轉述）。
- 2026-08-18 強制執行日。
- Free-only 帳號能有幾個 reserved IPv4。
- Always Free 條款本文對商用 / 正式環境是否有明文規定（FAQ 有提到 startup 使用情境，但沒找到明文禁止）。
- 各 region 實際的 A1 容量。
