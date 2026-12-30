# iClawAgent 金鑰與機密管理設計

> Review timestamp: 2026-06-23
> Review result: Major drift confirmed (re-reviewed 2026-06-23). Conceptual goals still valid, but implementation has diverged: per-member secrets are encrypted in Supabase (member_configs.google_oauth_token_enc, member_llm_credentials.api_key_enc, member_bots.bot_token_enc), not in an OpenClaw volume/config.yaml; the DEK is DERIVED via HMAC-SHA256(ENCRYPTION_MASTER_KEY, memberId) — there is no encrypted_dek/mk_version/CLAW_DEK; ciphertext is base64(iv||ct||tag) (no keyVersion JSON shape); no secret_audit_logs table exists; platform env names are OPENCLAW_GATEWAY_TOKEN/PLATFORM_BOT_TOKEN; runtime credential ops go through sidecar /admin/* (Orchestrator-only). Treat Zeabur (not Fly/AWS KMS) as the platform direction.
> Primary code references: packages/portal-api/src/services/crypto.ts; packages/orchestrator/src/services/crypto.ts; packages/portal-api/src/services/llm-credentials.ts; packages/portal-api/src/services/config-sync.ts; packages/iclaw-openclaw-proxy/src/routes/admin.ts; iclawagent-app/supabase/migrations/00014_member_llm_credentials.sql; iclawagent-app/supabase/migrations/00001_initial_schema.sql; iclawagent-app/.env.example


> 文件日期：2026-02-28
> 狀態：Needs full refresh against current source
> 關聯：[審查報告](../review/iClawAgent-review-report.md) §3.5、[可行性分析](./archive/iClawAgent-system-design-feasibility.md)

---

## 1. 問題陳述

iClawAgent 需要管理多種機密資料，分散於不同層級：

| 機密類型 | 數量 | 所在位置 | 風險 |
|---------|:----:|---------|------|
| 用戶 Google OAuth Token | N（每用戶） | Supabase `member_configs.google_oauth_token_enc`（以衍生 DEK 加密） | 用戶資料外洩 |
| 用戶 LLM API Key（BYOK） | N（每用戶，每 provider 一筆） | Supabase `member_llm_credentials.api_key_enc`（以衍生 DEK 加密） | 用戶費用損失 |
| OpenClaw Gateway Token | N（每實例） | OpenClaw 容器環境變數 | 未授權控制 Agent |
| Telegram Bot Token（平台共用） | 1-3 個 | Gatekeeper 環境變數 `PLATFORM_BOT_TOKEN`（平台 Secrets） | 冒充 Bot 回覆 |
| BYOB Bot Token（使用者自建） | N（每用戶） | Supabase `member_bots.bot_token_enc`（以衍生 DEK 加密） | 用戶 Bot 被冒充 |
| Telegram Webhook Secret | M（Bot Pool） | Gatekeeper + OpenClaw 環境變數 | Webhook 偽造 |
| Supabase Service Key | 1 | Portal API 環境變數 | 資料庫完全存取 |
| ~~Clerk Secret Key~~ | ~~1~~ | ~~Portal API 環境變數~~ | 已移除（改用 Supabase Auth） |
| Fly API Token | 1 | Orchestrator 環境變數 | Machine 管理（`fly_*` 為歷史殘留，現以 Zeabur 為平台方向） |
| Upstash Redis Password | 1 | Gatekeeper/API 環境變數 | 配額竄改 |

> 程式碼參考：加密欄位 schema 見 `iclawagent-app/supabase/migrations/00001_initial_schema.sql`（`member_configs.google_oauth_token_enc`、`member_bots.bot_token_enc`）與 `iclawagent-app/supabase/migrations/00014_member_llm_credentials.sql`（`member_llm_credentials.api_key_enc`）；平台 Secret 名稱見 `iclawagent-app/.env.example`。

---

## 2. 加密架構

### 2.1 衍生式 DEK 設計（Derived-DEK）

目前實作採用「單一 Master Key + 每用戶衍生 DEK」的兩層結構。**DEK 不會被儲存**，而是在需要時於 process 內即時衍生：

```
┌────────────────────────────────────┐
│   ENCRYPTION_MASTER_KEY (MK)       │ ← 平台唯一持久化機密
│   (以 hex 環境變數提供)             │   (唯一被儲存的金鑰)
└──────────────┬─────────────────────┘
               │ HMAC-SHA256(MK, memberId)
┌──────────────▼─────────────────────┐
│     Data Encryption Key (DEK)      │ ← 每用戶一把，runtime 即時衍生
│   (永不持久化；無 encrypted_dek)    │
└──────────────┬─────────────────────┘
               │ AES-256-GCM 加密
┌──────────────▼─────────────────────┐
│        User Secrets                │ ← OAuth Token, BYOK API Key, BYOB Token
│  (加密後儲存於 Supabase 對應 *_enc) │
└────────────────────────────────────┘
```

> 程式碼參考：DEK 衍生與 AES-256-GCM 加解密見 `packages/portal-api/src/services/crypto.ts`（`deriveDek()` = `HMAC-SHA256(ENCRYPTION_MASTER_KEY, memberId)`），Orchestrator 端鏡像實作見 `packages/orchestrator/src/services/crypto.ts`（用於解密 BYOB bot token，佐證 DEK 為衍生而非儲存）。

### 2.2 Master Key 管理

| 選項 | 費用 | 適用階段 | 說明 |
|------|:----:|:-------:|------|
| **平台環境變數（Zeabur）** | 免費 | 現行 | 以 `ENCRYPTION_MASTER_KEY`（64-char hex）注入需要明文的服務（portal-api / orchestrator） |
| **AWS KMS** | ~$1/key/月 + API 費 | 未來 | 業界標準 HSM 支援（尚未採用） |
| **HashiCorp Vault** | 自建成本 | 未來 | 完整的機密管理解決方案（尚未採用） |

**現況**：

- 現行平台方向為 Zeabur；唯一持久化的平台機密為 `ENCRYPTION_MASTER_KEY`，以環境變數注入。
- `.env.example` 中殘留的 `FLY_*` 名稱為歷史殘留，並非現行 KMS 策略。
- AWS KMS / Vault 為未來可能演進方向，尚未實作。

### 2.3 加密實現

實際實作不使用 `EncryptedPayload` JSON 結構，也沒有 `keyVersion` 欄位。密文是**單一 base64 字串**，內容為 `iv(12) || ciphertext || authTag(16)`；DEK 由 `memberId` 即時衍生。

```typescript
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

// DEK 由 master key + memberId 衍生，永不儲存
function deriveDek(memberId: string): Buffer {
  const master = Buffer.from(process.env.ENCRYPTION_MASTER_KEY!, 'hex');
  return createHmac('sha256', master).update(memberId).digest();
}

// 回傳 base64(iv || ciphertext || authTag) 單一字串
function encrypt(plaintext: string, memberId: string): string {
  const dek = deriveDek(memberId);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, dek, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, encrypted, tag]).toString('base64');
}

function decrypt(cipherB64: string, memberId: string): string {
  const dek = deriveDek(memberId);
  const buf = Buffer.from(cipherB64, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(buf.length - TAG_LEN);
  const ciphertext = buf.subarray(IV_LEN, buf.length - TAG_LEN);
  const decipher = createDecipheriv(ALGO, dek, iv);
  decipher.setAuthTag(tag);
  return decipher.update(ciphertext).toString('utf8') + decipher.final('utf8');
}
```

> 程式碼參考：`packages/portal-api/src/services/crypto.ts`（權威實作）；BYOK 透過 `encrypt/decrypt(plain, memberId)` 寫入/讀取 `member_llm_credentials.api_key_enc`，見 `packages/portal-api/src/services/llm-credentials.ts`。

---

## 3. 各機密的管理策略

### 3.1 用戶 OAuth Token（Per-User）

| 面向 | 策略 |
|------|------|
| 加密 | 以衍生 DEK（`HMAC-SHA256(ENCRYPTION_MASTER_KEY, memberId)`）加密後儲存於 Supabase `member_configs.google_oauth_token_enc` |
| DEK 管理 | 無 `encrypted_dek` 欄位、無 `mk_version`；DEK 由需要明文的服務（portal-api / orchestrator）即時衍生，永不持久化 |
| 暴露面 | `member_configs_safe` view 僅對外暴露衍生的 `google_status`（connected / disconnected），不暴露密文 |
| Token 更新 | OAuth refresh 後重新以衍生 DEK 加密並覆寫 `google_oauth_token_enc` |
| Token 撤銷 | 用戶在 Portal 斷開 Google 時，portal-api 透過 config-sync → Orchestrator → sidecar `/admin/config-patch` 清除 instance 端 token |

> 沒有 `CLAW_DEK` 環境變數，Machine 啟動時也不注入任何 DEK。真正的 LLM 憑證僅透過 sidecar admin API 進入 instance（見 3.4），而非 DEK 環境變數。

### 3.2 用戶 LLM API Key（BYOK）

| 面向 | 策略 |
|------|------|
| 儲存 | 每個 (member_id, provider) 一筆，以衍生 DEK 加密儲存於 Supabase `member_llm_credentials.api_key_enc` |
| 加密 | `encrypt(plain, memberId)` / `decrypt(enc, memberId)`，AES-256-GCM；見 `packages/portal-api/src/services/llm-credentials.ts` |
| 進入 instance | sidecar 僅在 runtime 取得明文，透過 Orchestrator `/admin/rotate-key` 或 `/admin/llm-keyring` 下發（非塞進 OpenClaw 主容器環境變數） |
| 更新 | 用戶在 Portal 修改後，portal-api 經 config-sync 驅動 Orchestrator → sidecar 同步（見 3.4） |
| 驗證 | 寫入前可呼叫 LLM API 做輕量驗證（list models），確認 Key 有效 |

> 程式碼參考：BYOK upsert/get/delete 見 `packages/portal-api/src/services/llm-credentials.ts`；schema（含移除 legacy `member_configs.llm_api_key_enc` 單把欄位）見 `iclawagent-app/supabase/migrations/00014_member_llm_credentials.sql`。

### 3.3 平台級機密

| 機密 | 管理方式 | 輪替策略 |
|------|---------|---------|
| Supabase Service Key | 平台環境變數（Zeabur） | 每 90 天輪替 |
| ~~Clerk Secret Key~~ | ~~Fly Secrets~~ | 已移除（改用 Supabase Auth） |
| Fly API Token | 平台環境變數 | 每 90 天輪替（`fly_*` 為歷史殘留） |
| Upstash Redis Password | 平台環境變數 | 每 90 天輪替 |
| Telegram Bot Token（平台共用，`PLATFORM_BOT_TOKEN`） | 平台環境變數（Gatekeeper） | 不輪替（BotFather 重生成會中斷服務） |

### 3.4 Runtime 憑證管理面（sidecar Admin API）

instance 端的憑證／金鑰操作不直接寫入 OpenClaw 主容器，而是統一經由 sidecar admin API，且**僅由 Orchestrator 呼叫**（portal-api 透過 config-sync 驅動）：

```
portal-api/config-sync.ts → orchestrator-client → Orchestrator
    → sidecar /admin/rotate-key          # 輪替 LLM API key / OAuth token
    → sidecar /admin/llm-keyring         # 下發多 provider keyring
    → sidecar /admin/config-patch        # 非機密 OpenClaw config 變更
    → sidecar /admin/codex-oauth-tokens  # Codex OAuth token 同步
    → sidecar /admin/set-auth-mode       # 切換 auth mode
```

真正的 LLM 憑證始終留在 sidecar 內，不進入 OpenClaw 主容器。

> 程式碼參考：admin 端點見 `packages/iclaw-openclaw-proxy/src/routes/admin.ts`；portal-api 驅動同步（`syncApiKeyRotation` / `syncProviderChange` / `syncCodexOAuthTokens`）見 `packages/portal-api/src/services/config-sync.ts`。

---

## 4. 金鑰輪替

### 4.1 Master Key 輪替

> 注意：因為 DEK 是由 `HMAC-SHA256(ENCRYPTION_MASTER_KEY, memberId)` **衍生**而非加密儲存，沒有 `encrypted_dek` / `mk_version` 欄位可供重新封裝。輪替 `ENCRYPTION_MASTER_KEY` 等於改變所有用戶的衍生 DEK，必須以**舊金鑰解密 → 新金鑰重新加密所有 `*_enc` 密文**的方式整批重寫，而非僅更新一層 DEK。

```mermaid
sequenceDiagram
    participant Admin
    participant Job as Rotation Job (portal-api/orchestrator)
    participant DB as Supabase

    Admin->>Job: 提供新 ENCRYPTION_MASTER_KEY 並觸發整批重寫

    loop 每個 member 的每筆 *_enc 密文
        Job->>DB: 讀取密文（google_oauth_token_enc / api_key_enc / bot_token_enc）
        Note over Job: 用「舊 MK 衍生的 DEK」解密
        Note over Job: 用「新 MK 衍生的 DEK」重新加密
        Job->>DB: 覆寫密文
    end

    Admin->>Admin: 切換平台環境變數至新 ENCRYPTION_MASTER_KEY
```

**注意**：重寫完成前，新舊 master key 需同時可用以完成 decrypt(舊) → encrypt(新)。沒有 DEK 駐留於記憶體的捷徑，因為 DEK 本身就是即時衍生的。

### 4.2 用戶機密重新加密

觸發條件：
- 用戶主動要求重新加密
- 安全事件（疑似洩漏）
- 定期輪替（每 365 天）

流程：
1. 以現行 `ENCRYPTION_MASTER_KEY` + `memberId` 衍生 DEK，解密該用戶所有 `*_enc` 密文
2. （如需更換金鑰）以新 master key 衍生 DEK，重新加密並覆寫 Supabase 對應欄位
3. 透過 config-sync → Orchestrator → sidecar admin API 同步 instance 端的最新憑證（見 3.4）

> 不存在 `CLAW_DEK` 環境變數，也沒有「更新容器環境變數後 restart Machine」的步驟。

### 4.3 平台級金鑰輪替 SOP

```
1. 在第三方平台（例如 Supabase）產生新的 Key
2. 在平台（Zeabur）更新對應環境變數，例如:
   SUPABASE_SERVICE_ROLE_KEY
3. 平台 rolling restart 受影響的服務
4. 驗證服務正常（健康檢查通過）
5. 在第三方平台撤銷舊 Key
```

---

## 5. 存取控制

### 5.1 最小權限原則

| 服務 | 可存取的機密 | 不可存取的機密 |
|------|------------|--------------|
| Portal API | Supabase Key, `ENCRYPTION_MASTER_KEY`（衍生 DEK 用） | 其他用戶的明文機密 |
| Orchestrator | Fly Token, `ENCRYPTION_MASTER_KEY`（衍生 DEK 解密 BYOB token 用）, Gateway Token | Supabase Service Key |
| Gatekeeper | Redis Password, Webhook Secrets, 平台 Bot Token（`PLATFORM_BOT_TOKEN`） | 用戶 OAuth Token, BYOB Token（存 Supabase，由 Orchestrator 經 sidecar 同步） |
| OpenClaw Instance | 自身 OAuth Token / API Key / Bot Token（由 sidecar 持有與下發） | `ENCRYPTION_MASTER_KEY`、其他用戶的任何機密 |

### 5.2 環境變數命名規範

```
# 平台級（Zeabur 環境變數，名稱見 .env.example）
SUPABASE_SERVICE_ROLE_KEY=eyJ...
ENCRYPTION_MASTER_KEY=<64-char-hex>     # 唯一持久化的加密金鑰，per-member DEK 由此衍生
# CLERK_SECRET_KEY — 已移除（改用 Supabase Auth）
FLY_API_TOKEN=fo1_...                    # 歷史殘留；現行平台方向為 Zeabur
UPSTASH_REDIS_REST_TOKEN=AXxx...

# Telegram（平台共用）
PLATFORM_BOT_TOKEN=123456:ABC...
TELEGRAM_WEBHOOK_SECRET=random_32_hex

# OpenClaw / Per-Instance
OPENCLAW_GATEWAY_TOKEN=<generated-hex-token>
# 無 CLAW_DEK：不注入 DEK。instance 端的 LLM 憑證由 sidecar 持有
# （per-machine LLM_API_KEY / MEMBER_ID），透過 admin API 下發
```

---

## 6. 審計

> 狀態：**尚未實作（future design）**。`supabase/migrations` 中目前**沒有** `secret_audit_logs` 或 `audit_logs` 資料表；本節描述的審計 schema 與「儲存於 Supabase `audit_logs`」皆為規劃中設計，並非現有儲存。

### 6.1 機密存取審計事件

| 事件 | 記錄內容 | 儲存 |
|------|---------|------|
| 機密讀取 | who, what, when, from_where | Supabase `audit_logs` |
| 機密寫入/更新 | who, what, when, old_version, new_version | Supabase `audit_logs` |
| 機密輪替 | who, key_type, old_version, new_version | Supabase `audit_logs` |
| 異常存取 | 非預期時間/來源的存取 | Supabase + 告警 |
| 解密失敗 | key_version mismatch, corruption | Supabase + 告警 |

### 6.2 審計日誌 Schema

```sql
CREATE TABLE secret_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT NOT NULL,            -- 'orchestrator', 'portal-api', 'admin:email'
  action TEXT NOT NULL,           -- 'read', 'write', 'rotate', 'decrypt_fail'
  secret_type TEXT NOT NULL,      -- 'oauth_token', 'api_key', 'dek', 'master_key'
  user_id UUID REFERENCES users(id),
  metadata JSONB,                 -- 額外上下文
  source_ip INET
);

CREATE INDEX idx_secret_audit_user ON secret_audit_logs(user_id, timestamp);
CREATE INDEX idx_secret_audit_action ON secret_audit_logs(action, timestamp);
```

---

## 7. 安全事件回應

### 7.1 機密洩漏回應流程

```mermaid
flowchart TB
    Detect["偵測到機密洩漏"] --> Assess{"影響範圍"}
    
    Assess -->|"單一用戶"| Single["1. 撤銷該用戶 OAuth Token\n2. 輪替該用戶 DEK\n3. 通知用戶重新授權"]
    Assess -->|"平台級 Key"| Platform["1. 立即在第三方撤銷舊 Key\n2. 產生新 Key 並部署\n3. 審查存取日誌\n4. 通知受影響用戶"]
    Assess -->|"Master Key"| Critical["1. 產生新 MK\n2. 輪替所有 DEK\n3. 輪替所有用戶 OAuth Token\n4. 全面安全審計\n5. 通知所有用戶"]
```

### 7.2 回應時間目標

| 嚴重度 | 偵測到通知 | 偵測到修復 |
|:------:|:----------:|:--------:|
| 嚴重（MK 洩漏） | 15 分鐘 | 4 小時 |
| 高（平台 Key） | 30 分鐘 | 2 小時 |
| 中（單一用戶） | 1 小時 | 24 小時 |

---

## 8. Phase 演進

| Phase | 機密管理能力 |
|:-----:|------------|
| 現況（已實作） | 平台環境變數（Zeabur）管理平台 Key；單一 `ENCRYPTION_MASTER_KEY` 衍生 per-member DEK（永不持久化）；用戶機密以 AES-256-GCM 加密於 Supabase `*_enc` 欄位；runtime 憑證經 sidecar admin API 下發；手動輪替 |
| 未來 | Supabase 審計日誌（`secret_audit_logs`，尚未建表）；半自動輪替 |
| 未來 | 遷移至 AWS KMS / Vault；自動 MK 輪替；異常偵測告警；定期滲透測試 |
