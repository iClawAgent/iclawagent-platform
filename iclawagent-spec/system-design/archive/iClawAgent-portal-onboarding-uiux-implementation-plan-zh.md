# iClawAgent Portal Onboarding UI/UX 重設計實作計畫

> 日期：2026-03-25
> 狀態：Proposed
> 範圍：`iclawagent-app/apps/portal-web`、`packages/portal-api`、`packages/orchestrator`、`packages/shared`
> 主要參考文件：
> - `system-design/iClawAgent-e2e-flow-specification.md`
> - `system-design/telegram-binding-and-plan-migration.md`
> - `system-design/telegram-integration-architecture.md`
> - `system-design/iClawAgent-llm-integration-overview.md`
> - `system-design/iClawAgent-codex-oauth-hybrid-architecture.md`
> - `requirement/user-journey-error-paths.md`
> 目前 portal 相關入口頁：
> - `apps/portal-web/src/app/(dashboard)/settings/page.tsx`
> - `apps/portal-web/src/app/(dashboard)/telegram/page.tsx`
> - `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx`

---

## 1. 本次要實作出的 UI/UX

### 1.1 問題摘要

目前 onboarding 被切散在三個不同頁面：

- `Settings`：LLM provider、auth mode、API key、Codex OAuth
- `Telegram`：official bot / BYOB、BYOB token、deep link 產生
- `Dashboard`：create instance

這導致四個 UX 問題：

1. 新會員不知道正確設定順序。
2. 系統在建立信心之前，就先要求會員做偏技術性的選擇。
3. `Create Instance` 雖然是實際使用前的必要步驟，卻被感知成額外的管理工作。
4. Portal 沒有清楚引導使用者從「註冊完成」走到「成功在 Telegram 發出第一則訊息」。

### 1.2 目標體驗

新的體驗應該是「引導式設定流程」，而不是「控制台式的功能尋找」。

目標成果：

1. 使用者登入。
2. 使用者進入專屬的 `/setup` onboarding 頁，而不是一般 dashboard。
3. 使用者在單一流程中完成三個引導步驟：
   - Step 1：選擇 AI access method
   - Step 2：連接 Telegram
   - Step 3：等待 workspace 就緒
4. 系統在 Step 1 完成後，背景自動開始準備 instance。
5. UI 會在背景條件滿足時自動前進，尤其是 Telegram 綁定與 instance readiness。
6. 全部完成後，系統只給一個清楚 CTA：打開 Telegram 開始聊天。

### 1.3 體驗原則

1. 每一步只保留一個主要行動。
2. 推薦路徑必須永遠最明顯。
3. 進階選項可以存在，但要採用 progressive disclosure。
4. 背景作業必須可見，不能靜默發生。
5. 使用者必須隨時知道：
   - 哪些已完成
   - 現在系統正在做什麼
   - 下一步該做什麼
6. 既有 dashboard/settings 頁面保留作為「進階管理」，不再作為 first-run 體驗。

### 1.4 視覺方向

沿用目前的 shadcn-style component 系統，但 onboarding shell 改為更明確的「calm operations concierge」風格：

- 以 light-first 為主，不做 dark-first
- 使用溫和中性色背景，搭配一個明亮 accent color 表現 progress / success
- 標題層級比目前 dashboard 更大
- 強化 step hierarchy
- Desktop 使用 sticky progress rail
- Mobile 使用 sticky bottom CTA
- 只有 status、ETA、bot username、deep link 使用 mono accent

建議設計 token：

- Primary accent：teal / cyan 系
- Success accent：emerald
- Warning accent：amber
- 字體組合：`Manrope` 或 `Space Grotesk` 作為 UI font，`JetBrains Mono` 作為狀態文字

### 1.5 建議畫面

