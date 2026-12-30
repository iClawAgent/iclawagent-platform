# OpenRouter BYOK Provider Survey

Status: Researched (2026-05-31)
Provider id: `openrouter`
Integration class: `openai-compatible-with-extra-headers`
Support status: `blocked` for Portal until contract tests pass; `ready` after the required contract tests pass
Related contract: [llm-provider-integration-contract.md](llm-provider-integration-contract.md)
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Research Goal

Determine whether OpenRouter can be supported through the shared BYOK provider mechanism as an OpenAI-compatible provider, and define the exact auth/header/model contract required for production support.

Architecture constraint: `iclaw-openclaw-proxy(sidecar)` remains a credential/header relay only. It may inject the OpenRouter API key and attribution headers, but it must not translate request paths, request bodies, streaming chunks, tool-call formats, response bodies, usage fields, or error formats.

## Official References

- OpenRouter authentication: <https://openrouter.ai/docs/api/reference/authentication>
- OpenRouter Chat Completions endpoint: <https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request>
- OpenRouter API overview and attribution headers: <https://openrouter.ai/docs/api/reference/overview>
- OpenRouter streaming and streaming errors: <https://openrouter.ai/docs/api/reference/streaming>
- OpenRouter tool calling: <https://openrouter.ai/docs/guides/features/tool-calling>
- OpenRouter errors and debugging: <https://openrouter.ai/docs/api/reference/errors-and-debugging>
- OpenRouter rate limits / key credits: <https://openrouter.ai/docs/api/reference/limits>
- OpenRouter models API: <https://openrouter.ai/docs/guides/overview/models>
- OpenRouter Auto Router: <https://openrouter.ai/docs/guides/routing/routers/auto-router>

## Local Architecture Evidence

- OpenClaw native provider: `openclaw/extensions/openrouter/provider-catalog.ts`
  - `OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"`
  - `buildOpenrouterProvider()` returns `api: "openai-completions"`
  - default model id inside the provider catalog is `auto`
- OpenClaw provider registration: `openclaw/extensions/openrouter/index.ts`
  - registers provider id `openrouter`
  - resolves `OPENROUTER_API_KEY`
  - supports dynamic OpenRouter model metadata
- OpenClaw docs: `openclaw/docs/providers/openrouter.md`
  - documents OpenRouter as OpenAI-compatible
  - documents model refs as `openrouter/<provider>/<model>`
  - documents default `openrouter/auto`
  - documents OpenClaw attribution headers for real OpenRouter routes
- iClawAgent provider catalog: `iclawagent/iclawagent-app/packages/shared/src/config.ts`
  - `openrouter.baseUrl = "https://openrouter.ai/api"`
  - `openrouter.apiStyle = "openai"`
  - `openrouter.defaultModel = "openrouter/auto"`
  - `openrouter.byokSupported = true`
- iClawAgent sidecar proxy: `iclawagent/iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts`
  - forwards `/v1/*` to the configured upstream
  - injects `Authorization: Bearer <key>` for `apiStyle: "openai"`
  - returns upstream response body, status, and headers as-is
  - does not translate request/response/stream/tool/error shapes

## Decision

OpenRouter is `openai-compatible-with-extra-headers`.

Rationale:

- OpenRouter exposes an OpenAI-like Chat Completions endpoint at `https://openrouter.ai/api/v1/chat/completions`.
- It accepts `Authorization: Bearer <OPENROUTER_API_KEY>`.
- Its request and response schemas are intentionally similar to OpenAI Chat Completions, and OpenClaw already has a native `openrouter` provider implemented as `api: "openai-completions"`.
- It supports streaming and tool calling through OpenAI-style chat-completions shapes, but tool support is model-dependent.
- `HTTP-Referer` and `X-OpenRouter-Title` / `X-Title` are optional attribution headers for inference, but OpenRouter uses them for app attribution, rankings, and analytics. iClawAgent should treat them as required provider auth metadata for attribution because they support the product's OpenRouter app identity and are already part of OpenClaw's native OpenRouter behavior.

