# Zeabur Dedicated Server 容量規劃分析

**日期**：2026-04-14  
**狀態**：Draft  
**範圍**：分析 Zeabur Dedicated Server 的伺服器選型、每台容量估算、會員 iclaw-openclaw 實例配置策略，以及擴容路線圖。

---

## 目錄

1. [候選伺服器規格與價格](#1-候選伺服器規格與價格)
2. [每實例資源需求](#2-每實例資源需求)
3. [各伺服器容量估算](#3-各伺服器容量估算)
4. [Zeabur API 動態建立伺服器能力](#4-zeabur-api-動態建立伺服器能力)
5. [建議策略：先手動預購 + 半自動擴容](#5-建議策略先手動預購--半自動擴容)
6. [具體配置建議](#6-具體配置建議)

---

## 1. 候選伺服器規格與價格

| 供應商 | 地區 | vCPU | RAM | SSD | 流量 | 原價 | 折扣後 |
|--------|------|------|-----|-----|------|------|--------|
| **Hetzner** | Nuremberg, 德國 | 16 | 32 GB | 640 GB | 20 TB | $44.84 | **$38/mo** (-15%) |
| **Hetzner** | Nuremberg, 德國 | 8 | 16 GB | 320 GB | 20 TB | $22.99 | **$19/mo** (-17%) |
| **Tencent** | Tokyo, 日本 | 2 | 8 GB | 80 GB | 2.6 TB (30M) | $10.00 | **$5/mo** (-50%) |
| **Tencent** | California, 美國 | 2 | 4 GB | 60 GB | 1.5 TB (30M) | $6.00 | **$3/mo** (-50%) |

---

## 2. 每實例資源需求

數據來源：`iclaw-openclaw-zeabur-optimization-analysis.md` § 5。

| 資源項目 | 數值 |
|---------|------|
| K3s + OS 系統開銷 | ~800 MB（每台伺服器固定） |
| OpenClaw Gateway（閒置） | ~150 MB |
| OpenClaw Gateway（活躍） | ~600 MB |
| Sidecar | ~50–80 MB |
| Node heap cap (`--max-old-space-size`) | 1024 MB（硬上限） |
| **每實例合計（閒置）** | **~280 MB** |
| **每實例合計（活躍）** | **~680 MB** |

> 多數會員在閒時佔用 ~280 MB，僅在活躍對話期間才飆升至 ~680 MB。若非所有實例同時活躍，實際密度可高於保守估算。

---

## 3. 各伺服器容量估算

### 3.1 記憶體為主的估算

```
可用 RAM = 總 RAM - 800 MB (K3s + OS)
保守實例數 = floor(可用 RAM / 1024)        ← 假設每實例 peak 用滿 heap
樂觀實例數 = floor(可用 RAM / 400)         ← 假設多數閒置 + 少量活躍
```

| 伺服器 | 總 RAM | 可用 RAM | 保守 | 樂觀 | 建議 maxInstances | 單實例成本 |
|--------|--------|---------|------|------|-------------------|-----------|
| **Hetzner 32GB** ($38) | 32 GB | ~31.2 GB | 30 | 78 | **20** | $1.90 |
| **Hetzner 16GB** ($19) | 16 GB | ~15.2 GB | 14 | 38 | **10** | $1.90 |
| **Tencent Tokyo 8GB** ($5) | 8 GB | ~7.2 GB | 7 | 18 | **5** | $1.00 |
| **Tencent California 4GB** ($3) | 4 GB | ~3.2 GB | 3 | 8 | **2** | $1.50 |

> `maxInstances` 建議值取保守估算的 ~70%，留出 buffer 防止同時活躍導致 OOM。

### 3.2 CPU 瓶頸考量

記憶體之外，CPU 也是限制因素：

- **2 vCPU (Tencent)**：跑 5+ 個實例時 CPU 爭搶明顯，LLM proxy 回應延遲升高。
- **8 vCPU (Hetzner 16GB)**：10 個實例合理，大多數時間 CPU 利用率不高（主要是 I/O-bound 的 HTTP proxy）。
- **16 vCPU (Hetzner 32GB)**：20 個實例綽綽有餘。

---

## 4. Zeabur API 動態建立伺服器能力

### 4.1 現有能力

根據 `zeabur-integration-analysis.md` 調查，Zeabur GraphQL API 存在以下 Dedicated Server 相關操作：

| Mutation / Query | 說明 |
|------------------|------|
| `rentServer` | 程式化購買 VPS |
| `listServers` | 列出已購伺服器 |
| `getServer` | 查詢單台伺服器狀態 |

### 4.2 現況限制

- Zeabur API **introspection 已關閉**，`rentServer` 的確切參數未經實測驗證。
- 目前 iClawAgent 的 `ZEABUR_SERVER_POOL` 是**靜態陣列**，每台伺服器的 `projectId` / `environmentId` 由環境變數配置。
- orchestrator 的 `provisionInstance` **未檢查 `maxInstances` 上限**，也沒有「選擇最空伺服器」的邏輯。

### 4.3 結論

**理論上可以動態租伺服器 → 用滿才租新的**，但目前缺乏：

1. `rentServer` 參數的實測驗證
2. 自動取得新 server 的 `projectId` / `environmentId` 的流程
3. 帳單自動化的風險控制機制

**建議初期不走全自動**，先手動預購 + orchestrator 加入容量檢查即可。

---

## 5. 建議策略：先手動預購 + 半自動擴容

### 階段一：手動預購（立即可行）

1. 手動在 Zeabur 購買伺服器
2. 取得 `projectId` / `environmentId`
3. 加入 `ZEABUR_SERVER_POOL` 陣列，設定 `maxInstances`
4. 部署更新，會員即可選擇該 region 建立實例

**優點**：零開發成本、成本完全可控  
**缺點**：需人工介入租新伺服器

### 階段二：Pool 容量檢查（短期開發）

在 orchestrator 的 `provisionInstance` 中實作：

1. **容量檢查**：查詢 DB 中該 server（對應 `projectId`）已有多少 `running` / `provisioning` 實例
2. **上限拒絕**：超過 `maxInstances` 時返回錯誤，前端提示「該區域已滿」
3. **自動分配**：若指定 region 已滿，嘗試分配到同區域的下一台空閒伺服器
4. **Dashboard 顯示**：backoffice-web 顯示各伺服器的容量使用率

**開發量**：約 1-2 天，主要是 orchestrator 邏輯 + backoffice-web UI

### 階段三：自動租伺服器（規模化後考慮）

- 利用 `rentServer` GraphQL mutation 實作「Pool 滿 → 自動租新機器」
- 需先實測 `rentServer` API 行為、確認帳單邏輯
- **建議門檻**：50+ 會員或手動管理成本明顯增加時才推進
- 需加入安全措施（月度預算上限、審批機制等）

---

## 6. 具體配置建議

### 6.1 初期規模 (<15 人)

| 用途 | 伺服器 | 月費 | maxInstances | 備註 |
|------|--------|------|-------------|------|
| 主力（歐美） | Hetzner 16GB, Nuremberg | $19 | 10 | 性價比最佳 |
| 亞洲低延遲 | Tencent Tokyo 8GB | $5 | 5 | 服務日本/台灣用戶 |
| **合計** | | **$24/mo** | **15** | 單實例成本 $1.6 |

若初期會員 <10 人且不需亞洲區域，**只租 Hetzner 16GB 一台 ($19/mo) 即可**。

### 6.2 成長期 (15–40 人)

| 用途 | 伺服器 | 月費 | maxInstances | 備註 |
|------|--------|------|-------------|------|
| 主力 | Hetzner 32GB, Nuremberg | $38 | 20 | 升級主力機 |
| 亞洲 | Tencent Tokyo 8GB | $5 | 5 | 維持 |
| 溢出 | Hetzner 16GB, Nuremberg | $19 | 10 | 第二台主力 |
| **合計** | | **$62/mo** | **35** | 單實例成本 $1.8 |

### 6.3 規模化 (40+ 人)

此時應考慮自動化伺服器管理（階段三），或評估 Fly.io Machines 的彈性優勢（按需啟停、秒級冷啟動）是否更符合成本效益。

### 6.4 config.ts 範例

```typescript
export const ZEABUR_SERVER_POOL: Array<{
  code: string;
  label: string;
  cloud: string;
  projectId: string;
  environmentId: string;
  maxInstances: number;
}> = [
  {
    code: "hetzner-nbg-1",
    label: "Nuremberg, DE (EU)",
    cloud: "Hetzner",
    projectId: process.env.ZEABUR_PROJECT_ID_NBG1 ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_NBG1 ?? "",
    maxInstances: 10,
  },
  {
    code: "tencent-tyo",
    label: "Tokyo, JP (Asia)",
    cloud: "Tencent Cloud",
    projectId: process.env.ZEABUR_PROJECT_ID_TYO ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_TYO ?? "",
    maxInstances: 5,
  },
  {
    code: "tencent-sv",
    label: "Santa Clara, CA (US)",
    cloud: "Tencent Cloud",
    projectId: process.env.ZEABUR_PROJECT_ID_SV ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_SV ?? "",
    maxInstances: 2,
  },
];
```

---

## 附錄：決策依據總結

| 問題 | 結論 |
|------|------|
| Zeabur 可否動態租伺服器？ | API 存在 `rentServer`，但未經驗證，初期不建議依賴 |
| 先租還是用滿再租？ | **先手動預購**，orchestrator 加入 `maxInstances` 檢查防止超賣 |
| 最佳性價比伺服器？ | **Hetzner 16GB ($19/mo)**，10 實例、$1.9/實例 |
| 需要亞洲節點嗎？ | 若有日本/台灣用戶，加租 Tencent Tokyo ($5/mo) |
| 何時自動化？ | 50+ 會員或手動管理成本上升時再投入開發 |
