# Phase 1 需求與設計確認 — 待釐清事項與決策記錄

> **建立日期**：2026-03-18
> **決策更新**：2026-03-20
> **狀態**：✅ 全部議題已決策 ｜ 📝 2026-03-20 行動項目 A1-A10 已執行

我已完整閱讀全部 7 份文件。以下是跨文件交叉比對後發現的衝突、差異與模糊之處，依影響實作的嚴重程度分類。

---

## 一、Critical — 阻塞實作的衝突與矛盾

### 1. `free` 等級每日配額數字衝突：8 vs 12

這是最直接的數據矛盾，不同文件對 `free` 等級（等級由管理員指定）給出不同數值：

| 文件 | 每日額度 |
|------|---------|
| `business-analysis.md` §8.4 | **8 asks/day** |
| `telegram-binding-and-plan-migration.md` §2 | **8 asks/day** |
| `telegram-solution.md` §配額方案 | **12 asks/day** |
| `system-design-feasibility.md` §2.4 範例程式碼 | `dailyLimit: 12` |
| `telegram-sequence-diagrams.md` UC7 | `dailyUsed: 12, dailyLimit: 12` |

**影響**：Gatekeeper 配額檢查的硬編碼值無法確定，Portal 前端顯示也會不一致。

**建議**：統一為一個數值（商業分析較新，建議以 **8** 為準），並同步更新所有涉及的文件。

> ✅ **決策：統一為 8 asks/day**
> 以 `business-analysis.md` 為準。需同步更新 `telegram-solution.md`、`system-design-feasibility.md` §2.4、`telegram-sequence-diagrams.md` UC7 中所有出現 `12` 的地方。

---

### 2. 配額耗盡流程的文件差異

（本節未收錄於此公開版本。）

---

### 3. 等級命名不一致：Plus vs Starter / free vs free_trial

| 文件 | 使用的等級名稱 |
|------|--------------|
| `business-analysis.md` §8.6 | Free / **Plus** / Pro |
| `telegram-binding-and-plan-migration.md` §2 | Free / **Plus** / Pro |
| `system-design-feasibility.md` §4.2 DB Schema | `free_trial` / **`starter`** / `pro` / `enterprise` |
| `telegram-solution.md` §配額方案 | Free / **Starter** / Pro |
| `telegram-sequence-diagrams.md` UC7 | `plan: "free"` (非 `free_trial`) |
| `c4-architecture.md` §Level 1 | Free / Starter / Pro |

**影響**：資料庫 enum、API 回傳值、前端顯示都需要統一名稱。`Plus` 和 `Starter` 是同一個等級嗎？`free` 和 `free_trial` 是同一個嗎？

**建議**：統一為一套命名（例如 DB 層用 `free_trial`/`plus`/`pro`，面向用戶用 Free/Plus/Pro），並在一份文件中明確定義對照表。

> ✅ **決策：統一為 Plus（非 Starter）**
> 統一命名對照表：
>
> | 層級 | `free` 等級 | `plus` 等級 | `pro` 等級 |
> |------|-----------|-------------|---------|
> | **DB enum** | `free_trial` | `plus` | `pro` |
> | **面向用戶** | Free | Plus | Pro |
>
> 需更新 `system-design-feasibility.md` §4.2、`telegram-solution.md`、`c4-architecture.md` 中所有 `starter` → `plus`。

---

### 4. Gatekeeper 路由 Key 格式不一致（新舊策略混雜）

`telegram-binding-and-plan-migration.md`（2026-03-17 新策略）定義：

```
route:platform:{telegramUserId}   ← 共用 Bot
route:byob:{botUsername}           ← BYOB
```

但以下文件仍使用舊格式：

| 文件 | 使用的路由 Key |
|------|--------------|
| `telegram-sequence-diagrams.md` UC1 | `route:bot:{botId}:user:{fromId}` |
| `telegram-sequence-diagrams.md` UC7 | `route:bot:{botId}` |
| `telegram-solution.md` §Gatekeeper 核心處理流程 | `route:bot:${botId}` |
| `system-design-feasibility.md` §2.2 | `route:bot:${botId}` |

**影響**：實作時路由表的 Redis Key 結構無法確定，Gatekeeper 的查詢邏輯會衝突。

**建議**：以 binding 文件為準，將所有其他文件的路由 Key 統一更新。

