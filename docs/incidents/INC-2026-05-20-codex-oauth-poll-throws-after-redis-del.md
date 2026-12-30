# INC-2026-05-20: Codex OAuth Poll Returns "Verification Code Expired" After Successful Token Exchange

**Date:** 2026-05-20
**Severity:** P1
**Status:** Fixed
**Affected component:** `portal-api` — `pollDeviceCode` in `packages/portal-api/src/services/device-code.ts`
**Introduced by:** commit `36e808c` (feat: enhance Codex OAuth integration and status handling)
**Fixed by:** wrapping Step 6 in try/catch (see fix commit on branch `bug/codex-oauth-poll-throws-after-redis-del`)

---

## Symptoms

After a user completes the OpenAI device code authorization on the portal-web:

1. The UI shows **"Connection failed: token_exchange_failed"** (from a prior failed attempt, or visible in Zeabur portal-api logs).
2. Immediately after, the UI shows **"Verification code expired. Please try again."**

Despite these UI errors, the OpenAI tokens were actually **successfully exchanged** — fresh tokens were found in the sidecar's `codex-oauth.json` (issued 2026-05-19T15:07 UTC), confirming the exchange at `https://auth.openai.com/oauth/token` succeeded.

---

## Root Cause

Commit `36e808c` added a **Step 6** to `pollDeviceCode` that runs after `redis.del(key)` removes the device session from Redis:

```typescript
await redis.del(key);   // ← session key deleted here

// Step 6 (added by 36e808c) — UNGUARDED
const { data: cfgRow } = await db
  .from("member_configs")
  .select("*")
  .eq("member_id", memberId)
  .single();             // ← can throw on transient Supabase error
```

If this Supabase query throws (transient network error, connection pool exhaustion, etc.), the exception propagates through `pollDeviceCode` to the route handler, which returns **HTTP 500**.

The UI's poll interval handler treats any non-OK HTTP response as a transient error:

```typescript
} catch (err) {
  // ApiError from the 500 lands here
  console.warn("[device-code] poll request failed (retrying):", err);
  // ← stopDeviceCodePolling() is NOT called; polling continues
}
```

Polling continues. But the device session key is already gone (`redis.del` ran before Step 6). The **next poll** call finds no Redis key and returns:

```typescript
return { status: "expired", error: "no_active_session" };
```

The UI receives `status: "expired"` and displays **"Verification code expired. Please try again."**

### Why the tokens still end up in the sidecar

The token exchange with OpenAI (Steps 1–3) and `syncCodexOAuthTokens` (Step 5) both run **before** Step 6. They succeed and store tokens in the sidecar and Redis `pendingCodexTokens`. Only the post-exchange status derivation (Step 6) fails. The user's workspace is actually activated, but the portal-web never receives `{ status: "completed" }` to surface this.

---

## Investigation Trail

- Zeabur `executeCommand` on portal-api confirmed `OPENAI_CLIENT_ID=app_EMoamEEZ73f0CkXaXp7hrann` is set and `https://auth.openai.com/oauth/token` is reachable.
- Decoded JWT from sidecar `codex-oauth.json`: `iat: 2026-05-19T15:07:11Z`, confirming a successful exchange earlier the same day.
- No stale Redis device code sessions (`keys('devicecode:*')` returned `[]`).
- Traced the 500-response path from unguarded Supabase query → ApiError in UI catch → poll continues → "expired".

---

## Fix

Wrap all of Step 6 in a try/catch. A failure there now logs a warning and returns `{ status: "completed", codexOAuthStatus: "pending" }` so the UI correctly shows the "still syncing" message rather than a spurious expiry error.

```typescript
// Before (throws on Supabase error → 500 → UI sees "expired")
const { data: cfgRow } = await db
  .from("member_configs").select("*").eq("member_id", memberId).single();
...
return { status: "completed", codexOAuthStatus };

// After (safe fallback to "pending")
let codexOAuthStatus: "pending" | "connected" = "pending";
try {
  const { data: cfgRow } = await db
    .from("member_configs").select("*").eq("member_id", memberId).single();
  ...
} catch (err) {
  console.warn("[device-code] Post-exchange status check failed (returning pending):", ...);
}
return { status: "completed", codexOAuthStatus };
```

**File changed:** `iclawagent-app/packages/portal-api/src/services/device-code.ts`

---

## Secondary Finding (P2)

`resolveCodexOAuthStatus` (also in Step 6) calls `orch.getCodexOAuthStatus` immediately after `syncCodexOAuthTokens`. Due to the `withCodexOAuthTransition` queue in the sidecar (commit `4dd4c53`), the sidecar may still be processing `activate-codex-oauth` when the status check arrives. The resolver will almost always return "pending" here, meaning the `codexOAuthStatus === "connected"` branch that advances onboarding to Telegram is rarely reached inline.

This is by design. The inline `resolveCodexOAuthStatus` call is opportunistic: if the sidecar happens to finish activation before Step 6 executes, onboarding advances to Telegram immediately as an optimization. The `waitingForCodexSync` polling loop in the portal-web (commit `5afe984`) is the **intended and reliable** mechanism for detecting the eventual "pending → connected" transition. No correctness risk exists from the inline resolver almost always returning "pending".

This is a latency/ordering observation, not a bug, and is not fixed in this incident.

---

## Prevention

- Any code that runs **after** `redis.del(key)` in a poll handler must be wrapped in try/catch. Once the session key is gone, a thrown exception will cause the UI to see "expired" on the next retry.
- Add the following test cases to `packages/portal-api/src/__tests__/device-code.test.ts`:
  1. **Step 6 Supabase query throws** — mock `db.from("member_configs").select(...).single()` to reject; assert `pollDeviceCode` returns `{ status: "completed", codexOAuthStatus: "pending" }`, `patchMemberOnboardingState` is not called, and `redis.del` was already called before the throw.
  2. **`resolveCodexOAuthStatus` throws** — mock `resolveCodexOAuthStatus` to reject; assert the same result as above.
