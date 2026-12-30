# Google Gemini BYOK Provider Survey

Status: Researched; selected native OpenClaw provider relay; blocked for Portal until required contract tests pass
Provider id: `google`
Related contract: [llm-provider-integration-contract.md](llm-provider-integration-contract.md)
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Research Goal

Determine how iClawAgent should support Google Gemini through BYOK API keys while keeping Google skills OAuth as a separate credential domain.

The load-bearing architecture rule is unchanged: `iclaw-openclaw-proxy(sidecar)` may only relay credentials and required headers. It must not translate request paths, request bodies, SSE chunks, tool calls, response bodies, usage fields, or provider errors.

## Decision

Use OpenClaw's official/default native Google provider route for Gemini BYOK.

Classify Google Gemini as `openclaw-native-provider-relay`.

Reasoning:

- Google Gemini API key BYOK is a valid Google product path.
- OpenClaw has native `google-generative-ai` provider support that emits Gemini `streamGenerateContent` requests and uses `x-goog-api-key` for API-key auth.
- The product decision on 2026-06-03 is to follow OpenClaw's official/default Google provider behavior, not the OpenAI-compatible Gemini endpoint.
- iClawAgent's sidecar remains a credential/header relay only. It must add a Google auth style that strips or replaces placeholder `x-goog-api-key` and injects the member's Gemini API key as `x-goog-api-key`.
- Google OAuth for skills is a separate credential domain. Gemini BYOK must be labelled and stored as "Google Gemini API key" and must not touch `google_oauth_token_enc` or gog/Google skills OAuth.

Product policy: include Google in the same four-provider BYOK implementation phase, but keep it hidden/blocked in Portal until the native route contract tests pass. There is no public `experimental` state.

## Official References Collected

- Google Gemini OpenAI compatibility: <https://ai.google.dev/gemini-api/docs/openai>
- Gemini native REST API overview: <https://ai.google.dev/api>
- Gemini API versions: <https://ai.google.dev/gemini-api/docs/api-versions>
- Gemini function calling: <https://ai.google.dev/gemini-api/docs/function-calling>
- Gemini rate limits: <https://ai.google.dev/gemini-api/docs/rate-limits>
- Gemini troubleshooting / backend error codes: <https://ai.google.dev/gemini-api/docs/troubleshooting>
- OpenClaw Google provider registration: `openclaw/extensions/google/provider-registration.ts`
- OpenClaw Gemini transport: `openclaw/extensions/google/transport-stream.ts`
- OpenClaw Gemini auth parsing: `openclaw/extensions/google/gemini-auth.ts`
- iClawAgent provider catalogue: `iclawagent-app/packages/shared/src/config.ts`
- iClawAgent sidecar proxy: `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/proxy.ts`

## Compatibility Matrix

| Area | Result | Evidence |
| --- | --- | --- |
| Product fit for BYOK | Selected, gated by contract tests | Google joins the same four-provider BYOK implementation phase; Portal exposes it only after native relay tests pass. |
| OpenAI-compatible chat | Yes, officially available | Google documents `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` with `Authorization: Bearer $GEMINI_API_KEY`. |
| Native Gemini support in OpenClaw | Selected route | OpenClaw registers provider `google`, API `google-generative-ai`, and builds `:streamGenerateContent?alt=sse` native requests. |
| Streaming | Yes | OpenAI-compatible endpoint supports `stream: true`; native Gemini uses SSE through `streamGenerateContent`. |
| Tool calling | Yes | OpenAI-compatible endpoint accepts OpenAI `tools`; native OpenClaw converts tools to Gemini `functionDeclarations` and `functionCallingConfig`. |
| Interaction with Google OAuth | High confusion risk | `google_oauth_token_enc` and gog OAuth are for Google service APIs; Gemini BYOK is a separate AI Studio API key. |

## API Contract Findings

### Base URL

There are two possible Gemini API paths:

1. OpenAI-compatible Gemini:
   - Base URL: `https://generativelanguage.googleapis.com/v1beta/openai/`
   - Chat endpoint: `POST /chat/completions`
   - Full REST URL: `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`

2. Native Gemini:
   - Base URL: `https://generativelanguage.googleapis.com/v1beta`
   - Generate endpoint: `POST /models/{model}:generateContent`
   - Streaming endpoint: `POST /models/{model}:streamGenerateContent?alt=sse`