> ✅ **決策：以 binding 文件為準，更新所有舊格式**
> 統一使用 `route:platform:{telegramUserId}`（共用 Bot）和 `route:byob:{botUsername}`（BYOB）。更新 `telegram-sequence-diagrams.md`、`telegram-solution.md`、`system-design-feasibility.md` 中的舊格式。

---

### 5. config.patch 範例未更新為 Sidecar 模式

`system-design-feasibility.md` §3.11 明確設計了 Inference Proxy Sidecar：

> 主容器 `baseUrl` 指向 `localhost:8080`，`apiKey` 設為 `proxy-managed`。API Key 僅存於 Sidecar。

但 §3.4「常見設定更新範例」仍然展示直接透過 `config.patch` 將 API Key 寫入主容器：

```json5
{ models: { providers: { anthropic: { apiKey: "sk-ant-new-key-here" } } } }
```

同時 C4 架構的 Portal API 設定同步表格存在兩條路徑：
- 「更新 API Key」→ `config.patch` (觸發 restart)
- 「更新 API Key」→ Sidecar `/admin/rotate-key`（零停機）

**影響**：開發者不確定 API Key 更新應走 `config.patch`（會重啟 Gateway 2-3 秒）還是 Sidecar `/admin/rotate-key`（零停機）。

**建議**：明確定義：LLM API Key 更新**一律**走 Sidecar `/admin/rotate-key`；`config.patch` 僅用於非機密設定（model、timezone、skills 等）。更新 §3.4 範例。

> ✅ **決策：API Key 更新一律走 Sidecar `/admin/rotate-key`（零停機）**
> - LLM API Key / Codex OAuth token → Sidecar `/admin/rotate-key`
> - 非機密設定（model、timezone、skills 等）→ `config.patch`
> - 移除 §3.4 中直接透過 `config.patch` 寫入 API Key 的範例

---

### 6. Fly App 架構：Per-User App vs 共用 App

| 文件 | 描述 |
|------|------|
| `system-design-feasibility.md` §4.2 instances 表 | `flyAppName: string` 備註「如 `iclaw-oc-{userId}`」→ 暗示 **per-user App** |
| `system-design-feasibility.md` §5.3 佈建程式碼 | `const FLY_APP = "iclaw-openclaw"` → 使用 **單一共用 App** |
| `security-vulnerability-analysis.md` §1.2 | 指出所有 Machine 在同一 App 下共享 6PN，建議部署到**獨立 Fly App** |
| `c4-architecture.md` §通訊路徑 | `{machine}.vm.{app}.internal:8787` → 假設共用 App |

**影響**：這是架構級決策，影響網路隔離、佈建腳本、成本結構。Per-user App 更安全但管理成本更高，共用 App 更簡單但有橫向移動風險。

**建議**：Phase 1 明確選定一個方案（建議 Phase 1 共用 App + 防火牆規則，Phase 2 評估 per-user App），並統一所有文件。

> ✅ **決策：Phase 1 共用 App + 防火牆規則，Phase 2 評估 per-user App**
> - Phase 1：所有 Machine 部署在同一 Fly App（`iclaw-openclaw`），透過 Machine 內防火牆規則限制入站連線，僅允許 Gatekeeper 和 Orchestrator
> - Phase 2：根據用戶量與安全需求，評估是否遷移至 per-user App 架構
> - 統一 `system-design-feasibility.md` §4.2 instances 表的 `flyAppName` 備註

---

### 7. Gateway 公開端口暴露：安全分析建議移除但設計未更新

`security-vulnerability-analysis.md` §3.1 標記為 **Phase 0 嚴重等級**：

> OpenClaw Gateway 公開暴露於網際網路。建議從 Fly Machine 的 services 移除公開端口映射。

但 `system-design-feasibility.md` §1.4 和 §5.3 的 Fly Machine 配置仍然包含：

```json
"services": [{ "ports": [{ "port": 443 }, { "port": 80 }], "internal_port": 18789 }]
```

同時 §4.3 的健康監控程式碼透過公開端點連線：