#### A. Setup Shell

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ iClawAgent Setup                                     About 2 mins to setup │
│ Make 3 decisions. We will prepare the rest in the background.              │
├──────────────────┬──────────────────────────────────────────────────────────┤
│ 01 AI Access     │ Choose how your agent will think                        │
│ ✓ Completed      │                                                          │
│ 02 Telegram      │ [Recommended] Platform token                            │
│ ● Current        │ Fastest way to get started                               │
│ 03 Workspace     │                                                          │
│ ○ Preparing      │ [ Platform token ] [ API Key (BYOK) ] [ OpenAI Codex ] │
│                  │                                                          │
│ Live Summary     │ When you continue, we will start preparing your         │
│ - Official Bot   │ workspace in the background.                            │
│ - Region: iad    │                                         [Save & Continue]│
└──────────────────┴──────────────────────────────────────────────────────────┘
```

#### B. Telegram Step

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Step 2 of 3  Connect Telegram                                              │
│                                                                             │
│ [Recommended] Use official bot                                             │
│ @example_shared_bot                                                   │
│ One tap to start. We generate the deep link automatically.                 │
│                                                                             │
│ [ Official Bot ]    [ Bring Your Own Bot ]                                 │
│                                                                             │
│ Deep Link                                                                   │
│ https://t.me/example_shared_bot?start=xxxxxx [Copy] [Open Telegram]   │
│ Waiting for Telegram confirmation... auto-refreshing                        │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### C. Workspace Progress Step

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Workspace is being prepared                                                │
│                                                                             │
│ [███████░░░░] 68%                                                          │
│ Stage: Starting OpenClaw                                                   │
│ ETA: usually 30-90 seconds, but first cold start may take longer           │
│                                                                             │
│ While you wait                                                             │
│ - Open Telegram                                                            │
│ - We will move you forward automatically once everything is ready          │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### D. Success State

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Your AI agent is ready                                                     │
│ Telegram connected and workspace prepared                                  │
│                                                                             │
│ Try one of these in Telegram:                                              │
│ - "Summarize my unread messages"                                           │
│ - "Help me draft a reply"                                                  │
│ - "Start a new workspace note"                                             │
│                                                                             │
│ [Open Telegram]  [Go to Dashboard]                                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.6 Mobile 行為

在 mobile 上，左側 progress rail 改為：

- 上方 3-step progress pill row
- 底部 sticky action bar
- 將 live summary 收進 accordion

Onboarding 頁需要能單手操作：

- 大型 tap target
- 不使用細小 inline link 當主行動
- deep link 旁提供 copy button
- 成功後自動 scroll 到下一個 active section

### 1.7 文案方向

用 plain language 取代純系統名詞：

- 用「Choose AI access」取代只寫「LLM Configuration」
- 用「Connect Telegram」取代只寫「Telegram Settings」
- 用「Prepare your workspace」取代只寫「Create Instance」

同時保留進階使用者需要的 technical sublabel：

- Platform token
- API Key (BYOK)
- OpenAI Codex OAuth
- Official Bot
- Bring Your Own Bot (BYOB)

---

## 2. 資訊架構與導覽

### 2.1 新的 Route Structure

建議路由：

- `/setup` — first-run onboarding
- `/dashboard` — onboarding 後的操作首頁
- `/settings` — onboarding 後的進階 AI 設定
- `/telegram` — onboarding 後的進階 Telegram 管理

### 2.2 Redirect 規則

1. Login 預設 redirect 由 `/dashboard` 改為 `/setup`。
2. Auth callback 預設 redirect 由 `/dashboard` 改為 `/setup`。
3. 若 onboarding 已完成，`/setup` 直接 redirect 到 `/dashboard`。
4. 若 onboarding 未完成，進入 `/dashboard` 時可採：
   - 硬性 redirect 到 `/setup`
   - 或顯示 incomplete setup banner 與 resume CTA

建議：

- 對 first-run 會員採用 hard redirect
- rollout 後對部分已配置但未完成的舊會員使用 resume banner

### 2.3 Rollout 後 Legacy 頁面定位

現有頁面不刪除，改為 post-onboarding 管理頁：

- `Settings`：之後修改 AI provider/model/auth
- `Telegram`：之後切換 official bot / BYOB
- `Dashboard`：之後查看 instance 狀態與操作控制

這樣可以保留現有程式碼，同時把 onboarding UX 與長期帳號管理體驗解耦。

---

## 3. 建議設定流程

### 3.1 Step 完成規則

| Step | Complete 條件 |
|------|---------------|
| AI Access | `llm_auth_mode` 合法且已儲存；若為 `api_key`，有效 key 已儲存；若為 `codex_oauth`，OAuth 已連接 |
| Telegram | bot mode 已選定；若為 BYOB，token 已驗證並儲存；`telegram.status.linked = true` |
| Workspace | instance 已存在且不是失敗中的 provisioning；`running` 或 `stopped` 都可視為 onboarding 可完成的 ready 狀態 |

### 3.2 Flowchart

```mermaid
flowchart LR
    Login["Login / Auth Callback"] --> Setup["/setup"]
    Setup --> Step1["Step 1: AI Access"]
    Step1 --> Save1["Save AI choice"]
    Save1 --> Ensure["Auto ensure instance"]
    Ensure --> Step2["Step 2: Telegram"]
    Step2 --> Official["Official Bot"]
    Step2 --> BYOB["BYOB"]
    Official --> DeepLink["Generate / show deep link"]
    BYOB --> BotToken["Validate bot token"]
    BotToken --> DeepLink
    DeepLink --> Poll["Poll Telegram binding status"]
    Ensure --> Progress["Poll provisioning progress"]
    Poll --> CompleteCheck{"Telegram linked?"}
    Progress --> CompleteCheck2{"Instance ready?"}
    CompleteCheck --> Done{"Both done?"}
    CompleteCheck2 --> Done
    Done -->|Yes| Success["Success screen"]
    Success --> Dashboard["/dashboard"]
