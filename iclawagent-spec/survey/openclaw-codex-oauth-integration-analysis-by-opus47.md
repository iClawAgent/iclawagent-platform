# OpenClaw Codex OAuth 整合分析
## 1. 整體架構：OpenClaw 並未自己實作 OAuth

OpenClaw 的互動式登入流程是在 `@mariozechner/pi-ai` 中實作，再透過 wizards/commands 串接。也就是說 OpenClaw 本身只負責 credential 的儲存與路由，OAuth exchange 和 LLM API 呼叫都委託給 pi-ai。

- OpenClaw repo：`openclaw/openclaw`
- 底層 OAuth + LLM 傳輸層：`badlogic/pi-mono` 的 `packages/ai`（npm 名稱：`@mariozechner/pi-ai`）

---

## 2. Access Token 存放位置

Tokens 是 per-agent 儲存的：
- Auth profiles（OAuth + API keys + 可選的 value-level refs）：`~/.openclaw/agents/<agentId>/agent/auth-profiles.json`
- 舊版相容檔案：`~/.openclaw/agents/<agentId>/agent/auth.json`（其中靜態 `api_key` 條目在被發現時會被清除）

Legacy 僅供匯入的檔案（仍支援，但不是主要儲存）：
- `~/.openclaw/credentials/oauth.json`（首次使用時匯入到 `auth-profiles.json`）

以上路徑都遵循 `$OPENCLAW_STATE_DIR` 環境變數覆寫。

每筆 Codex profile 結構是：`{ access, refresh, expires, accountId }`。

來源檔：`docs/concepts/oauth.md`（OpenClaw repo）

---

## 3. OAuth Login Flow（OpenAI Codex / ChatGPT OAuth）

PKCE 流程：
1. 產生 PKCE verifier/challenge + 隨機 `state`
2. 開啟 `https://auth.openai.com/oauth/authorize?...`
3. 嘗試在 `http://127.0.0.1:1455/auth/callback` 接收 callback
4. 如果 callback 無法綁定（或遠端/headless），可貼上 redirect URL/code
5. 在 `https://auth.openai.com/oauth/token` 交換
6. 從 access token 提取 `accountId` 並儲存 `{ access, refresh, expires, accountId }`

公開的 client_id 為 `app_EMoamEEZ73f0CkXaXp7hrann`（OpenAI Codex public client）（這是 OpenAI Codex CLI 的公開 client，pi-ai 沿用同一個）。

`accountId` 的萃取方式：parse JWT 的 `payload`，讀取 claim `claims["https://api.openai.com/auth"].chatgpt_account_id`。

來源檔：
- `packages/ai/src/oauth/openai-codex.ts`（pi-mono）
- `docs/concepts/oauth.md`（openclaw）

---

## 4. 呼叫 LLM API：Headers 與 URL

呼叫 OpenAI Codex 模型（gpt-5、gpt-5-codex、gpt-5.4 等）時，access token 不是放進 OpenAI 標準的 `api.openai.com/v1` 路徑，而是走 ChatGPT 的內部 backend。

### 4.1 API URL（hardcoded）

在 pi-ai 中 `openai-codex-responses` 的 URL 是 hardcoded 的：`https://chatgpt.com/backend-api/codex/responses`。即使你在 model 物件設定 `baseUrl`，舊版仍會被忽略。

來源檔：`packages/ai/src/providers/openai-codex-responses.ts`（pi-mono，約 line 29）

### 4.2 完整 HTTP Headers（從實際送出的 request 觀察到的）

來源檔：`packages/ai/src/providers/openai-codex-responses.ts` 中的 `buildBaseCodexHeaders()`（在 build 後是 `dist/providers/openai-codex-responses.js` 約 line 715）。

實際送出的 headers 為：
```
Authorization: Bearer <access_token>
chatgpt-account-id: <account_id_from_JWT>
originator: pi
User-Agent: pi (linux; x86_64)
OpenAI-Beta: responses=experimental
accept: text/event-stream
content-type: application/json
```

關鍵點：
- **Access token 確實是放在 `Authorization: Bearer <token>` header**
- 額外帶一個 `chatgpt-account-id` header（從 JWT 中萃取，使用 `extractAccountId()`）
- 送出 `originator: pi` header（OpenAI 後端 whitelist 的 originator 是 `codex_cli_rs`、`codex_vscode`、`codex_sdk_ts` 或以 `Codex` 開頭的字串，定義在 Codex CLI 的 `default_client.rs:111-114`）。這也是 pi-ai 最近會被 Cloudflare 403 阻擋的原因之一。

