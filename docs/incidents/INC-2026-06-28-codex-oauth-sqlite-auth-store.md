# Incident Report: Codex OAuth Still Fails After OpenClaw 2026.6 Upgrade

> Incident ID: INC-2026-06-28  
> Date: 2026-06-27 ~ 2026-06-28  
> Severity: P1 (Telegram agent cannot use Codex OAuth model)  
> Status: **Root cause identified; fix pending**  
> Owner service: `iclaw-openclaw-proxy` (sidecar)  
> Related OpenClaw source trace: [codex-oauth-login-expired-trace.md](codex-oauth-login-expired-trace.md)  
> Related previous incident: [INC-2026-06-13 OpenClaw 2026.6.6 Codex OAuth namespace removed](INC-2026-06-13-openclaw-2026.6.6-codex-oauth-namespace-removed.md)

---

## 1. Summary

After deploying the latest iClawAgent services and the latest `iclaw-openclaw` image, Codex OAuth setup from `portal-web` still fails at runtime.

The setup flow successfully reaches the OpenClaw gateway:

- `config.patch` succeeds.
- Gateway hot reload succeeds.
- `agents.defaults.model` is patched to a canonical `openai/*` model.
- Telegram messages enter the Codex agent harness.

The failure happens when OpenClaw tries to use the Codex OAuth credential:

```text
OAuthRefreshFailureError: OAuth token refresh failed for openai:
OpenAI Codex token refresh failed (401)
code: refresh_token_reused
message: Your refresh token has already been used to generate a new access token.
```

The Telegram bot also replies:

```text
Model login expired on the gateway for openai.
Re-auth with openclaw models auth login --provider openai, then try again.
```

The OpenClaw source trace confirmed that iClawAgent writes the correct profile key and JSON schema, but writes it to the wrong storage backend. OpenClaw 2026.6 reads OAuth credentials from SQLite, not from `auth-profiles.json`.

---

## 2. User-Visible Symptom

After the user re-runs Codex OAuth setup from `portal-web`, Telegram replies fail when the selected model uses Codex OAuth.

Representative runtime logs:

```text
INFO [gateway] config.patch write actor=cli changedPaths=agents.defaults.model restartReason=config.patch
INFO [reload] config hot reload applied (agents.defaults.model)
INFO [telegram] Inbound message telegram:100000001 -> @example_shared_bot
ERROR [agents/harness] Codex agent harness failed; not falling back to embedded OpenClaw backend
ERROR OAuthRefreshFailureError: OAuth token refresh failed for openai
ERROR reason=auth_permanent detail=... code="refresh_token_reused"
```

Bot-visible reply:

```text
Model login expired on the gateway for openai.
Re-auth with openclaw models auth login --provider openai, then try again.
```

Important: running `openclaw models auth login --provider openai` manually may repair one instance, but it does not fix the iClawAgent integration. The next `portal-web` setup, reprovision, image upgrade, or token replay can hit the same failure again.

---

## 3. Affected Flow

```text
portal-web
  -> portal-api device-code polling
  -> OpenAI device token exchange
  -> portal-api syncCodexOAuthTokens()
  -> orchestrator activateCodexOAuth()
  -> iclaw-openclaw-proxy /admin/activate-codex-oauth
  -> sidecar writes Codex OAuth state
  -> sidecar config.patch agents.defaults.model
  -> OpenClaw gateway hot reload
  -> Telegram run starts
  -> OpenClaw Codex harness reads OAuth credential
  -> refresh_token_reused failure
```

Owning boundaries:

- Member-facing OAuth setup: `portal-api`
- Runtime activation dispatch: `orchestrator`
- Per-instance OpenClaw state write: `iclaw-openclaw-proxy`
- Gateway runtime credential read/refresh: OpenClaw

The required code change is in `iclaw-openclaw-proxy`, because it owns per-instance OpenClaw state manipulation.

---

## 4. Timeline

| Date / Time | Event |
| --- | --- |
| 2026-06-27 | User re-ran Codex OAuth setup from `portal-web`. |
| 2026-06-27 | OpenClaw logs showed `config.patch` and hot reload succeeded. |
| 2026-06-27 | Telegram run failed with `refresh_token_reused`. |
| 2026-06-27 | First iClawAgent fix removed stale Redis pending-token replay after successful activation. |
| 2026-06-28 | Latest services and latest `iclaw-openclaw` were deployed, but runtime still failed. |
| 2026-06-28 | Bot reply confirmed OpenClaw considers provider `openai` login expired. |
| 2026-06-28 | OpenClaw source trace confirmed runtime reads OAuth profiles from SQLite, not `auth-profiles.json`. |

---

## 5. Prior Fix Already Applied

Commit `ce876c2` addressed one real stale-token replay risk:

- `portal-api` now deletes `codex:pending:<memberId>` after successful runtime activation.
- `orchestrator` provisioning replay now deletes pending Codex OAuth tokens after successful activation.
- Fly pending-token replay now uses `activateCodexOAuth()` instead of the older token-only write path.
- Backoffice image list includes `ghcr.io/iclawagent/iclaw-openclaw:oc.0606.sidecar.0627.28`.

