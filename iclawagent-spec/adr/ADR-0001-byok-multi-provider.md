# ADR-0001 — Multi-provider BYOK uses centralised portal-api keyring

- **Status:** Accepted (2026-05-30)
- **Decision drivers:** Portal-web Settings currently supports OpenAI BYOK only; we need first-class support for Anthropic Claude, OpenRouter, DeepSeek, and Google Gemini while preserving the existing security boundary that keeps LLM credentials out of the OpenClaw main container.
- **Related handoff:** docs/agent-handoffs/byok-multi-provider-system-development.md (not included in this public snapshot)
- **Provider survey contract:** [iclawagent-spec/survey/llm-provider-integration-contract.md](../survey/llm-provider-integration-contract.md)
- **Module rules:** `.claude/rules/module-responsibilities.md` (sidecar admin is orchestrator-only; sidecar submodule isolation)
- **Network contract:** `iclawagent-spec/system-design/network-contract.md`

---

## Context

Today's BYOK path is hard-coded for a single OpenAI key per member:

- `member_configs.llm_provider` + `member_configs.llm_api_key_enc` (single encrypted column)
- `PATCH /members/me/config` → `syncApiKeyRotation` → `orchestrator.rotateKey(machineId, …)` → `iclaw-openclaw-proxy(sidecar) /admin/rotate-key`
- `provision.ts` re-injects the active `LLM_PROVIDER` / `LLM_BASE_URL` / `LLM_API_KEY` triple as boot env on every cold start so the key survives instance destroy/rebuild

To support multiple providers per member, two architectural directions were considered.

## Option A — Centralised multi-provider BYOK (Chosen)

Portal-api owns a per-provider encrypted keyring. Member submits a key for `(provider)`; portal-api encrypts and stores it; orchestrator pushes it to the sidecar; sidecar swaps the active `(provider, baseUrl, apiKey)` triple atomically. The sidecar additionally caches the inactive keys so provider switching is instant.

**Pros**
- Reuses today's path end-to-end (`PATCH /members/me/config` → `config-sync` → `orchestrator.rotateKey` → `sidecar /admin/rotate-key`). No new public surface, no new auth boundary.
- Keys survive instance destroy/rebuild (`provision.ts` re-injects active triple from persisted credentials on boot). Direction B would lose the key whenever a member's instance is rebuilt unless we still persist it server-side — which collapses B back into A.
- Onboarding flow is unchanged: "pick provider + paste key → Save" is one round-trip; the member never has to wait for an instance to exist before saving a key.
- Encryption-at-rest is already enforced (`crypto.encrypt(value, memberId)`); the control plane never sees plaintext at rest, only in transit during sync.
- Backoffice/admin can show `llm_byok_providers` per-provider status for support without exposing the key.

**Cons**
- Plaintext keys transit portal-api during the PATCH request (already true today for OpenAI).
- Adds one schema migration (`member_llm_credentials` child table keyed by `(member_id, provider)`).

## Option B — Direct-to-sidecar BYOK (Rejected)

Portal-web obtains a short-lived sidecar admin grant (signed by orchestrator) and POSTs the API key directly to the member's `iclaw-openclaw-proxy(sidecar) /admin/rotate-key`. Portal-api stores only the provider id + a per-provider status flag.

**Pros**
- Plaintext API key never touches portal-api at all.
- Conceptually clean "credentials only live in the sidecar".

**Cons (decisive)**
- **Sidecar is internal-only.** Today's sidecar admin port is only reachable via Zeabur internal network from orchestrator (`buildSidecarUrl`). Exposing it to the browser requires a new public ingress + minted-grant scheme, which is a substantial new auth surface and violates the "orchestrator is the only caller of sidecar admin" invariant in `.claude/rules/module-responsibilities.md`.
- **No durable store.** Instance destroy/rebuild (instance cleanup, hibernation, provisioner re-runs) wipes the in-memory key. Either we re-prompt the user every time (terrible onboarding) or portal-api persists the key anyway (which is Option A).
- **Onboarding regression.** Today a member can save LLM config before the instance is ready (`syncApiKeyRotation` no-ops when no running instance). Direction B forces "instance must be running before BYOK can be saved", which breaks the existing `current_step = "llm"` step ordering.
- **Multi-provider switching is harder.** Each rotation needs a fresh round-trip to the (possibly cold) sidecar; sidecar can't pre-warm an inactive provider's key.

## Decision

**Adopt Option A.** Centralised BYOK with portal-api persistence; sidecar extended to hold a small in-memory keyring keyed by provider id; orchestrator continues to be the only caller of the sidecar admin API.

Plaintext-leak risk is mitigated by:

1. At-rest encryption with member-scoped key (`crypto.encrypt(plain, memberId)`)
2. TLS in transit on every hop
3. Never logging key material (reuse `redact*` patterns)
4. `llm_byok_providers` is the only credential state returned by GET — same status-only model that already passed review for OpenAI

## Consequences

