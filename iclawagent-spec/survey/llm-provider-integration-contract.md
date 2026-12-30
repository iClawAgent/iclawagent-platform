# LLM Provider Integration Contract Survey

Status: Draft
Owner: BYOK multi-provider research
Related handoff: byok-multi-provider-system-development.md (not included in this public snapshot)
Related ADR: [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md)

---

## Goal

Define one maintainable integration contract for all LLM BYOK providers before adding more provider-specific code.

Every provider survey must answer the same questions and classify the provider into one integration class. The BYOK implementation should then use the shared contract instead of provider-specific branches scattered across portal-api, orchestrator, sidecar, and portal-web.

Load-bearing architecture rule:

> The sidecar is a credential/header relay only. It MUST NOT translate provider request paths, request bodies, streaming chunks, tool-call formats, response bodies, usage fields, or error formats. Provider-native request/response shape must be emitted by OpenClaw itself. If OpenClaw cannot emit a compatible shape and the provider does not accept OpenAI-compatible requests, the provider is not supported for now.

## Non-Goals

- Do not implement provider support in this survey.
- Do not decide model availability or quota policy.
- Do not claim a provider is fully supported until request shape, streaming, tool calling, and error behavior are verified.
- Do not design or implement sidecar OpenAI-to-provider translation.

## Integration Classes

Use exactly one primary class per provider:

- `openai-compatible-pass-through`: Provider accepts OpenAI-compatible requests with standard `Authorization: Bearer <key>` and no required extra headers.
- `openai-compatible-with-extra-headers`: Provider accepts OpenAI-compatible requests but requires or strongly recommends extra headers.
- `openclaw-native-provider-relay`: OpenClaw can emit this provider's native request shape, so sidecar only injects credentials and required headers.
- `not-supported-requires-translation`: Provider would require request/response translation that the sidecar will not perform.
- `not-supported-for-now`: Provider should not be added to BYOK yet.

## Shared Contract Fields

Provider survey results should map to a future descriptor shape similar to:

```ts
type ProviderIntegrationClass =
  | "openai-compatible-pass-through"
  | "openai-compatible-with-extra-headers"
  | "openclaw-native-provider-relay"
  | "not-supported-requires-translation"
  | "not-supported-for-now";

type ProviderRequestShape = "openai-chat-completions" | "anthropic-messages" | "gemini-generate-content" | "unknown";

type RequiredAuthHeader = {
  name: string;
  valueSource: "apiKey" | "static" | "memberConfig" | "platformDefault";
  defaultValue?: string;
  required: boolean;
};

type LlmProviderIntegrationDescriptor = {
  id: string;
  label: string;
  integrationClass: ProviderIntegrationClass;
  requestShape: ProviderRequestShape;
  baseUrl: string;
  chatEndpoint: string;
  modelsEndpoint?: string;
  authHeaders: RequiredAuthHeader[];
  supportsStreaming: "yes" | "no" | "unknown";
  supportsToolCalling: "yes" | "no" | "unknown";
  openclawNativeSupport: "yes" | "no" | "unknown";
  sidecarTranslationRequired: boolean;
  byokSupported: boolean;
  supportStatus: "ready" | "blocked" | "deferred";
};
```

## Required Provider Survey Questions

Each provider survey must answer:

1. Is the provider API OpenAI-compatible?
2. What chat/completions endpoint should OpenClaw call through the sidecar relay?
3. What auth headers are required?
4. Are extra attribution, beta, version, organization, project, or routing headers required?
5. Does streaming use OpenAI-compatible SSE chunks?
6. Does tool calling use OpenAI-compatible schema and response shape?
7. What model id format should users configure?
8. What errors and rate-limit headers should sidecar pass through unchanged?
9. Can OpenClaw emit this provider's native request shape without sidecar translation?
10. Which integration class should iClawAgent use?
11. What is the minimum contract test needed before claiming support?
12. What links to official provider documentation support the answer?

## Provider Survey Files

- [provider-openrouter-byok.md](provider-openrouter-byok.md)
- [provider-anthropic-byok.md](provider-anthropic-byok.md)
- [provider-together-byok.md](provider-together-byok.md)
- [provider-groq-byok.md](provider-groq-byok.md)
- [provider-deepseek-byok.md](provider-deepseek-byok.md)
- [provider-google-gemini-byok.md](provider-google-gemini-byok.md)

## Research Output Rules

- Prefer official provider documentation and OpenClaw source/config behavior over secondary references.
- Include links for every provider-specific API claim.
- Mark unknowns as `unknown`; do not infer compatibility from marketing copy.
- Separate "credential plumbing works" from "runtime inference works".
- Do not recommend sidecar translation as an implementation path. If translation would be required, classify the provider as `not-supported-requires-translation`.
- If OpenClaw native provider support is unknown, classify the provider as `blocked`, not `ready`.
- Product policy resolved on 2026-06-02: Portal has no public `experimental` provider state. Portal shows only `ready` providers. `blocked` providers are hidden from Portal; Backoffice may later expose provider-disable controls.

## Handoff Back To Design

After all provider surveys are complete:

1. Update byok-multi-provider-system-development.md (not included in this public snapshot) with the provider support matrix.
2. Update [ADR-0001-byok-multi-provider.md](../adr/ADR-0001-byok-multi-provider.md) if the common contract changes Option A, sidecar responsibilities, or provider support claims.
3. Convert the shared contract into `packages/shared/src/config.ts` only after the design-reviewer marks the survey set ready.