This fix was necessary but not sufficient. It prevents iClawAgent from replaying stale Redis tokens after successful activation, but it does not place the active OAuth credential into the backend OpenClaw 2026.6 actually reads.

---

## 6. Confirmed Findings

### 6.1 Correct Parts of the Current Integration

The OpenClaw source trace confirmed these current iClawAgent choices are correct:

- Provider id: `openai`
- Profile key: `openai:default`
- Credential type: `oauth`
- Field names: `access`, `refresh`, `expires`, `accountId`
- `expires` unit: epoch milliseconds
- Config patch model namespace: canonical `openai/*`, not legacy `openai-codex/*`
- Codex runtime binding: `agents.defaults.models[model].agentRuntime.id = "codex"`

### 6.2 Incorrect Part of the Current Integration

Current sidecar code writes:

```text
/root/.openclaw/agents/main/agent/auth-profiles.json
```

OpenClaw 2026.6 runtime reads:

```text
/root/.openclaw/agents/main/agent/openclaw-agent.sqlite
```

Specifically:

```sql
SELECT store_json
FROM auth_profile_store
WHERE store_key = 'primary';
```

`auth-profiles.json` is a vestigial/logical path in OpenClaw 2026.6. It is used for compatibility labels, probes, display, and path identity, but not as the production OAuth credential source.

### 6.3 Why `refresh_token_reused` Appears

Because the fresh token from `portal-web` is written to an inert JSON file, OpenClaw ignores it and reads whatever `openai:default` credential is already in SQLite.

That SQLite credential can be stale from:

- a previous manual login,
- a previous provisioning attempt,
- an older runtime refresh,
- or an earlier partially-working integration.

OpenAI refresh tokens are single-use. If OpenClaw refreshes with an already-consumed token, OpenAI returns:

```text
401 refresh_token_reused
```

OpenClaw has internal locking and reuse recovery, but that recovery only re-reads SQLite. It cannot recover from iClawAgent writing the new credential into `auth-profiles.json`.

---

## 7. Root Cause

iClawAgent writes Codex OAuth credentials to the legacy `auth-profiles.json` file, but OpenClaw 2026.6 reads OAuth credentials from SQLite table `auth_profile_store`.

The sidecar successfully patches model config, so the gateway enters the Codex runtime. However, the fresh OAuth credential never reaches the runtime auth store. OpenClaw then uses a stale SQLite credential and fails with `refresh_token_reused`.

---

## 8. Proposed Fix

Update `iclaw-openclaw-proxy` so Codex OAuth activation writes the OpenClaw 2026.6 SQLite auth store instead of `auth-profiles.json`.

### 8.1 Target Files

Primary implementation:

```text
iclawagent-app/packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts
```

Primary tests:

```text
iclawagent-app/packages/iclaw-openclaw-proxy/src/__tests__/codex-oauth.test.ts
```

Route using the service:

```text
iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts
```

Potential docs/design update:

```text
docs/agent-handoffs/task-fix-the-codex-oauth-system-development.md
```

### 8.2 SQLite Store Contract

Agent directory:

```text
<OPENCLAW_STATE_DIR>/agents/main/agent
```

Default in current iClawAgent image:

```text
/root/.openclaw/agents/main/agent
```

SQLite DB:

```text
/root/.openclaw/agents/main/agent/openclaw-agent.sqlite
```

Table and row:

```sql
CREATE TABLE IF NOT EXISTS auth_profile_store (
  store_key TEXT PRIMARY KEY,
  store_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
```

Required row:

```text
store_key = "primary"
```

Required `store_json` shape:

```json
{
  "version": 1,
  "profiles": {
    "openai:default": {
      "type": "oauth",
      "provider": "openai",
      "access": "<fresh access token>",
      "refresh": "<fresh unconsumed refresh token>",
      "expires": 1730000000000,
      "accountId": "<optional ChatGPT account id>"
    }
  }
}
```

The writer must preserve sibling profiles in `profiles` and only replace `profiles["openai:default"]`.

### 8.3 Activation Behavior

`/admin/activate-codex-oauth` should:

1. Persist sidecar liveness state in `codex-oauth.json` as it does today.
2. Upsert `profiles["openai:default"]` into `openclaw-agent.sqlite`.
3. Preserve any other existing OpenClaw auth profiles.
4. Patch OpenClaw config:

   ```json
   {
     "agents": {
       "defaults": {
         "model": "openai/gpt-5.4",
         "models": {
           "openai/gpt-5.4": {
             "agentRuntime": { "id": "codex" }
           }
         }
       }
     }
   }
   ```

5. Set sidecar `LLM_AUTH_MODE` to `codex_oauth` only after the config patch succeeds.

### 8.4 Deactivation Behavior

`/admin/deactivate-codex-oauth` should:

1. Clear sidecar liveness state in `codex-oauth.json`.
2. Remove `profiles["openai:default"]` from SQLite only if it is an OAuth credential.
3. Remove any legacy `openai-codex:*` OAuth profiles if present.
4. Preserve non-OAuth `openai:default` profiles, such as BYOK API key profiles, unless the product requirement explicitly says to remove them.
5. Restore OpenClaw config to platform/BYOK proxy mode as today.

