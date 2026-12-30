# iClawAgent Platform LLM Key 實作盤點

日期：2026-03-26

## 1. 盤點範圍

本文件針對「iClawAgent System Platform LLM key」相關能力，交叉比對以下三類來源：

- 需求文件（未收錄於此公開版本）
- 架構設計文件：`iclawagent-spec/system-design/*`
- 程式碼實作：`portal-web`、`portal-api`、`backoffice-web`、`backoffice-api`、`orchestrator`、`sidecar`、`shared`、`supabase/migrations`

本次重點回答 6 個問題：

1. 目前系統管理者如何設定 Platform LLM key
2. 能設定什麼 provider 的 key
3. 管理者設定完 Platform LLM key 之後，會員能否切到 Platform Key
4. Platform key 如何支援多使用者情境
5. 會員能否由 BYOK 切到 Platform Key，且是否即時生效到會員的 OpenClaw
6. Platform LLM key 在後台是否有監控，能否查詢會員使用量與模型

---

## 2. 結論摘要

| 問題 | 結論 | 判定 |
| --- | --- | --- |
| 1. 管理者如何設定 Platform LLM key | 目前沒有發現後台 UI、後台 API、資料表或 secrets 對應流程可讓管理者設定「共用 Platform LLM key」 | 不符合預期 |
| 2. 能設定哪些 provider | 設計文件寫到 OpenAI / Anthropic / OpenRouter / MiniMax / NVIDIA NIM，但目前程式碼真正有落地的是 `google` / `openai` / `anthropic` | 部分符合 |
| 3. 會員能否切到 Platform Key | Portal UI/Portal API 可以把 `llm_auth_mode` 切成 `platform`，但沒有完整平台金鑰注入流程，因此功能未完整閉環 | 部分符合 |
| 4. 多使用者支援方式 | 架構上是每位會員一個 Sidecar，做到憑證隔離；但沒有做共用 Platform key 的集中分發、輪替、版本控管 | 部分符合 |
| 5. BYOK 改成 Platform Key 是否即時生效 | 設定值會即時同步到執行中的 instance，但切到 `platform` 時不會同步真正的平台金鑰，甚至可能沿用舊的 BYOK key | 不符合預期 |
| 6. 後台是否可監控用量與模型 | 後台目前只能看到基本設定與 quota 計數，沒有 Platform key 的 token/model/provider 級別監控，也沒有完整告警 | 部分符合 |

整體判斷：

- 目前系統比較接近「BYOK 優先」的實作狀態。
- `platform` 模式已經有 UI、API、同步流程與 Sidecar 參數，但缺少真正的「平台共用 LLM key 管理能力」。
- 設計文件描述的 provider 範圍與營運監控能力，尚未完整落地到程式碼。

---

## 3. 文件預期 vs 程式現況

### 3.1 需求文件的方向

需求文件採 BYOK 優先，平台共用金鑰列為後續項目。因此現況偏向 BYOK-first 並未偏離需求，但「Platform LLM key 已可供管理員實際營運」尚未完成。

### 3.2 設計文件的預期

設計文件對 Platform / Provider / Monitoring 的預期相對完整：

- 設計文件把 LLM provider 寫到 OpenAI、Anthropic、OpenRouter、MiniMax、NVIDIA NIM。
- 設計文件描述了 Portal API -> Orchestrator -> Sidecar `/admin/rotate-key` 的熱更新流程。
- 設計文件也描述 Backoffice 的 instance monitoring、member usage history、analytics、alerts。

但程式碼實況是：

- 熱更新管線本身有做。
- 平台金鑰的「來源、儲存、管理、分發」沒有做完。
- Backoffice 的使用量監控目前仍停留在 quota 計數與基礎會員統計。

---

## 4. 逐題回答

### Q1. 目前系統管理者如何設定 Platform LLM key？

結論：目前看不到正式可用的管理流程。

文件預期：

- 設計文件假設 Sidecar 持有真實 LLM key，Portal/Orchestrator 可透過 `/admin/rotate-key` 熱更新。
- 但設計文件沒有對應到一個已落地的「Backoffice 設定 Platform LLM key」產品流程。

