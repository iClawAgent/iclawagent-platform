# Trace: "Model login expired on the gateway for openai" (Codex OAuth, non-interactive provisioning)

**Repo:** `openclaw` (branch `2026.6.6_ver`) · **Date:** 2026-06-28
**Symptom:** iClawAgent writes Codex OAuth state to `auth-profiles.json`; config patch + hot reload succeed; Telegram run enters the Codex harness; then fails with `refresh_token_reused` and the bot replies:
> ⚠️ Model login expired on the gateway for openai. Re-auth with `openclaw models auth login --provider openai`, then try again.

**Method:** First-hand source reading (citations below) cross-checked against a 9-agent adversarial workflow (4 investigators → 4 independent verifiers → synthesis, 655k tokens). Both arrived at the same conclusion.

---

## TL;DR — the headline finding

The credential schema, profile **key** (`openai:default`), provider id (`openai`), field names, and `expires` units that iClawAgent uses are **all correct**. The problem is **the storage backend**:

> In this codebase the running gateway reads credentials **only from SQLite** (`<agentDir>/openclaw-agent.sqlite`, table `auth_profile_store`, row `store_key="primary"`, column `store_json`). A hand-written **`auth-profiles.json` is never parsed for credential content** — it is a legacy/logical name used only for existence probes, path-identity/locking, secret-ref labels, and doctor display.

Because the freshly provisioned tokens never reach the store the runtime reads, the Codex run authenticates with whatever `openai:default` credential already lives in SQLite (e.g. from a prior real login or earlier provisioning). That stored refresh token has already been rotated/consumed, so the refresh POST returns `401 refresh_token_reused`. The built-in reuse‑recovery cannot help because it only re‑reads the **on-disk SQLite** store and requires the credential to have **changed** — which it never does, since iClawAgent wrote a JSON file SQLite doesn't read.

There is also a **second, independent failure mode** that bites even if you write SQLite correctly: providing a **single-use refresh token that was already consumed** (or a wrong `expires`), which produces the same `refresh_token_reused`.

---

## 1. Where is the "Model login expired" message generated?

**Surface string** — template literal in `buildExternalRunFailureReply`:

