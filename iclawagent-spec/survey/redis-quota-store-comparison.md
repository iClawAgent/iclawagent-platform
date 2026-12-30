---
name: Redis Quota Store 選型比較：Upstash Redis vs Redis Cloud
overview: 針對 iClawAgent Telegram Gatekeeper Quota Store 的 Redis 服務選型分析。比較 Upstash Redis（現有選擇）與 Redis Cloud 在定價模式、Free Plan 限制、Fly.io 整合相容性、及各規模階段成本表現的差異，並給出分階段切換建議。
isProject: false
---

# Redis Quota Store 選型比較：Upstash Redis vs Redis Cloud

> **調查日期**：2026-03-20  
> **適用系統**：iClawAgent Telegram Gatekeeper — Quota Store  
> **關聯文件**：
> - `financial/pricing-reference-2026-03.md` (not included in this public snapshot) — Upstash Redis 定價快照（§3.2）
> - `system-design/iClawAgent-c4-architecture.md` — Level 2 Container 圖（Quota Store 標記）
> - `system-design/iClawAgent-c4-architecture.md` — Level 3 Gatekeeper Component 圖（Quota Checker）

---

## 系統背景

iClawAgent 中 Redis 的角色僅為 **Telegram Gatekeeper 的 Quota Store**，操作模式如下：

```
Gatekeeper Quota Checker
  → HGETALL quota:{memberId}           （讀取 dailyUsed / dailyLimit / trialExpiresAt）
  → HINCRBY quota:{memberId} dailyUsed 1  （配額遞增）
```

- 每次 Telegram 訊息觸發 **1–2 個 Redis commands**
- 資料結構：Hash（每會員一個 key）
- 資料量：每會員約 < 1KB，1 萬會員 < 10MB
- 部署環境：**Fly.io**（Gatekeeper 與 Redis 需同平台低延遲通訊）

---

## 一、費用比較

| 維度 | Upstash Redis | Redis Cloud |
|------|:-------------:|:-----------:|
| **Free Plan 月費** | $0 | $0 |
| **付費最低門檻** | $0（PAYG 按量，Free 超限才計費） | ~$5/mo（Essentials，$0.007/hr 起） |
| **計費模式** | Per-request：$0.2 / 100K commands | 按時間：固定 RAM 容量費 |
| **PAYG 儲存費** | $0.25/GB | 包含在月費內 |
| **PAYG 頻寬費** | 免費（Unlimited） | 包含在月費內（有上限） |
| **Phase 0 預估月費**（< 1K users） | **$0（Free Plan 足夠）** | **$5/mo（最低 Essentials）** |
| **Phase 1 預估月費**（~10K users） | **$2–10/mo** | **$7–22/mo** |
| **50K users 月費估算** | $20–50/mo | $22–50/mo |
| **100K users 月費估算** | $50–150/mo | $50–100/mo |

> **成本交叉點**：約在 50K+ active users 時，Redis Cloud 固定定價開始具備競爭力（可預測成本 vs Upstash PAYG 波動）。

---

## 二、Free Plan 限制比較

| 限制項目 | Upstash Free | Redis Cloud Free |
|---------|:------------:|:----------------:|
| **資料大小上限** | 256 MB | **30 MB**（差距 8.5x） |
| **月命令數上限** | **500,000 commands** | 無明確命令限制 |
| **月頻寬上限** | 10 GB | 有限（included） |
| **資料庫數量** | 1 個 | 1 個 |
| **SLA / Uptime 保證** | 無（Best effort） | 無（Best effort） |
| **REST API** | ✅ | ✅ |
| **Fly.io 平台支援** | ✅ | ❌（AWS / Azure / GCP only） |
| **Persistence（持久化）** | ✅ | ✅ |
| **無活動暫停機制** | ⚠️ 7 天無請求則暫停 | 無（Always-on） |
| **使用期限** | 永久 | 永久 |

> **Upstash 暫停機制說明**：Free Plan 若 7 天無請求會暫停資料庫（需手動或自動 ping 喚醒）。對 iClawAgent Gatekeeper 不構成問題，因 Gatekeeper 持續有 Telegram webhook 流量。

> **iClawAgent Phase 0 Quota 估算**：500K commands/mo ÷ 2 commands/訊息 = **25 萬次 Telegram 訊息**的免費額度，足以覆蓋 Beta 測試期。

---

## 三、優缺點比較

### Upstash Redis

**優點**

- ✅ 現有架構選用（`pricing-reference-2026-03.md` 已確認，C4 架構圖已標記）
- ✅ Serverless PAYG，Phase 0 接近 $0 成本
- ✅ 原生 Fly.io 平台支援（Fly 節點共置，低延遲 < 5ms）
- ✅ Free Plan 500K commands/mo，足以覆蓋早期 Beta
- ✅ REST API 支援（適合 Hono / Edge 環境）
- ✅ 完整 Redis 命令相容（HGETALL / HINCRBY 無問題）
- ✅ 冷啟動無影響（Serverless 不存在 cold start 問題於 Redis 層）

**缺點**