程式現況：

- `member_configs` 只存會員自己的 `llm_provider`、`llm_auth_mode`、`llm_model`、`llm_api_key_enc`，沒有「平台共用 LLM key」資料表。
- `backoffice-api` 目前只有會員查詢、狀態/等級調整（等級由管理員指定）、quota override，沒有 Platform key CRUD API。
- `backoffice-web` 目前也沒有 Platform key 設定頁。
- `orchestrator` 在佈建 Sidecar 時，寫入的 `LLM_API_KEY` 是固定字串 `proxy-managed`，不是真正的平台金鑰。

關鍵證據：

- `supabase/migrations/00001_initial_schema.sql`：只有 `member_configs.llm_api_key_enc`，沒有平台共用 key 儲存結構。
- `packages/backoffice-api/src/routes/members.ts`：僅提供 member/config/quota 查詢與調整。
- `packages/orchestrator/src/services/provision.ts`：Sidecar 環境變數 `LLM_API_KEY` 寫死為 `proxy-managed`。

判定：

- 目前管理者無法透過產品內正式流程設定 Platform LLM key。
- 若硬要注入，只能走內部技術路徑，例如對個別 instance 呼叫 Orchestrator `POST /instances/:id/rotate-key`，但這不是「平台金鑰管理功能」，也不是後台營運流程。

### Q2. 能設定什麼 provider 的 key？

結論：目前真正落地的 provider 只有 `google`、`openai`、`anthropic`。

文件預期：

- 設計文件寫到 OpenAI、Anthropic、OpenRouter、MiniMax、NVIDIA NIM。
- 文件也描述了切換 provider 時透過 Sidecar 熱更新 `upstreamUrl`。

程式現況：

- Portal 設定頁的 provider 清單只有 `google`、`openai`、`anthropic`。
- `shared/src/config.ts` 的 `LLM_PROVIDER_BASE_URLS` 只有三個 provider。
- `orchestrator` 佈建 OpenClaw provider config 時，也只建立 `anthropic`、`openai`、`google`。

關鍵證據：

- `apps/portal-web/src/app/(dashboard)/settings/page.tsx`
- `packages/shared/src/config.ts`
- `packages/orchestrator/src/services/provision.ts`

判定：

- 文件宣稱支援的 OpenRouter、MiniMax、NVIDIA NIM，目前沒有完整實作。
- 反過來說，`google` 是目前程式碼中實際存在且還被設為新會員預設 provider 的實作項。

### Q3. 管理者設定完 Platform LLM key 之後，會員能切到使用 Platform Key？

結論：會員端「可以切模式」，但目前無法確認會真的切到一把有效的平台金鑰。

程式現況：

- 新會員預設就建立成 `llm_auth_mode = "platform"`，且預設 provider 是 `google`。
- Portal 設定頁提供 `Platform Key`、`API Key (BYOK)`、`Codex OAuth` 三種模式。
- Portal API 會把 `llm_auth_mode`、`llm_provider`、`llm_model` 存回 `member_configs`，也會同步到執行中的 instance。

關鍵證據：

- `packages/portal-api/src/routes/auth.ts`：新會員預設 `platform`。
- `apps/portal-web/src/app/(dashboard)/settings/page.tsx`：會員可選 `Platform Key`。
- `packages/portal-api/src/routes/members.ts`：儲存後會同步 auth mode/provider/model。

真正缺口：

- 系統裡沒有看到哪裡會把「平台共用 LLM key」真正注入到 Sidecar。
- 也沒有找到後台設定完後，批次下發到所有或指定會員 instance 的邏輯。

判定：

- 從 UI/API 狀態來看，會員可以切到 `platform`。
- 從實際可用性來看，Platform key 端到端能力未完整實作，因此不能判定為「已符合預期」。

### Q4. Platform key 是如何支援多使用者情境？

結論：目前只做到「每位會員的憑證隔離」，還沒做到「共用平台金鑰的集中管理」。

已實作的部分：

- 架構是 per-user machine。
- 每位會員有自己的 OpenClaw + Sidecar。
- Sidecar 內記憶體持有當前使用的 LLM key，主容器只看到 `proxy-managed` placeholder。