- New table `member_llm_credentials (member_id, provider, api_key_enc, base_url, …)` with `PRIMARY KEY (member_id, provider)`.
- `member_configs.llm_api_key_enc` is dropped in the same migration (system is pre-launch; no production rows to preserve).
- `member_configs.llm_provider` remains the *active* provider pointer.
- `LLM_PROVIDERS` catalogue in `packages/shared/src/config.ts` becomes the single source of truth for provider id, label, default base URL, `apiStyle` (`openai` | `anthropic` | `google-generative-ai`), default model, and BYOK eligibility.
- Sidecar gains a small in-memory keyring + provider auth/header injection in the LLM proxy handler; submodule isolation rule unchanged (no `@iclawagent/*` imports). The sidecar is a credential/header relay only and must not translate provider request bodies, streaming chunks, tool-call formats, response bodies, usage fields, or error formats. It may normalize provider-owned base path prefixes when OpenClaw's native provider path and the upstream base URL differ, such as relaying Google native `/v1/models/...` requests to the Gemini `/v1beta/models/...` base path.
- Future migration to Option B remains possible but is explicitly deferred; revisit only if plaintext-in-transit through portal-api becomes unacceptable for compliance reasons.

Provider support claims are governed by the survey contract:

- [LLM Provider Integration Contract](../survey/llm-provider-integration-contract.md)
- [OpenRouter BYOK Provider Survey](../survey/provider-openrouter-byok.md)
- [Anthropic Claude BYOK Provider Survey](../survey/provider-anthropic-byok.md)
- [Together BYOK Provider Survey](../survey/provider-together-byok.md)
- [Groq BYOK Provider Survey](../survey/provider-groq-byok.md)
- [DeepSeek BYOK Provider Survey](../survey/provider-deepseek-byok.md)
- [Google Gemini BYOK Provider Survey](../survey/provider-google-gemini-byok.md)

A provider should not be exposed in Portal until its survey maps it to a shared integration class and the required contract tests pass. Product policy resolved on 2026-06-02: there is no public `experimental` provider state. A provider is either fully implemented and visible in Portal, or `blocked`/hidden from Portal. Backoffice may later expose controls to disable otherwise-supported providers.

### Amendment 2026-05-31 (follow-up decisions, not yet in code)

- **Restart recovery (D-A):** the sidecar keyring is **in-memory only** with no at-rest persistence. Durability across Zeabur restarts is provided by an orchestrator **health-check re-seed** that detects an empty/unhealthy sidecar keyring and calls `seedLlmKeyringFromDb`. This supersedes the earlier implication that re-seed happens only during provisioning. If re-seed fails, Portal shows a member-friendly degraded BYOK status and Backoffice shows the detailed operational reason.
- **Unified provider auth delivery (D-B):** the orchestrator is the single source of every provider's API key **and** required auth metadata. One mechanism for all providers: per keyring entry the orchestrator pushes `{ apiKey, baseUrl, apiStyle, requiredAuth }`; the sidecar stores it in memory only and stamps provider auth/metadata on outbound calls. This includes OpenRouter `HTTP-Referer` + `X-OpenRouter-Title`, Anthropic `anthropic-version`/headers, Google native `x-goog-api-key`, and DeepSeek Bearer auth. This supersedes the earlier "OpenRouter headers defaulted in orchestrator, injection deferred" split. OpenRouter attribution defaults are platform-level values (`HTTP-Referer = env OPENROUTER_HTTP_REFERER || "https://www.iclawagent.com"`, `X-OpenRouter-Title = env OPENROUTER_TITLE || "iClawAgent"`), not member display names.
- **No sidecar translation (D-C):** the sidecar proxy only injects credentials/headers and forwards the request body/stream/response as-is. It will not perform OpenAI<->Anthropic, OpenAI<->Gemini, or any other provider request/response translation. Limited base-path normalization is allowed when preserving OpenClaw's native provider request shape requires composing the upstream base URL path, such as Google native `/v1/models/...` to Gemini `/v1beta/models/...`. The Anthropic survey confirms OpenClaw can emit native Anthropic Messages API requests via `api: "anthropic-messages"` and canonical `anthropic/<model>` refs. Google uses OpenClaw's official/default native `google-generative-ai` provider route with `x-goog-api-key` injection. DeepSeek uses OpenClaw's OpenAI-compatible DeepSeek provider route with Bearer auth. Implementation must configure each provider's OpenClaw-owned request shape and prove relay, quota, auth, streaming, tool-use, and error pass-through with contract tests before Portal exposes it. If a provider would require semantic sidecar translation, classify it as `blocked`/hidden. The credential boundary is unchanged.

### Amendment 2026-06-02 (product policy)

- **Provider visibility:** Anthropic, OpenRouter, DeepSeek, and Google Gemini are intended to be implemented in the shared BYOK framework. Portal must not expose a partially implemented provider; no public `experimental` state is used.
- **Blocked providers:** `blocked` is retained for hidden/disabled providers. Portal does not show blocked providers; Backoffice may later provide controls to disable providers.
- **OpenRouter attribution:** OpenRouter attribution headers are used for app attribution, rankings, and analytics, not for inference. iClawAgent uses platform defaults and env overrides, and does not default to member-identifying values.

### Amendment 2026-06-03 (provider scope)

- **Four-provider implementation phase:** Anthropic, OpenRouter, DeepSeek, and Google Gemini should be implemented together in the shared BYOK framework. Portal visibility remains gated by provider readiness and required contract tests.
- **Google Gemini route:** Google BYOK follows OpenClaw's official/default native `google-generative-ai` provider route. The sidecar injects `x-goog-api-key` and does not translate request or stream shapes. The Gemini OpenAI-compatible endpoint is deferred for this release.
- **DeepSeek route:** DeepSeek is included as `openai-compatible-pass-through` with normal Bearer auth, no extra required provider headers, and no sidecar translation. It remains hidden/blocked until DeepSeek contract tests pass.
- **No public experimental providers:** DeepSeek and Google do not use a public `experimental` state. They are hidden/blocked until tests pass, then ready/visible.
