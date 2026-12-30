# iClawAgent Platform OpenRouter Shared Key 設計檢視報告

> 檢視日期：2026-03-26
> 檢視對象：[iClawAgent-platform-openrouter-shared-key-design.md](../system-design/iClawAgent-platform-openrouter-shared-key-design.md)
> 檢視方法：交叉比對設計文件、OpenClaw 源碼、iClawAgent-app 源碼、OpenRouter API 文件
> 關聯文件：
> - [Platform LLM Key 實作盤點](./platform-llm-key-implementation-review-2026-03-26.md)
> - OpenClaw Source Code: `openclaw/`
> - iClawAgent App Source Code: `iclawagent/iclawagent-app/`
> - OpenRouter Quickstart: https://openrouter.ai/docs/quickstart

---

## 1. 總體評價

設計文件品質高，具備以下優點：

- 對 OpenClaw 與 iClawAgent 源碼的研讀準確度極高
- 技術缺口識別完整且有源碼佐證
- 架構決策合理，最大化重用現有骨架
- 安全邊界設計清楚
- 實作清單涵蓋面完整

**總體判定：設計方向正確，可進入實作階段，但有若干技術細節需要調整或補強。**

以下依照「源碼驗證結果」、「設計優勢確認」、「需要修正的技術問題」、「建議補強項目」四個維度逐項說明。

---

## 2. 源碼驗證結果

### 2.1 OpenClaw 原生支援 OpenRouter — 已驗證正確

設計文件第 3.1 節聲明 OpenClaw 內建 `openrouter` provider，經源碼驗證完全正確。

實際源碼結構：

| 設計文件引用 | 實際檔案 | 驗證結果 |
| --- | --- | --- |
| `extensions/openrouter/index.ts` | 存在，`PROVIDER_ID = "openrouter"`，呼叫 `api.registerProvider()` 註冊 | 正確 |
| `extensions/openrouter/provider-catalog.ts` | 存在，`buildOpenrouterProvider()` 設定 `baseUrl: "https://openrouter.ai/api/v1"` | 正確 |
| `docs/providers/openrouter.md` | 存在，文件描述 `openrouter/<provider>/<model>` 格式 | 正確 |

關鍵技術細節驗證：

- OpenRouter 使用 `api: "openai-completions"` 協議，與 OpenAI 相容
- 靜態 model 清單包含 `auto`、`openrouter/hunter-alpha`、`openrouter/healer-alpha`
- 動態 model 透過 `resolveDynamicModel` + `loadOpenRouterModelCapabilities` 從 OpenRouter `/v1/models` API 取得
- 認證方式使用 `OPENROUTER_API_KEY` 環境變數或 auth profiles

### 2.2 OpenRouter model ref 處理方式 — 已驗證正確

設計文件第 3.2 節描述的 model normalization 邏輯，經源碼驗證正確。

`openclaw/src/agents/model-selection.ts` 第 127-133 行：

```typescript
// OpenRouter-native models (e.g. "openrouter/aurora-alpha") need the full
// "openrouter/<name>" as the model ID sent to the API. Models from external
// providers already contain a slash (e.g. "anthropic/claude-sonnet-4-5") and
// are passed through as-is (#12924).
if (provider === "openrouter" && !model.includes("/")) {
  return `openrouter/${model}`;
}
```

Model ref 組合流程驗證：

| iClawAgent 儲存 | defaultModel 組合 | parseModelRef 結果 | 最終 API model ID | 是否正確 |
| --- | --- | --- | --- | --- |
| `provider=openrouter, model=auto` | `openrouter/auto` | provider=openrouter, model=auto | `openrouter/auto` | 正確 |
| `provider=openrouter, model=anthropic/claude-sonnet-4-6` | `openrouter/anthropic/claude-sonnet-4-6` | provider=openrouter, model=anthropic/claude-sonnet-4-6 | `anthropic/claude-sonnet-4-6` | 正確 |
| `provider=openrouter, model=hunter-alpha` | `openrouter/hunter-alpha` | provider=openrouter, model=hunter-alpha | `openrouter/hunter-alpha` | 正確 |

