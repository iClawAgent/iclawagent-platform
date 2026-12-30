# DeepSeek BYOK Provider Survey

Status: Researched (2026-05-31)
Provider id: `deepseek`
Integration class: `openai-compatible-pass-through`
Support status: `blocked-for-portal-until-contract-tests-pass`
Related contract: [llm-provider-integration-contract.md](llm-provider-integration-contract.md)
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Research Goal

Determine whether DeepSeek can be added as an OpenAI-compatible BYOK provider through the shared sidecar credential and provider-auth metadata mechanism.

Architecture constraint: `iclaw-openclaw-proxy(sidecar)` remains a credential/header relay only. It may inject the DeepSeek API key, but it must not translate request paths, request bodies, streaming chunks, tool-call formats, response bodies, usage fields, or error formats.

## Official References

- DeepSeek first API call and OpenAI-format base URL: <https://api-docs.deepseek.com/>
- DeepSeek API authentication: <https://api-docs.deepseek.com/api/deepseek-api/>
- DeepSeek Chat Completions API reference: <https://api-docs.deepseek.com/api/create-chat-completion/>
- DeepSeek official agent integration example using `https://api.deepseek.com/v1`: <https://api-docs.deepseek.com/quick_start/agent_integrations/nanobot>
- DeepSeek model ids, pricing, features, and concurrency limits: <https://api-docs.deepseek.com/quick_start/pricing>
- DeepSeek rate limits and keep-alive behavior: <https://api-docs.deepseek.com/quick_start/rate_limit/>
- DeepSeek tool calls: <https://api-docs.deepseek.com/guides/tool_calls>
- DeepSeek thinking mode and tool-call replay requirement: <https://api-docs.deepseek.com/guides/thinking_mode>
- DeepSeek error codes: <https://api-docs.deepseek.com/quick_start/error_codes>

## Local Architecture Evidence

- OpenClaw native provider: `openclaw/extensions/deepseek/provider-catalog.ts`
  - `buildDeepSeekProvider()` returns `baseUrl: DEEPSEEK_BASE_URL`
  - `api: "openai-completions"`
  - model catalog is loaded from the plugin manifest
- OpenClaw DeepSeek manifest: `openclaw/extensions/deepseek/openclaw.plugin.json`
  - provider id `deepseek`
  - `baseUrl = "https://api.deepseek.com"`
  - models include `deepseek-v4-flash`, `deepseek-v4-pro`, `deepseek-chat`, and `deepseek-reasoner`
  - `providerAuthEnvVars.deepseek = ["DEEPSEEK_API_KEY"]`
  - `providerEndpoints` classifies `api.deepseek.com` as `deepseek-native`
- OpenClaw DeepSeek plugin: `openclaw/extensions/deepseek/index.ts`
  - registers provider id `deepseek`
  - API-key auth choice uses `DEEPSEEK_API_KEY`
  - default model ref comes from the DeepSeek onboarding helper
  - wraps stream calls with `createDeepSeekV4ThinkingWrapper`
- OpenClaw DeepSeek stream wrapper: `openclaw/extensions/deepseek/stream.ts`
  - applies DeepSeek V4 thinking/replay handling for `deepseek-v4-flash` and `deepseek-v4-pro`
- iClawAgent sidecar proxy: `iclawagent/iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts`
  - injects `Authorization: Bearer <key>` for `apiStyle: "openai"`
  - strips inbound `authorization` and `x-api-key`
  - returns upstream status, headers, and body as-is
  - does not translate request/response/stream/tool/error shapes
- iClawAgent provider catalog: `iclawagent/iclawagent-app/packages/shared/src/config.ts`
  - currently has `openai`, `anthropic`, `openrouter`, and `google`
  - `deepseek` is not yet in the shared catalog

## Decision

DeepSeek is `openai-compatible-pass-through`.

Rationale:

