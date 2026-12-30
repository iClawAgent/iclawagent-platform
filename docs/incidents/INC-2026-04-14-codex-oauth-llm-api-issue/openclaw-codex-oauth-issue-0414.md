I reviewed both pieces: newer OpenClaw fixes after `v2026.4.14`, and the exact `auth-profiles.json` shape that iClawAgent writes.

My conclusion: the iClawAgent auth profile format is basically compatible with OpenClaw. The more likely root cause is that OpenClaw `2026.4.11` and `2026.4.14` were still missing later `openai-codex` transport hardening, especially around stale/legacy Codex transport metadata and HTML/Cloudflare error handling.

**What I found**

OpenClaw’s expected Codex OAuth profile is:
- path: `agents/main/agent/auth-profiles.json` (oauth.md)
- profile id: `openai-codex:default` (constants.ts)
- fields: `type: "oauth"`, `provider: "openai-codex"`, `access`, `refresh`, `expires`, optional `accountId` (types.ts, onboard-auth.test.ts)

That matches what iClawAgent writes in [codex-oauth.ts](https://github.com/iClawAgent/iclaw-openclaw-proxy/blob/main/src/services/codex-oauth.ts):
- same path
- same profile id
- same `provider`
- same `type`
- `expires` is written in milliseconds, which is what OpenClaw expects

So the stored profile shape itself does not look broken.

**The one mismatch I do see**
- iClawAgent extracts `accountId` from JWT using `chatgpt_account_id` / `account_id` / `sub` ([codex-oauth.ts](https://github.com/iClawAgent/iclaw-openclaw-proxy/blob/main/src/services/codex-oauth.ts))
- current OpenClaw prefers `chatgpt_account_user_id` / `chatgpt_user_id` / `user_id` for identity derivation (openai-codex-auth-identity.ts)

But this is probably not the main failure, because in OpenClaw I only found `accountId` used for Codex usage polling headers (`ChatGPT-Account-Id`), not on the main model request path (provider-usage.fetch.codex.ts). So a wrong/missing `accountId` would more likely affect usage/quota status, not the actual inference call.

**Why I think OpenClaw version is the bigger issue**

Two OpenClaw fixes landed after `v2026.4.14` and are very close to your symptom:

- `#67635` in `v2026.4.15`: normalize stale `openai-codex` transport metadata, including legacy `https://chatgpt.com/backend-api/v1`, so old Codex rows self-heal instead of going through broken HTML/Cloudflare paths (CHANGELOG.md, commit `90801ba400`)
- `#67642` in `v2026.4.15`: classify HTML provider error pages correctly instead of surfacing misleading transport/DNS-style errors (CHANGELOG.md)

And the exact code fix in `v2026.4.15` expanded Codex base URL recognition from only `chatgpt.com/backend-api` to also accept `/backend-api/v1`, then normalize back to canonical Codex transport (commit diff, openai-codex-provider.ts).

That lines up very well with your log pattern:
- `provider=openai-codex`
- HTML returned in `rawError`
- then shown as a DNS lookup failure

So for `2026.4.11` and `2026.4.14`, I think this is the most likely explanation:
1. iClawAgent successfully wrote a basically valid OAuth profile.
2. OpenClaw native Codex runtime started using it.
3. But old/stale Codex transport metadata or a legacy backend URL path caused requests to hit a bad HTML/Cloudflare path.
4. Those versions then surfaced the failure misleadingly.

**About the login method difference**

I still do not think “device code vs OpenClaw browser PKCE login” is the primary root cause.

OpenClaw’s own login flow is browser PKCE (oauth.md, provider-openai-codex-oauth.ts).
iClawAgent uses device auth + token exchange ([device-code.ts](../../../iclawagent-app/packages/portal-api/src/services/device-code.ts), [config.ts](../../../iclawagent-app/packages/shared/src/config.ts)).

Since both end up writing the same stored OAuth credential shape, the runtime compatibility point is the stored profile, not how the token was acquired. I did not find official public OpenAI docs documenting those raw `deviceauth/*` endpoints, so that part is still a fragility risk, but the local source comparison does not support it as the main cause of your observed runtime failure.

**Practical takeaway**
- `auth-profiles.json` written by iClawAgent looks valid enough for OpenClaw.
- The most suspicious bug is in OpenClaw `2026.4.11` / `2026.4.14` native Codex transport handling, fixed in `2026.4.15`.
- Your earlier P1 findings still matter too: iClawAgent can report success before runtime activation fully succeeds.

**Recommended next step**
1. Test with OpenClaw `v2026.4.15` or newer.
2. After OAuth activation, inspect the live effective model/provider config and confirm Codex resolves to canonical `openai-codex-responses` on `https://chatgpt.com/backend-api`, not a stale `/v1` or generic OpenAI responses path.
3. Keep the iClawAgent fixes for “false connected” and “activation success despite patch failure,” because those can mask the real runtime state.

OpenAI sources checked:
- [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-icodex-in-chatgpt)
- [Introducing Codex](https://openai.com/index/introducing-codex/)
- [Codex CLI docs](https://developers.openai.com/codex/cli)

I did not find an official public OpenAI doc for `auth.openai.com/api/accounts/deviceauth/usercode` or `.../deviceauth/token`, so that portion of the analysis is inferred from code rather than directly documented by OpenAI.