結論：設計文件第 7.4 節「`member_configs` 沿用現有欄位，不新增 schema」的決策是正確的。

### 2.3 iClawAgent 現有架構骨架 — 已驗證正確

設計文件第 3.3 節列舉的關鍵檔案全部存在且角色描述正確。

逐一驗證：

| 檔案 | 設計文件描述 | 源碼實況 | 判定 |
| --- | --- | --- | --- |
| `portal-api/src/routes/members.ts` | Portal API 儲存會員 LLM 設定 | `PATCH /members/me/config` 儲存 llm_* 欄位 + 加密 apiKey + 觸發 sync | 正確 |
| `portal-api/src/services/config-sync.ts` | 碎片化 sync 流程 | 獨立 `syncAuthModeChange`/`syncProviderChange`/`syncApiKeyRotation`/`syncModelChange` | 正確 |
| `orchestrator/src/services/provision.ts` | 佈建 instance | `LLM_API_KEY: "proxy-managed"` hardcoded，只配置 anthropic/openai/google | 正確 |
| `orchestrator/src/services/lifecycle.ts` | instance restart | `startInstance` 不重推 LLM key，只做 legacy patch + Codex token sync | 正確 |
| `sidecar/src/env.ts` | 記憶體持有 LLM key | `llmApiKey` 為 module-level variable，`setLlmCredentials` 做 atomic swap | 正確 |
| `sidecar/src/routes/admin.ts` | Sidecar admin API | 獨立 `/admin/rotate-key`、`/admin/set-auth-mode`、`/admin/set-provider` | 正確 |
| `sidecar/src/routes/proxy.ts` | LLM proxy 轉發 | `forwardToUpstream` 用 `new URL(reqPath, getLlmBaseUrl())` 組合 URL | 正確 |

### 2.4 技術缺口 — 全部已驗證存在

設計文件第 4 節描述的四個技術缺口，逐一驗證：

**缺口 4.1：`platform` 模式沒有真正的平台金鑰來源**

- `supabase/migrations/00001_initial_schema.sql` 確認無 `platform_llm_credentials` 表
- `backoffice-api/src/routes/` 確認無 platform key CRUD API
- `provision.ts` 第 234 行確認 `LLM_API_KEY: "proxy-managed"` 固定值

**缺口 4.2：provision/restart 沒做 runtime credential reconcile**

- `completeProvision` 只做 config.patch、onboard、quota sync、Codex OAuth activation
- `startInstance` 只做 machine start + `patchLegacySidecarCommand` + `syncPendingCodexTokens`
- 無任何 BYOK/platform key 的自動恢復邏輯

**缺口 4.3：member config sync 碎片化**

- `config-sync.ts` 確認四個 sync function 獨立呼叫
- `members.ts` 第 263-297 行確認只有 `newApiKey` 存在時才呼叫 `syncApiKeyRotation`
- `sidecar/env.ts` 第 47-49 行確認 `setLlmAuthMode` 不改 `llmApiKey`

**缺口 4.4：Sidecar upstream URL 拼接問題**

- `proxy.ts` 第 47 行確認 `new URL(reqPath, getLlmBaseUrl())`
- 問題重現：`new URL("/v1/chat/completions", "https://openrouter.ai/api/v1")` 產生 `https://openrouter.ai/v1/chat/completions`，遺失 `/api` 路徑前綴

---

## 3. 設計優勢確認

### 3.1 核心架構決策（第 6.2 節）— 全部合理

| 決策 | 評估 |
| --- | --- |
| 平台金鑰存 DB 而非 Fly Secret | 正確，需要版本管理與輪替追蹤 |
| 真實 key 只在 Orchestrator 解密 → Sidecar 熱注入 | 正確，維持既有 credential isolation 邊界 |
| OpenClaw config 內只保存 `proxy-managed` | 正確，與既有 BYOK 路徑一致 |
| 統一 `reconcile-llm` 流程 | 正確，解決碎片化 sync 根本問題 |
| v1 只支援 `provider = openrouter` | 正確，控制複雜度 |

### 3.2 資料模型設計（第 7 節）— 設計合理

