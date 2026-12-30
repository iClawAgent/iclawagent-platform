# iClawAgent SLO/SLI 基線定義

> Review timestamp: 2026-06-04
> Review result: Archived during system-design/source review. This document is kept for history only because its core assumptions no longer match the current Zeabur-first implementation, native state root, Telegram relay, or implemented runtime APIs.
> Current references: iclawagent-spec/system-design/iClawAgent-c4-architecture.md, iclawagent-spec/system-design/network-contract.md, iclawagent-spec/system-design/iClawAgent-llm-integration-overview.md, iclawagent-spec/system-design/openclaw-native-skills-operation-design.md.


> 文件日期：2026-02-28
> 狀態：Phase 1 前必須完成
> 關聯：[審查報告](../../review/iClawAgent-review-report.md) §5.1

---

## 1. 文件目的

定義 iClawAgent 各核心服務的 SLI（Service Level Indicator）量測方式與 SLO（Service Level Objective）目標值，建立可量化的可靠性基線。

---

## 2. 術語定義

| 術語 | 定義 |
|------|------|
| **SLI** (Service Level Indicator) | 量化的服務品質指標（如回應延遲 P99） |
| **SLO** (Service Level Objective) | SLI 的目標值（如 P99 延遲 < 500ms） |
| **Error Budget** | 允許的不達標量（如 99.5% 可用性 = 月均 ~3.6 小時停機預算） |
| **Burn Rate** | Error Budget 消耗速率 |

---

## 3. 核心 SLI 定義

### 3.1 可用性（Availability）

| 服務 | SLI 定義 | 量測方式 |
|------|---------|---------|
| Telegram 對話 | 成功回覆的 Telegram Update 佔比 | Gatekeeper 回覆成功率（排除配額拒絕） |
| Portal API | 返回非 5xx 的 HTTP 請求佔比 | HTTP response code 統計 |
| OpenClaw Instance | 健康檢查成功率 | Fly health check + Orchestrator 探測 |

**計算公式**：

```
可用性 = 1 - (failed_requests / total_valid_requests)
```

其中 `total_valid_requests` 排除：
- 配額超限被拒的請求（預期行為，非故障）
- 用戶輸入錯誤（4xx）

### 3.2 延遲（Latency）

| 服務 | SLI 定義 | 量測點 |
|------|---------|--------|
| Telegram 首次回覆延遲（warm） | 用戶發送訊息到收到回覆的時間 | Gatekeeper 記錄的 Update 接收時間 → Bot API sendMessage 完成時間 |
| Telegram 首次回覆延遲（cold start） | 同上，含 Machine 啟動時間 | 同上 |
| Portal API 延遲 | HTTP 請求到回應的時間 | Fly Proxy access log |
| OpenClaw 工具呼叫延遲 | 工具呼叫開始到結果返回 | OpenClaw 內部量測 |

### 3.3 正確性（Correctness）

| SLI | 定義 | 量測方式 |
|-----|------|---------|
| Telegram 訊息不遺失率 | 收到的 Update 中成功投遞到 OpenClaw 的比例 | Gatekeeper 轉發成功率 |
| 配額計數準確性 | 配額扣減與實際使用量的一致性 | 每日 Redis vs Supabase 對帳 |

### 3.4 吞吐量（Throughput）

| SLI | 定義 | 量測方式 |
|-----|------|---------|
| Gatekeeper QPS | 每秒處理的 Telegram Update 數 | 請求計數器 |
| 並發 OpenClaw Instance | 同時運行的 Machine 數量 | Fly Machines API 列表 |

---

## 4. SLO 目標值

### 4.1 Phase 0-1 SLO