### 8.5 Implementation Notes

Use Bun's runtime SQLite support from the sidecar runtime path. Avoid adding a Node-native SQLite package unless necessary, because the sidecar runs on Bun in production and the current package has no SQLite dependency.

Keep imports compatible with Node/Vitest tests:

- Do not top-level import `bun:sqlite` in modules that Vitest loads under Node.
- Use a lazy runtime branch or isolate SQLite calls behind functions that tests can mock.
- Tests can validate SQL payload behavior through a small adapter or by mocking the SQLite executor.

Do not call:

```bash
openclaw models auth login --provider openai
```

That command requires interactive login and repairs only one running instance. It does not fix non-interactive provisioning from `portal-web`.

Do not call OpenAI refresh endpoint from sidecar to validate the token. Refresh tokens are single-use; validation by refresh consumes the token and can create the same incident.

---

## 9. Verification Plan

### 9.1 Unit Tests

Add or update sidecar tests to cover:

- Activation writes `openclaw-agent.sqlite` store data for `openai:default`.
- Activation preserves sibling profiles.
- Activation uses `expires` in epoch milliseconds.
- Activation does not call `auth.openai.com/oauth/token`.
- Deactivation removes only OAuth `openai:default`.
- Deactivation preserves non-OAuth `openai:default` API key profile.
- Existing no-refresh regression tests remain green.

### 9.2 Local Runtime Verification

In a disposable OpenClaw state directory:

1. Start with no `openclaw-agent.sqlite`.
2. Call sidecar activation with fake token values.
3. Inspect SQLite:

   ```sql
   SELECT store_json
   FROM auth_profile_store
   WHERE store_key = 'primary';
   ```

4. Confirm `profiles["openai:default"]` exists with expected flat OAuth fields.
5. Confirm no test path requires `auth-profiles.json` for credential content.

### 9.3 Deployed Verification

After building and deploying a new `iclaw-openclaw` image:

1. Re-run Codex OAuth setup from `portal-web` to obtain a fresh refresh token.
2. Confirm Redis does not retain `codex:pending:<memberId>` after successful activation.
3. Inspect the live instance without printing token values:

   - DB exists: `/root/.openclaw/agents/main/agent/openclaw-agent.sqlite`
   - `auth_profile_store` has `store_key="primary"`
   - `profiles["openai:default"].type === "oauth"`
   - `profiles["openai:default"].provider === "openai"`
   - `expires > Date.now() + 5 minutes`

4. Send a Telegram message.
5. Confirm the bot no longer replies with "Model login expired".
6. Confirm OpenClaw owns future refreshes and updates the SQLite row after token rotation.

---

## 10. Commands and Queries for Next Agent

Search current sidecar implementation:

```bash
rg -n "writeAuthProfiles|clearAuthProfiles|auth-profiles|activate-codex-oauth" \
  iclawagent-app/packages/iclaw-openclaw-proxy/src
```

Read current implementation:

```bash
sed -n '1,280p' iclawagent-app/packages/iclaw-openclaw-proxy/src/services/codex-oauth.ts
sed -n '300,390p' iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts
```

Run sidecar tests:

```bash
cd iclawagent-app
./node_modules/.bin/vitest run packages/iclaw-openclaw-proxy/src/__tests__/codex-oauth.test.ts
```

Run typecheck:

```bash
cd iclawagent-app/packages/iclaw-openclaw-proxy
../../node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit
```

Before editing symbols, follow the repository GitNexus rule and run impact analysis on any function being modified, especially:

- `writeAuthProfiles`
- `clearAuthProfiles`
- `/admin/activate-codex-oauth`
- `/admin/deactivate-codex-oauth`

---

## 11. Open Questions

1. Should sidecar write directly with Bun SQLite, or should it call an OpenClaw-provided non-interactive helper if one is exposed in the final runtime image?
2. Should iClawAgent continue writing `auth-profiles.json` as a compatibility shadow, or remove it to avoid future confusion?
3. Should the activation endpoint expose a read-only status check that verifies the SQLite profile, not just `codex-oauth.json` sidecar liveness state?
4. Should a one-time cleanup remove stale `auth-profiles.json` and stale SQLite `openai:default` values during activation before writing the fresh token?

Recommended default: write only SQLite for runtime credentials and stop treating `auth-profiles.json` as authoritative. If compatibility shadowing is retained, comments must clearly state that OpenClaw 2026.6 does not read it for credential content.

---

## 12. Final Recommendation

Implement the SQLite auth-store upsert in `iclaw-openclaw-proxy`, then build and deploy a new composite `iclaw-openclaw` image. After deploy, the user must re-run Codex OAuth setup from `portal-web` once so iClawAgent receives a fresh, unconsumed refresh token and writes it into the SQLite store OpenClaw actually reads.

Manual `openclaw models auth login --provider openai` should be avoided except as a diagnostic control test, because it bypasses the iClawAgent provisioning path.
