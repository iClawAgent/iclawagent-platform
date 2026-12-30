# INC-2026-05-28 — `destroyInstance` swallowed Zeabur deleteService failure → DB↔Zeabur divergence (member-a)

- **Date / Time (UTC):** destroy decision at 2026-05-27 08:08:13; user-visible symptom reported 2026-05-28
- **Severity:** High (member workspace invisible in BO and Portal even though the Zeabur service is alive; defect masked a still-running pod from operators)
- **Affected member:** `member-a@example.com` (`member_id = 00000000-0000-4000-8000-000000000008`, Telegram `100000001`, tier `plus`)
- **Affected instance row:** `00000000-0000-4000-8000-000000000007`
- **Affected Zeabur service:** `OC-member-a` (`zeabur-id-0005`), project `zeabur-id-0002`, env `zeabur-id-0001` — **still RUNNING on Zeabur**
- **Reporter:** member-a ("instance has been destroyed without any human actions")
- **Status:** Root cause confirmed. Fix in progress (P0-a + P0-b + P1 recovery).

---

## 1. Issue Summary

The initial user report read as "the instance was destroyed", but the actual fault is the opposite: **the Zeabur service is still running**, while the Supabase `instances` row has been marked `status = "destroyed"`. Because BO and Portal both filter destroyed rows out of their queries, the workspace becomes invisible from every UI even though the pod continues to consume resources on Zeabur.

Two independent defects combined to produce this state:

1. **Sweep defect** (same as INC-2026-05-19): the hourly onboarding-cleanup sweep decided to `destroyInstance` a healthy, long-running, Telegram-linked workspace via the `stale_provisioning` branch.
2. **Lifecycle defect** (new): `destroyInstance` silently swallows the Zeabur `deleteService` error and then **unconditionally** flips the DB row to `destroyed`. So when the Zeabur call fails for any reason — transient 5xx, network blip, token hiccup — the DB diverges from cloud state with no telemetry and no retry path.

The combination means the platform can mark a workspace dead without actually killing it, and there is no self-healing path back: line 191 in `lifecycle.ts` early-returns when `inst.status === "destroyed"`, so a subsequent retry cannot reach Zeabur to finish the cleanup either.

---

## 2. Findings

### 2.1 Zeabur state (live, via GraphQL `service(_id)`)

```
_id:         zeabur-id-0005
name:        OC-member-a
status:      RUNNING          ← still alive
suspendedAt: null             ← deleteService was NEVER successfully applied
createdAt:   2026-05-22T15:09:39.731Z
```

Per `.claude/skills/zeabur-api/SKILL.md`, `deleteService` is soft-delete: a successful call sets `status = SUSPENDED` and populates `suspendedAt`. The combination `status=RUNNING` + `suspendedAt=null` is conclusive that the mutation never landed on this service.

### 2.2 Supabase state (`instances`)

```
id:                00000000-0000-4000-8000-000000000007
status:            destroyed        ← divergent from Zeabur
provider:          zeabur
zeabur_service_id: zeabur-id-0005   (matches the still-running Zeabur service)
created_at:        2026-05-22T15:09:38.691968Z
last_health_at:    2026-05-27T07:58:59.003Z   ← healthy 9 minutes before destroy decision
```

### 2.3 Supabase state (`member_onboarding_states`)

```
cleanup_action:        "destroyed"
cleanup_reason:        "stale_provisioning"   ← sweep branch confirmed
cleaned_up_at:         2026-05-27T08:08:13.762Z
instance_requested_at: 2026-05-22T15:09:38.691968Z
instance_ready_at:     2026-05-22T15:15:08.7Z   ← was ready 5 days before destroy
telegram_linked_at:    2026-03-25T15:25:12.687Z ← Telegram linked 2 months prior
llm_completed_at:      2026-03-25T15:25:12.687Z
llm_auth_mode:         "codex_oauth"
status:                "in_progress"
current_step:          "llm"
```

`cleanup_reason = stale_provisioning` plus `instance_ready_at IS NOT NULL` is the exact pattern INC-2026-05-19 flagged as the sweep defect. `telegram_user_id = 100000001` (NOT NULL) rules out the `idle_before_telegram` branch.

---

## 3. Root Cause

### 3.1 Two-defect chain

