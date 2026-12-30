# Anthropic Claude BYOK Provider Survey

Status: Researched
Provider id: `anthropic`
Decision: `openclaw-native-provider-relay`
Support status: `blocked` for Portal until contract tests pass; `ready` after the required contract tests pass
Related contract: [llm-provider-integration-contract.md](llm-provider-integration-contract.md)
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Research Goal

Determine whether Anthropic Claude can be supported by configuring OpenClaw to emit native Anthropic requests while the sidecar remains a credential/header relay only.

## Decision

Anthropic can be classified as `openclaw-native-provider-relay`.

OpenClaw can emit native Anthropic Messages API requests when the selected runtime model has `api: "anthropic-messages"` and a canonical model ref such as `anthropic/claude-sonnet-4-6` or `anthropic/claude-opus-4-7`. In that mode, OpenClaw builds `POST /v1/messages` requests, sends Anthropic request fields, parses Anthropic streaming events, maps Anthropic `tool_use` / `tool_result`, and consumes Anthropic usage and stop reasons without requiring sidecar translation.

This is not an OpenAI-compatible provider path. The sidecar must only relay the native path/body/stream and inject credentials/required headers. It must not translate OpenAI chat-completions requests into Anthropic Messages requests, nor normalize Anthropic response, stream, tool-call, usage, error, or rate-limit shapes.

## Evidence Summary

### Anthropic Official API Contract

- API base URL: `https://api.anthropic.com`.
- Messages endpoint: `POST /v1/messages`.
- Required headers for API-key access: `x-api-key`, `anthropic-version`, and `content-type: application/json`.
- `anthropic-version` is required; the documented stable version is `2023-06-01`.
- `anthropic-beta` is optional and only needed for beta features. Multiple beta values may be comma-separated.
- Request body is Anthropic Messages shape, not OpenAI chat-completions shape. Required fields include `model`, `max_tokens`, and `messages`; `system` is top-level, not a `system` role inside `messages`.
- Tool definitions use `tools[].input_schema`; model tool calls return `tool_use` content blocks; tool results are sent back as user content blocks of type `tool_result`.
- Streaming uses Anthropic SSE event names such as `message_start`, `content_block_start`, `content_block_delta`, `message_delta`, and `message_stop`. Tool input is streamed through `input_json_delta`.
- Errors use Anthropic error JSON and HTTP status codes such as 400 `invalid_request_error`, 401 `authentication_error`, 403 `permission_error`, 413 `request_too_large`, 429 `rate_limit_error`, 500 `api_error`, 504 `timeout_error`, and 529 `overloaded_error`.
- Rate limits are organization/workspace/model-tier dependent and may return 429 plus retry/rate-limit headers. The sidecar should pass these through unchanged.

Official references:

- Anthropic API overview and authentication: <https://platform.claude.com/docs/en/api/overview>
- Anthropic Messages API reference: <https://docs.anthropic.com/en/api/messages>
- Anthropic streaming: <https://platform.claude.com/docs/en/build-with-claude/streaming>
- Anthropic tool use: <https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview>
- Anthropic errors: <https://platform.claude.com/docs/en/api/errors>
- Anthropic rate limits: <https://platform.claude.com/docs/en/api/rate-limits>
- Anthropic versioning: <https://platform.claude.com/docs/en/api/versioning>
- Anthropic beta headers: <https://platform.claude.com/docs/en/api/beta-headers>

### OpenClaw Source / Config Evidence

- `../openclaw/docs/providers/anthropic.md` documents Anthropic API-key setup with `ANTHROPIC_API_KEY` and canonical `anthropic/*` model refs.
- `../openclaw/docs/concepts/model-providers.md` lists Anthropic as a built-in provider and documents `ANTHROPIC_API_KEY`, optional key rotation variables, and `anthropic/claude-*` model refs.
- `../openclaw/src/agents/pi-embedded-runner/model.inline-provider.ts` accepts `api: "anthropic-messages"` for configured providers.
- `../openclaw/extensions/anthropic/config-defaults.ts` defaults Anthropic provider configs with model entries to `api: "anthropic-messages"` when no API is explicitly set.
- `../openclaw/src/agents/model-compat.test.ts` verifies Anthropic Messages base URLs are normalized by stripping a trailing `/v1`, because the native transport appends `/v1/messages`.
- `../openclaw/src/agents/anthropic-transport-stream.ts` builds native Anthropic payloads, resolves `https://api.anthropic.com/v1/messages`, sends `anthropic-version: 2023-06-01`, chooses `x-api-key` or bearer auth depending on auth mode, parses Anthropic SSE, maps tool calls/results, and records usage.
- `../openclaw/extensions/anthropic/register.runtime.ts` registers the Anthropic provider plugin, API-key auth method, config defaults, replay policy, stream wrapper, and usage integration.
- `../iclaw-openclaw-proxy/src/routes/proxy.ts` preserves caller headers except auth headers and injects `x-api-key` when `LLM_PROVIDER=anthropic`; all `/v1/*` paths are pass-through. This is compatible with native `/v1/messages` relay, but formal support must test that required headers and quota/security behavior are correct on this path.