- `platform_llm_credentials` 具備版本化、狀態管理、partial unique index（同一 provider 只允許一筆 active）
- `platform_llm_sync_jobs` + `platform_llm_sync_job_items` 提供完整的 fan-out 追蹤能力
- `member_configs` 沿用現有欄位，不需要 migration 變更

### 3.3 安全設計（第 13 節）— 符合最佳實務

- 真實金鑰只存在於 DB 加密、Orchestrator 解密記憶體、Sidecar 記憶體
- 不寫進 Fly Machine config（避免 platform key 殘留風險）
- audit trail 設計覆蓋金鑰生命週期

### 3.4 OpenRouter attribution headers 透傳（第 11.2 節）— 正確

源碼驗證 `proxy-stream-wrappers.ts` 確認 OpenClaw 的 `createOpenRouterWrapper` 會注入：

- `HTTP-Referer: https://openclaw.ai`
- `X-OpenRouter-Title: OpenClaw`
- `X-OpenRouter-Categories: cli-agent`

Sidecar `proxy.ts` 只剝除 `host`、`connection`、`authorization`、`x-api-key`，上述 headers 可以自然透傳。

---

## 4. 需要修正的技術問題

### 4.1 [Critical] Sidecar URL 修正邏輯需要更嚴謹

**設計文件第 11.1 節提出的 `buildUpstreamUrl` 函式基本正確，但有邊界案例風險。**

設計文件方案：

```typescript
const suffix =
  basePath.endsWith("/v1") && incomingPath.startsWith("/v1")
    ? incomingPath.slice(3)
    : incomingPath;
```

問題：

1. `/v1` 前綴的 dedup 邏輯是 magic string 比對，未來若有其他 provider 的 base path 也包含 `/v1`（如自架 vLLM `http://host:8000/v1`），此邏輯仍然成立，但語義不夠明確。
2. 如果 OpenRouter 未來更改 base path（雖然可能性低），需要同步修改此處。

建議改進方案：

```typescript
function buildUpstreamUrl(reqPath: string, baseUrl: string, requestUrl: string): URL {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, "");
  
  // Sidecar 收到的 reqPath 一律以 /v1 開頭（OpenClaw 內部約定）。
  // 若 upstream 的 basePath 已包含 /v1，剝除 reqPath 的 /v1 前綴避免重複。
  const normalizedReqPath = reqPath.startsWith("/") ? reqPath : `/${reqPath}`;
  const upstreamNeedsStrip = basePath.endsWith("/v1") && normalizedReqPath.startsWith("/v1");
  const suffix = upstreamNeedsStrip ? normalizedReqPath.slice(3) : normalizedReqPath;
  
  base.pathname = `${basePath}${suffix}` || "/";
  base.search = new URL(requestUrl).search;
  return base;
}
```

差異不大，但建議：

- 加上明確的註解說明為什麼做 `/v1` 剝除
- 增加單元測試覆蓋以下案例：
  - OpenAI: `https://api.openai.com` + `/v1/chat/completions` → `https://api.openai.com/v1/chat/completions`
  - OpenRouter: `https://openrouter.ai/api/v1` + `/v1/chat/completions` → `https://openrouter.ai/api/v1/chat/completions`
  - Anthropic: `https://api.anthropic.com` + `/v1/messages` → `https://api.anthropic.com/v1/messages`
  - 自架 vLLM: `http://localhost:8000/v1` + `/v1/chat/completions` → `http://localhost:8000/v1/chat/completions`

### 4.2 [Critical] Orchestrator 解密平台金鑰需要新增 crypto 能力

**設計文件第 7.5 節建議用 `deriveDek("platform:openrouter")` 派生 DEK，方向正確，但需要確認 Orchestrator 具備解密能力。**

現況：

- Portal API 的 `crypto.ts` 使用 `ENCRYPTION_MASTER_KEY` + `memberId` 派生 per-member DEK
- Orchestrator 也有自己的 `crypto.ts`，用於解密 Telegram bot tokens

需要確認的實作路徑：

1. 平台金鑰由 Backoffice API 加密 → 需要在 Backoffice API 中加入 crypto 能力
2. Orchestrator 在 `reconcile-llm` 時解密 → 需要在 Orchestrator crypto 中加入 `deriveDek("platform:openrouter")` 邏輯
3. `ENCRYPTION_MASTER_KEY` 必須在 Portal API、Backoffice API、Orchestrator 三個服務都可用