```

### 3.3 Step 1：AI Access

呈現 3 張卡片：

1. Platform token
2. API Key (BYOK)
3. OpenAI Codex OAuth

行為：

- `Platform token`
  - 顯示 provider + model selector
  - 標記為 recommended
  - 儲存後立刻背景觸發 `ensure instance`
- `API Key (BYOK)`
  - 顯示 provider selector + key input
  - 驗證成功才算 step 完成
  - 儲存後立刻背景觸發 `ensure instance`
- `OpenAI Codex OAuth`
  - 若尚無 instance，setup flow 應先 auto-create / ensure 一個
  - 當 instance 夠 ready 後，再啟動 device code flow
  - 不要把原始 `no_running_instance` error 暴露給使用者

### 3.4 Step 2：Telegram

呈現 2 張卡片：

1. Official Bot (`@example_shared_bot`) — recommended
2. Bring Your Own Bot (BYOB)

行為：

- Official bot
  - 說明為什麼它最簡單
  - 進入 step 時自動產生 deep link
  - 顯示 open / copy button
  - 每幾秒 poll 一次 `/telegram/status`
- BYOB
  - 展開成 3 段式引導：
    1. 透過 BotFather 建 bot
    2. 貼上 bot token
    3. 產生 deep link 並開啟 bot
  - 只有 token 驗證成功後，才顯示 deep link 區塊

### 3.5 Step 3：Workspace

這一步主要是 status-driven，不是 form-driven。

應顯示：

- provisioning progress
- 當前 stage label
- 預估等待時間區間
- failure 時的 retry button
- 若 provisioning 超出正常時間，顯示背景說明

重要 UX 規則：

- 若 instance 在使用者仍停留於 Telegram step 時就已 ready，不要強迫跳到獨立 blocking page。
- 應在 progress rail 中將 Step 3 標記為「already ready」，等 Telegram 綁定完成後直接解鎖 success state。

---

## 4. Create Instance 策略建議

### 4.1 可選方案

| Option | 說明 | UX | 成本風險 | Verdict |
|--------|------|----|----------|---------|
| A | 保留手動 `Create Instance` 作為最後獨立操作 | 最慢 | 最低 | 不建議 |
| B | Step 1 儲存後立刻 auto-create / ensure instance | 平衡最佳 | 中等 | 建議採用 |
| C | 註冊後尚未設定前就立即 auto-create | 表面最快 | 最高 | 不建議 |

### 4.2 建議方案

選擇 **Option B**。

理由：

1. Instance config 依賴 Step 1 的 LLM 選擇。
2. 大多數完成 Step 1 的使用者，接著就會繼續走 Telegram。
3. Provisioning 可與 Telegram 綁定並行，降低感知等待。
4. 能避免 `Create Instance` 被理解成困惑的額外管理動作。

### 4.3 Auto-created Incomplete Accounts 的 Cleanup 策略

建議 cleanup policy：

1. `provisioning` 超過 20 分鐘
   - mark failed
   - destroy machine + volume
   - UI 顯示 retry CTA
2. `platform` 或 `api_key` onboarding，instance ready，但沒有 Telegram link、沒有 first message，且 age > 24 hours
   - destroy machine + volume
   - 保留 member config 與 onboarding state
3. Telegram linked 但沒有 first message，且 age > 72 hours
   - 只 stop machine
   - 保留 volume
4. Onboarding completed
   - 不自動 destroy
   - 使用正常 auto-stop / auto-start lifecycle

### 4.4 Codex OAuth 的重要注意事項

目前架構中，Codex OAuth 的 active runtime state 主要存在 instance/sidecar filesystem，只有 activation 過程中的暫存 token 存在 Redis。

因此：

- **對已完成 Codex OAuth 的未完成 onboarding 使用者，不應直接 auto-destroy volume**，除非先重設 token persistence 設計。
- 對這一群使用者，cleanup 應先採 `stop only`，直到有 durable 的 central token vault。

這是重要的實作限制，必須反映在 cleanup job 設計內。

---

## 5. 架構調整

### 5.1 High-Level Architecture

```mermaid
flowchart TB
    subgraph Web["Portal Web"]
        SetupPage["/setup page"]
        SetupShell["Setup shell"]
        StepLLM["LLM step"]
        StepTelegram["Telegram step"]
        StepWorkspace["Workspace status step"]
        useOnboarding["useOnboarding()"]
    end

    subgraph API["Portal API"]
        OnboardingRoute["/onboarding/state"]
        ExistingRoutes["existing member / telegram / instance routes"]
    end

    subgraph Runtime["Provisioning Runtime"]
        Orchestrator["Orchestrator"]
        Redis["Redis"]
        DB["Supabase"]
        Fly["Fly Machines"]
        Gatekeeper["Gatekeeper"]
    end

    SetupPage --> SetupShell
    SetupShell --> StepLLM
    SetupShell --> StepTelegram
    SetupShell --> StepWorkspace
    SetupPage --> useOnboarding
    useOnboarding --> OnboardingRoute
    OnboardingRoute --> ExistingRoutes
    ExistingRoutes --> DB
    ExistingRoutes --> Redis
    ExistingRoutes --> Orchestrator
    Orchestrator --> Fly
    Gatekeeper --> DB
    Gatekeeper --> Redis