## Questions Answered

1. Can OpenClaw emit Anthropic-native `/v1/messages` requests for a configured provider?
   - Yes. Use an Anthropic model whose resolved runtime model has `api: "anthropic-messages"`.

2. What OpenClaw config field selects native Anthropic provider behavior?
   - The model/provider API field: `models.providers.<provider>.api = "anthropic-messages"` or an Anthropic built-in model resolved by the Anthropic provider plugin. Model refs should remain canonical `anthropic/<model-id>`.

3. If no native support existed, should Anthropic be `not-supported-requires-translation`?
   - Yes, but that is not the current result. Source evidence shows native support exists.

4. What auth headers are required?
   - API-key mode: `x-api-key: <member key>`.
   - Versioning: `anthropic-version: 2023-06-01` is required.
   - Content type: `content-type: application/json`.
   - Beta: `anthropic-beta` is optional and should only be sent when OpenClaw deliberately enables beta features such as fine-grained tool streaming or OAuth-specific Anthropic behavior.

5. What request fields differ from OpenAI chat completions?
   - Endpoint is `/v1/messages`, not `/v1/chat/completions`.
   - `max_tokens` is Anthropic's output limit field; the request is not OpenAI Chat Completions or OpenAI Responses shape.
   - `system` is a top-level field.
   - `messages[].content` may be strings or Anthropic content blocks.
   - Tool definitions use `input_schema`.
   - Tool calls are `tool_use` blocks and tool results are `tool_result` blocks.
   - Streaming event names and chunk bodies are Anthropic-specific.

6. How should system messages, assistant messages, images, tools, and tool results be converted?
   - OpenClaw must do this conversion before the request reaches sidecar. `anthropic-transport-stream.ts` already converts system prompt to top-level `system`, assistant tool calls to `tool_use`, user tool results to `tool_result`, and image inputs to Anthropic image blocks. The sidecar must not participate in this conversion.

7. Does Anthropic streaming require OpenClaw-native handling, and can OpenClaw handle it?
   - Yes and yes. Anthropic streaming uses Anthropic SSE events, not OpenAI SSE chunks. OpenClaw's Anthropic transport parses `message_start`, `content_block_*`, `message_delta`, and tool `input_json_delta`.

8. Can OpenClaw consume Anthropic usage and error responses without sidecar normalization?
   - Usage: yes. OpenClaw reads Anthropic `usage.input_tokens`, `usage.output_tokens`, `cache_read_input_tokens`, and `cache_creation_input_tokens`.
   - Errors: OpenClaw can surface native Anthropic errors. The sidecar should pass upstream status/body/headers through unchanged, except for its own quota or upstream-unreachable errors.

9. What model id should be stored in `member_configs.llm_model`?
   - Store the canonical OpenClaw model ref, for example `anthropic/claude-sonnet-4-6` or `anthropic/claude-opus-4-7`. Do not store an OpenAI-compatible alias. The upstream payload model is the model id after the provider prefix, for example `claude-sonnet-4-6`.

10. What minimum contract test proves support?
   - See "Required Tests Before Support Claim" below.

## Compatibility Matrix