- DeepSeek documents an OpenAI-format API with `base_url = "https://api.deepseek.com"` and examples using the OpenAI SDK.
- The primary Chat Completions reference is `POST /chat/completions`; DeepSeek's official agent integration examples also use `https://api.deepseek.com/v1` as an OpenAI-compatible API base, which composes with iClawAgent's existing sidecar `/v1/*` relay path.
- Authentication is standard Bearer auth: `Authorization: Bearer <DeepSeek API Key>`.
- No required provider-specific attribution, version, beta, organization, project, or routing headers were found in the official default API path.
- Streaming uses OpenAI-style data-only SSE chunks and ends with `data: [DONE]`.
- Tool calls use OpenAI-style `tools`, `tool_choice`, assistant `tool_calls`, and `role: "tool"` follow-up messages.
- OpenClaw already has a native `deepseek` provider implemented as `api: "openai-completions"` and provider-specific thinking/replay handling, so the sidecar does not need to translate DeepSeek semantics.

This is not `openai-compatible-with-extra-headers` because the default DeepSeek API does not require extra headers beyond normal content type and Bearer auth. It is not `not-supported-requires-translation` because OpenClaw can emit the provider request shape and sidecar can remain a credential/header relay.

Keep DeepSeek hidden/blocked in Portal until iClawAgent contract tests prove the sidecar path composition and OpenClaw DeepSeek request shape. After those tests pass, DeepSeek can be exposed as a ready provider. The most important integration detail is ensuring iClawAgent's `baseUrl = "https://api.deepseek.com"` plus incoming sidecar path `/v1/chat/completions` reaches the verified OpenAI-compatible DeepSeek path without adding provider-specific translation.

## Questions Answered

### 1. Is DeepSeek compatible with OpenAI chat completions?

Yes for the Chat Completions surface relevant to OpenClaw. DeepSeek documents OpenAI-format SDK usage and a Chat Completions request body with `model`, `messages`, `stream`, `stream_options`, `tools`, `tool_choice`, and standard `choices` / `usage` response fields.

DeepSeek also has DeepSeek-specific thinking fields such as `thinking`, `reasoning_effort`, and `reasoning_content`. The sidecar must not add, remove, or repair these fields. OpenClaw's DeepSeek provider wrapper is the correct place for DeepSeek-specific replay behavior.

### 2. Base URL and chat endpoint

Recommended iClawAgent descriptor:

- `baseUrl`: `https://api.deepseek.com`
- `chatEndpoint`: `/v1/chat/completions`
- Effective sidecar-forwarded URL: `https://api.deepseek.com/v1/chat/completions`
- Models endpoint: `/v1/models`

Important path rule:

- OpenClaw native DeepSeek uses `https://api.deepseek.com` as provider base URL.
- DeepSeek primary Chat Completions reference lists `POST /chat/completions`.
- DeepSeek official agent integration examples also use `https://api.deepseek.com/v1` as API base, which supports iClawAgent's current sidecar path model.
- The formal contract test must prove either:
  - the sidecar relay reaches `https://api.deepseek.com/v1/chat/completions` and a DeepSeek-compatible mock/live smoke accepts it, or
  - OpenClaw-side configuration is adjusted so the request path remains pass-through without sidecar translation.

Do not implement sidecar path translation to compensate for a mismatch.

### 3. API key header

Required:

```http
Authorization: Bearer <DeepSeek API Key>
```

API key format is an opaque DeepSeek platform key. OpenClaw docs and examples use `sk-...` as the placeholder; iClawAgent should validate only that a non-empty key was supplied unless DeepSeek publishes a stable stricter format.

Sidecar behavior:

- For `apiStyle: "openai"`, inject `Authorization: Bearer <apiKey>`.
- Strip inbound `Authorization` from OpenClaw before injecting the real key.
- Never log the key or injected auth header value.

### 4. Are extra headers required?

No extra headers are required for the default OpenAI-format DeepSeek API.

Notes:

- `Content-Type: application/json` is normal for JSON requests.
- Beta features such as strict tool-call mode and chat prefix completion require the beta base URL `https://api.deepseek.com/beta`, not an extra header. Those beta features should stay out of the first BYOK support claim.
- DeepSeek `user_id` is an optional request-body field for isolation and scheduling. It is not a header and should not be injected by sidecar.

### 5. Streaming

Supported.

DeepSeek documents `stream: true` with data-only SSE chunks whose objects are `chat.completion.chunk`, and the stream terminates with `data: [DONE]`. `stream_options.include_usage` can add a usage chunk before `[DONE]`.

DeepSeek also documents keep-alive behavior:

- Non-streaming requests may return empty lines while the request remains open.
- Streaming requests may return SSE keep-alive comments (`: keep-alive`).