| SLI | SLO 目標 | Error Budget（30 天） | 說明 |
|-----|:--------:|:--------------------:|------|
| Telegram 可用性 | **99.5%** | 3.6 小時 | 含 Fly 維護窗口 |
| Telegram 延遲 P50（warm） | **< 5 秒** | — | 含 LLM 推論時間 |
| Telegram 延遲 P95（warm） | **< 15 秒** | — | 複雜工具呼叫場景 |
| Telegram 延遲 P50（cold） | **< 10 秒** | — | 含 Machine 啟動 |
| Telegram 延遲 P95（cold） | **< 20 秒** | — | 包含極端冷啟動 |
| Portal API 可用性 | **99.9%** | 43 分鐘 | Portal 為無狀態服務 |
| Portal API P99 延遲 | **< 500ms** | — | 不含外部呼叫 |
| 訊息不遺失率 | **99.9%** | 月遺失 < 1/1000 | Telegram 重試 + 去重 |
| Provisioning 成功率 | **99%** | — | 含自動重試 |
| Provisioning 延遲 P95 | **< 60 秒** | — | 從觸發到 Machine ready |

### 4.2 Phase 2+ SLO（升級目標）

| SLI | SLO 目標 | 變更理由 |
|-----|:--------:|---------|
| Telegram 可用性 | 99.9% | 多副本 Gatekeeper + 跨 Region |
| Telegram 延遲 P50（warm） | < 3 秒 | LLM 速度提升 + 預熱 |
| Portal API 可用性 | 99.95% | 多 Region 部署 |

---

## 5. 量測架構

### 5.1 指標收集

```mermaid
flowchart TB
    subgraph services ["服務層"]
        GK["Gatekeeper"]
        API["Portal API"]
        Orch["Orchestrator"]
    end

    subgraph metrics ["指標收集"]
        Prom["Prometheus\n(Fly Metrics)"]
        Logs["結構化日誌\n(JSON)"]
    end

    subgraph observe ["觀測層"]
        Graf["Grafana Dashboard"]
        Alert["AlertManager"]
    end

    GK -->|"metrics endpoint"| Prom
    API -->|"metrics endpoint"| Prom
    Orch -->|"metrics endpoint"| Prom
    GK -->|"stdout JSON"| Logs
    API -->|"stdout JSON"| Logs
    Orch -->|"stdout JSON"| Logs
    Prom --> Graf
    Prom --> Alert
    Logs --> Graf
```

### 5.2 Gatekeeper 關鍵 Metrics

```typescript
// Prometheus metrics exposed on /metrics
const telegramUpdateTotal = new Counter({
  name: 'gk_telegram_update_total',
  help: 'Total Telegram updates received',
  labelNames: ['bot_id', 'status'], // status: forwarded, deduped, quota_denied, error
});

const telegramLatencyHistogram = new Histogram({
  name: 'gk_telegram_reply_duration_seconds',
  help: 'Time from update received to reply sent',
  labelNames: ['bot_id', 'start_type'], // start_type: warm, cold
  buckets: [1, 2, 3, 5, 8, 10, 15, 20, 30, 60],
});

const quotaCheckTotal = new Counter({
  name: 'gk_quota_check_total',
  help: 'Total quota checks',
  labelNames: ['result'], // result: allowed, denied, error
});

const openclawForwardTotal = new Counter({
  name: 'gk_openclaw_forward_total',
  help: 'Total forwards to OpenClaw',
  labelNames: ['status'], // status: success, timeout, error
});
```

### 5.3 結構化日誌格式

```json
{
  "timestamp": "2026-03-15T10:23:45.123Z",
  "level": "info",
  "service": "gatekeeper",
  "event": "telegram_update_processed",
  "update_id": 123456789,
  "bot_id": "example_shared_bot",
  "user_id": "usr_abc123",
  "duration_ms": 4523,
  "start_type": "warm",
  "status": "success",
  "quota_remaining": 12
}
```

---

## 6. 告警規則

### 6.1 告警分級

| 級別 | 條件 | 通知方式 | 回應時間 |
|:----:|------|---------|:-------:|
| **P1 Critical** | 服務完全不可用 | PagerDuty + Slack + 電話 | 15 分鐘 |
| **P2 High** | SLO Burn Rate > 10x | Slack + Email | 1 小時 |
| **P3 Medium** | SLO Burn Rate > 2x | Slack | 4 小時 |
| **P4 Low** | 異常但未影響 SLO | Slack (低優先) | 24 小時 |

