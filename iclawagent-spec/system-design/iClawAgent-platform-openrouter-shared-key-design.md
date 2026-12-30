# iClawAgent Platform LLM Key（OpenRouter Shared Key）系統設計

> Review timestamp: 2026-06-23
> Review result: Still a future/target design: platform_llm_credentials, platform-llm routes, and reconcile-llm endpoints do not exist (verified 2026-06-23). BUT the codebase has moved toward it — OpenRouter is now a first-class provider (shared/config.ts + sidecar keyring with apiStyle/attribution headers, openrouter-relay.test.ts) and the sidecar upstream-URL join is already path-preserving, so the 'current gap' framing in §3, §4.4 and §11 is partly stale. Remaining true gaps: no platform credential source, provision.ts still hardcodes anthropic/openai/google, and member config sync is still the four fragmented sync* calls.
> Primary code references: packages/shared/src/config.ts (LLM_PROVIDERS.openrouter, LLM_PROVIDER_BASE_URLS); packages/iclaw-openclaw-proxy/src/routes/proxy.ts (path-preserving upstream join + apiStyle auth); packages/iclaw-openclaw-proxy/src/env.ts (keyring setLlmProvider/setLlmCredentials, openrouter in KNOWN_PROVIDERS); packages/iclaw-openclaw-proxy/src/routes/admin.ts (rotate-key/set-auth-mode/set-provider/llm-keyring — no reconcile-llm); packages/portal-api/src/routes/members.ts; packages/portal-api/src/services/config-sync.ts (buildModelPatchPayload keyed dynamically); packages/orchestrator/src/services/provision.ts (hardcoded providers, LLM_API_KEY proxy-managed); supabase/migrations/00014_member_llm_credentials.sql (platform_llm_credentials still absent)