Sidecar must pass streaming bytes, status, and headers through unchanged. It must not parse, buffer, rewrite, or normalize SSE chunks.

### 6. Tool calling

Supported through OpenAI-style tool-call fields.

DeepSeek Chat Completions documents:

- `tools`
- function tool definitions
- `tool_choice`
- assistant `tool_calls`
- tool response messages with `role: "tool"` and `tool_call_id`

DeepSeek V4 thinking mode has an additional replay rule: when a thinking-mode turn performs tool calls, subsequent requests must pass back the prior `reasoning_content`, or DeepSeek may return `400`. OpenClaw already has DeepSeek V4 stream/replay handling; sidecar must not attempt to synthesize or repair `reasoning_content`.

Strict tool-call mode is beta and requires the beta base URL. It should not be part of the initial support claim.

### 7. Model id

Recommended default:

```text
deepseek/deepseek-v4-flash
```

API model id sent to DeepSeek:

```text
deepseek-v4-flash
```

Rationale:

- DeepSeek current model ids are `deepseek-v4-flash` and `deepseek-v4-pro`.
- Official docs say `deepseek-chat` and `deepseek-reasoner` are compatibility names and will be deprecated on 2026-07-24.
- `deepseek-v4-flash` is the lower-cost/high-concurrency default in official docs and appears as the likely OpenClaw onboarding default for DeepSeek.

`deepseek-v4-pro` should be selectable, but it should not be the default unless product explicitly chooses the higher-cost model.

### 8. Error and rate-limit behavior

DeepSeek documented HTTP status codes:

- `400` invalid request body format
- `401` authentication failure
- `402` insufficient balance
- `422` invalid parameters
- `429` rate limit reached
- `500` server error
- `503` server overloaded

DeepSeek rate limiting is concurrency-based at the account level:

- `deepseek-v4-pro`: documented concurrency limit `500`
- `deepseek-v4-flash`: documented concurrency limit `2500`
- limits are calculated across the account regardless of which API key is used
- exceeding concurrency returns HTTP `429`

DeepSeek also supports optional `user_id` isolation in the request body. Do not inject this in sidecar by default, because it is business/request metadata rather than credential metadata.

Sidecar contract:

- Pass upstream HTTP status, response headers, and response body through unchanged.
- Do not map DeepSeek errors into iClawAgent-specific shapes.
- Do not consume or normalize rate-limit, retry, usage, reasoning, or error fields.
- Sidecar's own quota failure may return iClawAgent `429` before reaching DeepSeek; that is a local platform quota response, not a DeepSeek upstream response.

Official docs list status-code meanings but do not fully specify a stable error JSON schema in the quick-start error page. Treat response body shape as pass-through and verify it in contract tests.

## Compatibility Matrix

| Area | Result | Evidence |
| --- | --- | --- |
| OpenAI-compatible chat | Yes | DeepSeek documents OpenAI-format usage; Chat Completions is `POST /chat/completions`; official agent examples also use `https://api.deepseek.com/v1`; OpenClaw DeepSeek provider uses `api: "openai-completions"`. |
| Streaming | Yes | DeepSeek documents `stream: true`, SSE `chat.completion.chunk`, `[DONE]`, optional usage chunk, and keep-alive comments. |
| Tool calling | Yes | DeepSeek documents OpenAI-style `tools`, `tool_choice`, `tool_calls`, and tool response messages; thinking mode has a provider-specific replay rule handled by OpenClaw. |
| Extra headers | No | Default API requires Bearer auth; no required attribution/version/beta headers for normal Chat Completions. |
| Model id format | Supported | OpenClaw model ref should be `deepseek/<model>`; DeepSeek API receives `deepseek-v4-flash` or `deepseek-v4-pro`. |
| Error/rate limit behavior | Pass through | DeepSeek documents 400/401/402/422/429/500/503 and account-level concurrency limits. |
| Sidecar translation needed | No | OpenClaw has a native DeepSeek provider and wrapper; sidecar should only inject Bearer auth and relay bytes. |

## Proposed Contract Values

