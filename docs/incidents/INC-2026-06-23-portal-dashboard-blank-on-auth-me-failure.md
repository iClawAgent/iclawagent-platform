# INC-2026-06-23: Portal Dashboard Shows No Member Card and No Instance After Login

**Date:** 2026-06-23
**Severity:** P1
**Status:** Fix in progress
**Affected component:** `apps/portal-web` — `load()` in `src/app/(dashboard)/dashboard/page.tsx`
**Related contracts:** `packages/portal-api` `/auth/me`, `/instances`; `packages/orchestrator` `GET /instances`
**Reported symptom (member-facing):** After a member logs into portal-web, the dashboard shows no member card info and no instance, even though backoffice confirms the same member owns an instance.

---

## Symptoms

1. Member logs into portal-web successfully.
2. The dashboard greeting/member card shows no (or incorrect) member info.
3. The **Instances** section shows "No instances yet".
4. Backoffice shows the same member **does** have a provisioned instance.

The defining characteristic is that the member card **and** the instance list are blank **at the same time**, in a single page load.

---

## Investigation Trail

Traced via GitNexus (`query` → `context` → source read) along the full data path:

- **Frontend** `dashboard/page.tsx` `load()` (lines 65–97) fetches everything in one `Promise.all`:

  ```ts
  const [m, i, t, o] = await Promise.all([
    api.auth.me(),                                              // ⚠️ no .catch()
    api.instances.list().catch(() => [] as PortalInstanceResponse[]),
    api.telegram.status().catch(() => null),
    api.onboarding.state().catch(() => null),
  ]);
  setMember(m); setInstances(i); setTelegram(t); setOnboarding(o);
  ```

- **API client** `lib/api.ts` `request()` (lines 44–51) throws `ApiError` on **any** non-2xx response.
- **Data key chain — the same id is used end to end:**
  - `routes/auth.ts` `/auth/me` → `members` table `.eq("id", user.id)`
  - `routes/instances.ts` `/instances` → `orch.listInstances(user.id)` → orchestrator `query.eq("member_id", memberId)` (`orchestrator/src/routes/instances.ts:261`)
  - `middleware/auth.ts` derives `user.id` from `db.auth.getUser(token)` — i.e. the Supabase `auth.users.id`
- **Schema** `supabase/migrations/00001_initial_schema.sql:25`:
  `members.id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE` — a member row's `id` is always equal to an `auth.users.id`.

---

## Root Cause

There are two layers. The first is a definite frontend defect that explains the *simultaneous* blanking; the second is the upstream trigger that makes `/auth/me` fail.

### Layer 1 — Frontend cascade defect (the reason everything goes blank at once)

In `load()`, only `api.auth.me()` is **not** wrapped in `.catch()`. Because `request()` throws on any non-2xx, a single `/auth/me` failure causes the whole `Promise.all` to reject. The outer `try/catch` swallows the error, and `member`, `instances`, `telegram`, and `onboarding` are **never set** — they remain at their empty initial state.

Consequently, even when `api.instances.list()` would have succeeded on its own, its result is discarded because `Promise.all` short-circuited on the `auth.me()` rejection. This is why the member card and the instance list disappear together.

### Layer 2 — Why `/auth/me` (or the session) fails

Because `members.id` is FK-bound to `auth.users.id`, the logged-in identity and the member that owns the instance can only diverge in these ways:

- **A. Identity / project mismatch (most consistent with "wrong / empty member info"):**
  The `auth.users.id` from the current session differs from the id that owns the instance (e.g. the member signed in through a different auth identity that Supabase did not link, or portal-web points at a different Supabase project than portal-api/orchestrator). `/auth/me` finds no member for the new id and auto-provisions a fresh empty `free_trial` member (`auth.ts:102`), so `listInstances` returns empty; backoffice still shows the original id's member + instance.

- **B. Token / environment failure (most consistent with "everything blank"):**
  portal-web sends the Supabase access token from `supabase.auth.getSession()`. If the token is expired/not refreshed, or portal-web and portal-api validate against **different Supabase projects**, then `db.auth.getUser(token)` returns `invalid_token` → `/auth/me` returns **401** → Layer 1 cascade blanks the whole dashboard.

---

## Diagnosis Steps (to confirm A vs B at runtime)

1. DevTools → Network → inspect `GET /auth/me` status code after login:
   - **401** → Layer 2 case **B**. Verify portal-web `NEXT_PUBLIC_API_BASE_URL`, Supabase URL, and anon key all point at the same Supabase project as portal-api/orchestrator.
   - **200 with an empty/free_trial member** → Layer 2 case **A**.
2. Compare the `id` returned by `/auth/me` against the `members.id` / instance `member_id` shown in backoffice. **Different = case A.**

---

## Fix

### Layer 1 (applied now — required regardless of A/B)

Make each dashboard fetch independently fault-tolerant so one failing call cannot blank the entire dashboard, and surface an explicit error state for an `auth.me()` failure (e.g. session-expired prompt) instead of silently rendering an empty page.

**File changed:** `iclawagent-app/apps/portal-web/src/app/(dashboard)/dashboard/page.tsx`

### Layer 2 (follow-up, depends on diagnosis result)

- **Case A:** check for duplicate `auth.users` rows for the same person; reconcile by linking identities or matching an existing member by email at login instead of silently auto-provisioning a new empty member.
- **Case B:** align portal-web and backend Supabase project/env config; ensure the frontend refreshes an expired token before issuing requests.

---

## Prevention

- In any dashboard/page that fan-out fetches with `Promise.all`, every call must have its own `.catch()` (or use `Promise.allSettled`) so a single non-2xx does not wipe unrelated sections.
- A failed identity/auth call should render an explicit error/sign-in state, never a silently empty success state.
- Add a regression test for `load()`: when `api.auth.me()` rejects, `instances` from a succeeding `api.instances.list()` must still render (i.e. the two are decoupled).