- `src/auto-reply/reply/agent-runner-execution.ts:827-841`
  ```ts
  const oauthRefreshFailure =
    classifyOAuthRefreshFailureError(error) ?? classifyOAuthRefreshFailure(normalizedMessage);
  if (oauthRefreshFailure) {
    const loginCommand = buildOAuthRefreshFailureLoginCommand(oauthRefreshFailure.provider);
    if (oauthRefreshFailure.reason) {
      return {
        text: `⚠️ Model login expired on the gateway${oauthRefreshFailure.provider ? ` for ${oauthRefreshFailure.provider}` : ""}. Re-auth with \`${loginCommand}\`, then try again.`,
        ...
  ```
  The "expired" variant is chosen only when `oauthRefreshFailure.reason` is truthy; otherwise the softer "Model login failed … please try again" variant (line 837-840) is used. `refresh_token_reused` is a reason, so you get "expired".

**Classifier** — maps the reason and extracts the provider:

- `src/agents/auth-profiles/oauth-refresh-failure.ts:60-66` — `classifyOAuthRefreshFailureReason` substring-matches `"refresh_token_reused"`.
- `:35` regex `OAuth token refresh failed for ([^:]+):` extracts the provider from the message; `:94-102` `classifyOAuthRefreshFailureError` pulls `provider`/`reason` off the structured error.

**Upstream error-propagation chain (401 → surface):**

1. `src/agents/auth-profiles/oauth.ts:186-209` `refreshOAuthCredential` → `refreshProviderOAuthCredentialWithPlugin({ provider, context })` POSTs the stored refresh token; OpenAI returns `401 refresh_token_reused`.
2. `src/agents/auth-profiles/oauth.ts:167-174` `isRefreshTokenReusedError` detects it (substring match on `refresh_token_reused` / "refresh token has already been used").
3. `src/agents/auth-profiles/oauth-manager.ts:837-843` throws **`OAuthManagerRefreshError`** (extends `OAuthRefreshFailureError`) after every recovery path fails — message built at `:96` as `OAuth token refresh failed for ${params.credential.provider}: …`.
4. Alternatively re-wrapped at `src/agents/auth-profiles/oauth.ts:508-515` as `OAuthRefreshFailureError` (`OAuth token refresh failed for ${cred.provider}: …`) in the `resolveApiKeyForProfile` catch when `isRefreshTokenReusedError(surfacedCause)`.
5. Either error reaches `buildExternalRunFailureReply` and renders the message above.

**Why the message says `for openai` (not `openai-codex`/`codex`):** the provider string is `credential.provider` taken verbatim from the stored profile record (`oauth-manager.ts:96`, `oauth.ts:509`). iClawAgent wrote `provider: "openai"`, and `agentRuntime.id = "codex"` is hard-mapped to auth provider `"openai"` anyway (`src/agents/runtime-plan/auth.ts:16,29` — `CODEX_HARNESS_AUTH_PROVIDER = "openai"`). So `"openai"` is expected and correct, not a clue to a mismatch.

---

## 2. What auth-profile path does the runtime read?

**The runtime reads SQLite, not the JSON file.**

- `src/agents/auth-profiles/sqlite.ts:54-65` — the store lives at `path.join(<agentDir>, "openclaw-agent.sqlite")`.
- `src/agents/auth-profiles/sqlite.ts:127-147` `readPersistedAuthProfileStoreRaw` reads `auth_profile_store.store_json WHERE store_key = "primary"` (`PRIMARY_ROW_KEY = "primary"`, `:34`).
- `src/agents/auth-profiles/persisted.ts:788-805` `loadPersistedAuthProfileStore` calls **only** `readPersistedAuthProfileStoreRaw` (SQLite). `src/agents/auth-profiles/store.ts:753-786` (`loadAuthProfileStoreForAgent`) and the OAuth refresh loader `loadStoredOAuthRefreshStore` (`oauth-manager.ts:239-243`) flow through that same read.
- Writes are symmetric: `store.ts:1007-1021` `saveAuthProfileStore` → `writePersistedAuthProfileStoreRaw` (`sqlite.ts:173-201`) → SQLite. There is **no production writer of `auth-profiles.json`** in `src/agents/auth-profiles/`.

**`auth-profiles.json` is vestigial / logical:**

- `src/agents/auth-profiles/path-constants.ts:1-2` — the filename is "retained for direct file compatibility".
- `resolveAuthStorePath` (`path-resolve.ts:18-21`) returns the `.json` path, but it is used only for: existence probes (`source-check.ts`, `secrets/runtime-fast-path.ts:101-107`), path-equality/mirroring (`store.ts:794-795,841-842`; `oauth-manager.ts:475,619`), and **display** (`directive-handling.auth.ts:230`). Note the *display* resolver actually points at the SQLite DB (`path-resolve.ts:36-39` → `resolveAuthProfileDatabasePath`).
- `src/security/audit-extra.async.ts:713` literally labels it `"legacy auth-profiles.json"`.
- `src/secrets/target-registry-types.ts` uses `"auth-profiles.json"` only as a *logical `configFile` label* for secret references — not a physical read.
- The only JSON files imported as credentials are **different** files: legacy `oauth.json` (`persisted.ts:761-763` `mergeOAuthFileIntoStore` → `resolveOAuthPath`) and legacy `auth.json` (`path-constants.ts:6`; `persisted.ts:807-809`). Neither is `auth-profiles.json`.
- Confirmed by tests that exercise the real store via SQLite, e.g. `src/infra/backup-create.test.ts:555-557` reads `SELECT store_json FROM auth_profile_store WHERE store_key='primary'` and asserts `profiles["openai:default"]`; `src/agents/agent-model-discovery.auth.test.ts:77` seeds via `writePersistedAuthProfileStoreRaw`.

> **The path iClawAgent writes (`/root/.openclaw/agents/main/agent/auth-profiles.json`) is the right *directory* but the wrong *backend*.** The runtime reads `/root/.openclaw/agents/main/agent/openclaw-agent.sqlite`.

**Agent-dir resolution:** `<stateDir>/agents/<agentId>/agent`. `stateDir` = `OPENCLAW_STATE_DIR` else `<home>/.openclaw` (`src/config/paths.ts`). Default agent id is `main`. For root with no overrides → `/root/.openclaw/agents/main/agent/`.

> ⚠️ **UNVERIFIED:** No startup migration importing an existing `auth-profiles.json` **into** SQLite was found in the read paths (`persisted.ts`, `store.ts`, `sqlite.ts` import only `oauth.json`/`auth.json`). A full audit of state-migration code was not performed. The wizard "migration import" (`src/wizard/setup.migration-import.ts`) is cross-tool (hermes, etc.), fresh-setup-gated, and onboarding-only — it does **not** import `auth-profiles.json` on hot reload.

---

## 3. What profile key does it expect for provider `openai`?

**`openai:default` — exactly what iClawAgent uses. This is correct.**

- Key form is `${provider}:${profileName || "default"}` — `buildAuthProfileId` in `src/agents/auth-profiles/identity.ts:25-33`.
- The Codex app-server bridge resolves the order for provider `"openai"` and uses default id `"openai:default"`: `extensions/codex/src/app-server/auth-bridge.ts:30` `CODEX_APP_SERVER_AUTH_PROVIDER = "openai"`, `:38` `OPENAI_CODEX_DEFAULT_PROFILE_ID = "openai:default"`, lookup at `:88-102`.
- `agentRuntime.id = "codex"` maps to auth provider `"openai"`: `src/agents/runtime-plan/auth.ts:16,29`.
- Constant confirms: `src/agents/auth-profiles/constants.ts:21` `OPENAI_CODEX_DEFAULT_PROFILE_ID = "openai:default"`.
- `"openai-codex"` is **not** a runtime lookup key — it is only a legacy ref label (`src/agents/auth-profiles/legacy-oauth-ref.ts:11`) and a doctor session-route ownership prefix (`extensions/codex/doctor-contract-api.ts:72-75`). `normalizeProviderId` only trims+lowercases; it does not rewrite `openai` ⇄ `openai-codex`.

---

## 4. What JSON schema does it expect?

**Flat, camelCase `OAuthCredential` — which is what iClawAgent uses. Correct.**

Type: `src/agents/auth-profiles/types.ts:13-25,59-72`
```ts
type OAuthCredentials = {
  access: string;        // required
  refresh: string;       // required (for refresh)
  expires: number;       // epoch MILLISECONDS
  provider?: OAuthProvider;
  email?: string; enterpriseUrl?: string; projectId?: string;
  accountId?: string; chatgptPlanType?: string; idToken?: string;
};
type OAuthCredential = OAuthCredentials & {
  type: "oauth";
  provider: string;
  oauthRef?: LegacyOAuthRef; clientId?: string; copyToAgents?: boolean; ...
};
```

The persisted store wrapper is `{ version: number; profiles: Record<string, AuthProfileCredential> }` (`types.ts:128-132`). Loader requires `profiles` to be an object or it rejects the store (`persisted.ts:277-279`); `version` is optional and defaulted (`persisted.ts:292`).

**Rules that matter:**
- Field names are **flat camelCase**: `access`, `refresh`, `expires`, `accountId`. **NOT** `access_token` / `refresh_token` / `expires_at` / `account_id`, and **no** `oauth:{}` or `tokens:{}` wrapper.
- `expires` is **epoch milliseconds**, compared directly to `Date.now()` with a 5-minute refresh margin: `src/agents/auth-profiles/credential-state.ts:19` (`DEFAULT_OAUTH_REFRESH_MARGIN_MS = 5*60*1000`), `:25-49` (`resolveTokenExpiryState`), `:53-73` (`hasUsableOAuthCredential`). A value in **seconds** (≈1.7e9) looks like 1970 → `expired` → forces an immediate refresh on the very first request. A value within 5 minutes of now → not `valid` → also forces a refresh.

iClawAgent's `{ provider, type:"oauth", access, refresh, expires(ms), accountId }` matches this exactly — so the schema is **not** the bug (but it's moot, because the JSON is never read).

---

## 5. During refresh, does it persist the rotated refresh token?

**Yes — rotated access *and* refresh are persisted to the (SQLite) store before the new credential is returned, and persistence failure is fatal.**

`src/agents/auth-profiles/oauth-manager.ts:587-633` (inside the locked refresh):
```ts
const refreshedCredentials = await withRefreshCallTimeout(... async () => {
  const refreshed = await adapter.refreshCredential(credentialToRefresh);
  return refreshed ? ({ ...credentialToRefresh, ...refreshed, type: "oauth" }) : null;
});
...
store.profiles[params.profileId] = refreshedCredentials;
const persisted = await saveOAuthCredentialWithStoreLock({ ...credential: refreshedCredentials });
if (!persisted) {
  throw new Error("Failed to persist refreshed OAuth credential");
}
```
- The provider refresh returns the rotated tokens: `extensions/openai/openai-chatgpt-oauth-flow.runtime.ts:245-296` (`grant_type=refresh_token`) returns new `access_token`, `refresh_token`, `expires_in`; `refreshOpenAICodexToken` (`:556-573`) returns `{access, refresh, expires, accountId}`. (Endpoint `https://auth.openai.com/oauth/token`, client_id `app_EMoamEEZ73f0CkXaXp7hrann`, scope `openid profile email offline_access`; OpenAI **rotates the refresh token on every call** → an already-used token yields `refresh_token_reused`.)
- `saveOAuthCredentialWithStoreLock` (`oauth-manager.ts:426-464`) writes via `updateAuthProfileStoreWithLock` (compare-and-set + identity-safety checks).
- Sub-agent stores also mirror to the main store (`oauth-manager.ts:618-626`).
- **Reuse recovery** (`oauth-manager.ts:735-773`): on `refresh_token_reused`, it first adopts a credential another process already rotated via `loadFreshStoredOAuthCredential({ requireChange: true })`, then retries one refresh. **Key caveat:** recovery re-reads the **SQLite** store and only succeeds if the on-disk credential **changed**. If iClawAgent wrote `auth-profiles.json` (which SQLite doesn't read/update), nothing ever changes → recovery yields nothing → the error is thrown. This is precisely why the documented persist/lock/retry fixes (CHANGELOG #53082) do **not** save this integration.

---

## 6. Is refresh protected against concurrent refresh?

**Yes — two layers, per `(provider, profileId)`.**

- **In-process FIFO queue:** `src/agents/auth-profiles/oauth-manager.ts:361-365,647-671` (`refreshOAuthTokenWithLock`) chains promises keyed `${provider}\0${profileId}` (NUL-separated), so only one refresh per profile runs at a time within the process.
- **Cross-process file lock:** `oauth-manager.ts:476-479` `withFileLock(resolveOAuthRefreshLockPath(provider, profileId), OAUTH_REFRESH_LOCK_OPTIONS, …)`. Lock path: `<stateDir>/locks/oauth-refresh/lock-<digest(JSON([provider,profileId]))>` (`path-resolve.ts:64-68`). Comment at `:47-58` and `constants.ts:37-61` explain this is the serialization point that prevents the `refresh_token_reused` storm (#26322).
- **Reloads fresh creds inside the lock:** `oauth-manager.ts:480` `loadStoredOAuthRefreshStore(ownerAgentDir)` re-reads on-disk state after acquiring the lock, and adopts a peer's freshly rotated credential before attempting its own refresh (`:497-538`).
- Timing invariant: `OAUTH_REFRESH_CALL_TIMEOUT_MS (120s) < OAUTH_REFRESH_LOCK_OPTIONS.stale (180s)` (`constants.ts:43-69`) so a slow-but-legitimate refresh is never treated as a stale lock.

> This lock only coordinates **OpenClaw's own** refreshes. It cannot stop an **external** holder of the same single-use refresh token (the source Codex CLI, or iClawAgent itself) from rotating it out-of-band — which is the second root-cause vector below.

---

## 7. What should iClawAgent use instead of `openclaw models auth login --provider openai`?

`openclaw models auth login` **requires an interactive TTY** and cannot be scripted:
- `src/commands/models/auth.ts:964-969` throws `models auth login requires an interactive TTY. In automation, use openclaw models auth paste-token …`.
- `--device-code` is **not** a non-interactive path — it routes through the same `modelsAuthLoginCommand` and hits the same TTY guard (`src/cli/models-cli.ts:359-370`).
- `paste-token` exists (`auth.ts:647-712`) but stores a `type:"token"` (static, **non-refreshable**) credential — unsuitable for a short-lived ChatGPT access token.

Internally, login persists via `upsertAuthProfileWithLock` → `updateAuthProfileStoreWithLock` → `saveAuthProfileStore` → **SQLite** (`auth.ts:440-451`; `profiles.ts:197-214`). To provision non-interactively you must write that **same SQLite store**, not the JSON file.

### Preferred: programmatic upsert (in-process / plugin)
`src/agents/auth-profiles/upsert-with-lock.ts` → `src/agents/auth-profiles/profiles.ts:197-214`:
```ts
await upsertAuthProfileWithLock({
  profileId: "openai:default",
  agentDir: "/root/.openclaw/agents/main/agent", // omit for the default "main" agent
  credential: {
    type: "oauth",
    provider: "openai",
    access: "<access_token>",
    refresh: "<refresh_token>",      // must be FRESH / not yet redeemed
    expires: <epoch_ms>,             // ms; set > now + 5 min
    accountId: "<chatgpt_account_id>",
    // optional: chatgptPlanType, email
  },
});
// then make it the selected profile for the provider:
await promoteAuthProfileInOrder({
  agentDir: "/root/.openclaw/agents/main/agent",
  provider: "openai",
  profileId: "openai:default",
  createIfMissing: true,
});
```
This acquires the store transaction lock, merges (doesn't clobber sibling profiles), and writes the row the runtime reads. It is exactly what the CLI does.

### Lower-level equivalent (only if you cannot call the helper)
`writePersistedAuthProfileStoreRaw({ version: 1, profiles: { "openai:default": { …credential… } } }, agentDir)` (`sqlite.ts:173-201`) writes `auth_profile_store(store_key="primary", store_json=<json>)` in `<agentDir>/openclaw-agent.sqlite`. Prefer `upsertAuthProfileWithLock` — the raw writer clobbers the whole `profiles` map and bypasses the lock.

> **Do not write `auth-profiles.json`.** It is inert for credential content in this codebase.

For the harness selection, the config patch iClawAgent already applies is fine and lives in the **config** store (not the auth DB):
- `agents.defaults.model = "openai/gpt-5.4"`
- `agents.defaults.models["openai/gpt-5.4"].agentRuntime.id = "codex"`

(For reference, native login defaults the model to `openai/gpt-5.5` and never sets `agentRuntime.id` itself — the Codex runtime is resolved by the OpenAI provider's model-resolution hooks; `extensions/openai/default-models.ts:8-9`, `extensions/openai/openai-chatgpt-provider.ts`. Pinning `agentRuntime.id=codex` is non-standard but harmless and not the cause.)

---

## 8. Minimal integration contract — non-interactive OpenAI/Codex OAuth provisioning

**Target store (REQUIRED)**
- SQLite DB: `<agentDir>/openclaw-agent.sqlite`, table `auth_profile_store`, row `store_key = "primary"`, column `store_json`.
- `<agentDir>` = `<stateDir>/agents/<agentId>/agent`; default → `/root/.openclaw/agents/main/agent` (`stateDir` = `OPENCLAW_STATE_DIR` or `<home>/.openclaw`; default agent id `main`).
- **Do NOT** target `auth-profiles.json` — never read as credential content.

**Profile key (REQUIRED)**
- `"openai:default"` (provider `openai` + name `default`). The Codex harness hard-maps auth provider to `openai`.

**`store_json` schema (REQUIRED)**
```jsonc
{
  "version": 1,                         // number; optional but set it
  "profiles": {                         // object REQUIRED (store rejected if not an object)
    "openai:default": {
      "type": "oauth",                  // literal "oauth"
      "provider": "openai",             // lowercase "openai"
      "access": "<access_token>",       // non-empty string
      "refresh": "<refresh_token>",     // string; FRESH/unconsumed
      "expires": 1730000000000,         // EPOCH MILLISECONDS; 0 < x <= MAX_DATE; and > now + 5 min
      "accountId": "<chatgpt_account_id>",
      "chatgptPlanType": "<plan>",      // optional
      "email": "<email>"                // optional
    }
  }
}
```
Flat camelCase only. **No** `access_token`/`refresh_token`/`expires_at`/`account_id`; **no** `oauth:{}`/`tokens:{}` nesting.

**Config patch (separate from the auth DB; lives in the config store)**
- `agents.defaults.model = "openai/gpt-5.4"`
- `agents.defaults.models["openai/gpt-5.4"].agentRuntime.id = "codex"`

**Persistence / locking the writer MUST respect**
1. Write **through SQLite**, ideally via `upsertAuthProfileWithLock` (uses the SQLite write transaction + store lock) and call `promoteAuthProfileInOrder` so the profile is actually selected.
2. Supply a **fresh, single-use-unconsumed refresh token**. Do **not** run your own refresh to "validate" the token before writing (that consumes/rotates it). Do **not** keep another process (e.g. the source Codex CLI) live and rotating the same refresh token.
3. Set `expires` (ms) with **> 5 minutes** headroom so the first run uses the access token instead of force-refreshing.
4. **Provision before the run starts and then let OpenClaw own all refreshes** — it persists rotated tokens back to SQLite under its file lock. Don't race it.

**Post-write verification**
- Confirm `loadAuthProfileStoreForRuntime(agentDir).profiles["openai:default"]` is present, or use a status/doctor surface that reads the SQLite store, e.g. `openclaw models list` / `openclaw models auth status`. If a check reports the source as `auth-profiles.json` but the credential as "missing", that confirms the JSON-vs-SQLite mismatch.

**Explicitly unverified**
- The exact doctor subcommand/flags to validate a Codex OAuth profile non-interactively (multiple doctor modules exist: `doctor-auth-flat-profiles.ts`, `doctor-auth-oauth-sidecar.ts`, `doctor/shared/stale-oauth-profile-shadows.ts`).
- Whether any state-migration step copies an existing `auth-profiles.json` into SQLite under specific conditions (no such importer found in the live read paths; full migration audit not done).
- The exact prior contents of the affected host's SQLite `auth_profile_store` (i.e., which stale `openai:default` credential was actually used). The reuse symptom is consistent with a stale stored token.

---

## Root-cause summary & concrete mismatches

| # | Aspect | iClawAgent value | Expected | Verdict |
|---|--------|------------------|----------|---------|
| 1 | **Storage backend** | writes `auth-profiles.json` | SQLite `openclaw-agent.sqlite` → `auth_profile_store["primary"].store_json` | ❌ **DECISIVE BUG** — JSON content never read |
| 2 | Profile key | `openai:default` | `openai:default` | ✅ correct |
| 3 | Provider id | `openai` | `openai` (codex harness → `openai`) | ✅ correct |
| 4 | Field names / nesting | flat `access/refresh/expires/accountId` | flat camelCase, `type:"oauth"` | ✅ correct |
| 5 | `expires` units | epoch ms | epoch ms (> now + 5 min) | ✅ correct (but moot) |
| 6 | Refresh-token freshness | (depends on source) | must be unconsumed/single-use-fresh | ⚠️ **2nd vector** — stale/used token → `refresh_token_reused` |
| 7 | `version` / `chatgptPlanType` | may be omitted | `version` optional; planType cosmetic | ➖ non-causal |

**Primary cause:** credentials written to `auth-profiles.json` never reach the SQLite store the gateway reads, so the run uses a stale stored `openai:default` token → `refresh_token_reused`; built-in recovery can't help because SQLite never changes. **Secondary cause:** even a correct SQLite write fails if the provided refresh token was already redeemed or `expires` is wrong. **Fix:** provision via `upsertAuthProfileWithLock` (SQLite) with a fresh refresh token and future `expires` (ms), then let OpenClaw own refreshes. The `config.patch`/hot-reload "succeeding" is expected — config is a separate store untouched by the auth backend.