```ts
{
  id: "deepseek",
  label: "DeepSeek",
  integrationClass: "openai-compatible-pass-through",
  requestShape: "openai-chat-completions",
  baseUrl: "https://api.deepseek.com",
  chatEndpoint: "/v1/chat/completions",
  modelsEndpoint: "/v1/models",
  authHeaders: [
    {
      name: "Authorization",
      valueSource: "apiKey",
      required: true,
    },
  ],
  supportsStreaming: "yes",
  supportsToolCalling: "yes",
  openclawNativeSupport: "yes",
  sidecarTranslationRequired: false,
  byokSupported: true,
  supportStatus: "ready",
}
```

## Recommendation

Implement DeepSeek in the same BYOK provider framework as Anthropic, OpenRouter, and Google, but expose it in Portal only after the contract tests below pass. The correct architecture is viable: OpenClaw owns DeepSeek request semantics, including V4 thinking/replay behavior, and iClawAgent sidecar only injects the member's DeepSeek API key and relays the request/response/stream unchanged.

Do not implement sidecar translation for:

- `/v1/chat/completions` to `/chat/completions`
- reasoning/thinking fields
- tool-call replay fields
- error bodies
- rate-limit semantics
- streaming chunks

If the path contract cannot be satisfied without sidecar path translation, DeepSeek support must stay blocked until OpenClaw-side configuration or sidecar route exposure can relay the correct path unchanged.

## Required Contract Tests Before Support Claim

1. **Base URL and path composition**
   - Given DeepSeek descriptor `baseUrl = "https://api.deepseek.com"` and incoming sidecar path `/v1/chat/completions`, verify the sidecar calls `https://api.deepseek.com/v1/chat/completions`.
   - Verify `/v1` is not duplicated.
   - Verify `/v1/models` composes to `https://api.deepseek.com/v1/models`.

2. **Credential relay**
   - Sidecar strips inbound `Authorization` and `x-api-key`.
   - Sidecar injects `Authorization: Bearer <DeepSeek key>`.
   - No API key or auth header value appears in sidecar or orchestrator logs.

3. **OpenClaw native provider request shape**
   - OpenClaw configured with provider `deepseek` and model `deepseek/deepseek-v4-flash` emits an OpenAI Chat Completions request with DeepSeek model id `deepseek-v4-flash`.
   - The request path and body are passed to the DeepSeek-compatible mock unchanged.
   - No sidecar code adds/removes `thinking`, `reasoning_effort`, `reasoning_content`, `tools`, or `tool_choice`.

4. **Non-streaming pass-through**
   - Mock DeepSeek returns an OpenAI-style `chat.completion` response with usage and optional `reasoning_content`.
   - Sidecar returns identical status, headers, and JSON body.

5. **Streaming pass-through**
   - Mock DeepSeek returns SSE `chat.completion.chunk` events, optional `: keep-alive` comments, optional usage chunk, and `data: [DONE]`.
   - Sidecar streams the bytes through unchanged and does not buffer or parse chunks.

6. **Tool-call pass-through**
   - Mock DeepSeek returns an assistant message with OpenAI-style `tool_calls`.
   - Follow-up request includes `role: "tool"` and `tool_call_id`.
   - For DeepSeek V4 thinking mode, verify OpenClaw's DeepSeek wrapper, not sidecar, preserves required `reasoning_content` on follow-up turns.

7. **Error and rate-limit pass-through**
   - Mock DeepSeek returns `400`, `401`, `402`, `422`, `429`, `500`, and `503` with representative JSON bodies and headers.
   - Sidecar returns the same upstream status, headers, and body.
   - Separately verify sidecar's local quota `429` remains distinguishable from upstream DeepSeek `429`.

8. **Catalog/onboarding guard**
   - Provider catalog exposes `deepseek` only after descriptor, default model, base URL, API style, and BYOK support status are added consistently.
   - Default OpenClaw model ref is `deepseek/deepseek-v4-flash`.
   - Deprecated compatibility ids `deepseek-chat` and `deepseek-reasoner` are not used as new-member defaults.

## Final Classification

DeepSeek is supportable as `openai-compatible-pass-through`.

The provider should remain hidden/blocked in Portal until the contract tests above pass. After those tests pass, it can be classified as ready. The support claim is architecture-safe only if sidecar remains a credential/header relay and OpenClaw continues to own DeepSeek-specific request semantics, especially V4 thinking, `reasoning_content`, tool-call replay, streaming parsing, and provider error handling.