This is not `openai-compatible-pass-through` because OpenRouter has meaningful OpenRouter-specific attribution headers that iClawAgent should preserve or inject as header relay metadata. It is not `openclaw-native-provider-relay` as the primary class because the transport is still OpenAI-compatible Chat Completions; OpenClaw native support is evidence that no sidecar translation is needed.

## Questions Answered

### 1. Is OpenRouter compatible with OpenAI chat completions?

Yes for the OpenAI-compatible Chat Completions surface used by OpenClaw. OpenRouter documents `POST /api/v1/chat/completions`, request parameters including `messages`, `model`, `stream`, and `tools`, and responses with OpenAI-like `choices`, `message`, `usage`, and `chat.completion` / `chat.completion.chunk` objects.

OpenRouter also documents small differences and OpenRouter-only parameters. iClawAgent must not normalize these in sidecar; OpenClaw must emit the request shape it intends to use.

### 2. Base URL and chat endpoint

Recommended iClawAgent descriptor:

- `baseUrl`: `https://openrouter.ai/api`
- `chatEndpoint`: `/v1/chat/completions`
- Effective URL: `https://openrouter.ai/api/v1/chat/completions`
- Models endpoint: `/v1/models`
- Key/credits endpoint: `/v1/key`

OpenClaw native provider uses `https://openrouter.ai/api/v1` as its provider base URL. iClawAgent currently uses `https://openrouter.ai/api` because the sidecar receives OpenClaw requests under `/v1/*` and appends that path. Either representation is valid only if the sidecar URL builder preserves `/api` and does not drop or duplicate `/v1`.

### 3. API key header

Required:

```http
Authorization: Bearer <sk-or-v1-...>
```

Sidecar behavior:

- For `apiStyle: "openai"`, inject `Authorization: Bearer <apiKey>`.
- Strip inbound `authorization` from OpenClaw before injecting the real key.
- Never log the key.

### 4. Are `HTTP-Referer` and `X-OpenRouter-Title` required?

Not required for inference by OpenRouter docs. They are attribution headers used for OpenRouter app identity, rankings, and analytics.

Recommended iClawAgent behavior:

- Treat as required header relay metadata for iClawAgent's OpenRouter attribution.
- Prefer `X-OpenRouter-Title` because it is the documented title header; `X-Title` is accepted by OpenRouter and may be used as an alias only if needed.
- Use platform defaults when the member does not configure overrides:
  - `HTTP-Referer: https://www.iclawagent.com` or the canonical production portal URL chosen by platform config
  - `X-OpenRouter-Title: iClawAgent`
- Allow per-credential overrides only if product explicitly wants per-member attribution. Current product decision: keep platform defaults to avoid leaking member-identifying titles.

OpenClaw's native OpenRouter path already injects:

- `HTTP-Referer: https://openclaw.ai`
- `X-OpenRouter-Title: OpenClaw`
- `X-OpenRouter-Categories: cli-agent`

Because iClawAgent routes OpenClaw through sidecar, the formal contract test must verify whether these headers arrive at sidecar and are forwarded, or whether iClawAgent's unified `requiredAuth` metadata must stamp them. Either way, the sidecar is only relaying headers, not translating payloads.

### 5. Streaming

Supported. OpenRouter Chat Completions accepts `stream: true` and streams SSE chunks with `object: "chat.completion.chunk"`.

Important behavior:

- Pre-stream errors return normal JSON error responses with HTTP error status.
- Mid-stream errors are emitted as SSE data with a top-level `error` and a terminating choice using `finish_reason: "error"` while the HTTP status remains `200`.

Sidecar must pass streaming bytes, status, and headers through unchanged. It must not parse, rewrite, buffer, or normalize streaming chunks.

