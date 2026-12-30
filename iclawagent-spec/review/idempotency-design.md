# iClawAgent 冪等與去重設計

> 文件日期：2026-02-28
> 狀態：Phase 1 前必須完成
> 關聯：[審查報告](../review/iClawAgent-review-report.md) §5.3、Telegram 方案 (not included in this public snapshot)、[可行性分析](../system-design/archive/iClawAgent-system-design-feasibility.md)

---

## 1. 問題陳述

iClawAgent 涉及多個分散式系統間的協調操作（Telegram → Gatekeeper → OpenClaw → Google APIs），任何環節的網路故障、超時或重試都可能導致重複操作。需要在各關鍵路徑設計冪等性保證。

---

## 2. 冪等性需求矩陣

| 操作路徑 | 重複後果 | 嚴重度 | 冪等設計 |
|---------|---------|:------:|:--------:|
| Telegram Update 重複投遞 | Agent 重複回覆 | 高 | 必須 |
| OpenClaw Agent 重複執行工具 | 重複發送郵件/建立事件 | 嚴重 | 必須 |
| Provisioning 重複建立 Machine | 多餘的 Machine 產生費用 | 高 | 必須 |
| config.patch 重複呼叫 | 重複 restart（服務中斷） | 中 | 建議 |
| 配額扣減重複 | 多扣用戶配額 | 中 | 必須 |

---

## 3. Telegram Update 去重

### 3.1 機制

Telegram 每個 Update 帶有全局遞增的 `update_id`。Gatekeeper 利用此欄位去重：

```
┌─────────────┐     ┌──────────────────────┐     ┌──────────────┐
│  Telegram    │────▶│   Gatekeeper          │────▶│  OpenClaw    │
│  API Server  │     │                      │     │  Instance    │
│              │     │  1. 讀 update_id      │     │              │
│  (可能重複    │     │  2. Redis SETNX 去重  │     │              │
│   投遞)      │     │  3. 通過 → 轉發       │     │              │
│              │     │  4. 重複 → 丟棄+200   │     │              │
└─────────────┘     └──────────────────────┘     └──────────────┘
```

### 3.2 Redis 去重實現

```lua
-- Redis Lua Script: Telegram Update dedup
-- KEYS[1] = "tg:dedup:{botId}"
-- ARGV[1] = update_id
-- ARGV[2] = TTL seconds (86400 = 24h)
-- Returns: 1 = new (process), 0 = duplicate (skip)

local key = KEYS[1] .. ":" .. ARGV[1]
local result = redis.call('SET', key, '1', 'NX', 'EX', tonumber(ARGV[2]))
if result then
  return 1
else
  return 0
end
```

### 3.3 設計考量

| 問題 | 策略 |
|------|------|
| TTL 設定 | 24 小時（Telegram 最長重試窗口） |
| Redis 不可達時 | 放行請求（寧可重複處理，不可丟失訊息），記錄 warning |
| 記憶體消耗 | 每條 Update 約 50 bytes，10 萬條/天約 5 MB，Redis 可接受 |

---

## 4. Agent 操作冪等

### 4.1 問題

Agent 的工具呼叫（如 `gmail.send`）可能因 OpenClaw 進程崩潰或網路超時而被重新執行。LLM 重新推論後可能產生相同的工具呼叫。

### 4.2 操作冪等鍵設計

對每個 Red/Yellow 等級的工具呼叫，生成冪等鍵：

```typescript
interface IdempotencyKey {
  sessionKey: string;       // OpenClaw session key
  toolName: string;         // e.g., "gmail.send"
  paramsHash: string;       // SHA-256 of sorted params JSON
}

function generateIdempotencyKey(
  sessionKey: string,
  toolName: string,
  params: Record<string, unknown>
): string {
  const paramsStr = JSON.stringify(params, Object.keys(params).sort());
  const hash = sha256(paramsStr);
  return `idemp:${sessionKey}:${toolName}:${hash}`;
}
```

### 4.3 冪等檢查流程

```mermaid
flowchart TB
    ToolCall["Agent 工具呼叫"] --> GenKey["生成冪等鍵"]
    GenKey --> CheckKey{"Redis 查詢\n冪等鍵是否存在?"}
    CheckKey -->|"不存在"| SetPending["SET key=pending\nEX=600\nNX"]
    CheckKey -->|"存在 pending"| Wait["等待原始請求完成\n(polling, max 30s)"]
    CheckKey -->|"存在 completed"| ReturnCached["返回快取結果"]

    SetPending --> Execute["執行 API 呼叫"]
    Execute -->|"成功"| SetComplete["SET key=completed\n儲存結果\nEX=86400"]
    Execute -->|"失敗"| Delete["DEL key\n允許重試"]

    Wait -->|"完成"| ReturnCached
    Wait -->|"超時"| Delete2["DEL key\n重新執行"]

    SetComplete --> Return["返回結果"]
    ReturnCached --> Return
```

### 4.4 各操作冪等策略

| 操作 | 冪等鍵組成 | Google API 原生冪等支援 | 額外措施 |
|------|-----------|:---:|---------|
| `gmail.send` | session + to + subject + body_hash | 否 | Redis 冪等鍵 + 確認閘道 |
| `gmail.draft` | session + to + subject + body_hash | 否 | Redis 冪等鍵 |
| `calendar.create` | session + summary + start + end | 否 | Redis 冪等鍵 |
| `calendar.update` | session + eventId + field_hash | 原生（ETag） | ETag 樂觀鎖 |
| `calendar.delete` | session + eventId | 原生（刪除已刪除 → 404） | 404 視為成功 |
| `sheets.update` | session + spreadsheetId + range + values_hash | 覆寫冪等 | 覆寫操作天然冪等 |
| `sheets.append` | session + spreadsheetId + range + values_hash | 否 | Redis 冪等鍵 |