```typescript
const ws = new WebSocket(`wss://${instance.endpoint}:18789`);
```

**影響**：如果移除公開端口，健康監控必須改用 6PN 內網。但目前沒有文件描述內網健康檢查的具體設計。

**建議**：更新 Machine 配置移除公開 `services`；健康監控改用 `{machine}.vm.{app}.internal:18789`（6PN）；若 Portal 需要直連 Gateway，需設計替代方案（如透過 Orchestrator 代理）。

> ✅ **決策：按照建議行動**
> - 移除 Fly Machine 配置中的公開 `services` 端口映射
> - 健康監控改用 6PN 內網：`{machine}.vm.{app}.internal:18789`
> - Portal 若需直連 Gateway，透過 Orchestrator 代理

---

## 二、Important — 需要澄清的模糊地帶

### 8. Gatekeeper 如何偵測 Machine 冷啟動狀態？

`telegram-sequence-diagrams.md` UC6 和 `telegram-solution.md` 都描述 Gatekeeper 會偵測 Machine 是否為 stopped，並發送「正在啟動」提示：

```typescript
const machineState = await getMachineState(route.flyAppName, route.flyMachineId);
```

但 **Gatekeeper 的架構定義**（C4 Level 3）只列出 Redis 和 Supabase 作為依賴，**沒有 Fly Machines API 存取權限**。

**需要釐清**：
- Gatekeeper 是否應該直接呼叫 Fly Machines API？（增加耦合）
- 還是在 Redis 路由表中維護 Machine 狀態？（由 Orchestrator 同步）
- 或是改為：Gatekeeper 嘗試轉發，若 timeout 再發送提示？

> ✅ **決策：按照建議行動**
> 需在 system-design 中補充 Gatekeeper 冷啟動偵測機制的具體設計（建議由 Orchestrator 同步 Machine 狀態至 Redis 路由表）。

---

### 9. Redis 與 Supabase 配額同步機制缺失

`security-vulnerability-analysis.md` §2.2 明確指出：

> 文件中未提到任何定期對帳或同步機制。

但截至目前，仍然沒有任何文件定義具體的同步方案。關鍵場景：

- 管理員變更 Supabase 的等級後，Redis `dailyLimit` 如何同步？
- 管理員手動覆寫 Supabase 配額後，Redis 如何得知？
- Redis 重啟後，資料如何重建？

**建議**：在 system-design 中補充 Quota Sync 設計（如：等級變更 → Portal API → 同時寫 Supabase + Redis；加入 cron 對帳 job）。

> ✅ **決策：分兩階段實作**
> - **Phase 1（即時 write-through 同步）**：等級變更時，Portal API 同時寫 Supabase + Redis + 通知 Sidecar `/admin/quota-sync`。設計已補充至 `sidecar-quota-gateway-design.md` §5.4。
> - **Phase 2（cron 對帳 Job）**：每小時比對 Redis 與 Supabase 配額資料，處理管理員覆寫同步、Redis 重啟後重建、不一致告警與自動修復。

---

### 10. Sidecar 對非 OpenAI 格式 Provider 的路由方式不明

`system-design-feasibility.md` §3.11 佈建程式碼只配置了 OpenAI provider 的 `baseUrl`：

```json
models: { providers: { openai: { baseUrl: "http://localhost:8080/v1", apiKey: "proxy-managed" } } }
```

但 Anthropic SDK 使用不同的 API 格式（`/v1/messages` vs `/v1/chat/completions`），且 OpenClaw 通常為不同 provider 使用不同的 SDK 路徑。

**需要釐清**：
- 所有 LLM provider 是否都統一走 OpenAI-compatible 格式？（Sidecar 是否需要做格式轉換？）
- 如果用戶選擇 Anthropic，主容器的 `models.providers.anthropic.baseUrl` 是否也要指向 `localhost:8080`？
- Anthropic SDK 是否支援自訂 `baseUrl`？

> ✅ **決策：按照建議行動**
> 確認 Anthropic SDK `baseUrl` 可行性，並在 system-design §3.11 中補充多 Provider 路由設計。

---

### 11. 多個共用 Bot 的備援與切換策略未定義

多份文件提到維護 2-3 個共用 Bot 防止封禁，但沒有任何文件定義：

- 多個共用 Bot 之間如何分配用戶？（Round-robin？固定分配？）
- 一個 Bot 被封禁後，如何自動切換到備援 Bot？
- 已綁定到被封禁 Bot 的用戶，Deep Link 和路由如何遷移？
- Gatekeeper 如何知道哪些 Bot 是平台共用的？（目前假設是硬編碼在環境變數）

> ✅ **決策：按照建議行動**
> 需定義多共用 Bot 的分配邏輯、封禁偵測、自動切換與路由遷移機制。

---

### 12. Webhook Secret 驗證：安全分析最高優先，但所有程式碼範例均缺失

`security-vulnerability-analysis.md` §4.1 標為 **Phase 0 最高優先級修復**，但以下所有程式碼範例都**沒有**加入驗證邏輯：

- `system-design-feasibility.md` §2.2 Gatekeeper 程式碼
- `telegram-solution.md` Gatekeeper 核心處理流程
- `telegram-binding-and-plan-migration.md` §3.5 Gatekeeper 綁定處理邏輯

**建議**：在上述所有程式碼範例中補充 `X-Telegram-Bot-Api-Secret-Token` 驗證（security 文件已提供範例程式碼），確保 Phase 0 即實作。

> ✅ **決策：按照建議行動**
> 在所有 Gatekeeper 程式碼範例中補充 `X-Telegram-Bot-Api-Secret-Token` 驗證邏輯，Phase 0 即實作。

---

### 13. Platform Bot Token 注入 Machine 的安全問題無解決方案

`security-vulnerability-analysis.md` §1.1 標為 **嚴重**：所有共用 Bot 的 Machine 持有同一個 `PLATFORM_BOT_TOKEN`。建議 Phase 1 前解決。

但至今沒有文件提出具體的**代理發送機制**設計：
- Gatekeeper 代發？需要重新設計回覆流程
- 新建 Reply Proxy 服務？增加架構複雜度
- Phase 1 是否接受此風險？

**建議**：需要一份專門的設計文件描述「Bot Token 代理模式」的具體實作方式，或明確標記為 Phase 1 已知接受的風險。

> ✅ **決策：透過 Gatekeeper Reply Proxy 實現 Bot Token 隔離**
>
> ~~原決策（2026-03-19）：透過擴展 Sidecar 代理 Telegram Bot API。~~
> **更新決策（2026-03-20）**：改由 Gatekeeper Reply Proxy 實現，理由：
> - Sidecar 專注 LLM proxy 單一職責；Telegram Bot API 代理本質上是 Gatekeeper 的職責（已持有 Bot Token 和路由表）
> - `gatekeeper-security-hardening-design.md` §3 已有完整設計（Reply Token + Method 白名單 + chat_id 範圍驗證 + grammY 整合）
> - grammY 原生支援自訂 API root，OpenClaw 端幾乎零改動
>
> 設計要點：
> - Platform Shared Bot Token 僅存在於 Gatekeeper，不注入個別 Machine
> - Gatekeeper 新增 `POST /reply/{botId}` 端點（6PN 內網限定）
> - 每個 Machine 持有 Reply Token（取代 Bot Token），透過 Reply Proxy 代為發送
> - BYOB Bot 在 Phase 1 可繼續直接持有 Token（風險自擔），Phase 2 統一走 Reply Proxy
>
> 詳見 [Gatekeeper 安全強化設計 §3](../security/gatekeeper-security-hardening-design.md)。

---

### 14. Callback Query 是否計入配額？

`security-vulnerability-analysis.md` §2.4 指出此問題未定義。如果所有 callback query 都計入，用戶點擊 Agent 回覆的 Inline Button 會快速耗盡配額。如果都不計入，攻擊者可利用此繞過配額。

**建議**：明確定義規則（如：僅 `message` 類型的 Update 計入配額；`callback_query` 不計入但有獨立的 rate limit）。

> ✅ **決策：Callback Query 計入配額**
>
> ⚠️ **UX 風險提醒**：`free` 等級每日僅 8 asks。若 `callback_query`（用戶點擊 Inline Button，如「設定」、「確認」、「取消」）也計入配額，用戶可能在 3-4 次對話中就耗盡配額（每次對話可能包含 1-2 次按鈕互動）。
>
> **建議後續評估的折衷方案**：若實測發現 UX 問題嚴重，可調整為「僅 `message` 類型的 Update 計入配額；`callback_query` 不計入但有獨立的 rate limit（如每分鐘 30 次）」。

---

## 三、綜合建議：Phase 1 實作前的優先釐清事項

| 優先級 | 議題 | 建議行動 | 決策結果 |
|:------:|------|---------|---------|
| P0 | 每日配額數字（8 vs 12） | 統一決定並更新所有文件 | ✅ 統一為 **8 asks/day** |
| P0 | 等級命名（Plus vs Starter） | 建立統一命名對照表 | ✅ 統一為 **Plus**（DB: `plus`，面向用戶: Plus） |
| P0 | 路由 Key 格式統一 | 以 binding 文件為準，更新所有舊格式 | ✅ 按照建議行動 |
| P0 | Webhook Secret 驗證 | 所有程式碼範例加入驗證邏輯 | ✅ 按照建議行動 |
| P1 | Sidecar vs config.patch 的 API Key 更新路徑 | 明確定義哪些設定走哪條路徑 | ✅ API Key → Sidecar `/admin/rotate-key`（零停機） |
| P1 | Fly App 架構決策 | 決定 Phase 1 用共用 App 或 per-user App | ✅ Phase 1 共用 App + 防火牆，Phase 2 評估 per-user |
| P1 | Gateway 公開端口處理 | 更新 Machine 配置 + 健康檢查路徑 | ✅ 按照建議行動 |
| P1 | Platform Bot Token 注入風險 | 決定是否 Phase 1 接受風險或設計代理機制 | ✅ Gatekeeper Reply Proxy（見 `gatekeeper-security-hardening-design` §3） |
| P1 | Redis-Supabase 配額同步 | 設計具體同步方案 | ✅ Phase 1 write-through 同步；Phase 2 cron 對帳 |
| P2 | Gatekeeper 冷啟動偵測 | 定義機制 | ✅ 按照建議行動 |
| P2 | 多共用 Bot 備援策略 | 定義分配與切換邏輯 | ✅ 按照建議行動 |
| P2 | Sidecar 非 OpenAI Provider 路由 | 確認 Anthropic SDK baseUrl 可行性 | ✅ 按照建議行動 |
| P2 | Callback Query 配額規則 | 明確定義 | ✅ 計入配額（⚠️ 需關注 UX 影響） |

---

## 四、後續行動項目

根據上述決策，需要執行的文件更新與設計補充：

| # | 行動項目 | 影響文件 | 優先級 |
|---|---------|---------|:------:|
| A1 | 將所有 `dailyLimit: 12` 更新為 `8` | `telegram-solution.md`、`system-design-feasibility.md` §2.4、`telegram-sequence-diagrams.md` UC7 | ✅ 已完成 |
| A2 | 將所有 `starter` 更新為 `plus` | `system-design-feasibility.md` §4.2、`telegram-solution.md`、`c4-architecture.md` | ✅ 已完成 |
| A3 | （本項未收錄於此公開版本） | — | ✅ 已完成 |
| A4 | 路由 Key 格式統一 | `telegram-sequence-diagrams.md`、`telegram-solution.md`、`system-design-feasibility.md` §2.2 | ✅ 已完成 |
| A5 | 所有 Gatekeeper 程式碼範例補充 Webhook Secret 驗證 | `system-design-feasibility.md` §2.2、`telegram-solution.md`、`telegram-binding-and-plan-migration.md` §3.5 | ✅ 已完成 |
| A6 | 移除 §3.4 中 API Key 透過 config.patch 的範例，改指向 Sidecar | `system-design-feasibility.md` §3.4、`c4-architecture.md` Portal API 表格 | ✅ 已完成 |
| A7 | 統一 Fly App 架構描述為共用 App + 補充防火牆規則設計 | `system-design-feasibility.md` §4.2/§5.3、`security-vulnerability-analysis.md` §1.2 | ✅ 已完成 |
| A8 | 移除公開端口 + 設計 6PN 內網健康檢查 | `system-design-feasibility.md` §1.4/§4.3/§5.3 | ✅ 已完成 |
| A9 | ~~擴展 Sidecar Telegram Bot API 代理~~ → 已由 `gatekeeper-security-hardening-design` §3 Reply Proxy 設計覆蓋，無需額外設計。`system-design-feasibility.md` §3.11 Credential Isolation 表更新為指向 Reply Proxy | `system-design-feasibility.md` §3.11 | ✅ 已完成 |
| A10 | Phase 1 即時 write-through 配額同步設計（Portal → Supabase + Redis + Sidecar） | `sidecar-quota-gateway-design.md` §5.4（新增） | ✅ 已完成 |
| A11 | 設計 Gatekeeper 冷啟動偵測機制 | `system-design-feasibility.md` / `telegram-solution.md` | P2 |
| A12 | 設計多共用 Bot 備援策略 | `telegram-solution.md` / `telegram-binding-and-plan-migration.md` | P2 |
| A13 | 確認 Anthropic SDK baseUrl + 補充多 Provider Sidecar 路由 | `system-design-feasibility.md` §3.11 | P2 |
| A14 | 補充 Callback Query 配額規則至 Gatekeeper 設計 | `telegram-solution.md`、`system-design-feasibility.md` §2.2 | P2 |