### 6. Tool calling

Supported through OpenAI-style `tools`, `tool_choice`, `tool_calls`, `role: "tool"`, and `tool_call_id` shapes. Support is model-dependent; OpenRouter exposes model metadata and filtering by `supported_parameters=tools`.

Contract implication:

- iClawAgent can claim OpenRouter tool calling only for OpenRouter models that advertise `tools`.
- Sidecar must not repair, normalize, or translate tool calls.
- The contract test must cover at least one tool-capable model or a mock that emits the same OpenAI-style tool-call response shape.

### 7. Model id

Recommended default:

```text
openrouter/auto
```

OpenRouter API model ids are provider-qualified, for example `openai/gpt-4`, `anthropic/claude-sonnet-4.5`, or `google/gemini-...`. OpenRouter's Auto Router uses `openrouter/auto`.

OpenClaw model refs use `openrouter/<provider>/<model>` at the config/UI layer. OpenClaw then sends the provider-native OpenRouter model id to the API:

- `openrouter/auto` -> API model `openrouter/auto`
- `openrouter/anthropic/claude-sonnet-...` -> API model `anthropic/claude-sonnet-...`
- `openrouter/moonshotai/kimi-k2.6` -> API model `moonshotai/kimi-k2.6`

### 8. Error and rate-limit behavior

OpenRouter documented HTTP statuses include:

- `400` bad request / invalid parameters
- `401` invalid API key
- `402` insufficient credits / payment required
- `429` rate limited
- `502` upstream provider error
- `503` no available providers

Provider errors may include `error.metadata.provider_name` and raw provider metadata. Streaming errors can arrive mid-stream as SSE events.

OpenRouter rate and credit state is available through `GET https://openrouter.ai/api/v1/key`. Free model variants ending in `:free` have documented request limits. OpenRouter may also return `Retry-After` for retryable rate-limit or availability cases.

Sidecar contract:

- Pass upstream HTTP status, response headers, and response body through unchanged.
- Do not map OpenRouter error codes into iClawAgent-specific error shapes.
- Do not consume or normalize `Retry-After`, rate-limit, metadata, provider, usage, or cost fields.
- Sidecar's own quota failure may return iClawAgent `429` before reaching OpenRouter; that is a local platform quota response, not an OpenRouter upstream response.

## Compatibility Matrix

| Area | Result | Evidence |
| --- | --- | --- |
| OpenAI-compatible chat | Yes | OpenRouter documents `/api/v1/chat/completions`; OpenClaw provider uses `api: "openai-completions"`. |
| Streaming | Yes | OpenRouter documents `stream: true` and SSE `chat.completion.chunk`; mid-stream errors have OpenRouter's SSE error shape. |
| Tool calling | Yes, model-dependent | OpenRouter documents OpenAI-compatible tool specs and model filtering by `supported_parameters=tools`. |
| Extra headers | Required for iClawAgent attribution, optional for inference | OpenRouter documents `HTTP-Referer`, `X-OpenRouter-Title`, and accepted `X-Title`; OpenClaw native OpenRouter path injects attribution headers. |
| Model id format | Supported | OpenRouter API model ids are provider-qualified; OpenClaw uses `openrouter/<provider>/<model>` refs and default `openrouter/auto`. |
| Error/rate limit behavior | Pass through | OpenRouter documents JSON errors, SSE mid-stream errors, `Retry-After`, `/api/v1/key`, and model/free-tier limits. |
| Sidecar translation needed | No | OpenClaw can emit OpenAI-compatible OpenRouter requests; sidecar only injects key/headers. |

## Proposed Contract Values