關鍵證據：

- `packages/iclaw-openclaw-proxy/src/env.ts`：Sidecar 啟動時讀取 `LLM_API_KEY`，非 `codex_oauth` 模式下直接使用該 key。
- `packages/iclaw-openclaw-proxy/src/routes/admin.ts`：可對單一 Sidecar 熱更新 key/provider/auth mode。
- `packages/orchestrator/src/services/provision.ts`：每位會員都會得到獨立的 Sidecar 環境變數。

缺少的部分：

- 沒有全域 platform key registry。
- 沒有 platform key versioning/rotation fan-out。
- 沒有「管理者改一把平台 key，所有使用 platform 模式的會員 instance 自動跟著切換」的機制。

判定：

- 多使用者隔離架構是有的。
- 多使用者共用 Platform key 的營運機制還沒有做完。

### Q5. 會員能隨意切換 BYOK 改到 Platform Key 嗎？會及時生效到會員的 OpenClaw 嗎？

結論：介面上可以切，狀態同步也很快，但真正的 credential 切換沒有做完整，甚至有機會沿用舊 BYOK key。

已實作的即時同步：

- 會員儲存設定後，Portal API 會對 running instance 立即同步 auth mode/provider/model。
- 若有輸入新的 BYOK key，Portal API 也會呼叫 `syncApiKeyRotation`，由 Orchestrator 轉發到 Sidecar `/admin/rotate-key`，做到零停機切換。

關鍵證據：

- `packages/portal-api/src/routes/members.ts`
- `packages/portal-api/src/services/config-sync.ts`
- `packages/orchestrator/src/routes/instances.ts`
- `packages/iclaw-openclaw-proxy/src/routes/admin.ts`

實作缺口與風險：

- 會員從 BYOK 切回 `platform` 時，`Portal API` 只會同步 `authMode`，不會下發新的 platform key。
- `sidecar` 的 `setLlmAuthMode()` 只改 mode，不會改 `llmApiKey`。
- `sidecar` 真正送請求時，是直接用目前記憶體裡的 `llmApiKey` 去打上游。

這代表：

- 如果會員原本正在用 BYOK，之後切到 `platform`，執行中的 Sidecar 很可能仍繼續用原本那把 BYOK key。
- 如果 instance 之後重啟，由於 machine env 內預設仍是 `proxy-managed`，又可能退回成 placeholder，而不是有效的平台金鑰。

關鍵證據：

- `packages/portal-api/src/routes/members.ts`：只有 `newApiKey` 存在時才會做 `syncApiKeyRotation`。
- `packages/iclaw-openclaw-proxy/src/env.ts`：`setLlmAuthMode()` 不會改 `llmApiKey`。
- `packages/iclaw-openclaw-proxy/src/routes/proxy.ts`：實際轉發時固定使用 `getLlmApiKey()`。
- `packages/orchestrator/src/services/provision.ts`：預設 `LLM_API_KEY = "proxy-managed"`。
- `packages/orchestrator/src/services/lifecycle.ts`：若 machine env 沒有真正的 key，會保留或回退到 `proxy-managed`。

判定：

- 「設定值」會即時同步。
- 「真正切到 Platform key」這件事目前不可靠，屬於功能缺口，且存在明顯行為風險。

### Q6. Platform LLM key 在後台有監控嗎？能查詢會員的使用量以及模型嗎？

結論：有基礎 quota 視角，但沒有 Platform key 營運所需的 model/token/provider 使用監控。

目前後台看得到的內容：

- 會員設定安全視圖：`LLM Provider`、`LLM Model`、`Auth Mode`、`API Key Status`
- 會員 quota：`daily_used / daily_limit`
- Sidecar quota：`sidecar_daily_used / sidecar_daily_limit`
- 全站 analytics：總會員數、DAU、MAU、等級分布、帳號狀態分布

關鍵證據：

- `apps/backoffice-web/src/app/(admin)/members/[id]/page.tsx`
- `packages/backoffice-api/src/routes/members.ts`
- `apps/backoffice-web/src/app/(admin)/analytics/page.tsx`
- `packages/backoffice-api/src/routes/analytics.ts`
- `packages/iclaw-openclaw-proxy/src/services/quota.ts`
- `packages/gatekeeper/src/services/quota.ts`