iClawAgent currently stores Google as `https://generativelanguage.googleapis.com`, which is neither the OpenAI-compatible base nor OpenClaw's native default base. OpenClaw can normalize the canonical origin for its own direct Google provider, but the sidecar upstream URL must be explicit because it constructs the target URL from the incoming path and active upstream base URL.

### Endpoint

The selected route is the native OpenClaw route. OpenClaw emits `/v1/models/{model}:streamGenerateContent?alt=sse` against the sidecar proxy path, and the sidecar relays that path to upstream `/v1beta/models/{model}:streamGenerateContent?alt=sse` without body or stream translation.

The OpenAI-compatible endpoint is a deferred alternative, not the selected implementation path.

### API Key Mechanism

Google documents both relevant auth mechanisms:

- OpenAI-compatible endpoint: `Authorization: Bearer $GEMINI_API_KEY`.
- Native Gemini endpoint: `x-goog-api-key: $GEMINI_API_KEY` in REST samples; OpenClaw's `parseGeminiAuth()` also emits `x-goog-api-key` for plain API keys.

Current sidecar behavior:

- Strips incoming `authorization` and `x-api-key`.
- Does not strip incoming `x-goog-api-key`.
- For `apiStyle: "openai"`, injects `Authorization: Bearer <key>`.
- For `apiStyle: "anthropic"`, injects `x-api-key` and `anthropic-version`.
- Has no `google-generative-ai` auth style for injecting `x-goog-api-key`.

Therefore native Gemini relay requires a new `google-generative-ai` sidecar auth/header mode before Portal can expose Google. It must avoid forwarding OpenClaw's placeholder `x-goog-api-key: proxy-managed` and must not inject an unrelated Bearer header.

### Streaming

OpenAI-compatible Gemini supports `stream: true` on `/v1beta/openai/chat/completions`.

Native Gemini streaming uses `streamGenerateContent?alt=sse`; OpenClaw's transport parses Gemini SSE chunks and maps `candidates[].content.parts[]`, `usageMetadata`, `functionCall`, and `finishReason` into OpenClaw stream events.

Sidecar must pass the upstream stream unchanged in both cases.

### Function Calling

OpenAI-compatible Gemini supports OpenAI-style `tools` and `tool_choice` in chat completions.

Native Gemini function calling uses Gemini `tools[].functionDeclarations` and `toolConfig.functionCallingConfig` with modes such as `AUTO`, `ANY`, and `NONE`. OpenClaw's native transport converts OpenClaw tools to Gemini `functionDeclarations`, converts tool results to `functionResponse`, and parses response `functionCall` parts.

### Model ID

For iClawAgent member config, use provider-prefixed default model strings only at OpenClaw config boundaries:

- `member_configs.llm_provider`: `google`
- `member_configs.llm_model`: bare Gemini model id, for example `gemini-2.5-flash` or a current supported id selected from OpenClaw's model catalogue.
- OpenClaw default model: `google/{llm_model}`.

Do not store `openrouter/google/...` for direct Gemini BYOK. That is OpenRouter's provider namespace, not Google AI Studio.

### Error And Rate-Limit Behavior

Google rate limits are evaluated per project, not per API key, and are commonly expressed as RPM, TPM, and RPD. Rate limit failures surface as provider errors such as HTTP `429` with status `RESOURCE_EXHAUSTED`.

Google's troubleshooting docs list common backend statuses including:

- `400 INVALID_ARGUMENT` for malformed requests or unsupported parameters.
- `429 RESOURCE_EXHAUSTED` for quota/rate-limit exhaustion.
- `500 INTERNAL` for unexpected Google-side errors.
- `503 UNAVAILABLE` for overload or temporary service unavailability.
- `504 DEADLINE_EXCEEDED` for timeout/deadline exhaustion.

Sidecar should pass Google upstream status, headers, and body unchanged. iClawAgent quota errors generated by sidecar itself may still use its existing local 429 shape before upstream forwarding.

## OpenClaw Behavior Summary

OpenClaw now has native Google provider support:

- `extensions/google/provider-registration.ts` registers provider id `google`, label `Google AI Studio`, env vars `GEMINI_API_KEY` and `GOOGLE_API_KEY`, and an API-key auth method.
- The provider creates a stream function when `model.api === "google-generative-ai"`.
- `extensions/google/transport-stream.ts` builds native Gemini `streamGenerateContent?alt=sse` URLs, native request bodies, native tool declarations, and native SSE parsing.
- `extensions/google/gemini-auth.ts` emits `x-goog-api-key` for plain API keys; it can also parse a JSON OAuth token form into `Authorization: Bearer`, but that is not the iClawAgent gog skills token path.

