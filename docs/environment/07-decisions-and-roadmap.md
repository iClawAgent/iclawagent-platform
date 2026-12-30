# 07 決策紀錄與路線圖

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27
> 決策的完整比較見 [survey](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md)。新決策請加在表格最下方，**不要改寫舊紀錄**；被推翻的決策標記為「已取代」。

---

## 1. 決策紀錄

| # | 日期 | 決策 | 放棄的替代方案 | 理由 | 詳細 |
|---|---|---|---|---|---|
| D1 | 2026-10-20 | **Zeabur 退場**：平台預計 1–3 個月內關閉 | — | 平台即將關閉（資訊由使用者提供；公開資訊只查到 AI Hub 停運） | [survey §1](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md#1-背景與重新評估原因) |
| D2 | 2026-10-20 | **託管選擇原則**：不限區域、以最便宜為準；可接受大幅重構；要降低單一供應商關閉的風險 | — | runtime 成本目標是每實例 $3 以內 | [survey §1.2](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md#12-評估原則) |
| D3 | 2026-10-20 | **會員 runtime 改成自管節點 + gVisor + node-agent**（方案 B） | • Fly.io 常駐（每人 $7–9）<br>• Fly suspend（要改造 heartbeat）<br>• Northflank（每人 $12+）<br>• Railway（每人 $6+）<br>• Cloud Run、Cloudflare Containers、AI sandbox、AWS Fargate、Azure ACA | 每人 $1.8–2.7，唯一能守住 $3 成本目標、成本又可預測的方案 | [04](./04-runtime-nodes.md)、[05](./05-node-agent.md) |
| D4 | 2026-10-20 | **節點區域選 EU**（OVH / Hetzner），兩家混用（混用時機已由 D12 調整；區域已由 D13 改為美國） | • 亞洲（OVH SGP，略貴）<br>• 兩區都放 | 符合 D2「最便宜」；Hetzner bare metal 之後可以升級 Kata | [04 §2](./04-runtime-nodes.md#2-節點-) |
| D5 | 2026-10-20 | **不走 Fly 過橋**；Fly 只當 PoC 失敗時的緊急備案 | 先遷到 Fly，再遷到自管 | Zeabur 還有 1–3 個月，足夠直接建自管（15–24 人日）；可以少遷一次 | [07 §2](#2-遷移路線圖) |
| D6 | 2026-10-20 | **控制面拼免費額度**：gatekeeper / portal-api 放 Workers Free、backoffice-api 放 Render Free、orchestrator 放 VPS（backoffice-api 的部分已由 D10 取代） | • 4 個服務同放一台小 VPS（$5.35–10）<br>• PaaS（$20–28）<br>• 放在 runtime 節點上（被入侵時影響範圍太大） | 使用者決定。公開 API 由 Cloudflare 邊緣承載，不依賴單一 VPS | [02 §4](./02-backend-services.md#4-託管選擇與理由) |
| D7 | 2026-10-21 | **backoffice-api 維持 Render Free**（已取代，見 D10） | • 和 orchestrator 同放 VPS-1<br>• 放 Workers Free | 使用者決定。不用改程式碼、沒有 CPU 上限；接受冷啟動與 `onrender.com` 繞過 Cloudflare 的防護成本 | [02 §4](./02-backend-services.md#4-託管選擇與理由) |
| D8 | 2026-10-20 | **網路**：控制面 ↔ orchestrator 走 Cloudflare Tunnel + Access；orchestrator ↔ 節點走 WireGuard | • 節點也走 Tunnel<br>• 直接開放 Docker API | 節點不開 HTTP port；node-agent 只在私網上；可以跨供應商 | [06](./06-network-and-security.md) |
| D9 | 2026-10-21 | **控制主機改用 Oracle Cloud Always Free Ampere A1**（1 OCPU / 6 GB，arm64，Frankfurt〔region 已由 D13 改為 Phoenix〕，帳號升級 PAYG），OVH VPS-1 當備援 | • 只用 OVH VPS-1（每月 $5.35）<br>• Oracle 但不升級 PAYG（幾乎一定會被當成閒置回收）<br>• Oracle E2.1.Micro（1 GB 不夠過渡期使用）<br>• GCP e2-micro（在美國，延遲高） | 使用者決定。專案還在初期，控制面 $0；風險（閒置回收、規則可能被單方面修改、沒有 SLA）由 PAYG、budget / quota 與 1 小時內可切回 OVH 的流程緩解 | [03 §5](./03-orchestrator.md#5-oracle-cloud-always-free-評估) |
| D10 | 2026-10-27 | **backoffice-api 改放 Workers Free**（取代 D7） | • 維持 Render Free（D7）<br>• 放控制主機（變成更多服務的單點故障） | 使用者決定。看過程式碼後，D7 的 CPU 疑慮不成立（analytics 只統計兩個欄位）；Node 專屬依賴只有 1 處 `randomUUID`，沒有計時器。換來的是沒有冷啟動、不會被 `onrender.com` 繞過、控制面只剩 Cloudflare + Oracle 兩家。代價是約 1.5–2.5 人日，並要處理 Free 方案 50 次 subrequest 的上限 | [02 §4](./02-backend-services.md#4-託管選擇與理由)、[02 §5](./02-backend-services.md#5-搬上-workers-前必須處理的事項) |
| D11 | 2026-10-27 | **orchestrator 維持 Oracle A1**（再確認 D9），不搬上 Cloudflare Workers；**最優先執行 PoC-0**：申請 Oracle 帳號，並用 WireGuard 連到 OVH VPS-1 上的會員 OpenClaw，確認方案可行 | • Workers + Cron + DO / Workflows（Workers 不能加入 WireGuard，要推翻 D8 並大幅改寫，趕不上時程；Phase 4 以後再評估）<br>• OVH VPS-1 當主機（可縮成 Cloudflare + OVH 兩家，但每月 $5.35）<br>• 和會員同機（打破隔離） | 使用者決定。維持控制面 $0，並讓 orchestrator 和 runtime 分屬不同廠商；用 PoC-0 先確認 Oracle 真的申請得到、也連得通。Hetzner 要不要延到第 2 台節點才導入尚未決定（D4 未改；後續見 D12） | [orchestrator 託管分析](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md) |
| D12 | 2026-10-27 | **會員節點先以 OVH 為主**；Hetzner 延到需要第 2 台節點、或要升級 bare metal + Kata 時再導入（調整 D4 的混用時機） | • 維持 D4：Phase 2 就要求 OVH 與 Hetzner 各至少一台 | 使用者決定。10 位會員只需要 1 台節點，現在加 Hetzner 沒有實際效益；Hetzner Cloud 目前缺貨，可能卡住 Phase 2。初期單一供應商的風險靠 R2 備份還原到別家來緩解。目標架構的服務商變成 Cloudflare + Oracle + OVH 三家 | [04 §2.1](./04-runtime-nodes.md#21-選擇)、[orchestrator 託管分析 §5](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#5-會員節點的供應商ovh-與-hetzner) |
| D13 | 2026-10-27 | **orchestrator 與會員節點都不放 EU，改放美國**：Oracle home region 選 **US West Phoenix**（us-phoenix-1，3 個 AD）；會員節點與備援 VPS 改用 **OVHcloud US**（US-WEST-OR / US-EAST-VA）。取代 D4 的 EU 與 D9 的 Frankfurt | • Frankfurt（EU 節點延遲最低）<br>• London<br>• Ashburn（到 OVH 東岸個位數 ms，到西岸約 81 ms）<br>• Singapore / Tokyo（只有 1 個 AD） | 使用者決定，region 改為美國。Phoenix 到 OVH 西岸約 37 ms、東岸約 58 ms，節點放哪一岸都不會太遠；LLM 服務多在美國，節點呼叫 LLM 也比較近。⚠ GDPR 是否適用主要看服務對象是否為 EU 居民，不是機房位置，建議法務確認。⚠ 訂 OVH 美國機房要另開 OVHcloud US 帳號，開立條件待確認 | [orchestrator 託管分析 §9](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#9-後續更新區域改為美國d13) |
| D14 | 2026-10-27 | **Telegram 訊息不經 orchestrator**：gatekeeper 經「節點自己的 Cloudflare Tunnel + Access」（`tg-<node>` 網域）直送節點上的 `tg-ingress`，再轉到會員 sidecar `/telegram-webhook` → `:8787`。orchestrator 退出每則訊息都要經過的路徑，只負責維護路由（`internal_endpoint`、Redis route）。管理操作仍依 D8 走 Tunnel → orchestrator → WireGuard → node-agent。補充 D8，不取代 | • 維持經 orchestrator（Tunnel → orchestrator → WireGuard → node-agent → sidecar）<br>• 先維持，等 Workers VPC GA 再直連<br>• Telegram setWebhook 直接指到節點（跳過 gatekeeper，配額、rate limit、綁定流程、`/connect_openai` 都會失效） | 使用者決定。orchestrator 在這條路上只做「查 `status` + exec curl」，配額、驗證、路由都已在 gatekeeper 完成；卻讓會員聊天綁在沒有 SLA 的 Oracle 免費主機上（[03 §5.3](./03-orchestrator.md#53-風險與緩解) 回收風險「高」）。直連後控制主機停擺只影響管理操作。D8 放棄「節點也走 Tunnel」的理由不適用於只往外連的 Tunnel；D14 只多一條 Telegram 資料路徑，node-agent 仍只在 WireGuard 上。條件：sidecar `:8080` 不能整個對外（`/v1/*` LLM proxy 不驗證呼叫方），tg-ingress 只轉固定路徑、不掛 Docker socket | [05 §9](./05-node-agent.md#9-telegram-入口tg-ingress)、[06 §1](./06-network-and-security.md#1-網路分段) |

---

## 2. 遷移路線圖

| 階段 | 時程 | 內容 | 驗收條件 |
|---|---|---|---|
| **PoC-0：Oracle + WireGuard 連通驗證（最優先）** | 立即 | • 開 Oracle 帳號（US West Phoenix、PAYG、budget、quota），建 A1 控制主機<br>• 確認 OVHcloud US 帳號可以開立後，依庫存訂 VPS（US-EAST-VA 的 VPS-1 或 US-WEST-OR 的 VPS-2），裝 Docker + gVisor<br>• A1 主動以 WireGuard 連到 VPS-1<br>• VPS-1 用 gVisor 跑會員 composite image，sidecar 只綁 WireGuard 位址<br>（步驟見 [分析 §8](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md#8-可行性驗證計畫poc-0)） | P0-1 到 P0-5：Oracle 帳號與 A1 就緒；A1 不開 inbound 也能建立 handshake；從 A1 經 `wg0` 能呼叫 sidecar、公網掃不到；重開機自動恢復、24 小時沒有斷線。失敗就把 orchestrator 改住 OVHcloud US 的 VPS-1 |
| **Phase 0：控制面搬家 + 泛化** | 第 1–2 週 | • 以 PoC-0 建好的 A1 為控制主機，補完設定清單（見 [03 §5.6](./03-orchestrator.md#56-採用後的設定清單phase-0)）<br>• 4 個 backend image 改多架構建置<br>• 4 個服務用 Compose 跑在控制主機，加上 cloudflared、GitHub Actions 部署<br>• 在 OVH VPS-1 演練一次重建（可以直接用 PoC-0 那台）<br>• DB / `InfraProvider` / `ZEABUR_SERVER_POOL` 泛化<br>• orchestrator 暫時繼續經 Zeabur API 管理現有實例 | `api.` / `gk.` / `bo-api.` 都改從控制主機提供服務，smoke test 通過；OVH 重建演練能在 1 小時內完成 |
| **Phase 1：自管 PoC** | 第 2–4 週 | • 1 台 OVH VPS-4 + gVisor + node-agent + WireGuard<br>• 節點加裝 cloudflared + tg-ingress；gatekeeper 新增 `selfhost` 直連分支（D14） | ① gVisor 下 OpenClaw 的 npm / git / skills 安裝正常<br>② 記憶體密度符合預期<br>③ Telegram 經 `tg-` 網域直達 tg-ingress 正常（含延遲量測）；沒有 service token 會被 Access 擋下；從 `tg-` 網域打 `/v1/*`、`/admin/*`、`/internal/*` 都失敗<br>④ R2 備份能還原（含超過 200 MB 的情況） |
| **Go / No-Go** | 第 5 週 | PoC 通過就進 Phase 2；失敗就啟用 Fly 緊急備案（3–5 人日） | — |
| **Phase 2：會員遷移** | 第 5–8 週（Zeabur 關閉前完成） | • 會員分批走 R2 備份 → 還原；節點先以 OVH 為主（D12）<br>• 還原後由 orchestrator 刷新該會員的 `internal_endpoint` 與 Redis 路由（BYOB 路由沒有 TTL）<br>• 最後一位會員遷完後，刪除 orchestrator 的 `/instances/:id/telegram-webhook` exec relay | Zeabur 上沒有剩下任何實例；`ZEABUR_API_TOKEN` 已撤銷 |
| **Phase 3：控制面拆到免費額度** | Zeabur 遷移完成後 | gatekeeper / portal-api / backoffice-api 都搬到 Workers（約 7–9 人日；改動清單見 [02 §5](./02-backend-services.md#5-搬上-workers-前必須處理的事項)） | Workers 用量在額度內；Access 雙層驗證生效 |
| **Phase 4：規模化** | 超過 5 台節點或 200 位會員 | 評估 K3s + RuntimeClass、Hetzner bare metal + Kata、「輕度用戶 tier」 | — |

---

## 3. 待驗證項目（彙整）

| 類別 | 項目 | 驗證時機 |
|---|---|---|
| runtime | gVisor 下 OpenClaw 的相容性與效能；gVisor 實際記憶體開銷 | Phase 1 |
| runtime | 上游 OpenClaw 有沒有 arm64 image | 若選用 ARM 節點或 Oracle Ampere 時 |
| 供應商 | OVHcloud US 帳號的開立條件；OVH VPS 庫存（2026-10-27：2026 系列與 VPS-4 2027 全部缺貨，含美國）；OVH VPS 共享 vCore 的 CPU 爭用；Hetzner Cloud 何時恢復供貨 | 下單前 |
| 法務 | GDPR 是否適用（主要看服務對象，不是機房位置） | 上線前 |
| Workers | `nodejs_compat` 是否自動填入 `process.env`；`node:crypto` API 支援度；Free 方案的 10 ms CPU 是否夠用；Cron Trigger 數量上限；backoffice-api 每個端點的 subrequest 數都在 50 次以內 | Phase 3 前 |
| 網路 | Telegram 經節點 Tunnel 直連的延遲（少了 orchestrator 和 WireGuard，多一次 Access 檢查）；cloudflared `originRequest.access` 驗證 Access JWT 的設定；OpenClaw `8787` 綁 `127.0.0.1` 還是 `0.0.0.0`（決定 tg-ingress 能不能跳過 sidecar） | Phase 1 |
| 備份 | 超過 200 MB 上限的會員怎麼遷移 | Phase 1 |
| Oracle | 升級 PAYG 後保留的 A1 免費額度（2 / 12 還是 4 / 24）；升級 PAYG 能否避開閒置回收；Phoenix 的 A1 容量；reserved IP 數量 | PoC-0 |

---

## 4. 後續要更新的文件與程式

決策落地時一併處理：

| 類別 | 項目 |
|---|---|
| Agent 規則 | `AGENTS.md`、`.claude/rules/project-settings.md` 裡「Zeabur is current」的描述，以及 Telegram 流程的不變式。D14 落地後，這兩份加上 `packages/gatekeeper/AGENTS.md`、`packages/orchestrator/AGENTS.md` 裡的「Gatekeeper → Orchestrator → exec」都改成 gatekeeper → 節點 Tunnel → tg-ingress；「Telegram 公開入口必須留在 gatekeeper」不變 |
| 架構文件 | [C4](../../iclawagent-spec/system-design/iClawAgent-c4-architecture.md)、[network-contract.md](../../iclawagent-spec/system-design/network-contract.md)、[telegram-zeabur-dual-domain-webhook-relay.md](../../iclawagent-spec/system-design/telegram-zeabur-dual-domain-webhook-relay.md) |
| 部署文件 | [zeabur-control-plane-runbook.md](../deployment/zeabur-control-plane-runbook.md) 改寫成新平台的 runbook；[manual-deploy-guide.md](../deployment/manual-deploy-guide.md) |
| Skills | `zeabur-api` 封存；`ghcr-pat-rotation` 與 `iclaw-backend-services-image` 裡的 Zeabur 段落要改寫 |
| CI | `build-and-push-backend-services.yml` 移除 Zeabur 更新步驟，改成 SSH / wrangler 部署；若需要就加 arm64 |
| 程式 | `ZEABUR_SERVER_POOL` → `NODE_POOL`；`InfraProvider` 新增 `selfhost`；DB 欄位泛化；新增 `DockerProvisioner` 與 node-agent；移除 exec 呼叫點；backoffice-api 的 audit 改成批次寫入、batch-upgrade 改由 orchestrator 在背景執行；新增 tg-ingress；gatekeeper `webhook.ts` 新增 `selfhost` 直連分支（帶 Access header），Zeabur 退場後刪除 `zeabur` 分支與 orchestrator 的 `/instances/:id/telegram-webhook`（D14） |