# Together BYOK Provider Survey

Status: Not started
Provider id: `together`
Related contract: [llm-provider-integration-contract.md](llm-provider-integration-contract.md)
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Research Goal

Determine whether Together can be added as an OpenAI-compatible BYOK provider with the shared sidecar credential and provider-auth metadata mechanism.

## Expected Decision

Classify Together as one of:

- `openai-compatible-pass-through`
- `openai-compatible-with-extra-headers`
- `not-supported-for-now`

## Questions To Answer

1. Is Together chat completions OpenAI-compatible for current OpenClaw requests?
2. What is the correct base URL and chat endpoint?
3. What API key format and auth header are required?
4. Are extra headers required or recommended?
5. Does streaming match OpenAI SSE?
6. Does tool calling match OpenAI format?
7. What default model id should be used?
8. What error and rate-limit response format should be handled?
9. What minimum contract test proves support?

## Official References To Collect

- Together API authentication docs:
- Together chat completions docs:
- Together streaming docs:
- Together tool calling docs:
- Together errors/rate limits docs:

## Compatibility Matrix

| Area | Result | Evidence |
| --- | --- | --- |
| OpenAI-compatible chat | Unknown | TBD |
| Streaming | Unknown | TBD |
| Tool calling | Unknown | TBD |
| Extra headers | Unknown | TBD |
| Model id format | Unknown | TBD |
| Error/rate limit behavior | Unknown | TBD |

## Proposed Contract Values

```ts
{
  id: "together",
  integrationClass: "unknown",
  requestShape: "unknown",
  baseUrl: "unknown",
  chatEndpoint: "unknown",
  authHeaders: [],
  supportsStreaming: "unknown",
  supportsToolCalling: "unknown",
  openclawNativeSupport: "unknown",
  sidecarTranslationRequired: false,
  byokSupported: false,
  supportStatus: "blocked",
}
```

## Recommendation

TBD after official docs and one runtime contract test.

## Required Tests Before Support Claim

- Sidecar injects required auth headers without logging secrets.
- OpenClaw request to sidecar succeeds against a Together-compatible mock.
- Streaming and tool call behavior are verified or explicitly disabled.