| Time (UTC) | Event |
|---|---|
| 2026-05-22 15:09:38 | Re-provision after INC-2026-05-19 creates `OC-member-a` (`zeabur-id-0005…`); DB row `inst0007…` updated in place |
| 2026-05-22 15:15:08 | Instance reaches ready (`instance_ready_at`) |
| 2026-05-22 → 2026-05-27 07:58 | Instance runs healthy for ~5 days; last successful health probe at 07:58:59 |
| ~2026-05-27 08:00–08:08 | Health monitor flips `instances.status` to `error` (cause TBD: transient sidecar/health blip, possibly OAuth refresh storm again) |
| 2026-05-27 08:08:13 | Hourly onboarding-cleanup sweep evaluates the row → `stale_provisioning` branch fires (Defect #1) → calls `destroyInstance(inst0007…)` |
| 2026-05-27 08:08:13+ | `destroyInstance` calls `provisioner.destroy("zeabur-id-0005…")` → Zeabur `deleteService` mutation throws (transient) → `.catch(() => {})` swallows it (Defect #2) → DB unconditionally flipped to `destroyed` |
| 2026-05-27 08:08:13+ | Redis route key deleted; Telegram routing torn down; Zeabur service untouched |
| 2026-05-28 | User notices the workspace is missing from both BO and Portal; opens this incident |

### 3.2 Defect #1: sweep `stale_provisioning` branch (unfixed from INC-2026-05-19)

`packages/orchestrator/src/services/onboarding-cleanup.ts:107–116`:

```ts
const STALE_PROVISIONING_MS = 20 * 60 * 1000;
// ...
if (
  (args.instance.status === "provisioning" || args.instance.status === "error") &&
  ageMs >= STALE_PROVISIONING_MS
) {
  return { action: "destroyed", reason: "stale_provisioning", ... };
}
```

The branch's intent is to clean up failed provisions. The check does not consult `instance_ready_at`, so any long-lived row whose status transiently flips to `error` is destroyed on the next hourly sweep. This is the same defect described in INC-2026-05-19 §3.2 — the fix proposed there was never implemented.

### 3.3 Defect #2: `destroyInstance` silent error + unconditional DB write (new)

`packages/orchestrator/src/services/lifecycle.ts:219–246`:

```ts
} else if (providerType === "zeabur") {
  // Zeabur: deleteService handles volume + domain cleanup (soft-delete)
  await provisioner.destroy(resourceId).catch(() => {});   // ← swallow
}

// Clean up Redis routes for this member
// ...

await updateStatus(instanceId, "destroyed");               // ← unconditional commit
```

If the Zeabur mutation throws (network, 5xx, auth, GraphQL validation, anything), the `.catch(() => {})`:

- discards the error,
- writes no log,
- emits no metric,
- still proceeds to `updateStatus(..., "destroyed")`.

This is the direct cause of the DB↔Zeabur divergence. Note also `lifecycle.ts:191`:

```ts
if (inst.status === "destroyed") return;
```

Once the row is `destroyed`, re-calling `destroyInstance` no-ops. There is no recovery path — the Zeabur service is now orphaned and cannot be reaped by the same code path.

### 3.4 Why this stayed undetected

- No structured log on Zeabur API failures in `destroyInstance`.
- No metric on `deleteService` outcome.
- BO/Portal filter `status = destroyed` out of their queries, so an orphan service shows up as nothing — not as an error.
- Zeabur billing for the orphan service continues normally; cost is the only external signal.

---

## 4. Proposed Solution

### 4.1 P0-a — `destroyInstance` must not silently lie about cloud state

In `packages/orchestrator/src/services/lifecycle.ts`:

- Remove `.catch(() => {})` around `provisioner.destroy(resourceId)` for the Zeabur branch.
- If the Zeabur call throws, **do not** flip the DB row to `destroyed`. Surface the error so the caller (sweep, admin route, member route) can decide.
- Emit a structured log line covering both success and failure with `instance_id`, `provider`, `resource_id`, and `error`.
- (Defensive) Same treatment for the Fly branch's `machines.destroy(...).catch(() => {})` and `volumes.destroy(...).catch(() => {})` — but a tighter fix that distinguishes "machine already gone" (success-equivalent) from other errors.

### 4.2 P0-b — Sweep must not destroy rows that ever became ready

In `packages/orchestrator/src/services/onboarding-cleanup.ts` `decideOnboardingCleanupAction`:

- Add guard: `stale_provisioning` only fires when `onboardingState?.instance_ready_at` is absent. If `instance_ready_at` is set, an `error` status reflects a runtime fault on a previously healthy workspace and must not be classified as failed provisioning. Decision returns `null` (skip).
- Optional follow-up (out of scope here): hand off "stuck error" remediation to a separate path with stricter guards (extended duration + explicit retry attempts + alert).

### 4.3 Tests

- `onboarding-cleanup.test.ts`: regression test — `status = error`, `ageMs ≫ 20 min`, `instance_ready_at` set ⇒ decision is `null`, not `destroyed`.
- `lifecycle.test.ts`: when Zeabur `deleteService` throws, `destroyInstance` (a) rethrows, (b) does **not** call `updateStatus("destroyed")`.

### 4.4 P1 — Recover member-a's instance

DB row `inst0007…` is in the wrong state. Required PATCH:

- `instances`: `status = "running"`. Keep `zeabur_service_id`, `last_health_at` as-is.
- `member_onboarding_states`: clear `cleanup_action`, `cleanup_reason`, `cleaned_up_at` (set to `null`) so the audit trail does not mislead future sweeps or operators.

Operator must verify BO and Portal show the workspace afterward, and Codex OAuth status on the live service.

### 4.5 P2 — Telemetry

- Structured log on `destroyInstance` outcome (success + error path, both branches).
- Future: counter for `lifecycle.destroy.failure` by provider to surface orphan-creation rate.

### 4.6 Out of scope here

- Audit of other orphan rows (`status=destroyed` in DB but `suspendedAt IS NULL` on Zeabur). User explicitly deferred. Recommend running this after P0/P1 ship.
- Investigation of *why* the health monitor flipped `status` to `error` at ~08:08 on 2026-05-27. Likely another Codex OAuth refresh storm; tracked separately if it recurs.

---

## 5. References

- [INC-2026-05-19 — Onboarding cleanup sweep destroyed a healthy long-running instance after OOM](./INC-2026-05-19-onboarding-cleanup-destroyed-healthy-instance.md) — prior occurrence, same sweep defect; the lifecycle defect described here was masked then because the Zeabur call happened to succeed.
- Source: `packages/orchestrator/src/services/onboarding-cleanup.ts` (sweep + decision logic)
- Source: `packages/orchestrator/src/services/lifecycle.ts:189` (`destroyInstance`)
- Source: `packages/orchestrator/src/providers/zeabur-provisioner.ts:88,165` (`deleteService` mutation)
- Skill: `.claude/skills/zeabur-api/SKILL.md` (`deleteService` soft-delete + `suspendedAt` semantics)
