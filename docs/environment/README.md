# iClawAgent 環境架構

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> 最後更新：2026-10-27
>
> 本資料夾描述 iClawAgent 的**確切環境架構**，包括三件事：
> - 現行部署
> - 已決定的目標架構
> - 各元件的託管評估與選擇理由
>
> 價格研究的完整數據見 [hosting-platform-cost-comparison-2026-10.md](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md)；orchestrator 託管的完整分析與 PoC-0 驗證計畫見 [orchestrator-hosting-analysis-2026-10.md](../../iclawagent-spec/survey/orchestrator-hosting-analysis-2026-10.md)。

---

## 狀態標記

| 標記 | 意義 |
|---|---|
| 🟢 現行 | 目前 production 與程式碼中的實際狀態 |
| 🟡 過渡 | Zeabur 關閉前的臨時配置 |
| 🔵 目標 | 已決定、尚未實作 |
| ⚪ 評估中 | 尚未決定 |

## 文件索引

| 文件 | 內容 |
|---|---|
| [01-overview-architecture.md](./01-overview-architecture.md) | 全局架構：現行 vs 目標、元件託管總表、網域對照、主要流程、成本摘要 |
| [02-backend-services.md](./02-backend-services.md) | 4 個後端服務：職責、port、網域、環境變數、背景工作、託管選擇、Workers 化阻礙、部署流程 |
| [03-orchestrator.md](./03-orchestrator.md) | orchestrator 託管評估：為什麼要 VPS、Oracle Cloud Always Free 評估與採用條件、OVH VPS-1 備援 |
| [04-runtime-nodes.md](./04-runtime-nodes.md) | 會員 runtime：composite image、資源需求、節點供應商與密度、gVisor、容器安全基線、備份與 DR |
| [05-node-agent.md](./05-node-agent.md) | node-agent 設計草案：窄 API、認證、與 `IProvisioner` 的對應、exec 呼叫點遷移 |
| [06-network-and-security.md](./06-network-and-security.md) | 網路分段、port 矩陣、Cloudflare Tunnel + Access、WireGuard、出站規則、密鑰分佈與輪替 |
| [07-decisions-and-roadmap.md](./07-decisions-and-roadmap.md) | 決策紀錄、遷移路線圖、待驗證項目、後續更新清單 |

## 一眼看懂

| 元件 | 🟢 現行 | 🟡 過渡（Zeabur 關閉前） | 🔵 目標 |
|---|---|---|---|
| portal-web、backoffice-web | Cloudflare Pages | 不變 | 不變 |
| portal-api | Zeabur | 控制主機（Compose） | Cloudflare Workers Free |
| gatekeeper | Zeabur | 控制主機（Compose） | Cloudflare Workers Free |
| backoffice-api | Zeabur | 控制主機（Compose） | Cloudflare Workers Free |
| orchestrator | Zeabur | 控制主機（Compose） | 控制主機 |
| 會員 runtime | Zeabur Dedicated Server（`tencent-sv`，上限 3 個實例） | Zeabur | 美國自管節點（OVHcloud US，先以 OVH 為主）+ gVisor + node-agent |
| 資料與備份 | Supabase、Upstash Redis、Cloudflare R2 | 不變 | 不變 |
| 月成本（10 / 50 / 200 位會員） | — | — | 約 $27.50 / $87–131 / $348–392（控制面 $0） |

> **控制主機**：Oracle Cloud Always Free Ampere A1（1 OCPU / 6 GB，arm64，**US West Phoenix**，帳號升級 PAYG），2026-10-21 決定採用，2026-10-27 再確認（D11），同日把 home region 從 Frankfurt 改為 Phoenix（D13），正在進行 PoC-0 驗證。備援是 OVHcloud US 的 VPS-1（$5.35 / 月），切換條件見 [03 §5.5](./03-orchestrator.md#55-什麼時候切回-ovh-vps-1)。
>
> **區域原則（D13，2026-10-27）**：orchestrator 與會員節點都不放 EU，改放美國。

## 維護規則

- **何時要更新：** 託管位置、網域、port、網路、密鑰存放位置有變動時，同步更新對應文件，並在 [07](./07-decisions-and-roadmap.md) 補一筆決策紀錄。
- **分工：**
  - 本資料夾描述「環境」。
  - 服務之間的 API 契約，以 [network-contract.md](../../iclawagent-spec/system-design/network-contract.md) 為準。
  - 價格研究，以 [survey](../../iclawagent-spec/survey/hosting-platform-cost-comparison-2026-10.md) 為準。
- **內容衝突時：** 🟢 現行狀態以程式碼為準；🔵 目標狀態以本資料夾的決策紀錄為準。
- **密鑰：** 只寫變數名稱與存放位置，**絕不寫入密鑰的值**。