| Area | Result | Evidence |
| --- | --- | --- |
| OpenClaw native Anthropic shape | Yes | `api: "anthropic-messages"` accepted and Anthropic plugin defaults to it |
| Messages endpoint | Yes | OpenClaw resolves `baseUrl + /v1/messages`; Anthropic docs define `POST /v1/messages` |
| Streaming native handling | Yes | OpenClaw parses Anthropic SSE event types and `input_json_delta` |
| Tool calling native handling | Yes | OpenClaw maps `tools[].input_schema`, `tool_use`, and `tool_result` |
| Error/usage native handling | Experimental | Usage is parsed natively; error/rate-limit pass-through still needs iClaw contract tests |
| Required headers | Experimental | OpenClaw sends `anthropic-version`; sidecar injects `x-api-key`; end-to-end relay test still required |
| Sidecar translation required | No | Native OpenClaw transport handles provider-specific shape |
| BYOK support claim | Blocked until ready | Needs contract tests on sidecar `/v1/messages` relay path before Portal exposes Anthropic |

## Proposed Contract Values

```ts
{
  id: "anthropic",
  label: "Anthropic Claude",
  integrationClass: "openclaw-native-provider-relay",
  requestShape: "anthropic-messages",
  baseUrl: "https://api.anthropic.com",
  chatEndpoint: "/v1/messages",
  modelsEndpoint: "/v1/models",
  authHeaders: [
    {
      name: "x-api-key",
      valueSource: "apiKey",
      required: true,
    },
    {
      name: "anthropic-version",
      valueSource: "static",
      defaultValue: "2023-06-01",
      required: true,
    },
    {
      name: "anthropic-beta",
      valueSource: "platformDefault",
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

Proceed with Anthropic as `openclaw-native-provider-relay`, not as OpenAI-compatible pass-through.

Portal should not expose Anthropic until the sidecar relay contract is tested end-to-end. The most important production-risk gap is that native Anthropic requests use `/v1/messages`; current sidecar code quota-gates `/v1/chat/completions` explicitly and pass-throughs other `/v1/*` paths. Before declaring Anthropic ready, iClawAgent must either define that Anthropic quota is enforced elsewhere or add a contract test/design update that proves `/v1/messages` receives the intended quota, auth, and pass-through behavior.

Do not implement sidecar OpenAI-to-Anthropic translation. If a future OpenClaw build loses or disables `anthropic-messages` native support, Anthropic must be reclassified as `not-supported-requires-translation` until native support is restored.

## Required Tests Before Support Claim

- OpenClaw native request-shape contract:
  - Given model ref `anthropic/claude-sonnet-4-6`, resolved model uses `api: "anthropic-messages"`.
  - Request target is `/v1/messages`, not `/v1/chat/completions`.
  - Payload includes `model`, `max_tokens`, `messages`, optional top-level `system`, and no OpenAI-only fields.

- Sidecar credential/header relay contract:
  - For `LLM_PROVIDER=anthropic`, sidecar strips inbound `authorization` and `x-api-key`, injects the stored member key as `x-api-key`, and preserves `anthropic-version`.
  - The relay does not log the API key or request body secrets.
  - `anthropic-beta` is preserved only when OpenClaw sends it; sidecar does not invent beta headers.

- Sidecar path/quota/security contract:
  - `POST /v1/messages` is routed to `https://api.anthropic.com/v1/messages`.
  - The expected quota behavior for `/v1/messages` is explicitly tested. If Anthropic should share the same inference quota as OpenAI chat, `/v1/messages` must be quota-gated too.
  - Upstream 401, 403, 413, 429, 500, 504, and 529 responses pass status/body/headers through unchanged unless the error originated in sidecar.

- Non-streaming and streaming behavior:
  - Non-streaming or mock response with Anthropic message shape is consumed where applicable, or the provider contract documents streaming-only runtime behavior.
  - Streaming mock emits `message_start`, `content_block_start`, `content_block_delta`, `message_delta`, and `message_stop`; OpenClaw produces the expected text deltas and final usage.

- Tool-use behavior:
  - Request with OpenClaw tools produces Anthropic `tools[].input_schema`.
  - Streaming tool call with `tool_use` plus `input_json_delta` is parsed into OpenClaw tool-call events.
  - Follow-up tool result is sent as user content block `tool_result` with the matching `tool_use_id`.

- Model-id behavior:
  - `member_configs.llm_model = "anthropic/claude-sonnet-4-6"` resolves to upstream payload `model: "claude-sonnet-4-6"`.
  - A stale OpenAI-compatible Anthropic config does not silently claim support; it fails or is migrated to native `anthropic-messages`.

- Regression guard for architecture:
  - No sidecar test should assert OpenAI-to-Anthropic body, stream, tool-call, or error translation. All provider-shape conversion must be owned by OpenClaw.