建議：

- 將 `encrypt`/`decrypt` 函式搬到 `@iclawagent/shared`，接受泛化的 `scope` 參數（`memberId` 或 `"platform:openrouter"`）
- 避免各 package 重複維護 crypto 實作

### 4.3 [Important] Config Patch 需要加入 `openrouter` provider 配置

**設計文件第 9.6 節的 config patch 格式正確，但 `provision.ts` 需要同步調整。**

目前 `provision.ts` 第 417-423 行：

```typescript
models: {
  providers: {
    anthropic: proxyConfig,
    openai: proxyConfig,
    google: proxyConfig,
  },
},
```

當 `llmProvider = "openrouter"` 時，此處沒有建立 `openrouter` 的 provider 配置。

需要的變更：

```typescript
const providerList = ["anthropic", "openai", "google"];
if (llmProvider === "openrouter") providerList.push("openrouter");

const providers = Object.fromEntries(
  providerList.map((p) => [p, proxyConfig])
);
```

同時 `buildModelPatchPayload`（config-sync.ts 第 55-81 行）也需要同步調整，確保 `provider = "openrouter"` 時建立正確的 provider 配置。

### 4.4 [Important] `LLM_PROVIDER_BASE_URLS` 需要加入 OpenRouter

`shared/src/config.ts` 第 96-100 行：

```typescript
export const LLM_PROVIDER_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com",
};
```

設計文件第 14.2 節已正確識別此需求，但需要明確指出：加入 `openrouter: "https://openrouter.ai/api/v1"` 後，`provision.ts` 第 174 行的 fallback 邏輯 `LLM_PROVIDER_BASE_URLS[llmProvider] ?? "https://api.openai.com"` 就會自動取到正確的 base URL。

### 4.5 [Important] Sidecar auth injection 對 OpenRouter 需要使用 Bearer token

目前 `proxy.ts` 第 63-69 行：

```typescript
const authToken = getLlmApiKey();
const provider = getLlmProvider();
if (provider === "anthropic") {
  headers.set("x-api-key", authToken);
} else {
  headers.set("Authorization", `Bearer ${authToken}`);
}
```

OpenRouter 使用 `Authorization: Bearer <key>` 格式（與 OpenAI 相同），因此目前的 else 分支已自動涵蓋 OpenRouter。

但建議在此處加上明確的 provider 判斷註解，並確認 OpenRouter 的 `sk-or-v1-*` 前綴不會被任何中間層誤判為無效 token。

---

## 5. 建議補強項目

### 5.1 [Important] reconcile-llm 應處理 OpenClaw provider catalog 初始化

**OpenClaw 的 `openrouter` 擴充在 catalog.run 中會執行 `resolveProviderApiKey("openrouter")`。**

當 OpenClaw config 中 `models.providers.openrouter.apiKey = "proxy-managed"` 時：

- `resolveProviderApiKey` 會回傳 `"proxy-managed"`（非空字串）
- catalog.run 會產生 provider entry 並使用這個 "假" key
- 但實際 LLM 請求走的是 sidecar proxy，sidecar 會替換真正的 key

此行為在技術上是正確的，因為 OpenClaw 的 openrouter provider 只看到 sidecar proxy 的本地端點，sidecar 會注入真實 key。但建議在文件中明確說明此 "假 key 不會外洩" 的安全保證鏈。

### 5.2 [Important] Fan-out sync 應支援並行執行與限流

設計文件第 10.3 節的 fan-out 流程使用 `loop each instance`，建議：

```typescript
const CONCURRENCY_LIMIT = 10;

async function fanOutReconcile(instanceIds: string[]): Promise<void> {
  const chunks = chunkArray(instanceIds, CONCURRENCY_LIMIT);
  for (const chunk of chunks) {
    const results = await Promise.allSettled(
      chunk.map((id) => reconcileInstanceLlm(id))
    );
    // 記錄每個 instance 的成功/失敗到 sync_job_items
  }
}
```

原因：