- ⚠️ 高峰期費用難以精確預算（per-request 波動）
- ⚠️ 超大規模（100K+ users，高頻命令）成本可能高於固定方案
- ⚠️ Enterprise SLA 需加購 +$200/mo（Prod Pack）
- ⚠️ Fixed Plan 方案不含 Fly.io 支援（僅 PAYG 和 Enterprise 有 Fly）

### Redis Cloud

**優點**

- ✅ 傳統 Redis 完整相容，社群資源豐富
- ✅ 固定費率，大規模下成本更易預算
- ✅ 多雲支援（AWS / Azure / GCP）
- ✅ Essentials Plan 提供 99.99% Uptime SLA
- ✅ Active-Active 多區域複製（Pro Plan）
- ✅ 企業級合規（HIPAA, SOC2，Pro+）

**缺點**

- ❌ **不支援 Fly.io**（Gatekeeper 需跨雲呼叫，額外延遲 5–50ms）
- ❌ Free Plan 僅 **30MB**（iClawAgent 資料量會迅速超限）
- ❌ 最低付費方案 $5/mo，Phase 0 產生不必要固定成本
- ❌ Pro Plan 最低 $200/mo（功能過重，不適合 Phase 0–1）
- ❌ 需額外設定跨雲網路安全（Public Internet 或 Private Link 付費功能）

---

## 四、iClawAgent 場景專項評估

| 評估項目 | Upstash Redis | Redis Cloud | 說明 |
|---------|:-------------:|:-----------:|------|
| **Fly.io 同平台部署** | ✅ 原生支援 | ❌ 無 | 6PN 內網 vs 公網，延遲差約 5–50ms |
| **Phase 0 零成本啟動** | ✅ Free 足用 | ⚠️ $5/mo 起跳 | 500K cmd/mo ≈ 25 萬次訊息量 |
| **Quota 計數器操作適配** | ✅ 完整支援 | ✅ 完整支援 | HGETALL + HINCRBY 兩者皆支援 |
| **低流量成本最優** | ✅ | ❌ | Phase 0 PAYG 接近 $0 |
| **架構文件一致性** | ✅ 已確認 | 需重新決策 | C4 圖、pricing-reference 皆已標記 Upstash |
| **Gatekeeper 延遲 SLA** | ✅ < 5ms（同 Region） | ⚠️ 5–50ms（跨雲） | 配額查詢為 critical path |
| **運維複雜度** | ✅ 低（Serverless，無需管理） | ⚠️ 中（需管理連線、region 選擇） | — |

---

## 五、定價模型對比（Upstash PAYG 試算）

假設平均每位 active user 每天發送 **30 則訊息**（2 commands/訊息）：

| Active Users | 月命令數 | Upstash PAYG 費用 | Redis Cloud Essentials |
|:------------:|:--------:|:-----------------:|:---------------------:|
| 500（Beta）  | 900K | **$0.36/mo** | $5/mo |
| 1,000 | 1.8M | **$0.72/mo** | $5/mo |
| 5,000 | 9M | **$3.6/mo** | $7–15/mo |
| 10,000 | 18M | **$7.2/mo** | $15–22/mo |
| 50,000 | 90M | **$36/mo** | $22–50/mo |
| 100,000 | 180M | **$72/mo** | $50–100/mo |

> **Free Plan 覆蓋範圍**：500K commands/mo 可免費覆蓋約 **833 active users**（30 訊息/天）或 Beta 測試完整期間。

---

## 六、結論與建議

### 現階段（Phase 0–1）：**維持 Upstash Redis**

理由：

1. **Fly.io 原生整合**：Gatekeeper 部署於 Fly.io，Upstash 有 Fly 節點，可維持 < 5ms 配額查詢延遲；Redis Cloud 無 Fly.io 支援，需繞行公網增加延遲並引入跨雲安全設定。

2. **Phase 0 成本最優**：Free Plan 500K commands/mo 對應 Beta 期間完整流量，PAYG 進入付費後初期也僅 $0.36–$3.6/mo。

3. **架構文件已決策**：`pricing-reference-2026-03.md`（§3.2）、C4 Container 圖、C4 Gatekeeper Component 圖均已明確標記 Upstash，切換需重新審查多份文件。

4. **操作簡單**：Serverless 無需管理節點、無需設定 region、無需處理連線池。

### 切換評估時機（Phase 2+）

當以下條件同時成立時，可重新評估 Redis Cloud Essentials：

- Active users 突破 **50,000+**
- 月 Redis 命令數超過 **90M+**（Upstash PAYG ~$36/mo 與 Redis Cloud 固定方案持平）
- 需要 **99.99% SLA** 保證（Essentials 提供）
- 主要部署平台遷移至 **AWS / GCP**（若 Fly.io 策略調整）

---

## 七、來源

| 項目 | 來源 URL | 查驗日期 |
|------|---------|:--------:|
| Upstash Redis Pricing | https://upstash.com/pricing/redis | 2026-03-20 |
| Redis Cloud Pricing | https://redis.io/pricing/ | 2026-03-20 |
| iClawAgent Pricing Reference | `financial/pricing-reference-2026-03.md` §3.2 | 2026-03-20 |
| iClawAgent C4 Architecture | `system-design/iClawAgent-c4-architecture.md` | 2026-03-20 |