### 6.2 具體告警規則

| 告警名稱 | 條件 | 級別 |
|---------|------|:----:|
| GatekeeperDown | Gatekeeper 所有實例健康檢查連續失敗 2 分鐘 | P1 |
| HighErrorRate | Telegram 回覆錯誤率 > 5%（5 分鐘窗口） | P2 |
| HighLatency | Telegram P95 延遲 > 30 秒（10 分鐘窗口） | P2 |
| QuotaServiceDown | Redis 不可達超過 1 分鐘 | P2 |
| ErrorBudgetBurn10x | 1 小時 Error Budget 消耗 > 月預算的 2% | P2 |
| ErrorBudgetBurn2x | 6 小時 Error Budget 消耗 > 月預算的 5% | P3 |
| ProvisioningFailure | Provisioning 連續失敗 3 次 | P3 |
| HighColdStartRate | Cold Start 佔比 > 30%（1 小時窗口） | P4 |
| OrphanMachines | 孤兒 Machine 數量 > 5 | P4 |

### 6.3 告警規則範例（PromQL）

```yaml
groups:
  - name: gatekeeper-slo
    rules:
      - alert: HighTelegramErrorRate
        expr: |
          sum(rate(gk_telegram_update_total{status="error"}[5m]))
          /
          sum(rate(gk_telegram_update_total[5m]))
          > 0.05
        for: 5m
        labels:
          severity: P2
        annotations:
          summary: "Telegram error rate > 5%"
          
      - alert: HighTelegramLatency
        expr: |
          histogram_quantile(0.95, 
            rate(gk_telegram_reply_duration_seconds_bucket{start_type="warm"}[10m])
          ) > 30
        for: 10m
        labels:
          severity: P2
        annotations:
          summary: "Telegram P95 latency > 30s (warm start)"
```

---

## 7. Error Budget 管理

### 7.1 Error Budget 計算

以 Telegram 可用性 99.5% SLO 為例：

```
月度 Error Budget = 30天 × 24小時 × 60分鐘 × (1 - 0.995) = 216 分鐘 = 3.6 小時
```

### 7.2 Error Budget 策略

| Error Budget 消耗 | 行動 |
|:-----------------:|------|
| 0-50% | 正常開發節奏，允許風險性部署 |
| 50-80% | 減少風險性部署，加強變更審查 |
| 80-100% | 凍結新功能部署，專注穩定性修復 |
| > 100% | 事後復盤（Post-mortem），制定改善計畫 |

---

## 8. Dashboard 設計

### 8.1 Executive Dashboard

| 面板 | 顯示內容 |
|------|---------|
| SLO 狀態燈號 | 各服務 SLO 達成狀態（綠/黃/紅） |
| Error Budget 剩餘 | 圓環圖顯示本月剩餘 Error Budget % |
| 活躍用戶數 | 當前運行的 OpenClaw Machine 數 |
| 日對話量 | 今日 Telegram Update 處理總數 |

### 8.2 Operational Dashboard

| 面板 | 顯示內容 |
|------|---------|
| Telegram 延遲分布 | P50/P95/P99 時序圖（區分 warm/cold） |
| 錯誤率 | 各服務錯誤率時序圖 |
| 配額使用分布 | 用戶配額使用率直方圖 |
| Cold Start 比例 | Cold Start vs Warm Start 餅圖 |
| Machine 狀態 | Running/Stopped/Failed 計數 |
| Redis 延遲 | Redis 命令延遲 P99 |

---

## 9. 季度 SLO 審閱流程

| 步驟 | 說明 | 產出 |
|------|------|------|
| 1 | 收集過去季度 SLI 數據 | SLI 報告 |
| 2 | 分析 SLO 達成率與 Error Budget 消耗 | 達成率分析 |
| 3 | 審閱告警噪音率（false positive/negative） | 告警品質報告 |
| 4 | 根據業務需求調整 SLO 目標 | 更新的 SLO 文件 |
| 5 | 識別需要投資的可靠性領域 | 可靠性改善清單 |