- 如果有 100+ platform 模式 instance，逐一執行會導致輪替時間過長
- 但不應無限並行，避免 Orchestrator → Sidecar 的 6PN 流量爆量

### 5.3 [Important] 平台金鑰驗證應在寫入前執行

設計文件第 8.1 節的 `PUT /platform-llm/openrouter` 流程只做 `apiKey` 不為空的驗證。

建議在加密儲存前加上 OpenRouter API 可用性驗證：

```typescript
async function validateOpenRouterKey(apiKey: string, baseUrl: string): Promise<boolean> {
  const res = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  return res.ok;
}
```

原因：

- 避免儲存無效金鑰後觸發全體 fan-out sync，導致所有 platform 模式 instance 拿到無效 key
- OpenRouter `/models` API 是輕量讀取操作，適合做 key 有效性驗證

### 5.4 [Moderate] instance 重啟後的 reconcile 時序問題

設計文件第 10.4 節要求 `lifecycle.startInstance()` 自動重跑 `reconcile-llm`。

需要注意的時序問題：

1. `startInstance` 目前會先 `machines.start()` → `waitForState("started")` → 更新 DB
2. Sidecar 啟動時從環境變數讀取 `LLM_API_KEY = "proxy-managed"`
3. 如果 reconcile-llm 在 sidecar 完全就緒前觸發，sidecar 的 admin API 可能還沒 ready

建議的時序：

```
machines.start()
  → waitForState("started")
  → wait for sidecar health check
  → reconcile-llm (POST /admin/reconcile-llm)
  → updateStatus("running")
```

### 5.5 [Moderate] OpenRouter rate limit 與 error 應轉為可觀測事件

設計文件第 17.1 節提到「單把 shared key 的 blast radius 大」。

建議在 Sidecar proxy 中增加：

1. 解析 OpenRouter 回傳的 `x-ratelimit-remaining`、`x-ratelimit-reset` headers
2. 解析 response body 中的 `usage.cost`、`usage.total_tokens`
3. 將這些數據寫入結構化日誌或推送到 Redis 供 Orchestrator/Backoffice 讀取
4. 當 rate limit 剩餘 < 閾值時，記錄 warning 級別日誌

此為 v1 可選但強烈建議的可觀測性改進。

### 5.6 [Moderate] Portal UI platform mode 切換的前端驗證

設計文件第 8.3 節描述 Portal UI 行為，建議補充：

1. 切換到 `platform` 模式前，前端應呼叫 API 確認是否有 active platform credential
2. 若無 active credential，應顯示「平台金鑰尚未設定，請聯繫管理員」，而非允許切換後進入不可用狀態
3. Portal API 的 `PATCH /members/me/config` 也應在後端做同樣的前置檢查

### 5.7 [Low] `platform_llm_credentials` 的 partial unique index 語法

設計文件第 7.1 節描述需要 partial unique：同一 provider 只允許一筆 `status = 'active'`。

Supabase (PostgreSQL) 的正確語法：

```sql
CREATE UNIQUE INDEX uq_platform_llm_credentials_active
  ON platform_llm_credentials (provider)
  WHERE status = 'active';
```

這是 PostgreSQL 標準 partial unique index，Supabase 完全支援。建議在 migration SQL 中明確使用此語法。

### 5.8 [Low] `deriveDek` scope 命名規範

設計文件建議使用 `deriveDek("platform:openrouter")` 作為平台金鑰的 DEK scope。

建議統一 scope 命名規範：

| 使用場景 | scope | 說明 |
| --- | --- | --- |
| 會員 BYOK key | `memberId`（UUID） | 既有邏輯，不變 |
| 平台 OpenRouter key | `platform:openrouter` | 固定字串 |
| 未來其他平台 provider | `platform:{provider}` | 擴充規則 |

並在 `shared` package 中定義 scope 組合函式：

```typescript
export function platformCredentialScope(provider: string): string {
  return `platform:${provider}`;
}
```

---

## 6. 設計文件與源碼之間的差異記錄

### 6.1 provision.ts config.patch 中的 provider 清單