目前看不到的內容：

- 依 Platform key 統計的 token usage
- 依會員統計的模型使用量明細
- 依 provider 統計的成本/請求數/失敗率
- 平台金鑰輪替稽核
- 告警規則與通知流程

重要補充：

- 現有的 `daily_used` 與 `sidecar_daily_used` 本質上是 quota request counter，不是 token billing ledger。
- 設計文件中的 Alert Module 也明確寫成 Phase 2。

判定：

- 若問題是「後台有沒有任何觀察能力」，答案是有一些基本資料。
- 若問題是「能不能監控 Platform key 的會員用量與模型」，答案是目前不行。

---

## 5. 關鍵落差整理

### 5.1 Platform key 管理能力尚未落地

- 沒有平台共用 key 的資料模型
- 沒有後台設定入口
- 沒有佈建時注入真實平台 key 的流程
- 沒有全體使用 platform 模式會員的 key 分發/輪替機制

### 5.2 Provider 支援範圍與設計文件不一致

- 設計文件列出 OpenRouter、MiniMax、NVIDIA NIM
- 程式碼目前只支援 `google`、`openai`、`anthropic`

### 5.3 `platform` 模式目前存在執行期行為風險

- BYOK -> Platform 切換時，可能繼續使用舊 BYOK key
- instance 重啟後，可能退回 `proxy-managed` placeholder

這表示目前 `platform` 模式不只是「功能還沒完整」，而是可能出現與畫面設定不一致的實際行為。

### 5.4 監控只到 quota，未到營運可觀測性

- 目前可看到 request count 類 quota
- 但沒有 token/model/provider/cost 維度的追蹤
- 不足以支撐 Platform LLM key 的成本治理與濫用排查

---

## 6. 建議補強方向

### 6.1 若要正式支援 Platform LLM key，至少要補四層

1. 平台金鑰來源層
   - 明確定義平台金鑰存放位置，例如 Fly Secret、KMS、或資料庫加密欄位加上 key version。

2. 後台管理層
   - 提供 Backoffice UI/API 管理 provider、api key、狀態、版本、輪替時間、適用範圍。

3. 執行期分發層
   - 會員切到 `platform` 時，必須真的把對應 provider 的平台 key 注入到 Sidecar。
   - 管理者輪替平台 key 時，必須能 fan-out 到所有使用中的 platform-mode instances。

4. 監控稽核層
   - 記錄 memberId、provider、model、request count、token in/out、cost、error rate、key version。
   - Backoffice 提供 per-member 與 per-platform-key 的查詢視圖。

### 6.2 若短期仍以 BYOK 為主，建議先修正兩個高優先問題

1. 切到 `platform` 時，不可只改 auth mode，必須同步 rotate 成有效的平台 key，否則要阻止切換。
2. 若目前尚未真正支援 Platform key，UI 應避免讓會員誤以為此功能可用。

---

## 7. 最終結論

以目前程式碼來看：

- 「Platform LLM key」比較像是已鋪好部分骨架的功能，而不是已完整可營運的能力。
- 已完成的部分是會員設定欄位、Sidecar 熱更新接口、部分同步流程與後台基礎資訊展示。
- 未完成的關鍵部分是平台共用 key 的管理、注入、分發、輪替與監控。

因此，若直接回答六個問題：

1. 管理者目前沒有正式方式在系統內設定 Platform LLM key。
2. 真正能設定並運作的 provider 目前只有 `google`、`openai`、`anthropic`。
3. 會員可以把設定切成 `platform`，但端到端不保證會用到有效的平台金鑰。
4. 多使用者只做到 per-user credential isolation，尚未做到共用平台金鑰的集中營運。
5. BYOK 改成 Platform Key 的畫面設定會即時同步，但真正憑證切換不可靠，甚至可能沿用舊 BYOK。
6. 後台只有 quota 與基本設定可看，沒有 Platform key 所需的會員使用量與模型監控。

