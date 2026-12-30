# Inference Proxy Sidecar 配額閘道設計

> **文件日期**：2026-03-19 ｜ **更新**：2026-03-20（§5.4 即時 write-through 配額同步）
> **設計目標**：在 Inference Proxy Sidecar 中實作第二層配額檢查，確保無論使用者透過哪個入口觸發 Agent，LLM API 使用量都受到控制
> **設計基線**：現有 Sidecar 架構（[system-design-feasibility.md §3.11](../system-design/archive/iClawAgent-system-design-feasibility.md)）
>
> 相關文件：
> - [Channel 繞過攻擊面分析](./channel-bypass-attack-surface-analysis.md)
> - [系統設計可行性分析 §3.11](../system-design/archive/iClawAgent-system-design-feasibility.md)（Inference Proxy Sidecar）
> - [系統設計可行性分析 §2.4](../system-design/archive/iClawAgent-system-design-feasibility.md)（Gatekeeper 配額檢查）
> - [安全性弱點分析 §2.1](./iClawAgent-security-vulnerability-analysis.md)（配額 TOCTOU 競爭條件）
> - [幂等性設計](../review/idempotency-design.md)（Redis Lua 原子配額腳本）

## 目錄

1. [設計動機](#1-設計動機)
2. [現有架構分析](#2-現有架構分析)
3. [Sidecar 配額閘道架構設計](#3-sidecar-配額閘道架構設計)
4. [API 規格](#4-api-規格)
5. [配額同步協議](#5-配額同步協議)
6. [配額超限處理](#6-配額超限處理)
7. [Gatekeeper 配額協調](#7-gatekeeper-配額協調)
8. [實作注意事項](#8-實作注意事項)
9. [Phase 分期路線圖](#9-phase-分期路線圖)

---

## 1. 設計動機

### 1.1 為什麼需要第二層配額

根據 [攻擊面分析](./channel-bypass-attack-surface-analysis.md)，Gatekeeper 配額檢查存在結構性缺陷：它只攔截 Telegram Webhook 流量。使用者可透過新增 Channel（A1/A2）、Hooks API（A5）、WebSocket RPC（A4）等路徑完全繞過。

**Sidecar 是唯一能覆蓋所有攻擊路徑的配額執行點**：無論使用者透過哪個入口觸發 Agent，所有 LLM 請求最終都必須經過 Sidecar 的 `/v1/*` proxy。

### 1.2 設計原則

1. **Sidecar 是最後防線**：即使所有其他防禦層被繞過，Sidecar 配額仍能阻止 LLM 濫用
2. **避免雙重計費**：Gatekeeper（入站）和 Sidecar（LLM 請求）的配額必須協調，不能重複扣減
3. **低延遲**：配額檢查不能顯著增加 LLM 請求延遲
4. **容錯**：Redis 不可用時的降級策略
5. **最小改動**：盡量利用現有 Sidecar 架構（`/admin/*` 端點），不改變核心 proxy 流程

---

## 2. 現有架構分析

### 2.1 Sidecar 現有架構

```mermaid
flowchart LR
    OC["OpenClaw\n主容器"] -->|"POST /v1/chat/completions\napiKey: proxy-managed"| SP["Inference Proxy\nSidecar\nPort 8080"]
    SP -->|"POST /v1/chat/completions\nAuthorization: Bearer REAL_KEY"| LLM["LLM Provider"]
    
    ORCH["Orchestrator"] -->|"POST /admin/rotate-key\nX-Admin-Token"| SP
```

**Sidecar 現有端點**：

| 端點 | 方法 | 用途 | 認證 |
|------|------|------|------|
| `/v1/*` | ALL | LLM Reverse Proxy | 無（localhost only） |
| `/admin/rotate-key` | POST | Credential 輪替 | `X-Admin-Token` |
| `/health` | GET | 健康檢查 | 無 |

**Proxy 機制**（參考實作 ~80 行）：

```typescript
app.all("/v1/*", async (c) => {
  const upstreamPath = new URL(c.req.url).pathname;
  const upstreamUrl = `${upstream}${upstreamPath}`;
  const headers = new Headers(c.req.raw.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.delete("host");
  const resp = await fetch(upstreamUrl, {
    method: c.req.method,
    headers,
    body: c.req.method !== "GET" ? c.req.raw.body : undefined,
    duplex: "half",
  });
  return new Response(resp.body, { status: resp.status, headers: resp.headers });
});
```

### 2.2 Gatekeeper 現有配額

- Redis Key：`quota:{userId}`
- Redis Fields：`dailyUsed`, `dailyLimit`, `trialExpiresAt`, `bonusAsks`, `resetAt`
- 計費單位：每個 Telegram Update（入站訊息）扣 1
- 已知問題：TOCTOU 競爭條件（[§2.1](./iClawAgent-security-vulnerability-analysis.md)）

### 2.3 設計約束

- Sidecar 是 Fly.io Multi-Container Machine 中的獨立容器，與主容器共享 localhost
- Sidecar 無法直接存取 Supabase（無 DB 連線）
- Sidecar 可透過 Fly 6PN 存取 Upstash Redis（需要 Redis URL 注入）
- Orchestrator 透過 6PN 存取 Sidecar `/admin/*` 端點

---

## 3. Sidecar 配額閘道架構設計

### 3.1 目標架構

```mermaid
flowchart TB
    subgraph machine ["Fly Multi-Container Machine"]
        subgraph mainContainer ["主容器：OpenClaw"]
            OC["OpenClaw Agent"]
        end
        subgraph sidecar ["Sidecar：Inference Proxy + 配額閘道"]
            PROXY["LLM Reverse Proxy\n/v1/*"]
            QUOTA["Quota Gate\n(in-memory + Redis)"]
            ADMIN["Admin API\n/admin/*"]
        end
        OC -->|"localhost:8080/v1/*"| PROXY
        PROXY -->|"check"| QUOTA
        QUOTA -->|"OK"| PROXY
    end

    PROXY -->|"HTTPS"| LLM["LLM Provider"]

    ORCH["Orchestrator"] -->|"6PN /admin/quota-sync"| ADMIN
    ADMIN -->|"update"| QUOTA

    REDIS["Upstash Redis"] <-->|"atomic ops"| QUOTA
```

### 3.2 配額檢查在 Proxy 流程中的位置

```mermaid
sequenceDiagram
    participant OC as OpenClaw
    participant PROXY as Sidecar Proxy
    participant QUOTA as Quota Gate
    participant REDIS as Redis
    participant LLM as LLM Provider

    OC->>PROXY: POST /v1/chat/completions
    PROXY->>QUOTA: checkQuota(userId)
    
    alt 配額充足
        QUOTA->>REDIS: EVALSHA quota_check_lua
        REDIS-->>QUOTA: {allowed: true, remaining: 5}
        QUOTA-->>PROXY: allowed
        PROXY->>LLM: Forward request (inject real API key)
        LLM-->>PROXY: Response (stream)
        PROXY-->>OC: Response (stream)
    else 配額不足
        QUOTA->>REDIS: EVALSHA quota_check_lua
        REDIS-->>QUOTA: {allowed: false, reason: "daily_limit"}
        QUOTA-->>PROXY: denied
        PROXY-->>OC: 429 Too Many Requests<br/>{"error": "quota_exceeded", ...}
    else Redis 不可用
        QUOTA-->>PROXY: allowed (降級：使用本地計數器)
        PROXY->>LLM: Forward request
        LLM-->>PROXY: Response
        PROXY-->>OC: Response
        Note over QUOTA: 記錄本地計數，<br/>待 Redis 恢復後同步
    end
```

### 3.3 配額資料模型

**Redis Key 設計**（與 Gatekeeper 共用）：

```
quota:{userId}
├── dailyUsed      (number) — 今日已使用量
├── dailyLimit     (number) — 每日配額上限
├── trialExpiresAt (number) — 存取到期 Unix timestamp
├── bonusAsks      (number) — 額外額度
├── resetAt        (number) — 下次重置 Unix timestamp
└── sidecarUsed    (number) — Sidecar 層已使用量（新增）
```

**新增欄位 `sidecarUsed`**：Sidecar 獨立追蹤的使用量計數器。此欄位與 `dailyUsed` 分開，用於區分「Gatekeeper 計費的入站訊息」和「Sidecar 計費的 LLM 請求」。

### 3.4 配額計費策略

| 計費點 | 計費時機 | 計費單位 | 扣減欄位 |
|--------|---------|---------|---------|
| Gatekeeper | Telegram Update 入站 | 每個 Update | `dailyUsed` |
| Sidecar | LLM API 請求發出前 | 每個 `/v1/chat/completions` 請求 | `sidecarUsed` |

**配額判斷邏輯**：`sidecarUsed < dailyLimit`（Sidecar 使用自己的計數器，但共用 `dailyLimit`）

**為什麼不共用 `dailyUsed`**：
- 避免 Gatekeeper 和 Sidecar 的 race condition
- 一條 Telegram 訊息可能觸發多次 LLM 請求（如 tool calling 多輪對話），如果共用計數器會導致計費不準確
- 分開計數器後，Orchestrator 可以靈活調整兩層的配額比例

---

## 4. API 規格

### 4.1 新增端點：`POST /admin/quota-sync`

Orchestrator 透過 6PN 呼叫此端點，同步配額設定到 Sidecar。

**Request**：

```http
POST /admin/quota-sync HTTP/1.1
Host: {machineId}.vm.{app}.internal:8080
X-Admin-Token: {admin_token}
Content-Type: application/json

{
  "userId": "user-001",
  "dailyLimit": 8,
  "trialExpiresAt": 1711065600,
  "bonusAsks": 0,
  "redisUrl": "rediss://default:xxx@us1-xxx.upstash.io:6379",
  "resetBehavior": "daily-utc-midnight"
}
```

| 欄位 | 型別 | 必填 | 說明 |
|------|------|:---:|------|
| `userId` | string | 是 | 使用者 ID，對應 Redis key `quota:{userId}` |
| `dailyLimit` | number | 是 | 每日 LLM 請求配額上限 |
| `trialExpiresAt` | number | 否 | 存取到期 Unix timestamp（0 表示無限期） |
| `bonusAsks` | number | 否 | 額外額度（預設 0） |
| `redisUrl` | string | 首次必填 | Upstash Redis 連線 URL |
| `resetBehavior` | string | 否 | 重置策略：`daily-utc-midnight`（預設）或 `rolling-24h` |

**Response（成功）**：

```json
{
  "status": "ok",
  "syncedAt": "2026-03-19T10:00:00Z",
  "currentUsage": {
    "sidecarUsed": 3,
    "dailyLimit": 8,
    "remaining": 5
  }
}
```

**Response（失敗）**：

```json
{
  "status": "error",
  "error": "redis_connection_failed",
  "fallback": "local_counter_active"
}
```

### 4.2 新增端點：`GET /admin/quota-status`

查詢當前配額使用狀態。

**Response**：

```json
{
  "userId": "user-001",
  "sidecarUsed": 3,
  "dailyLimit": 8,
  "remaining": 5,
  "trialExpiresAt": 1711065600,
  "trialExpired": false,
  "redisConnected": true,
  "fallbackActive": false,
  "lastSyncAt": "2026-03-19T10:00:00Z"
}
```

### 4.3 修改現有端點：`/v1/*` Proxy

在 proxy handler 中加入配額檢查 middleware：

```typescript
app.all("/v1/*", async (c) => {
  // 配額檢查（新增）
  const quotaResult = await quotaGate.check();
  if (!quotaResult.allowed) {
    return c.json({
      error: {
        message: quotaResult.reason === "trial_expired"
          ? "Access period expired."
          : "Daily LLM quota exceeded. Try again tomorrow.",
        type: "quota_exceeded",
        code: "quota_exceeded",
        reason: quotaResult.reason,
        remaining: 0,
        resetAt: quotaResult.resetAt,
      }
    }, 429);
  }

  // 原有 proxy 邏輯
  const upstreamPath = new URL(c.req.url).pathname;
  const upstreamUrl = `${upstream}${upstreamPath}`;
  const headers = new Headers(c.req.raw.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.delete("host");
  const resp = await fetch(upstreamUrl, { /* ... */ });
  return new Response(resp.body, { status: resp.status, headers: resp.headers });
});
```

### 4.4 `/v1/*` 配額檢查排除路徑

以下路徑不計入配額（非 LLM 推論請求）：

| 路徑 | 說明 |
|------|------|
| `/v1/models` | 模型列表查詢 |
| `/v1/models/*` | 模型詳情查詢 |
| `GET /v1/*` | 所有 GET 請求（只有 POST 是推論請求） |

---

## 5. 配額同步協議

### 5.1 同步時機

```mermaid
sequenceDiagram
    participant PORTAL as Portal API
    participant ORCH as Orchestrator
    participant SP as Sidecar
    participant REDIS as Redis

    Note over PORTAL,SP: 場景 1：佈建時初始化配額
    PORTAL->>ORCH: provision(userId, plan="free")
    ORCH->>SP: POST /admin/quota-sync<br/>{userId, dailyLimit:8, redisUrl}
    SP->>REDIS: 初始化 quota:{userId} hash
    SP-->>ORCH: {status: "ok"}

    Note over PORTAL,SP: 場景 2：等級變更
    PORTAL->>ORCH: updatePlan(userId, plan="plus")
    ORCH->>SP: POST /admin/quota-sync<br/>{userId, dailyLimit:999}
    SP->>REDIS: HSET quota:{userId} dailyLimit 999
    SP-->>ORCH: {status: "ok"}

    Note over PORTAL,SP: 場景 3：每日重置
    Note over REDIS: Redis TTL 或 Orchestrator Cron
    ORCH->>SP: POST /admin/quota-sync<br/>{userId, dailyLimit:8}
    SP->>REDIS: HSET quota:{userId} sidecarUsed 0
    SP-->>ORCH: {status: "ok"}
```

### 5.2 配額重置機制

**方案 A：Redis TTL 自動重置**

```lua
-- 每日 UTC 午夜重置 sidecarUsed
-- KEYS[1] = quota:{userId}
local resetAt = tonumber(redis.call('HGET', KEYS[1], 'resetAt') or '0')
local now = tonumber(ARGV[1])
if now >= resetAt then
  redis.call('HSET', KEYS[1], 'sidecarUsed', '0')
  -- 設定下次重置時間為明天 UTC 午夜
  local nextReset = math.floor(now / 86400) * 86400 + 86400
  redis.call('HSET', KEYS[1], 'resetAt', tostring(nextReset))
end
```

**方案 B：Orchestrator Cron Job**

由 Orchestrator 每日 UTC 午夜執行批次重置：

```typescript
async function resetDailyQuotas() {
  const instances = await db.query("SELECT * FROM instances WHERE status = 'active'");
  for (const instance of instances) {
    await redis.hset(`quota:${instance.userId}`, { sidecarUsed: 0 });
    // 可選：同時通知 Sidecar 更新本地計數器
  }
}
```

**建議**：Phase 1 使用方案 A（Redis Lua 自帶重置邏輯），避免依賴外部 Cron。

### 5.3 Redis Lua 原子配額檢查腳本

```lua
-- KEYS[1] = quota:{userId}
-- ARGV[1] = 當前 Unix timestamp（秒）
-- Returns: {status, remaining, resetAt}
--   status: 1 = allowed, 0 = denied

local quotaKey = KEYS[1]
local now = tonumber(ARGV[1])

-- 1. 檢查存取到期
local trialExpiry = tonumber(redis.call('HGET', quotaKey, 'trialExpiresAt') or '0')
if trialExpiry > 0 and now > trialExpiry then
  return {0, 0, 0, 'trial_expired'}
end

-- 2. 檢查並執行每日重置
local resetAt = tonumber(redis.call('HGET', quotaKey, 'resetAt') or '0')
if resetAt > 0 and now >= resetAt then
  redis.call('HSET', quotaKey, 'sidecarUsed', '0')
  local nextReset = math.floor(now / 86400) * 86400 + 86400
  redis.call('HSET', quotaKey, 'resetAt', tostring(nextReset))
  resetAt = nextReset
end

-- 3. 原子性檢查+扣減
local used = tonumber(redis.call('HGET', quotaKey, 'sidecarUsed') or '0')
local limit = tonumber(redis.call('HGET', quotaKey, 'dailyLimit') or '0')
local bonus = tonumber(redis.call('HGET', quotaKey, 'bonusAsks') or '0')
local effective = limit + bonus

if used < effective then
  redis.call('HINCRBY', quotaKey, 'sidecarUsed', 1)
  return {1, effective - used - 1, resetAt, 'ok'}
end

return {0, 0, resetAt, 'daily_limit'}
```

### 5.4 即時 Write-Through 配額同步（Phase 1）

> **新增於 2026-03-20**：根據 [Phase 1 需求與設計確認](../review/phase1-req-and-design-confirm.md) Item 9 決策，配額同步分兩階段：Phase 1 即時 write-through，Phase 2 cron 對帳。

Phase 1 必須實作即時同步，確保等級變更後配額立即生效（等級由管理員指定）。若不做此同步，等級調整後 Redis `dailyLimit` 不會更新，配額仍為 `free` 等級的 8 次。

**即時同步鏈路（等級變更觸發）：**

```mermaid
sequenceDiagram
    participant PORTAL as Portal API
    participant DB as Supabase
    participant REDIS as Redis
    participant ORCH as Orchestrator
    participant SP as Sidecar

    Note over PORTAL: 等級變更

    par 寫入 Supabase
        PORTAL->>DB: UPDATE users SET plan='plus'<br/>UPDATE quotas SET daily_limit=999
    and 寫入 Redis
        PORTAL->>REDIS: HSET quota:{userId}<br/>dailyLimit 999
    end

    PORTAL->>ORCH: PATCH /instances/{id}/quota<br/>{plan: "plus", dailyLimit: 999}

    alt Machine 正在運行
        ORCH->>SP: POST /admin/quota-sync (6PN)<br/>{userId, dailyLimit: 999}
        SP-->>ORCH: {status: "ok"}
    else Machine 已停止
        Note over ORCH: 記錄 pending sync<br/>Machine 下次啟動時<br/>Orchestrator 自動同步
    end
```

**管理員手動覆寫同步：**

```typescript
async function adminOverrideQuota(userId: string, overrides: QuotaOverrides) {
  await db.from("quotas").update(overrides).eq("user_id", userId);
  await redis.hset(`quota:${userId}`, mapToRedisFields(overrides));
  await orchestrator.syncQuota(userId, overrides);
}
```

**Redis 重啟後重建（Phase 1 最小方案）：**

Machine 啟動時，Orchestrator 的 `POST /admin/quota-sync` 呼叫會將最新配額從 Supabase 寫入 Redis。因此只要 Machine 有啟動行為（auto start），配額資料即自動重建。對於長時間未啟動的 Machine，配額資料不在 Redis 中，Gatekeeper 的 Lua Script 會讀到 `dailyLimit=0`，安全地拒絕請求。

**Phase 2 延伸：cron 對帳 Job**

Phase 2 將新增定時對帳機制（每小時），比對 Redis `quota:{userId}` 與 Supabase `quotas` 表的差異，處理漏網的不一致場景。

---

## 6. 配額超限處理

### 6.1 OpenClaw Agent 收到 429 後的行為

當 Sidecar 返回 429（配額超限）時，OpenClaw 的 LLM provider 會收到非 2xx 回應。Agent 框架的行為取決於 provider 的錯誤處理：

| Provider SDK | 429 處理 | 對 Agent 的影響 |
|-------------|---------|-------------|
| Anthropic SDK | 自動 retry with backoff | 可能導致無限 retry（需要攔截） |
| OpenAI SDK | 自動 retry with backoff | 同上 |

**建議**：Sidecar 的 429 回應應使用自訂 error code（`quota_exceeded`），區別於上游 provider 的 rate limit。OpenClaw 的 provider SDK 應設定為不對 `quota_exceeded` 進行 retry。

### 6.2 使用者端訊息處理

**策略**：Sidecar 配額超限時，OpenClaw Agent 應在 Telegram 回覆配額已滿提示：

```mermaid
sequenceDiagram
    participant User as 使用者
    participant TG as Telegram
    participant GK as Gatekeeper
    participant OC as OpenClaw
    participant SP as Sidecar

    User->>TG: "幫我分析這份報告"
    TG->>GK: Webhook
    GK->>OC: 轉發（Gatekeeper 配額 OK）
    OC->>SP: POST /v1/chat/completions
    SP-->>OC: 429 quota_exceeded

    Note over OC: Agent 偵測到 quota_exceeded
    OC->>TG: "您的每日 AI 使用次數已達上限。\n[查看用量]"
```

**實作方式**：在 OpenClaw 的 Agent system prompt 或 error handler 中加入 quota_exceeded 處理邏輯。可透過 `config.patch` 在佈建時注入 error handling 設定。

### 6.3 非 Telegram Channel 的配額超限（攻擊情境）

如果使用者已成功新增了其他 Channel（如 Discord）並透過該 Channel 觸發 Agent：

1. Sidecar 依然會返回 429
2. OpenClaw Agent 會嘗試在 Discord 回覆錯誤訊息
3. 使用者知道配額已耗盡，攻擊失敗

---

## 7. Gatekeeper 配額協調

### 7.1 避免雙重計費

**問題**：正常流程中，一條 Telegram 訊息會先在 Gatekeeper 扣 1 次配額（入站），然後在 Sidecar 也扣 1 次（LLM 請求）。如果 `dailyLimit=8`，使用者只能發 4 條訊息（每條被扣 2 次）。

**方案 A：分離計數器（推薦）**

Gatekeeper 和 Sidecar 使用不同的計數器，各自有獨立的配額：

| 計費點 | 計數器 | 配額 | 說明 |
|--------|--------|------|------|
| Gatekeeper | `dailyUsed` | `dailyLimit` | 限制入站訊息數量 |
| Sidecar | `sidecarUsed` | `sidecarDailyLimit`（新增） | 限制 LLM 請求數量 |

`free` 等級示例：`dailyLimit=8`（入站）、`sidecarDailyLimit=16`（LLM 請求，因為一條訊息可能觸發多次 tool calling）。

**方案 B：單一計數器（僅 Sidecar 計費）**

移除 Gatekeeper 的配額扣減，僅在 Sidecar 層計費。Gatekeeper 只做存取到期檢查和 rate limiting。

**建議**：Phase 1 使用方案 A（分離計數器），保持 Gatekeeper 的入站限流能力。

### 7.2 Orchestrator 配額初始化流程

```mermaid
sequenceDiagram
    participant PORTAL as Portal API
    participant ORCH as Orchestrator
    participant REDIS as Redis
    participant SP as Sidecar

    Note over PORTAL,SP: 佈建時配額初始化
    PORTAL->>ORCH: provision(userId, plan)

    par Redis 初始化
        ORCH->>REDIS: HMSET quota:{userId}<br/>dailyUsed=0 dailyLimit=8<br/>sidecarUsed=0 sidecarDailyLimit=16<br/>trialExpiresAt=...
    and Sidecar 配額同步
        ORCH->>SP: POST /admin/quota-sync<br/>{userId, dailyLimit:16, redisUrl}
    end

    SP-->>ORCH: {status: "ok"}
```

---

## 8. 實作注意事項

### 8.1 本地計數器降級策略

當 Redis 不可用時，Sidecar 切換到本地記憶體計數器：

```typescript
class QuotaGate {
  private localUsed = 0;
  private localLimit = 0;
  private redisConnected = false;
  private pendingSync: number[] = [];

  async check(): Promise<QuotaResult> {
    if (this.redisConnected) {
      return this.checkRedis();
    }
    // 降級：使用本地計數器
    if (this.localUsed < this.localLimit) {
      this.localUsed++;
      this.pendingSync.push(Date.now());
      return { allowed: true, remaining: this.localLimit - this.localUsed };
    }
    return { allowed: false, reason: "daily_limit" };
  }

  async syncPendingToRedis() {
    if (this.pendingSync.length > 0 && this.redisConnected) {
      await redis.hincrby(quotaKey, "sidecarUsed", this.pendingSync.length);
      this.pendingSync = [];
    }
  }
}
```

### 8.2 Streaming 請求的配額計費

LLM Streaming 請求（SSE）在請求開始前扣配額，而非完成後。因為：

1. Streaming 回應可能持續數十秒，期間配額已被消耗
2. 如果 streaming 中途失敗，配額不退還（與 LLM provider 的計費一致）

### 8.3 Tool Calling 多輪請求

一次使用者互動可能觸發多次 LLM 請求（Agent 的 tool calling loop）。每次 `/v1/chat/completions` 請求都獨立計費。`sidecarDailyLimit` 應設定為 `dailyLimit` 的 2-3 倍，以容納 tool calling 的額外請求。

### 8.4 Sidecar 環境變數

| 變數 | 說明 | 來源 |
|------|------|------|
| `ADMIN_TOKEN` | `/admin/*` 端點認證 | Orchestrator 注入 |
| `LLM_API_KEY` | LLM Provider API Key | Orchestrator 注入 |
| `LLM_UPSTREAM_URL` | LLM Provider Base URL | Orchestrator 注入 |
| `QUOTA_REDIS_URL` | Upstash Redis 連線 URL（新增） | Orchestrator 注入 |
| `QUOTA_USER_ID` | 使用者 ID（新增） | Orchestrator 注入 |
| `QUOTA_DAILY_LIMIT` | 初始配額上限（新增） | Orchestrator 注入 |

---

## 9. Phase 分期路線圖

### Phase 1-A：基礎配額閘道

| 項目 | 說明 | 估時 |
|------|------|:----:|
| Sidecar 加入 QuotaGate 模組 | 本地計數器 + Redis 連線 | 2d |
| `/admin/quota-sync` 端點 | Orchestrator 配額同步 | 1d |
| `/admin/quota-status` 端點 | 配額狀態查詢 | 0.5d |
| Redis Lua 原子配額腳本 | 含自動重置邏輯 | 1d |
| `/v1/*` proxy 加入配額 middleware | 含排除路徑 | 1d |
| Orchestrator 佈建流程修改 | quota-sync 呼叫 + Redis URL 注入 | 1d |
| 429 回應格式 | quota_exceeded error code | 0.5d |

### Phase 1-B：配額協調與提示

| 項目 | 說明 | 估時 |
|------|------|:----:|
| 分離計數器設計 | Gatekeeper `dailyUsed` vs Sidecar `sidecarUsed` | 1d |
| 等級變更配額同步 | Portal → Orchestrator → Sidecar | 1d |
| Telegram 配額提示 | Agent error handler 處理 quota_exceeded | 1d |
| 本地計數器降級策略 | Redis 不可用時的降級 + 恢復後同步 | 1d |

### Phase 2：進階功能

| 項目 | 說明 |
|------|------|
| 配額對帳 Job | 每小時比對 Redis 與 Supabase 配額資料 |
| 用量分析 | 記錄每個 LLM 請求的 model、token 數、延遲 |
| Token 級配額 | 以 token 數而非請求數計費（更精確） |
| 多 Provider 差異化計費 | 不同 LLM Provider 的配額權重不同 |