| 設計文件描述 | 源碼現況 | 影響 |
| --- | --- | --- |
| 第 9.6 節：config.patch 應包含 `openrouter` provider | 目前 provision.ts 只建立 `anthropic`、`openai`、`google` | 新建 openrouter instance 時，OpenClaw 不會有 openrouter provider config |

**必須修改 provision.ts，在 `llmProvider = "openrouter"` 時加入 openrouter provider 配置。**

### 6.2 Sidecar env.ts 的預設值

| 欄位 | 設計文件假設 | 源碼實際預設 | 影響 |
| --- | --- | --- | --- |
| `llmProvider` | 未特別提及 | `"openai"` | 無影響，reconcile 會覆蓋 |
| `llmAuthMode` | 未特別提及 | `"platform"` | 無影響，reconcile 會覆蓋 |
| `llmBaseUrl` | 未特別提及 | `"https://api.openai.com"` | 若 reconcile 失敗，platform mode 的 sidecar 會 fallback 到 OpenAI URL |

建議：在 sidecar 的 `forwardToUpstream` 中加入 log，當 `llmApiKey === "proxy-managed"` 且 `llmAuthMode === "platform"` 時輸出 warning，表示 platform key 尚未注入。

### 6.3 Codex OAuth deactivation 在 auth mode 切換時的行為

`config-sync.ts` 第 163-181 行：

```typescript
export async function syncAuthModeChange(memberId, authMode) {
  if (authMode !== "codex_oauth") {
    try {
      await orch.deactivateCodexOAuth(instance.id);
    } catch { /* non-fatal */ }
  }
  await withRetry("syncAuthModeChange", () =>
    orch.setAuthMode(instance.id, authMode),
  );
}
```

設計文件的 `reconcile-llm` 應涵蓋此邏輯：當 `platform` 模式的 reconcile 執行時，若先前是 `codex_oauth` 模式，需要先清理 auth profiles。

---

## 7. 實作優先順序建議

基於技術依賴關係，建議以下實作順序：

### Phase 1：基礎設施（可平行）

| 工作項 | 依賴 | 建議優先度 |
| --- | --- | --- |
| Supabase migration：建立 `platform_llm_credentials`、`sync_jobs`、`sync_job_items` | 無 | P0 |
| `shared/config.ts`：加入 `openrouter` base URL | 無 | P0 |
| `shared` 加入 `platformCredentialScope()` + 泛化 crypto | 無 | P0 |
| Sidecar `proxy.ts`：修正 `buildUpstreamUrl` 邏輯 + 單元測試 | 無 | P0 |

### Phase 2：核心流程

| 工作項 | 依賴 | 建議優先度 |
| --- | --- | --- |
| Sidecar：新增 `POST /admin/reconcile-llm` 原子更新端點 | Phase 1 | P0 |
| Orchestrator：新增 `runtime-llm-reconcile.ts` | Phase 1 + Sidecar endpoint | P0 |
| Orchestrator：`provision.ts` 加入 openrouter provider config | Phase 1 | P0 |
| Backoffice API：`platform-llm.ts` CRUD + sync trigger | Phase 1 | P1 |

### Phase 3：產品介面

| 工作項 | 依賴 | 建議優先度 |
| --- | --- | --- |
| Backoffice Web：Platform LLM 管理頁面 | Backoffice API | P1 |
| Portal API：`members.ts` 改用 `reconcileLlmRuntime()` | Orchestrator reconcile | P1 |
| Portal Web：platform mode UI 鎖定 + model allowlist | Portal API | P1 |

### Phase 4：收尾

| 工作項 | 依賴 | 建議優先度 |
| --- | --- | --- |
| Orchestrator：`lifecycle.ts` 加入 restart reconcile | Phase 2 | P1 |
| 既有 platform 會員資料修正 migration | Phase 2 + 3 | P2 |
| 端對端整合測試 | 全部 | P1 |

---

## 8. 風險評估

### 8.1 已識別風險（設計文件已提及）

| 風險 | 嚴重度 | 緩解措施 |
| --- | --- | --- |
| 單把 shared key blast radius | 高 | v2 考慮 per-member child key |
| 共用信用額度與 rate limit | 中 | v1 依賴 sidecar quota 限制每日請求數 |
| 缺乏完整 cost analytics | 中 | v2 解析 OpenRouter `usage.cost` |

