● Solution analysis

  The repo already contains the proven, documented design that contradicts the current broken      
  implementation — iclawagent-spec/system-design/iClawAgent-codex-oauth-hybrid-architecture.md     
  (status: Production, 2026-03-23).

  That spec explicitly states Codex OAuth should bypass the sidecar:

  ▎ "舊架構（Sidecar Proxy-only）… Codex OAuth 的 access_token 過期後，Sidecar 的 refresh
  ▎ 邏輯無法覆蓋 OpenClaw 內建的重試/降級機制 → 401/429/403"
  ▎ "讓 OpenClaw 原生處理 Codex OAuth 是最可靠的方案"

  And OpenClaw's codebase confirms native support exists: api: "openai-codex-responses" + baseUrl: 
  "https://chatgpt.com/backend-api" (config/types.models.ts:8,
  commands/models.list.e2e.test.ts:179).

  Option A — Revert to the hybrid architecture (recommended, proven)

  Fixes P1a + P1b by removing the Codex forwarder path:

  1. codex-oauth.ts:222 → change CODEX_OAUTH_DEFAULT_MODEL back to "openai-codex/gpt-5.1".
  2. proxy.ts:48-50 → delete the codex_oauth branch; sidecar proxy handles only API-Key traffic.   
  3. Delete codex-forwarder.ts entirely.
  4. P2 fix: codex-oauth.ts doRefresh() must also call writeAuthProfiles(access, refresh,
  expires_in) after storeTokens(), so OpenClaw's native openai-codex provider sees the fresh token.

  Proof: The hybrid spec is already deployed and documented as Production. OpenClaw ships the      
  openai-codex-responses transport pointing at chatgpt.com/backend-api. Sidecar's only job becomes 
  token custody + refresh + auth-profiles sync — which is what writeAuthProfiles() already does.   

  Option B — Make the forwarder correct (if you truly need sidecar quota gating on Codex OAuth)    

  Only pursue if there's a hard requirement to meter Codex OAuth traffic per-user. Required        
  changes:

  1. proxy.ts — route POST /v1/responses (not /v1/chat/completions) to a new
  forwardCodexResponses(body). Keep /v1/models, /v1/chat/completions, etc. as pass-through or      
  separate handlers.
  2. New forwarder — accept the OpenAI Responses payload (model, input, max_output_tokens, tools,  
  service_tier, reasoning, metadata, store, stream) and forward as-is to
  https://chatgpt.com/backend-api/codex/responses. No field remapping, no Chat-Completions
  translation.
  3. SSE pass-through — relay Codex Responses events (response.created, response.output_text.delta,
   response.completed, tool-call events, etc.) unchanged. Don't rewrite to chat.completion.chunk.  
  4. Keep P2 fix (refresh syncs both files) as belt-and-braces.

  Proof references: OpenClaw's actual request shape at openai-transport-stream.ts:690-704
  (client.responses.create(params)). The Codex CLI reference impl at github.com/openai/codex (Rust)
   uses the same backend-api/codex/responses endpoint with Responses-shape payload — that's the    
  canonical wire format.

  My recommendation

  Go with Option A. It's already documented as Production in this repo, historically avoided the   
  exact 401/429/403 incidents that Option B re-introduces (per spec section 2), and needs far less 
  code. The question to answer first is why the recent commits moved to Option B — if there's no   
  concrete quota requirement driving it, revert.