> 文件日期：2026-03-26
> 最後更新：2026-03-26（併入設計檢視報告修正）
> 狀態：Future target / not implemented in current source
> 目的：讓 iClawAgent 能以一把平台共用 OpenRouter API Key，安全且可控地供多個 OpenClaw instance 使用
> 關聯文件：
> - [Platform LLM Key 實作盤點](../review/platform-llm-key-implementation-review-2026-03-26.md)
> - [設計檢視報告](../review/platform-openrouter-shared-key-design-review-2026-03-26.md)
> - [LLM API 整合總覽](./iClawAgent-llm-integration-overview.md)
> - [金鑰與機密管理設計](./security-key-management.md)
> - OpenRouter 官方文件：
>   - [Quickstart](https://openrouter.ai/docs/quickstart)
>   - [Chat Completions API](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request)
>   - [Models API](https://openrouter.ai/api/v1/models)
>   - [API Keys API](https://openrouter.ai/docs/api/api-reference/api-keys/list)

---

## 1. 文件目的

本文件要解決的不是「一般 BYOK」，而是以下特定需求：

- 系統管理者在 iClawAgent 後台設定一把平台共用的 OpenRouter API Key。
- 多個會員的 OpenClaw instance 在 `llm_auth_mode = platform` 時，共用這把平台金鑰。
- 會員可以在不中斷服務或最小中斷的情況下切換到 Platform Key。
- 管理者可以輪替平台金鑰，並把新金鑰同步到所有使用中的 instance。
- 設計要盡量重用現有 Portal API -> Orchestrator -> Sidecar 的架構，不引入大型新服務。

---

## 2. 先講結論

推薦方案是：

1. 把 OpenRouter 當成 iClawAgent 的第一級 provider，而不是把它偽裝成 `openai`。
2. 平台共用金鑰由 iClawAgent 後台管理，使用資料庫加密儲存，並保留版本與輪替紀錄。
3. 真正的 OpenRouter API Key 只存在於 Sidecar 記憶體，不進入 OpenClaw 主容器，也不寫進 OpenClaw config。
4. 新增一條「統一的 LLM runtime reconcile 流程」，取代目前零散的 `set-auth-mode`、`set-provider`、`rotate-key` 呼叫順序。
5. 佈建新機器、重啟 instance、會員切換 auth mode、管理員輪替平台金鑰，全部都走同一條 reconcile 流程。

這個方案的優點是：

- 最貼近目前 iClawAgent 的實作形狀。
- 可以保留 Sidecar credential isolation 的安全邊界。
- 不需要修改 OpenClaw 核心架構，只要利用 OpenClaw 既有的 `openrouter` provider/plugin。
- 可以把目前 `platform` 模式沒真正注入金鑰的缺口一併補上。

---

## 3. 來源程式碼研讀重點

### 3.1 OpenClaw 已經原生支援 OpenRouter

從 OpenClaw source code 來看，`openrouter` 不是自訂 provider hack，而是內建 provider/plugin：

- `openclaw/extensions/openrouter/index.ts`
- `openclaw/extensions/openrouter/provider-catalog.ts`
- `openclaw/docs/providers/openrouter.md`

技術上已確認：

- OpenClaw 內建 `openrouter` provider。
- OpenRouter model ref 格式是 `openrouter/<model>` 或 `openrouter/<upstream-provider>/<model>`。
- OpenClaw 對 OpenRouter 有專屬 wrapper，會加上 attribution headers，也會做 reasoning payload normalization。

這代表 iClawAgent 如果要支援 OpenRouter，最佳做法是讓 OpenClaw 真的跑在 `provider = openrouter` 上，而不是把 OpenRouter 包裝成 `openai`。

> 更新（2026-06-23）：OpenRouter 在 iClawAgent 端已經是第一級 provider，不再是缺口。`packages/shared/src/config.ts` 的 `LLM_PROVIDERS.openrouter` 已定義 `{ baseUrl: "https://openrouter.ai/api", apiStyle: "openai", defaultModel: "openrouter/auto", byokSupported: true }`，並由此導出 `LLM_PROVIDER_BASE_URLS`；Sidecar `packages/iclaw-openclaw-proxy/src/env.ts` 的 `KNOWN_PROVIDERS` 已包含 `"openrouter"`，且 `setLlmProvider`/`setLlmCredentials`（keyring）支援 per-provider baseUrl/apiStyle/required-auth headers，並有專屬的 `openrouter-relay.test.ts`。因此 §14.1.2 的「把 openrouter 加入 `LLM_PROVIDER_BASE_URLS`」工作項其實已完成。

### 3.2 OpenClaw 對 OpenRouter model ref 的處理方式

OpenClaw 的 model normalization 已經處理好 OpenRouter 的兩種模型型態：

- OpenRouter native model：例如 `openrouter/hunter-alpha`
- 經 OpenRouter 路由到外部 provider 的 model：例如 `openrouter/anthropic/claude-sonnet-4-5`

這點來自：

- `openclaw/src/agents/model-selection.ts`

對 iClawAgent 的直接影響是：

- `member_configs.llm_provider` 可以直接存 `openrouter`
- `member_configs.llm_model` 可以存：
  - `auto`
  - `anthropic/claude-sonnet-4-6`
  - `google/gemini-2.5-flash`
  - `hunter-alpha`

而 OpenClaw 的 default model 仍可用既有邏輯組成：

- `defaultModel = ${llmProvider}/${llmModel}`

例如：

- `openrouter + auto` -> `openrouter/auto`
- `openrouter + anthropic/claude-sonnet-4-6` -> `openrouter/anthropic/claude-sonnet-4-6`
- `openrouter + hunter-alpha` -> `openrouter/hunter-alpha`

### 3.3 iClawAgent 現有架構已經有可重用的關鍵骨架

目前 iClawAgent 已具備：

- Portal API 儲存會員 LLM 設定
- Orchestrator 對 running instance 呼叫 Sidecar admin API
- Sidecar 以記憶體持有真實 LLM key，OpenClaw 主容器只看到 `proxy-managed`

關鍵檔案：

- `iclawagent-app/packages/portal-api/src/routes/members.ts`
- `iclawagent-app/packages/portal-api/src/services/config-sync.ts`
- `iclawagent-app/packages/orchestrator/src/routes/instances.ts`
- `iclawagent-app/packages/orchestrator/src/services/provision.ts`
- `iclawagent-app/packages/orchestrator/src/services/lifecycle.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/env.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts`

所以這次設計的核心不是重做架構，而是補齊三個缺口：

1. 平台金鑰來源與管理
2. OpenRouter provider 正式接入
3. runtime reconcile 流程統一

---

## 4. 目前系統的技術缺口

### 4.1 `platform` 模式目前沒有真正的平台金鑰來源

目前 `member_configs.llm_auth_mode = "platform"` 雖然存在，但：

- 沒有 `platform_llm_credentials` 類型的資料表
- 沒有 Backoffice UI/API 設定平台金鑰
- `provision.ts` 啟 Sidecar 時，`LLM_API_KEY` 固定是 `proxy-managed`（見 `packages/orchestrator/src/services/provision.ts`，sidecar env `LLM_API_KEY` 寫死 `proxy-managed`，初始 config.patch 仍只建 `anthropic`/`openai`/`google`）

因此 `platform` 模式目前只有狀態，沒有真正的 credential source。

### 4.2 provision / restart 沒有做 non-codex 的 runtime credential reconcile

目前：

- `provision.ts` 只在 background setup 裡做 `config.patch`、onboard、quota sync、Codex OAuth activation
- `lifecycle.ts` 在 start 時只做 machine start 與 pending codex token sync

也就是說：

- BYOK key 並沒有在 instance 建立後自動 rotate 到 Sidecar
- Platform key 也沒有在 instance 建立後自動 rotate 到 Sidecar
- 這個問題不只影響 OpenRouter，也影響現在的 BYOK 路徑

### 4.3 member config sync 是碎片化流程，會造成模式切換不一致

目前 Portal API 更新設定後，分別呼叫（見 `packages/portal-api/src/routes/members.ts` 的 `PATCH /members/me/config`，仍 fan-out 至下列四個 sync 函式，且沒有 active-platform-credential 前置檢查）：

- `syncAuthModeChange`
- `syncProviderChange`
- `syncApiKeyRotation`
- `syncModelChange`

問題是：

- 只有在會員「送出新的 BYOK key」時才會做 `rotate-key`
- 從 `api_key` 切到 `platform` 時，不會把有效的 platform key rotate 進 Sidecar
- Sidecar `setLlmAuthMode()` 只改 mode，不改 `llmApiKey`（見 `packages/iclaw-openclaw-proxy/src/env.ts`；`setLlmProvider`/`setLlmCredentials` 是分開的呼叫，§9.5 提議的原子 `reconcile-llm` 仍不存在）

所以現在 BYOK -> Platform 有高機率沿用舊 key。

### 4.4 Sidecar upstream URL 拼接（已修正，保留 upstream path prefix）

> 更新（2026-06-23）：本節原本描述的 path-clobbering bug 已不存在。`packages/iclaw-openclaw-proxy/src/routes/proxy.ts` 的 `forwardToUpstream()` 不再使用 `new URL(reqPath, getLlmBaseUrl())`，而是解析 base URL、剝除尾端斜線後做字串串接（`baseParsed.pathname = basePath + upstreamPath`），因此會保留 upstream 的路徑前綴。

歷史說明（原始問題形狀）：

- Sidecar req path 是 `/v1/chat/completions`
- 若直接 `new URL("/v1/chat/completions", "https://openrouter.ai/api/v1")`
  會把 `/api` 路徑蓋掉，變成 `https://openrouter.ai/v1/chat/completions`（錯誤）

現況：

- 搭配 `config.ts` 將 openrouter baseUrl 設為 `https://openrouter.ai/api`（注意是 `/api`，非 `/api/v1`），
  reqPath `/v1/chat/completions` 經由 `basePath + upstreamPath` 正確得到
  `https://openrouter.ai/api/v1/chat/completions`。
- 換言之，§11.1 提議的 `buildUpstreamUrl` helper 在實作上已等效存在，只是形狀不同（直接串接而非抽成具名 helper）。

---

## 5. 設計目標與非目標

### 5.1 目標

- 支援一把平台共用 OpenRouter API Key 供多個 instance 使用
- 讓 `llm_auth_mode = platform` 真正可用
- 讓會員切換到 Platform Key 後，執行中的 instance 能正確熱更新
- 讓平台金鑰輪替可以 fan-out 到 running instances
- 不讓真實平台金鑰進入 OpenClaw 主容器
- 對既有 Portal / Orchestrator / Sidecar 改動儘量小

### 5.2 非目標

- 本版不做多把平台金鑰 pool/round-robin
- 本版不做 OpenRouter child keys / per-member provisioning key
- 本版不做完整 token/cost analytics pipeline
- 本版不要求修改 OpenClaw 上游核心設計

---

## 6. 推薦架構

### 6.1 高階架構圖

```mermaid
flowchart LR
    Admin["Backoffice Admin"] --> BO["Backoffice API"]
    BO --> DB["Supabase\nplatform_llm_credentials"]
    BO --> ORCH["Orchestrator"]

    Portal["Portal API"] --> DB
    Portal --> ORCH

    ORCH --> SIDE["Per-instance Sidecar"]
    SIDE --> OR["OpenRouter API"]
    OC["OpenClaw"] --> SIDE

    DB --> ORCH
```

### 6.2 核心設計決策

1. 平台金鑰儲存在 iClawAgent 後台，而不是寫死在 Fly Secret
   - 理由：需要後台設定、輪替、版本管理、同步工作追蹤

2. 真實金鑰只在 Orchestrator 解密，再以 Sidecar admin API 熱注入
   - 理由：保持現有 sidecar isolation 邊界，不把真實 key 寫進 OpenClaw config

3. OpenClaw config 內仍只保存 `apiKey = "proxy-managed"`
   - 理由：防止金鑰進入 OpenClaw 主容器或 Volume

4. 新增統一 `reconcile-llm` 流程
   - 理由：解決現在 authMode/provider/apiKey/model 分開同步造成的不一致

5. 平台模式 v1 只支援 `provider = openrouter`
   - 理由：先把一條完整路徑做對，避免一次擴太多 provider

---

## 7. 資料模型設計

### 7.1 新增 `platform_llm_credentials`

用途：

- 儲存平台共用 LLM 憑證
- 支援版本化與輪替
- v1 雖然只用 OpenRouter，但 schema 保持可擴充

建議欄位：

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `id` | UUID PK | 主鍵 |
| `provider` | TEXT | 目前固定 `openrouter` |
| `label` | TEXT | 管理者識別用名稱 |
| `base_url` | TEXT | 預設 `https://openrouter.ai/api/v1` |
| `api_key_enc` | TEXT | 加密後 API key |
| `version` | INTEGER | 版本號，遞增 |
| `status` | TEXT | `active` / `retired` / `disabled` |
| `default_model` | TEXT | 平台預設 model，建議預設 `auto` |
| `created_by` | UUID NULL | `users.id` |
| `created_at` | TIMESTAMPTZ | 建立時間 |
| `updated_at` | TIMESTAMPTZ | 更新時間 |
| `rotated_at` | TIMESTAMPTZ | 輪替時間 |

限制：

- `UNIQUE (provider, version)`
- partial unique：同一個 provider 同時只能有一筆 `status = 'active'`

Migration SQL 實作：

```sql
CREATE UNIQUE INDEX uq_platform_llm_credentials_active
  ON platform_llm_credentials (provider)
  WHERE status = 'active';
```

這是 PostgreSQL 標準 partial unique index，Supabase 完全支援。

### 7.2 新增 `platform_llm_sync_jobs`

用途：

- 記錄平台金鑰輪替或批次同步工作

建議欄位：

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `id` | UUID PK | 主鍵 |
| `provider` | TEXT | 目前固定 `openrouter` |
| `credential_id` | UUID FK | 指向 `platform_llm_credentials.id` |
| `credential_version` | INTEGER | 本次同步版本 |
| `status` | TEXT | `pending` / `running` / `completed` / `partial` / `failed` |
| `requested_by` | UUID NULL | `users.id` |
| `total_instances` | INTEGER | 目標數 |
| `success_instances` | INTEGER | 成功數 |
| `failed_instances` | INTEGER | 失敗數 |
| `started_at` | TIMESTAMPTZ | 開始時間 |
| `finished_at` | TIMESTAMPTZ NULL | 結束時間 |
| `error_summary` | TEXT NULL | 總結錯誤 |

### 7.3 新增 `platform_llm_sync_job_items`

用途：

- 記錄每個 instance 的同步結果

建議欄位：

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `id` | UUID PK | 主鍵 |
| `job_id` | UUID FK | 指向 sync job |
| `instance_id` | UUID FK | 指向 `instances.id` |
| `member_id` | UUID FK | 指向 `members.id` |
| `status` | TEXT | `pending` / `success` / `failed` |
| `error_message` | TEXT NULL | 錯誤內容 |
| `applied_at` | TIMESTAMPTZ NULL | 實際套用時間 |

### 7.4 `member_configs` 沿用現有欄位，不新增 schema

這是本設計的重要優點。

沿用方式：

- `llm_provider = "openrouter"`
- `llm_auth_mode = "platform"`
- `llm_model = "auto"` 或 `anthropic/claude-sonnet-4-6`

不需要額外新增 `llm_model_ref` 欄位。

### 7.5 金鑰加密方式

建議沿用現有 AES-256-GCM + `ENCRYPTION_MASTER_KEY` 架構。

差異只在於：

- 會員 BYOK 目前以 `memberId` 派生 DEK
- 平台金鑰改用固定 scope，例如 `platform:openrouter`

也就是：

```ts
deriveDek("platform:openrouter")
```

這樣：

- Portal / Backoffice / Orchestrator 都能用同一主金鑰派生同一把 DEK
- 不需要額外引入 KMS 才能完成 v1

#### 7.5.1 crypto 模組必須搬到 shared package

目前 `encrypt`/`decrypt`/`deriveDek` 分別存在於：

- `packages/portal-api/src/services/crypto.ts`（以 `memberId` 派生 DEK）
- `packages/orchestrator/src/services/crypto.ts`（用於 Telegram bot token 解密）

平台金鑰的加解密涉及三個服務：

1. **Backoffice API** 加密寫入 → 需要 `encrypt("platform:openrouter")`
2. **Orchestrator** 在 `reconcile-llm` 時解密 → 需要 `decrypt("platform:openrouter")`
3. **Portal API** 維持既有的 per-member 加解密

因此必須將 crypto 模組泛化到 `@iclawagent/shared`，接受泛化的 `scope` 參數：

```ts
export function deriveDek(scope: string): Buffer {
  const masterHex = getEnvOrThrow("ENCRYPTION_MASTER_KEY");
  const master = Buffer.from(masterHex, "hex");
  return createHmac("sha256", master).update(scope).digest();
}

export function encrypt(plaintext: string, scope: string): string { /* ... */ }
export function decrypt(cipherB64: string, scope: string): string { /* ... */ }
```

前提條件：`ENCRYPTION_MASTER_KEY` 環境變數必須在 Portal API、Backoffice API、Orchestrator 三個服務都可用。

#### 7.5.2 scope 命名規範

| 使用場景 | scope 值 | 說明 |
| --- | --- | --- |
| 會員 BYOK key | `memberId`（UUID） | 既有邏輯，不變 |
| 平台 OpenRouter key | `platform:openrouter` | 固定字串 |
| 未來其他平台 provider | `platform:{provider}` | 擴充規則 |

在 `@iclawagent/shared` 定義 helper：

```ts
export function platformCredentialScope(provider: string): string {
  return `platform:${provider}`;
}
```

---

## 8. API 與管理介面設計

### 8.1 Backoffice API

新增路由建議：

| Method | Path | 用途 |
| --- | --- | --- |
| `GET` | `/platform-llm/openrouter` | 查目前 active credential 狀態 |
| `PUT` | `/platform-llm/openrouter` | 新增或輪替 OpenRouter 平台金鑰 |
| `POST` | `/platform-llm/openrouter/sync` | 手動重跑 running instances fan-out sync |
| `GET` | `/platform-llm/sync-jobs` | 查同步工作列表 |
| `GET` | `/platform-llm/sync-jobs/:id` | 查單次同步明細 |

`PUT /platform-llm/openrouter` 建議 request body：

```json
{
  "label": "Production OpenRouter Key",
  "apiKey": "sk-or-v1-xxx",
  "baseUrl": "https://openrouter.ai/api/v1",
  "defaultModel": "auto",
  "triggerSync": true
}
```

寫入流程：

1. 驗證 `apiKey` 不為空
2. **呼叫 OpenRouter API 驗證金鑰有效性**（見 8.1.1）
3. 加密 `apiKey`（使用 `encrypt(apiKey, platformCredentialScope("openrouter"))`）
4. 建立新 version row 並標記為 `active`
5. 舊 active row 改為 `retired`
6. 若 `triggerSync = true`，建立 sync job 並通知 Orchestrator fan-out

#### 8.1.1 金鑰有效性驗證（寫入前必做）

在加密儲存前，必須驗證 API key 可正常呼叫 OpenRouter API：

```ts
async function validateOpenRouterKey(apiKey: string, baseUrl: string): Promise<{ valid: boolean; error?: string }> {
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { valid: true };
    return { valid: false, error: `OpenRouter returned ${res.status}` };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : "Unknown error" };
  }
}
```

驗證失敗時回傳 `400`，避免儲存無效金鑰後觸發全體 fan-out sync，導致所有 platform 模式 instance 拿到無效 key。

### 8.2 Backoffice Web

新增頁面：

- `apps/backoffice-web/src/app/(admin)/platform-llm/page.tsx`

頁面要能顯示：

- 目前 active provider
- 目前 active version
- masked key
- base URL
- default model
- last rotated at
- running platform members count
- last sync job summary

### 8.3 Portal Web

設定頁行為建議：

- `authMode = platform` 時，provider dropdown 鎖定為 `OpenRouter`
- model dropdown 顯示 curated OpenRouter model allowlist
- `authMode = api_key` 時，既有 provider 繼續保留；是否加上 OpenRouter BYOK 可留作額外 enhancement

推薦文案：

- `Platform Key (OpenRouter)`
- `Use the platform-managed OpenRouter key`

#### 8.3.1 Platform mode 切換前置檢查（前後端皆須）

會員切換到 `platform` 模式前，必須確認系統中存在 active platform credential：

**前端**：

- Portal Web 在載入設定頁時，呼叫 Portal API 取得 platform credential 可用狀態
- 若無 active credential，`Platform Key` 選項應 disable 並顯示提示文案：「平台金鑰尚未設定，請聯繫管理員」

**後端**：

- Portal API `PATCH /members/me/config` 收到 `llmAuthMode = "platform"` 時，必須查詢 `platform_llm_credentials` 確認存在 `status = 'active'` 的紀錄
- 若不存在，回傳 `409 Conflict` + `{ error: "platform_credential_not_available" }`
- 避免會員進入「設定了 platform 模式但實際無有效金鑰」的不一致狀態

**新增 Portal API 端點**：

| Method | Path | 用途 |
| --- | --- | --- |
| `GET` | `/platform-llm/status` | 回傳 platform credential 可用狀態（不含敏感資訊） |

Response body：

```json
{
  "available": true,
  "provider": "openrouter",
  "defaultModel": "auto"
}
```

---

## 9. Runtime Reconcile 設計

### 9.1 為什麼一定要有統一 reconcile

目前碎片化同步的根本問題是：

- auth mode、provider、apiKey、model 四個維度其實不能分開看
- 任何一個切換都可能影響另外三個的正確值

所以 v1 應新增「最終一致化」接口：

- Orchestrator：`POST /instances/:id/reconcile-llm`
- Sidecar：`POST /admin/reconcile-llm`

### 9.2 Orchestrator `reconcile-llm` 的責任

Orchestrator 要做的事：

1. 讀取 `instances` 找到 `member_id`
2. 讀取 `member_configs`
3. **若先前模式是 `codex_oauth`，先清理 OpenClaw auth profiles**（呼叫 Sidecar `deactivate-codex-oauth`）
4. 判斷有效 credential source
5. 解密或取得有效 API key（platform key 使用 `decrypt(enc, platformCredentialScope("openrouter"))`）
6. 呼叫 Sidecar `POST /admin/reconcile-llm` 原子更新 runtime credential
7. 對 OpenClaw 下 `config.patch`（provider config + default model）
8. 更新 sync job / audit 狀態

步驟 3 的 Codex OAuth 清理是必要的：目前 `config-sync.ts` 的 `syncAuthModeChange` 在切離 `codex_oauth` 時會呼叫 `deactivateCodexOAuth`，此邏輯必須納入 reconcile 流程，否則 OpenClaw 會殘留 `auth-profiles.json`。

### 9.3 有效 credential source 判定

| `llm_auth_mode` | `llm_provider` | 實際 key 來源 |
| --- | --- | --- |
| `platform` | `openrouter` | `platform_llm_credentials.active(openrouter)` |
| `api_key` | 任一支援 provider | `member_llm_credentials.api_key_enc` decrypt for the selected provider（已存在，見 `supabase/migrations/00014_member_llm_credentials.sql`） |
| `codex_oauth` | `openai` | 既有 Codex OAuth token flow |

v1 rule：

- `platform` 模式若 `llm_provider != openrouter`，視為不合法狀態，reconcile 直接失敗並記錄錯誤

### 9.4 Sidecar `reconcile-llm` payload

建議 payload：

```json
{
  "authMode": "platform",
  "provider": "openrouter",
  "apiKey": "sk-or-v1-xxx",
  "upstreamUrl": "https://openrouter.ai/api/v1",
  "credentialSource": "platform",
  "credentialVersion": 3
}
```

### 9.5 Sidecar 需要新增的原子更新能力

目前 Sidecar 的 admin API 是分散的：

- `/admin/rotate-key`
- `/admin/set-auth-mode`
- `/admin/set-provider`

建議新增：

- `/admin/reconcile-llm`

新 endpoint 在同一次請求內原子更新：

- `llmAuthMode`
- `llmProvider`
- `llmBaseUrl`
- `llmApiKey`

這樣可以避免 live traffic 看到半套狀態。

Sidecar 端實作建議：

```ts
adminRouter.post("/admin/reconcile-llm", async (c) => {
  const body = await c.req.json<{
    authMode: string;
    provider: string;
    apiKey: string;
    upstreamUrl: string;
    credentialSource?: string;
    credentialVersion?: number;
  }>();
  if (!body.authMode || !body.provider || !body.apiKey || !body.upstreamUrl) {
    return c.json({ error: "authMode, provider, apiKey, upstreamUrl are required" }, 400);
  }
  setLlmAuthMode(body.authMode);
  setLlmProvider(body.provider, body.upstreamUrl);
  setLlmCredentials(body.apiKey);
  console.log(
    `[sidecar] reconcile-llm: ${body.authMode}/${body.provider} v${body.credentialVersion ?? "?"}`,
  );
  return c.json({ ok: true });
});
```

Bun 是 single-threaded runtime，三個 setter 在同一個 event loop tick 內執行，live traffic 不會看到半套狀態。

### 9.6 OpenClaw `config.patch` 內容

當 `provider = openrouter` 時，config patch 應長這樣：

```json5
{
  agents: {
    defaults: {
      model: "openrouter/auto"
    }
  },
  models: {
    providers: {
      openrouter: {
        baseUrl: "http://localhost:8080/v1",
        apiKey: "proxy-managed",
        models: []
      }
    }
  }
}
```

關鍵點：

- OpenClaw 看見的是 `provider = openrouter`
- 真實金鑰不進 OpenClaw config
- Sidecar 再把請求轉去真正的 OpenRouter upstream

#### 9.6.1 provision.ts 必須同步調整 provider 配置

目前 `provision.ts` 的 config.patch 只建立三個 provider：

```ts
models: {
  providers: {
    anthropic: proxyConfig,
    openai: proxyConfig,
    google: proxyConfig,
  },
},
```

當 `llmProvider = "openrouter"` 時，此處沒有 `openrouter` provider 配置，OpenClaw 不會有可用的 openrouter provider entry。

修正方式：

```ts
const baseProviders = ["anthropic", "openai", "google"];
if (llmProvider === "openrouter" && !baseProviders.includes("openrouter")) {
  baseProviders.push("openrouter");
}
const providers = Object.fromEntries(
  baseProviders.map((p) => [p, proxyConfig])
);
```

> 更新（2026-06-23）：`packages/portal-api/src/services/config-sync.ts` 的 `buildModelPatchPayload` 已經是動態鍵（`models.providers` 建為 `{ [provider]: buildOpenClawProviderConfig(provider, sidecarBase) }`），因此 model-change 路徑早已能正確產生 openrouter provider entry，不需額外修改。仍需修正的只剩 `packages/orchestrator/src/services/provision.ts` 的初始 config.patch——它仍寫死 `anthropic`/`openai`/`google`（缺 openrouter）。所以本節缺口對 provision.ts 成立，但對 config-sync.ts 不再成立。

---

## 10. 關鍵流程

### 10.1 新會員使用 Platform Key 建立 instance

```mermaid
sequenceDiagram
    participant Portal as Portal API
    participant DB as Supabase
    participant Orch as Orchestrator
    participant Sidecar as Sidecar
    participant OC as OpenClaw

    Portal->>DB: member_configs 寫入\nllm_auth_mode=platform\nllm_provider=openrouter\nllm_model=auto
    Portal->>Orch: provisionInstance(memberId)
    Orch->>Sidecar: 啟動 Sidecar（先用 proxy-managed placeholder）
    Orch->>OC: config.patch\nprovider=openrouter\napiKey=proxy-managed
    Orch->>DB: 取 active platform credential
    Orch->>Sidecar: POST /admin/reconcile-llm\n{ platform key, openrouter }
    Orch->>OC: config.patch default model
    Orch->>DB: instance status=running
```

### 10.2 會員從 BYOK 切到 Platform Key

```mermaid
sequenceDiagram
    participant User as Member
    participant Portal as Portal API
    participant DB as Supabase
    participant Orch as Orchestrator
    participant Sidecar as Sidecar

    User->>Portal: PATCH /members/me/config\n{ authMode=platform, provider=openrouter, model=auto }
    Portal->>DB: 更新 member_configs
    Portal->>Orch: POST /instances/:id/reconcile-llm
    Orch->>DB: 讀 member_configs + active platform credential
    Orch->>Sidecar: POST /admin/reconcile-llm
    Orch->>Sidecar: config.patch via gateway
```

重要差異：

- 不是只改 `authMode`
- 一定要同步 rotate 成真正的 platform key

### 10.3 管理員輪替 OpenRouter platform key

```mermaid
sequenceDiagram
    participant Admin as Backoffice Admin
    participant BO as Backoffice API
    participant DB as Supabase
    participant Orch as Orchestrator

    Admin->>BO: PUT /platform-llm/openrouter
    BO->>DB: 新增 credential version N+1\n舊版改 retired
    BO->>DB: 建立 sync job
    BO->>Orch: POST /platform-llm/openrouter/sync
    Orch->>DB: 查所有 running + platform + openrouter instances
    par 並行執行（concurrency=10）
        Orch->>Orch: reconcileInstanceLlm(instanceId)
    end
    Orch->>DB: 更新 sync job / items
```

### 10.4 Instance restart / upgrade 後自動修復

任何 instance 在以下情況都必須自動重跑 `reconcile-llm`：

- `lifecycle.startInstance()`
- `upgradeInstance()`
- provision 完成但尚未標記 `running` 之前

原因：

- Sidecar 記憶體不保證跨 restart 持續存在
- 目前 instance 啟動時並不會自動恢復 platform/BYOK key

#### 10.4.1 restart reconcile 時序要求

Sidecar 啟動後需要一段時間才能接受 admin API 請求。reconcile-llm 必須在 Sidecar 就緒後才觸發：

```
machines.start()
  → waitForState("started")
  → 等待 Sidecar health check ready（retry with backoff）
  → POST /admin/reconcile-llm
  → updateStatus("running")
```

建議 Sidecar health check 方式：

```ts
async function waitForSidecarReady(
  machineId: string, adminToken: string, flyApp: string,
  timeoutMs: number = 30_000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await sidecarClient.quotaStatus(machineId, adminToken, flyApp);
      if (res) return;
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  throw new Error("Sidecar not ready within timeout");
}
```

使用既有的 `/admin/quota-status` 作為 health probe，避免新增 endpoint。

### 10.5 管理員金鑰輪替的 fan-out 並行策略

fan-out sync 不應逐一順序執行，必須支援並行以降低輪替時間：

```ts
const CONCURRENCY_LIMIT = 10;

async function fanOutReconcile(
  instanceIds: string[],
  jobId: string,
): Promise<{ success: number; failed: number }> {
  let success = 0;
  let failed = 0;

  for (let i = 0; i < instanceIds.length; i += CONCURRENCY_LIMIT) {
    const chunk = instanceIds.slice(i, i + CONCURRENCY_LIMIT);
    const results = await Promise.allSettled(
      chunk.map((id) => reconcileInstanceLlm(id))
    );
    for (let j = 0; j < results.length; j++) {
      const r = results[j];
      if (r.status === "fulfilled") {
        success++;
        await updateSyncJobItem(jobId, chunk[j], "success");
      } else {
        failed++;
        await updateSyncJobItem(jobId, chunk[j], "failed", r.reason?.message);
      }
    }
  }
  return { success, failed };
}
```

重要：fan-out 過程中舊版 key 必須仍然有效（不立即在 OpenRouter 端 revoke），確保進行中的 instance 不會因為新 key 尚未套用就失去服務。

---

## 11. Sidecar 需要的 OpenRouter 支援修正

### 11.1 修正 upstream URL 組合邏輯

目前 `new URL(reqPath, baseUrl)` 會吃掉 OpenRouter 的 `/api` prefix。

建議改成明確的 path-join helper：

```ts
/**
 * 組合 upstream URL，正確處理 base path 包含路徑前綴的情況。
 *
 * Sidecar 收到的 reqPath 一律以 /v1 開頭（OpenClaw 內部約定）。
 * 若 upstream 的 basePath 已包含 /v1（如 OpenRouter 的 /api/v1），
 * 剝除 reqPath 的 /v1 前綴避免重複。
 */
function buildUpstreamUrl(reqPath: string, baseUrl: string, requestUrl: string): URL {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, "");
  const normalizedReqPath = reqPath.startsWith("/") ? reqPath : `/${reqPath}`;

  const upstreamNeedsStrip =
    basePath.endsWith("/v1") && normalizedReqPath.startsWith("/v1");
  const suffix = upstreamNeedsStrip
    ? normalizedReqPath.slice(3)  // 剝除 "/v1" 前綴（3 chars）
    : normalizedReqPath;

  base.pathname = `${basePath}${suffix}` || "/";
  base.search = new URL(requestUrl).search;
  return base;
}
```

必須覆蓋的測試案例：

| upstream baseUrl | Sidecar reqPath | 預期結果 | 說明 |
| --- | --- | --- | --- |
| `https://api.openai.com` | `/v1/chat/completions` | `https://api.openai.com/v1/chat/completions` | 標準 OpenAI |
| `https://openrouter.ai/api/v1` | `/v1/chat/completions` | `https://openrouter.ai/api/v1/chat/completions` | OpenRouter（本次核心修正） |
| `https://api.anthropic.com` | `/v1/messages` | `https://api.anthropic.com/v1/messages` | Anthropic |
| `http://localhost:8000/v1` | `/v1/chat/completions` | `http://localhost:8000/v1/chat/completions` | 自架 vLLM |
| `https://generativelanguage.googleapis.com` | `/v1/chat/completions` | `https://generativelanguage.googleapis.com/v1/chat/completions` | Google |

### 11.2 保留 OpenRouter attribution headers

OpenClaw 的 openrouter wrapper 會送：

- `HTTP-Referer`
- `X-OpenRouter-Title`
- `X-OpenRouter-Categories`

目前 Sidecar proxy（見 `packages/iclaw-openclaw-proxy/src/routes/proxy.ts`）會刪除的 inbound headers：

- `host`
- `connection`
- `authorization`
- `x-api-key`
- `x-goog-api-key`

因此 OpenRouter attribution headers 不會被誤刪、可以透傳，整體結論仍然成立。

> 更新（2026-06-23）：現況比「自然透傳」更進一步——Sidecar 會主動透過 `getRequiredAuthHeaders()`（keyring）為使用中的 provider 蓋上必要的 attribution headers（例如 OpenRouter 的 `HTTP-Referer` + `X-Title`），且只從 keyring 注入、不採信 inbound 請求。

### 11.3 v1 不需要在 Sidecar 額外注入 OpenRouter headers

原因：

- OpenClaw `openrouter` provider 已經會做
- iClawAgent 不應重複做兩遍，避免 header 行為分裂

### 11.4 Sidecar auth injection 對 OpenRouter 的相容性

Sidecar `proxy.ts` 的 auth 注入邏輯已相容 OpenRouter。實際程式碼是以 `apiStyle`（非 `provider`）分支，並有第三個 Google 分支（見 `packages/iclaw-openclaw-proxy/src/routes/proxy.ts`）：

```ts
if (apiStyle === "anthropic") {
  headers.set("x-api-key", authToken);
  headers.set("anthropic-version", "2023-06-01");
} else if (apiStyle === "google-generative-ai") {
  headers.set("x-goog-api-key", authToken);
} else {
  // "openai" style: OpenAI, OpenRouter, DeepSeek — all use Bearer auth
  headers.set("Authorization", `Bearer ${authToken}`);
}
```

OpenRouter 的 `apiStyle` 為 `"openai"`，落入 `else` 分支以 `Authorization: Bearer <key>` 注入，不需修改。OpenRouter 的 `sk-or-v1-*` key 前綴不會被任何中間層誤判。

### 11.5 Sidecar 新增 OpenRouter 可觀測性（v1 建議實作）

為降低 shared key 的 blast radius 風險，建議在 Sidecar proxy 中新增結構化日誌：

```ts
async function forwardToUpstream(c: Context): Promise<Response> {
  // ... existing forwarding logic ...
  const upstream = await fetch(target.toString(), { /* ... */ });

  // 針對 OpenRouter 記錄可觀測性資訊
  if (getLlmProvider() === "openrouter") {
    const remaining = upstream.headers.get("x-ratelimit-remaining");
    const reset = upstream.headers.get("x-ratelimit-reset");
    if (remaining !== null) {
      const remainingNum = parseInt(remaining, 10);
      if (remainingNum < 50) {
        console.warn(
          `[sidecar] OpenRouter rate limit low: remaining=${remaining} reset=${reset}`,
        );
      }
    }
  }

  // 若 platform key 尚未注入，記錄 warning
  if (getLlmApiKey() === "proxy-managed" && getLlmAuthMode() === "platform") {
    console.warn("[sidecar] Platform key not yet injected, upstream may fail");
  }

  return new Response(upstream.body, { /* ... */ });
}
```

此為 v1 可觀測性最低要求，完整 cost analytics pipeline 留待 Phase 2。

---

## 12. OpenRouter model 與 UI 設計

### 12.1 v1 建議的 model 策略

不建議一開始就把 OpenRouter `/models` 做成即時動態下拉。

原因：

- 產品體驗不穩定
- model 名稱會快速變動
- 容易直接暴露高價模型給平台 mode

建議：

- 在 `packages/shared` 維護一份 curated allowlist
- 後台可設定 default model
- Portal UI 僅顯示 allowlist

### 12.2 `llm_model` 儲存規則

| 類型 | `llm_provider` | `llm_model` | 最終 OpenClaw model ref |
| --- | --- | --- | --- |
| OpenRouter auto | `openrouter` | `auto` | `openrouter/auto` |
| 上游 Anthropic model | `openrouter` | `anthropic/claude-sonnet-4-6` | `openrouter/anthropic/claude-sonnet-4-6` |
| 上游 Google model | `openrouter` | `google/gemini-2.5-flash` | `openrouter/google/gemini-2.5-flash` |
| OpenRouter native model | `openrouter` | `hunter-alpha` | `openrouter/hunter-alpha` |

### 12.3 Portal UI 行為

- `authMode = platform` 時：
  - provider 鎖定 `OpenRouter`
  - model 走 curated allowlist
- `authMode = api_key` 時：
  - 先保留現有 provider 流程
  - 是否開放 `OpenRouter BYOK` 可作為額外功能

---

## 13. 安全設計

### 13.1 真實金鑰不進 OpenClaw

這是本設計的硬性要求。

OpenClaw 只能看到：

- `baseUrl = http://localhost:<sidecar>/v1`
- `apiKey = proxy-managed`

真實 OpenRouter API Key 只允許存在於：

- `platform_llm_credentials.api_key_enc`（DB 加密靜態儲存）
- Orchestrator 解密當下記憶體（短暫存在，用完即丟）
- Sidecar 記憶體（module-level variable，不持久化）

#### 13.1.1 `proxy-managed` 安全保證鏈

OpenClaw 的 `openrouter` 擴充在 catalog.run 中會呼叫 `resolveProviderApiKey("openrouter")`。當 config 中 `models.providers.openrouter.apiKey = "proxy-managed"` 時：

1. `resolveProviderApiKey` 回傳 `"proxy-managed"`（非空字串）→ catalog.run 正常產生 provider entry
2. OpenClaw 發送 LLM 請求時，target 是 `http://localhost:8080/v1`（Sidecar 本地端點）
3. 請求 header 中會帶 `Authorization: Bearer proxy-managed`
4. Sidecar `proxy.ts` 會**剝除**所有 incoming `authorization` header，然後注入真實 key

因此 `"proxy-managed"` 字串：

- 不會被送到 OpenRouter（被 Sidecar 攔截替換）
- 不會暴露在 OpenClaw Volume 的 config 檔中以外的地方
- 即使被讀取也不具備任何認證能力

### 13.2 不把平台金鑰直接寫進 Fly Machine config

v1 推薦仍維持 Sidecar 啟動時使用 placeholder，真正的 key 在 `reconcile-llm` 時熱注入。

理由：

- 降低 platform key 殘留在 machine config 的風險
- 與現有 Sidecar 設計一致
- 支援無重建 instance 的輪替

### 13.3 需要 audit trail

至少要記：

- 誰建立或輪替平台金鑰
- 版本號
- 哪些 instance 套用成功/失敗
- 失敗原因

---

## 14. 實作清單

以下按照技術依賴關係分為四個 Phase，Phase 1 內部項目可平行開發。

### 14.1 Phase 1：基礎設施（可平行，P0）

#### 14.1.1 Supabase migration

檔案：`supabase/migrations/00015_platform_llm_credentials.sql`

> 更新（2026-06-23）：原提議的 `00005` 編號已與現存的 `supabase/migrations/00005_skill_install_logs.sql` 衝突；目前最高的 migration 是 `00014_member_llm_credentials.sql`，因此新 migration 應從 `00015+` 起算。另注意 §9.3 引用的 `member_llm_credentials` 現在已是真實存在的資料表/型別（migration 00014），但 `platform_llm_credentials` 仍不存在於任何地方。

- 新增 `platform_llm_credentials` 表（含 partial unique index）
- 新增 `platform_llm_sync_jobs` 表
- 新增 `platform_llm_sync_job_items` 表
- 新增 `updated_at` trigger
- 新增 admin-only RLS policy（service_role 讀寫，authenticated 不可存取）

#### 14.1.2 Shared package — config

檔案：`packages/shared/src/config.ts`

- `LLM_PROVIDER_BASE_URLS` 加入 `openrouter: "https://openrouter.ai/api/v1"`
- 新增 `PLATFORM_LLM_PROVIDERS` 常數（v1 = `["openrouter"]`）
- 新增 `PLATFORM_OPENROUTER_MODELS` curated allowlist

#### 14.1.3 Shared package — crypto 泛化

- 將 `portal-api/src/services/crypto.ts` 搬至 `packages/shared/src/crypto.ts`
- `deriveDek` 接受泛化 `scope: string` 參數
- 新增 `platformCredentialScope(provider: string)` helper
- Portal API、Backoffice API、Orchestrator 改為引用 `@iclawagent/shared` 的 crypto
- 確保 `ENCRYPTION_MASTER_KEY` 在三個服務環境中都可用

#### 14.1.4 Sidecar — URL 修正

檔案：`packages/iclaw-openclaw-proxy/src/routes/proxy.ts`

- 抽出 `buildUpstreamUrl()` helper function
- 替換現有 `new URL(reqPath, getLlmBaseUrl())`
- 新增單元測試覆蓋五種 provider 的 URL 組合

### 14.2 Phase 2：核心流程（P0）

#### 14.2.1 Sidecar — reconcile-llm endpoint

檔案：`packages/iclaw-openclaw-proxy/src/routes/admin.ts`、`packages/iclaw-openclaw-proxy/src/env.ts`

- 新增 `POST /admin/reconcile-llm`（原子更新 authMode/provider/baseUrl/apiKey）
- 新增 OpenRouter 可觀測性日誌（rate limit headers 記錄）
- 新增 platform key 未注入 warning 日誌

#### 14.2.2 Orchestrator — runtime-llm-reconcile

新增檔案：`packages/orchestrator/src/services/runtime-llm-reconcile.ts`

- `reconcileInstanceLlm(instanceId: string)` — 單一 instance 的完整 reconcile 流程
- 含 credential source 判定、platform key 解密、Codex OAuth 清理、Sidecar reconcile、config.patch
- `fanOutReconcile(instanceIds: string[], jobId: string)` — 並行 fan-out（concurrency=10）

#### 14.2.3 Orchestrator — provision 修正

檔案：`packages/orchestrator/src/services/provision.ts`

- config.patch 的 `models.providers` 動態包含 `openrouter`（當 llmProvider 為 openrouter 時）
- `completeProvision` 結尾加入 `reconcileInstanceLlm` 呼叫

#### 14.2.4 Orchestrator — lifecycle 修正

檔案：`packages/orchestrator/src/services/lifecycle.ts`

- `startInstance` 在 `waitForState("started")` 後，加入 sidecar health check + `reconcileInstanceLlm`

#### 14.2.5 Orchestrator — platform-llm 路由

新增檔案：`packages/orchestrator/src/routes/platform-llm.ts`

- `POST /platform-llm/openrouter/sync` — 接收 Backoffice 觸發的 fan-out 指令

修改檔案：`packages/orchestrator/src/routes/instances.ts`

- 新增 `POST /instances/:id/reconcile-llm` — 單一 instance reconcile

#### 14.2.6 Backoffice API — platform-llm

新增檔案：`packages/backoffice-api/src/routes/platform-llm.ts`

- `GET /platform-llm/openrouter` — 查看 active credential
- `PUT /platform-llm/openrouter` — 新增/輪替金鑰（含 API 有效性驗證）
- `POST /platform-llm/openrouter/sync` — 手動觸發 fan-out
- `GET /platform-llm/sync-jobs` + `GET /platform-llm/sync-jobs/:id` — 同步歷史

### 14.3 Phase 3：產品介面（P1）

#### 14.3.1 Portal API 修正

修改檔案：`packages/portal-api/src/routes/members.ts`

- `PATCH /members/me/config` 切到 platform 模式前檢查 active credential 存在
- 把 `syncAuthModeChange`/`syncProviderChange`/`syncApiKeyRotation`/`syncModelChange` 收斂為單一 `reconcileLlmRuntime(memberId)`

新增端點：`GET /platform-llm/status` — Portal 前端用，回傳 platform credential 可用狀態

修改檔案：`packages/portal-api/src/services/config-sync.ts`

- `buildModelPatchPayload` 支援 `provider = "openrouter"` 時產生正確的 provider config

修改檔案：`packages/portal-api/src/routes/auth.ts`

- 新會員預設改成 `platform + openrouter + auto`（若 active credential 存在）

#### 14.3.2 Portal Web 修正

修改檔案：`apps/portal-web/src/app/(dashboard)/settings/page.tsx`

- `authMode = platform` 時 provider 鎖定 OpenRouter
- model dropdown 使用 curated allowlist
- 切換前呼叫 `/platform-llm/status` 確認可用
- 不可用時 disable 選項並顯示提示

修改檔案：`apps/portal-web/src/lib/onboarding.ts`

- Onboarding 流程支援 platform + openrouter 預設

#### 14.3.3 Backoffice Web

新增頁面：`apps/backoffice-web/src/app/(admin)/platform-llm/page.tsx`

- 金鑰管理：masked key、version、base URL、default model、last rotated at
- 使用統計：running platform members count
- 同步管理：last sync job summary、手動 re-sync 按鈕

### 14.4 Phase 4：收尾（P1-P2）

- 既有 `llm_auth_mode = platform` 會員的資料修正 migration（`llm_provider → openrouter`、`llm_model → auto`）
- 對 running platform-mode instances 執行首次 sync job
- 端對端整合測試（見第 16 節）

---

## 15. 遷移與 rollout 建議

### 15.1 推薦 rollout 順序

1. 先上 schema 與 Backoffice API/UI
2. 管理員先建立 active OpenRouter platform credential
3. 上 Orchestrator + Sidecar `reconcile-llm`
4. 上 Portal UI/Portal API 的 openrouter platform mode
5. 對 running platform-mode instances 執行第一次 sync job
6. 再決定是否把新會員預設改成 `openrouter + platform`

### 15.2 既有 `platform` 會員怎麼辦

這是 rollout 必須明確決策的地方。

推薦做法：

- 對所有 `llm_auth_mode = platform` 的會員做一次資料修正：
  - `llm_provider = openrouter`
  - `llm_model = auto`

理由：

- 現有 platform mode 本來就沒有真正的 credential source
- 讓這批會員直接進入可運作狀態，比維持壞的設定更合理

若產品上不想強制切換，則至少要：

- 停用舊的 platform mode provider 選項
- 只允許切換到 openrouter platform mode

---

## 16. 測試策略

### 16.1 單元測試

- Sidecar base-url join helper
- OpenRouter platform credential decrypt / version selection
- `reconcile-llm` source resolution
- Portal `platform` mode provider lock 行為

### 16.2 整合測試

- Provision new member with `platform + openrouter`
- Save settings: `api_key -> platform`
- Save settings: `platform -> api_key`
- Rotate active platform key and sync running instances
- Restart instance and verify key is reapplied

### 16.3 端對端驗證

- OpenClaw 實際送 `openrouter/auto`
- OpenClaw 實際送 `openrouter/anthropic/claude-sonnet-4-6`
- Sidecar 正確轉到 `https://openrouter.ai/api/v1/chat/completions`
- OpenRouter attribution headers 有保留

---

## 17. 風險與後續演進

### 17.1 v1 已識別風險

| 風險 | 嚴重度 | 緩解措施 |
| --- | --- | --- |
| 單把 shared key 的 blast radius 大 | 高 | v1 依賴 sidecar quota 限制請求數；v2 規劃 per-member child key |
| 所有 platform-mode 流量共用同一信用額度與 rate limit | 中 | v1 在 Sidecar 新增 OpenRouter rate limit header 日誌監控 |
| 若沒有更細的 telemetry，後台仍只能看到 sync 狀態，不是完整 cost analytics | 中 | v2 解析 OpenRouter `usage.cost` |
| 平台金鑰輪替期間的 race condition：fan-out 過程中部分 instance 用新 key、部分用舊 key | 中 | 確保 sync job 完成前舊 key 仍有效（不立即在 OpenRouter 端 revoke） |
| Orchestrator 成為 reconcile 流程的 single point of failure | 中 | 確保 Orchestrator 有 HA 部署；reconcile 具備 retry + idempotent 設計 |
| OpenRouter API 不可用時，所有 platform instance 受影響 | 中 | Sidecar 回傳 502 + 結構化 error；前端顯示明確提示 |
| reconcile-llm 在 sidecar 尚未就緒時觸發 | 低 | lifecycle 加入 sidecar health check 等待（§10.4.1）|

### 17.2 建議 Phase 2

- 支援 OpenRouter Management / Provisioning Key
- 為每位會員建立 child key 或至少 plan-segmented key
- 解析 OpenRouter response 的 `usage.cost`、`model`、`id`，建立平台成本分析報表
- 補強 token-based quota，取代 request-count quota
- 建立 per-member OpenRouter usage ledger（memberId × model × date → token_in / token_out / cost）
- Backoffice 平台金鑰用量 dashboard 與告警規則

---

## 18. 最終建議

在目前 iClawAgent 系統上，要把「一把 OpenRouter Platform Key 供多個 OpenClaw instance 使用」做對，最佳做法不是另起一個中央推理服務，而是：

- 直接採用 OpenClaw 既有的 `openrouter` provider/plugin
- 在 iClawAgent 後台建立平台金鑰管理表與輪替流程
- 讓 Orchestrator 成為 runtime credential resolver
- 讓 Sidecar 成為真實 key 的唯一 instance-level holder
- 將 provision、member settings update、instance restart、admin key rotation 全部收斂到同一條 `reconcile-llm` 流程

如果只做一件最重要的事，就是：

**不要再把 LLM runtime sync 分成 authMode/provider/apiKey/model 四段零散呼叫，而是改成單一、可重入、可重跑的 `reconcile-llm`。**

這不只會讓 OpenRouter platform key 功能落地，也會把目前 BYOK / Platform 模式切換不一致的根本問題一起解掉。