### 8.2 新增識別風險

| 風險 | 嚴重度 | 說明 | 緩解建議 |
| --- | --- | --- | --- |
| 平台金鑰輪替期間的 race condition | 中 | fan-out 過程中部分 instance 用新 key、部分用舊 key | 確保 sync job 完成前舊 key 仍有效（不立即 revoke） |
| Orchestrator 成為 single point of failure | 中 | 所有 reconcile 流量經過 Orchestrator | 確保 Orchestrator 有 HA 部署或 retry 機制 |
| OpenRouter API 不可用時的 graceful degradation | 中 | 如果 OpenRouter 本身下線，所有 platform instance 受影響 | Sidecar 回傳 502 + 結構化 error，前端顯示明確訊息 |
| reconcile-llm 在 sidecar 尚未就緒時觸發 | 低 | instance restart 後 sidecar 需要時間啟動 | 加入 health check 等待 + retry |

---

## 9. 結論

### 9.1 設計文件整體評分

| 維度 | 評分 | 說明 |
| --- | --- | --- |
| 源碼研讀準確度 | ★★★★★ | 所有引用的檔案路徑、函式名稱、行為描述均經源碼驗證正確 |
| 技術缺口識別 | ★★★★★ | 四個缺口全部存在且描述準確 |
| 架構適配度 | ★★★★☆ | 方向完全正確，少數技術細節需要調整（URL fix、crypto 共享、provision config） |
| 安全設計 | ★★★★★ | credential isolation 邊界清楚，不引入新的洩漏面 |
| 可擴充性 | ★★★★☆ | schema 支援多 provider 擴充，但 fan-out 效能與可觀測性仍有改進空間 |
| 實作可行性 | ★★★★☆ | 改動量可控，但需確保 crypto 共享、provision config、lifecycle reconcile 三項前置修改到位 |

### 9.2 最終建議

1. **設計方向完全正確**，可進入實作。核心思路——讓 OpenClaw 跑在原生 `openrouter` provider 上、以 sidecar 隔離真實 key、以 reconcile-llm 統一所有 sync 路徑——是在現有架構上成本最低、風險最小的做法。

2. **實作前務必完成四項前置修改**：
   - Sidecar URL 拼接修正（影響所有 provider，非僅 OpenRouter）
   - `LLM_PROVIDER_BASE_URLS` 加入 openrouter
   - `provision.ts` config.patch 動態包含 openrouter provider
   - crypto 模組泛化到 shared package

3. **reconcile-llm 是本設計最有價值的產出**，它不只解決 OpenRouter platform key 的需求，也一併修復了現有 BYOK/platform 模式切換不一致的根本問題。建議優先實作此流程，再疊加 Backoffice 管理介面。

---

## 附錄 A：源碼引用索引

| 引用 | 路徑 |
| --- | --- |
| OpenRouter extension entry | `openclaw/extensions/openrouter/index.ts` |
| OpenRouter provider catalog | `openclaw/extensions/openrouter/provider-catalog.ts` |
| Model ref normalization | `openclaw/src/agents/model-selection.ts:110-134` |
| OpenRouter stream wrappers | `openclaw/src/agents/pi-embedded-runner/proxy-stream-wrappers.ts:97-117` |
| Sidecar env state | `iclawagent-app/packages/iclaw-openclaw-proxy/src/env.ts` |
| Sidecar proxy | `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts` |
| Sidecar admin | `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts` |
| Config sync | `iclawagent-app/packages/portal-api/src/services/config-sync.ts` |
| Member config API | `iclawagent-app/packages/portal-api/src/routes/members.ts` |
| Provision service | `iclawagent-app/packages/orchestrator/src/services/provision.ts` |
| Lifecycle service | `iclawagent-app/packages/orchestrator/src/services/lifecycle.ts` |
| Shared config | `iclawagent-app/packages/shared/src/config.ts` |
| Crypto module | `iclawagent-app/packages/portal-api/src/services/crypto.ts` |
| DB schema | `iclawagent-app/supabase/migrations/00001_initial_schema.sql` |