### 4.3 Body 必要欄位

透過 OAuth 走 Codex backend 是 stateless 的（要求 `store: false`），呼叫端必須傳完整對話歷史，沒有 stateful replay 支援。

另外 OpenAI 的 OAuth API 要求一個特定的 system prompt 才能驗證 Codex CLI 授權，少了這個 prompt 即使 token 有效也會被拒絕（pi-ai 內部會自動注入）。

---

## 5. 不同模型在 Codex OAuth 下的 URL 是同一個

這點值得特別釐清：**透過 Codex OAuth，所有可用的 OpenAI 模型（gpt-5、gpt-5-codex、gpt-5.4-mini 等變體）都打同一個 URL `https://chatgpt.com/backend-api/codex/responses`**，差別只在 request body 裡的 `model` 欄位和 `reasoningEffort` / `reasoningSummary` / `textVerbosity` 等選項。

這個 plugin 遵循 Codex CLI 的設定模式，因為打的是 ChatGPT 後端 API（不是 OpenAI Platform API）。

如果想用 OpenAI 模型但走標準 API key（`api.openai.com/v1`），那就是另一個 provider（`openai`，不是 `openai-codex`），URL 和 auth 機制完全不同。

---

## 6. 對照：其他 provider 的 OAuth 處理

`@mariozechner/pi-ai/oauth` 支援的 OAuth providers 為 `'anthropic' | 'openai-codex' | 'github-copilot' | 'google-gemini-cli' | 'google-antigravity'`。每個都有獨立的 provider 檔案：

| Provider | Source 檔（pi-mono） | API URL | Token 放置 |
|---|---|---|---|
| `openai-codex` | `packages/ai/src/providers/openai-codex-responses.ts` | `https://chatgpt.com/backend-api/codex/responses` | `Authorization: Bearer` + `chatgpt-account-id` |
| `anthropic` (OAuth) | `packages/ai/src/providers/anthropic.ts` | Anthropic Messages API | `Authorization: Bearer` (subscription) 或 `x-api-key` (API key) |
| `github-copilot` | `packages/ai/src/providers/...` | Copilot 內部 endpoint | `Authorization: Bearer` (Copilot token，由 GitHub OAuth token 換得) |
| `google-gemini-cli` | `packages/ai/src/providers/...` | Cloud Code Assist | `Authorization: Bearer` |

每個 provider 在 pi-ai 裡都是獨立檔案，建議直接到 `https://github.com/badlogic/pi-mono/tree/main/packages/ai/src/providers/` 看原始碼。

---

## 7. Token Refresh 機制

Profile 裡儲存 `expires` timestamp。runtime 行為：
- 如果 `expires` 在未來 → 直接用儲存的 access token
- 如果過期 → refresh（在 file lock 下）並覆寫儲存的 credential
- 例外：從外部 CLI（如 Codex CLI）重用的 credential 仍由外部管理，OpenClaw 會重讀外部的 auth store，不會自己消耗 refresh token

OpenClaw 端的 refresh wrapper 函式：`refreshOAuthToken(provider, credentials)`，定義在 `@mariozechner/pi-ai/oauth` 的 entry point。

---

## 8. 主要 Source 參考清單（一次列齊）

**OpenClaw repo（`openclaw/openclaw`）：**
- `docs/concepts/oauth.md` — OAuth 架構與 token sink 概念（`https://github.com/openclaw/openclaw/blob/main/docs/concepts/oauth.md`）
- `~/.openclaw/agents/<agentId>/agent/auth-profiles.json` — runtime credential 儲存位置
- 整合 Codex OAuth 的 PR：`#32065`（`https://github.com/openclaw/openclaw/pull/32065`），其中提到的內部 helper：`loginOpenAICodexOAuth`、`writeOAuthCredentials`、`applyAuthProfileConfig`

**pi-mono repo（底層實作，`badlogic/pi-mono`）：**
- `packages/ai/src/providers/openai-codex-responses.ts` — Codex 模型呼叫的 transport（headers / URL / body）
- `packages/ai/src/oauth/` — 各 provider 的 OAuth login 函式
- 相關 issue：`#1244`（hardcoded URL）、`#1828`（originator headers）、`#2336`（`chatgpt-account-id` 強制行為）

**OpenClaw 真實 bug 報告（驗證 headers 的實際行為）：**
- `openclaw/openclaw#62142` — 詳細列出實際送出的所有 headers
- `openclaw/openclaw#66633` — 列出 `buildBaseCodexHeaders` 函式的反組譯結果