```ts
{
  id: "openrouter",
  label: "OpenRouter",
  integrationClass: "openai-compatible-with-extra-headers",
  requestShape: "openai-chat-completions",
  baseUrl: "https://openrouter.ai/api",
  chatEndpoint: "/v1/chat/completions",
  modelsEndpoint: "/v1/models",
  authHeaders: [
    {
      name: "Authorization",
      valueSource: "apiKey",
      required: true,
    },
    {
      name: "HTTP-Referer",
      valueSource: "platformDefault",
      defaultValue: "https://www.iclawagent.com",
      required: false,
    },
    {
      name: "X-OpenRouter-Title",
      valueSource: "platformDefault",
      defaultValue: "iClawAgent",
      required: false,
    },
  ],
  supportsStreaming: "yes",
  supportsToolCalling: "yes",
  openclawNativeSupport: "yes",
  sidecarTranslationRequired: false,
  byokSupported: true,
  supportStatus: "ready", // only after the required contract tests below pass; otherwise keep hidden/blocked in Portal
}
```

## Recommendation

Keep OpenRouter hidden/blocked in Portal until the formal contract tests below pass. After those tests pass, OpenRouter can be released as a ready BYOK provider. The provider is architecturally viable because OpenClaw can use its native OpenRouter provider and the sidecar can remain a credential/header relay.

Do not implement any sidecar translation. If a future OpenRouter feature requires request, response, stream, tool-call, or error translation, that feature is out of scope for sidecar and must be implemented in OpenClaw provider logic or treated as unsupported.

## Required Contract Tests Before Support Claim

1. **Base URL and path composition**
   - Given iClawAgent descriptor `baseUrl = "https://openrouter.ai/api"` and incoming sidecar path `/v1/chat/completions`, sidecar calls `https://openrouter.ai/api/v1/chat/completions`.
   - Verify `/api` is not dropped and `/v1` is not duplicated.

2. **Credential/header relay**
   - Sidecar strips inbound `Authorization` and injects `Authorization: Bearer <OpenRouter key>`.
   - Sidecar preserves or injects `HTTP-Referer` and `X-OpenRouter-Title` according to the finalized required-auth metadata contract. `X-Title` is accepted only as a compatibility alias.
   - No API key or auth header value appears in logs.

3. **OpenClaw native provider request shape**
   - OpenClaw configured with provider `openrouter` and model `openrouter/auto` emits an OpenAI Chat Completions request to sidecar `/v1/chat/completions`.
   - Request body is passed to the OpenRouter-compatible mock unchanged.

4. **Non-streaming pass-through**
   - Mock OpenRouter returns an OpenAI-style `chat.completion` response with usage.
   - Sidecar returns identical status, headers, and JSON body.

5. **Streaming pass-through**
   - Mock OpenRouter returns SSE `chat.completion.chunk` events and `[DONE]`.
   - Sidecar streams bytes without buffering or rewriting.
   - Include a mid-stream OpenRouter error event and verify it is passed through unchanged.

6. **Tool-calling pass-through**
   - Request includes OpenAI-style `tools` and `tool_choice`.
   - Mock response includes `message.tool_calls` and a follow-up `role: "tool"` request.
   - Sidecar does not modify tool schemas, tool-call ids, arguments, or finish reasons.

7. **Error/rate-limit pass-through**
   - Mock `401`, `402`, `429` with `Retry-After`, `502`, and `503`.
   - Verify sidecar preserves upstream status, headers, and body.
   - Verify sidecar does not normalize OpenRouter `error.metadata` or provider error payloads.

8. **Model id contract**
   - `openrouter/auto` remains default.
   - A provider-qualified ref such as `openrouter/anthropic/claude-sonnet-...` results in OpenRouter API model id `anthropic/claude-sonnet-...`, not a duplicated `openrouter/openrouter/...`.

## Final Classification

OpenRouter is supportable as `openai-compatible-with-extra-headers`.

Formal support should be gated on contract tests, not on credential plumbing alone. The required implementation remains architecture-safe only if sidecar relays credentials and headers while OpenClaw owns provider request shape, streaming interpretation, tool-call behavior, and provider-specific error semantics.