```

### 5.2 建議新增的資料模型

新增獨立 onboarding state table：

`member_onboarding_states`

建議欄位：

- `member_id` PK
- `status` (`not_started`, `in_progress`, `completed`, `abandoned`)
- `current_step` (`llm`, `telegram`, `workspace`, `done`)
- `llm_completed_at`
- `instance_requested_at`
- `instance_ready_at`
- `telegram_mode`
- `telegram_linked_at`
- `first_message_at`
- `completed_at`
- `last_seen_at`
- `created_at`
- `updated_at`

值得拆成獨立 table 的原因：

1. redirect logic 更單純
2. analytics funnel 更好做
3. cleanup targeting 更可靠
4. resume onboarding UX 更穩定

### 5.3 建議的 Instance Progress Model

目前 instance API 只暴露 coarse status。

若要做真的 progress bar，建議擴充 instance progress，方式可二選一：

- 直接在 `instances` 新增欄位
- 建立獨立的 `instance_provision_jobs` table

最少需要的欄位：

- `stage`
- `progress_percent`
- `status_message`
- `started_at`
- `finished_at`
- `error_code`
- `updated_at`

建議 stage enum：

- `queued`
- `creating_volume`
- `creating_machine`
- `waiting_for_machine`
- `onboarding_openclaw`
- `patching_config`
- `syncing_auth`
- `ready`
- `failed`

---

## 6. API 設計

### 6.1 最低限度建議新增 Endpoint

新增：

`GET /onboarding/state`

Response 範例：

```json
{
  "status": "in_progress",
  "currentStep": "telegram",
  "llm": {
    "complete": true,
    "authMode": "platform",
    "provider": "google",
    "model": "gemini-2.0-flash"
  },
  "telegram": {
    "complete": false,
    "botType": "platform",
    "botUsername": "example_shared_bot",
    "linked": false,
    "deepLinkUrl": "https://t.me/example_shared_bot?start=..."
  },
  "instance": {
    "exists": true,
    "id": "inst_xxx",
    "status": "provisioning",
    "stage": "patching_config",
    "progressPercent": 68,
    "etaSec": 35,
    "errorCode": null
  }
}
```

此 endpoint 應負責聚合既有資訊來源，而不是讓 frontend 自己編排 4-6 個 request。

### 6.2 可重用的既有 Endpoint

盡量沿用目前 endpoint：

- `PATCH /members/me/config`
- `POST /members/me/codex-oauth/device-start`
- `GET /members/me/codex-oauth/device-poll`
- `GET /telegram/status`
- `POST /telegram/link`
- `POST /telegram/byob`
- `DELETE /telegram/byob`
- `POST /instances`
- `GET /instances`
- `GET /instances/:id`

### 6.3 可選的 Convenience Endpoint

新增：

`POST /onboarding/instance/ensure`

行為：

- 若會員已有 instance，直接回傳該 instance
- 若尚無，建立新的 instance
- 不要讓 frontend 把 `409 instance_already_exists` 當作正常流程自己解釋

這會讓 onboarding UI 乾淨很多。

---

## 7. Frontend 實作計畫

### 7.1 建議新增檔案

- `apps/portal-web/src/app/setup/page.tsx`
- `apps/portal-web/src/components/onboarding/setup-shell.tsx`
- `apps/portal-web/src/components/onboarding/step-llm.tsx`
- `apps/portal-web/src/components/onboarding/step-telegram.tsx`
- `apps/portal-web/src/components/onboarding/step-workspace.tsx`
- `apps/portal-web/src/components/onboarding/step-complete.tsx`
- `apps/portal-web/src/components/onboarding/progress-rail.tsx`
- `apps/portal-web/src/hooks/use-onboarding.ts`
- `apps/portal-web/src/lib/onboarding.ts`

### 7.2 建議修改的既有檔案

- `apps/portal-web/src/app/login/page.tsx`
  - 預設 redirect 改成 `/setup`
- `apps/portal-web/src/app/auth/callback/route.ts`
  - fallback redirect 改成 `/setup`
- `apps/portal-web/src/lib/api.ts`
  - 新增 onboarding endpoint client
- `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx`
  - 新增 resume setup banner 或 redirect logic
- `apps/portal-web/src/app/globals.css`
  - 新增 onboarding 專用 token / layout polish

### 7.3 Frontend State 規則

Setup page 應該以 state-driven 為主，而不是 route-driven per step。

建議 client 行為：

1. 載入 `onboarding/state`
2. 由 server state 推導 active step
3. step action 採 optimistic save
4. 在以下狀況進行 polling：
   - Codex OAuth pending
   - Telegram binding pending
   - instance provisioning pending
5. 當 step completion 狀態變為 true 時，自動前進

### 7.4 Error Mapping

| Error | UI handling |
|------|-------------|
| invalid API key | inline field error，停留在 Step 1 |
| `no_running_instance` during Codex OAuth | 不暴露 raw error；先 ensure instance，再 retry flow |
| invalid BYOB token | Step 2 顯示 inline destructive message |
| deep link expired | 顯示 regenerate link CTA |
| provisioning failed | 保持 Step 3 可見，並顯示 retry CTA |
| Telegram not yet linked | 維持 waiting state，不當作 error |

### 7.5 Accessibility 要求

1. 卡片與按鈕皆可用鍵盤操作
2. provisioning update 使用 `aria-live`
3. progress 不能只靠顏色表現
4. current / completed / pending step 要有明確文字
5. deep link 與 verification code 必須能複製，不強制依賴新視窗

---

## 8. Cleanup 與 Background Jobs

### 8.1 Cleanup Job

在 Orchestrator 內新增 hourly cleanup job，並使用 Redis lock 避免重複執行。

建議職責：

1. 找出 stale provisioning jobs
2. 找出超過 TTL 的 incomplete onboarding instances
3. 在安全前提下 destroy machine / volume
4. 更新 onboarding state 供 resume 使用
5. 記錄 audit event

### 8.2 Cleanup Safety Rules

在以下情況永不 auto-destroy：

- `first_message_at` 已存在
- onboarding 已完成
- Codex OAuth 已連接，且目前尚無 durable off-instance persistence

### 8.3 Cleanup 後的 Resume UX

若 cleanup 已發生，使用者應看到：

- 保留先前的 LLM 選擇
- 保留先前的 Telegram mode
- 顯示友善訊息："We cleaned up an unused workspace and will prepare it again now."

使用者不應被迫重新輸入所有設定。

---

## 9. Analytics 與成功指標

至少追蹤：

- `onboarding_started`
- `onboarding_step_viewed`
- `onboarding_step_completed`
- `llm_auth_mode_selected`
- `telegram_mode_selected`
- `deep_link_opened`
- `telegram_linked`
- `instance_provision_started`
- `instance_ready`
- `onboarding_completed`
- `onboarding_cleanup_triggered`

主要 business metrics：

1. signup -> onboarding complete conversion
2. signup -> first Telegram linked conversion
3. signup -> first message sent time
4. Step 1 -> Step 2 dropoff
5. Official bot vs BYOB selection ratio

---

## 10. 交付里程碑

### Milestone 1：UX Consolidation

目標：

- 上線 `/setup`
- 將新使用者 redirect 到此頁
- 重用現有 API
- 在 Step 1 save 後 auto-create instance

此 milestone 就能移除最大的 UX 問題。

### Milestone 2：Real Provision Progress

目標：

- 新增 `onboarding/state`
- 新增 server-side progress stage / progress / ETA
- 用真實 progress 取代 generic spinner

### Milestone 3：Cleanup Automation

目標：

- 新增 onboarding state persistence
- 新增 stale instance cleanup job
- 新增 resume-after-cleanup UX

### Milestone 4：Final Polish

目標：

- 更完整的視覺系統
- success screen
- inline BotFather help
- analytics instrumentation

---

## 11. 驗收條件

當以下條件成立，代表 redesign 完成：

1. 全新會員從 login 到 Telegram-ready 的整段流程中，不需要手動進入 `Settings`、`Telegram` 或 `Dashboard`。
2. 設定順序不需額外說明也能理解。
3. Instance creation 不再被感知為獨立管理操作。
4. Portal 能顯示有意義的 provisioning state，而不是 generic spinner。
5. Telegram binding 完成後可以自動完成 step，不需手動 refresh。
6. Returning incomplete users 能從中斷點精準 resume。
7. Stale auto-created instances 能被安全清理。
8. Onboarding 完成後，既有進階管理頁仍然正常可用。

---

## 12. 實作備註

建議實作順序：

1. 先獨立完成 `/setup`。
2. 把現有 `settings`、`telegram`、`instance` 的邏輯抽出成 onboarding component 重用。
3. 修改 login / callback redirect default。
4. 在 Step 1 save 後加入 `ensure instance` 行為。
5. UX shell 可用後，再補 backend aggregation / progress。
6. Cleanup automation 最後做，因為 lifecycle 風險最高。

若實作時間有限，最佳第一個可上線切片是：

- `/setup`
- Step 1 / 2 合併成單一 guided shell
- Step 1 後 auto-provision
- 先用既有 endpoint 做 polling-based status
- 在 dashboard 上補 resume setup banner

即使還沒有完整 progress model 與 cleanup job，這個切片也已經能大幅改善 onboarding 體驗。