This means Gemini does not require request/response translation inside sidecar if iClawAgent chooses native relay. It does require sidecar support for the Google auth header and correct baseUrl/path handling.

## Interaction With Existing Google OAuth

Gemini BYOK must not be mixed with existing `google_oauth_token_enc`.

Existing Google OAuth in iClawAgent is for Google skills and service APIs:

- gog/Google skills use OAuth credentials to access Gmail, Calendar, Drive, Docs, Sheets, and related Google APIs.
- These tokens are stored and synchronized as skills credentials, not LLM provider credentials.
- Prior survey docs explicitly mark Google OAuth tokens as outside the LLM sidecar path because Google service SDK/API calls do not use the configurable LLM baseUrl.

Gemini BYOK is different:

- Credential type: AI Studio / Gemini API key.
- Scope: LLM inference only.
- Storage location under ADR-0001: `member_llm_credentials(provider = "google")`, not `member_configs.google_oauth_token_enc`.
- Runtime delivery: orchestrator to sidecar keyring, then sidecar credential/header relay.

UI/API copy should use labels like "Google Gemini API key" and "Google services OAuth" rather than a generic "Google connected" status.

## Proposed Contract Values

Selected native OpenClaw route:

```ts
{
  id: "google",
  label: "Google Gemini",
  integrationClass: "openclaw-native-provider-relay",
  requestShape: "gemini-generate-content",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  chatEndpoint: "/models/{model}:streamGenerateContent?alt=sse",
  authHeaders: [
    { name: "x-goog-api-key", valueSource: "apiKey", required: true },
  ],
  supportsStreaming: "yes",
  supportsToolCalling: "yes",
  openclawNativeSupport: "yes",
  sidecarTranslationRequired: false,
  byokSupported: true,
  supportStatus: "ready",
}
```

Deferred OpenAI-compatible alternative:

```ts
{
  id: "google",
  integrationClass: "openai-compatible-pass-through",
  requestShape: "openai-chat-completions",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  chatEndpoint: "/chat/completions",
  authHeaders: [
    { name: "Authorization", valueSource: "apiKey", defaultValue: "Bearer <apiKey>", required: true },
  ],
  supportsStreaming: "yes",
  supportsToolCalling: "yes",
  openclawNativeSupport: "yes",
  sidecarTranslationRequired: false,
  byokSupported: false,
  supportStatus: "deferred",
}
```

The native option matches OpenClaw's provider implementation. The OpenAI-compatible option is not selected for this release.

## Recommendation

Implement Google Gemini BYOK in the same BYOK provider framework as Anthropic, OpenRouter, and DeepSeek, using the native OpenClaw `google-generative-ai` route. Keep the provider hidden/blocked in Portal until the native relay contract tests pass.

Do not implement an OpenAI-to-Gemini translator in sidecar.

## Required Tests Before Support Claim

- Provider catalogue contract: `google.byokSupported` becomes `true` only when the native contract tests pass; descriptor has the exact baseUrl, request shape, auth header, and integration class.
- Credential separation: saving Gemini API key writes only `member_llm_credentials(provider = "google")` and never touches `member_configs.google_oauth_token_enc`.
- OAuth separation: connecting/disconnecting gog or Google skills OAuth does not create, overwrite, delete, or activate the Gemini BYOK key.
- Sidecar keyring: seeding/rotating a Google key stores it under provider `google`, preserves inactive provider keys, and does not log secret material.
- Auth header relay: incoming `x-goog-api-key: proxy-managed` is stripped or replaced, and upstream receives exactly `x-goog-api-key: <member key>`.
- BaseUrl/path relay: native route forwards `/v1/models/{model}:streamGenerateContent?alt=sse` to `https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse`.
- Streaming pass-through: mocked upstream SSE chunks reach OpenClaw/client unchanged by sidecar framing.
- Tool calling: native route verifies OpenClaw emits Gemini `functionDeclarations` and parses Gemini `functionCall`.
- Error pass-through: mocked Google `400`, `429 RESOURCE_EXHAUSTED`, `500`, `503`, and `504` bodies/statuses are returned unchanged by sidecar, apart from iClawAgent's own pre-upstream quota rejection.
- End-to-end smoke test with a non-secret fake upstream: `Portal API -> Orchestrator -> sidecar /admin/rotate-key or keyring seed -> OpenClaw default model google/{model} -> sidecar -> upstream`, proving no request/response/stream translation is performed by sidecar.