---

## 5. Provisioning 冪等

### 5.1 問題

Orchestrator 呼叫 Fly Machines API 建立 Machine 時，如果 API 回應超時（但 Machine 實際已建立），重試會導致重複 Machine。

### 5.2 解決方案

使用 Supabase 中的用戶記錄作為冪等屏障：

```mermaid
sequenceDiagram
    participant API as Portal API
    participant Orch as Orchestrator
    participant DB as Supabase
    participant Fly as Fly Machines API

    API->>Orch: createInstance(userId)
    Orch->>DB: SELECT machine_id FROM users WHERE id = userId FOR UPDATE
    
    alt machine_id 已存在
        Orch->>Fly: GET /machines/{machineId}
        alt Machine 存在且正常
            Orch-->>API: 200 OK (已存在)
        else Machine 不存在（被清理）
            Orch->>DB: UPDATE users SET machine_id = NULL
            Note right of Orch: 重新走建立流程
        end
    else machine_id 為 NULL
        Orch->>Fly: POST /machines (create)
        Fly-->>Orch: 201 {id: "new_machine_id"}
        Orch->>DB: UPDATE users SET machine_id = "new_machine_id"
        Orch-->>API: 201 Created
    end
```

**關鍵設計**：

- `SELECT ... FOR UPDATE`：資料庫行鎖防止並發建立
- 先寫 DB 再建 Machine 的風險：Machine 建立後 DB 寫入失敗 → 孤兒 Machine
- 解法：定期 Reconciliation Job 清理孤兒 Machine（每小時執行）

### 5.3 孤兒 Machine 清理

```
Reconciliation Job（每小時）：
1. 列出 Fly App 中所有 Machine
2. 列出 Supabase 中所有 machine_id
3. 差集 = 孤兒 Machine
4. 對孤兒 Machine 執行 destroy（建立超過 1 小時者）
5. 記錄清理日誌
```

---

## 6. 其他外部 Webhook 冪等

（本節未收錄於此公開版本。）

---

## 7. 配額扣減原子性

### 7.1 問題回顧

[審查報告](../review/iClawAgent-review-report.md) §3.2 指出配額檢查與扣減的 Race Condition。

### 7.2 Redis Lua Script（完整版）

```lua
-- Redis Lua Script: Atomic quota check + increment + dedup
-- KEYS[1] = "quota:{userId}"
-- KEYS[2] = "tg:dedup:{botId}:{updateId}"
-- ARGV[1] = update_id (for dedup)
-- ARGV[2] = dedup TTL (86400)
-- Returns: {status, remaining}
--   status: 1 = allowed (new), 2 = duplicate (skip), 0 = denied (quota exceeded)

-- Step 1: Dedup check
local dedupKey = KEYS[2]
local dedupResult = redis.call('SET', dedupKey, '1', 'NX', 'EX', tonumber(ARGV[2]))
if not dedupResult then
  return {2, -1}  -- duplicate
end

-- Step 2: Atomic quota check + increment
local quotaKey = KEYS[1]
local used = tonumber(redis.call('HGET', quotaKey, 'dailyUsed') or '0')
local limit = tonumber(redis.call('HGET', quotaKey, 'dailyLimit') or '0')
local bonus = tonumber(redis.call('HGET', quotaKey, 'bonusAsks') or '0')
local effective = limit + bonus

if used < effective then
  redis.call('HINCRBY', quotaKey, 'dailyUsed', 1)
  return {1, effective - used - 1}  -- allowed, remaining
else
  -- Quota exceeded: rollback dedup (allow retry after quota reset)
  redis.call('DEL', dedupKey)
  return {0, 0}  -- denied
end
```

---

## 8. config.patch 冪等

### 8.1 問題

`config.patch` 帶有 `baseHash` 參數，OpenClaw 驗證 `baseHash` 與當前配置 hash 匹配後才套用。這提供了天然的冪等保護：

- 第一次呼叫：`baseHash` 匹配 → 套用 → hash 變更
- 重複呼叫：`baseHash` 不匹配（已變更）→ 拒絕

### 8.2 額外保護

Orchestrator 端記錄最後一次成功套用的 `configVersion`，避免無謂的 RPC 呼叫：

```typescript
async function patchConfig(machineId: string, newConfig: string): Promise<void> {
  const currentVersion = await db.getConfigVersion(machineId);
  const newVersion = sha256(newConfig);
  
  if (currentVersion === newVersion) {
    return; // 配置未變更
  }
  
  await openclawRpc.configPatch(machineId, {
    raw: newConfig,
    baseHash: currentVersion,
  });
  
  await db.setConfigVersion(machineId, newVersion);
}
```

---

## 9. 降級策略

當冪等依賴（Redis）不可用時的降級行為：

| 場景 | 降級策略 |
|------|---------|
| Redis 不可達（Telegram 去重） | 放行請求，可能重複回覆（用戶可接受） |
| Redis 不可達（配額扣減） | 放行有限數量（5 次/用戶），記錄待補扣 |
| Redis 不可達（Agent 操作冪等） | Red 操作拒絕執行並通知用戶；Green/Yellow 放行 |
