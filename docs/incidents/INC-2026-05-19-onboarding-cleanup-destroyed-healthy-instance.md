# INC-2026-05-19 — Onboarding cleanup sweep destroyed a healthy long-running instance after OOM

- **Date / Time (UTC):** 2026-05-19 12:26:45
- **Severity:** High (data-plane: member workspace destroyed, requires re-provision + re-OAuth)
- **Affected member:** `member-a@example.com` (`member_id = 00000000-0000-4000-8000-000000000008`, Telegram `100000001`, tier `plus`)
- **Affected instance:** `00000000-0000-4000-8000-000000000007`
- **Affected Zeabur service:** `OC-member-a` (`zeabur-id-0004`), project `zeabur-id-0002`, env `zeabur-id-0001`
- **Reporter:** member-a ("Zeabur 上看不到服務")
- **Status:** Confirmed root cause. Fix not yet implemented.

---

## 1. Issue Summary

A 3-week-old, previously healthy OpenClaw instance belonging to member `member-a` disappeared from the Zeabur UI. Investigation showed the Zeabur service had been **soft-deleted** (`deleteService` → `SUSPENDED` + hidden from UI) and the matching Supabase `instances` row had been marked `status = "destroyed"`.

The destroy was **not** initiated by the member, by a backoffice admin, or by Kubernetes. It was initiated by the **orchestrator's `onboarding-cleanup` sweep**, via the `stale_provisioning` branch — even though the instance had been successfully running for ~3 weeks.

---

## 2. Findings

### 2.1 Zeabur state

`services(projectID=…)` GraphQL query confirmed the service still exists (Zeabur `deleteService` is soft-delete, hidden from UI but visible via API):

```
_id:         zeabur-id-0004
name:        OC-member-a
status:      SUSPENDED
suspendedAt: 2026-05-19T12:26:46.399Z
createdAt:   2026-04-27T16:48:45.804Z
```

### 2.2 Supabase state

`instances` row for the member:

```
id:             00000000-0000-4000-8000-000000000007
status:         destroyed
last_health_at: 2026-05-19T12:22:04Z
provider:       zeabur
zeabur_service_id: zeabur-id-0004
```

`member_onboarding_states` row for the member:

```
cleaned_up_at:   2026-05-19T12:26:45.308Z
cleanup_action:  destroyed
cleanup_reason:  stale_provisioning   ← the smoking gun
llm_auth_mode:   codex_oauth
telegram_mode:   platform
instance_ready_at: 2026-04-27T16:53:22.752Z   (was successfully ready 3 weeks ago)
telegram_linked_at: 2026-03-25T15:25:12.687Z  (Telegram is linked)
```

### 2.3 Runtime logs (Zeabur, UTC)

Newest → oldest of the relevant window:

```
12:23:03  [Zeabur] Pod ...-tp8nw Evicted (MemoryPressure)
12:22:59  [Zeabur] Pod ...-mdrq5 Evicted (MemoryPressure)
12:22:54  [Zeabur] Pod ...-6x27p Evicted: node low on memory
          Threshold 100Mi, available 73112Ki
          Container openclaw-inst0008 using 2485412Ki (~2.4 GiB), request=0
12:22:54  Killing container openclaw-inst0008
12:22:24  [ws] config.get ok
12:21:56  [gateway] config.patch noop (actor=cli)
11:58:02  Embedded agent failed before reply: OAuth token refresh failed for openai-codex
11:58:02  [model-fallback/decision] candidate_failed reason=auth
11:58:02  [diagnostic] lane task error (codex OAuth refresh)
11:57:07  [openai-codex] Token refresh failed: 401
          {"error":{"code":"refresh_token_reused",
                    "message":"Your refresh token has already been used to generate a new access token..."}}
```

### 2.4 Service config snapshot

- `NODE_OPTIONS=--max-old-space-size=1024` (heap cap 1 GiB)
- No Kubernetes memory `request` / `limit` set on the Zeabur service (Zeabur log shows `request is 0`)
- `LLM_AUTH_MODE=codex_oauth`, `LLM_PROVIDER=openai`

---

## 3. Root Cause

### 3.1 Trigger chain

| Time (UTC) | Event |
|---|---|
| 11:57–11:58 | Codex OAuth token refresh returns 401 `refresh_token_reused`; agent lanes retry, buffers/queues accumulate |
| 12:22:04 | Last successful health probe |
| 12:22:54–12:23:03 | Pod OOMs (2.4 GiB RSS vs ~1 GiB intended cap), k8s evicts 3 times in 9 s |
| 12:22 – 12:26 | Orchestrator `health-monitor` flips `instances.status` from `running` to `error` (pod unreachable) |
| 12:26:45 | Hourly `onboarding-cleanup` sweep runs, evaluates this row, hits `stale_provisioning` branch, calls `destroyInstance(...)` |
| 12:26:46 | `destroyInstance` → Zeabur provisioner `deleteService` → service becomes `SUSPENDED` and disappears from Zeabur UI |

### 3.2 The defective check

`packages/orchestrator/src/services/onboarding-cleanup.ts:107-116`:

```ts
const STALE_PROVISIONING_MS = 20 * 60 * 1000;
// ...
const ageMs = Math.max(0, args.now.getTime() - Date.parse(args.instance.created_at));

if (
  (args.instance.status === "provisioning" || args.instance.status === "error") &&
  ageMs >= STALE_PROVISIONING_MS
) {
  return {
    action: "destroyed",
    reason: "stale_provisioning",
    llmComplete: Boolean(args.onboardingState?.llm_completed_at),
  };
}
```

The intent of `stale_provisioning` is: **"an instance that was created but never came up successfully (provisioning >20 min, or errored during provisioning) is a failed-provision leftover — destroy it."**

The actual behavior is much broader:

- Condition only checks `status ∈ {provisioning, error}` and `ageMs ≥ 20 min` from `created_at`.
- For any instance older than 20 minutes (i.e. essentially every long-lived instance ever), a single transient flip of `status` to `error` — caused by an OOM evict, network blip, Zeabur node maintenance, or any health probe failure — is sufficient to destroy it on the next hourly sweep.
- `telegram_user_id`, `instance_ready_at`, and prior successful runs are not consulted in this branch.

For `member-a`: the instance had `instance_ready_at = 2026-04-27T16:53:22Z` and `telegram_linked_at = 2026-03-25` — clearly not a failed provision. But because `status = "error"` (set by health monitor after the OOM) and `ageMs ≫ 20 min`, the sweep classified it as stale provisioning residue and destroyed it.

### 3.3 Contributing cause: OOM

- No memory `request`/`limit` on the Zeabur service ⇒ this pod is the preferred eviction victim under node-level MemoryPressure.
- `--max-old-space-size=1024` only caps V8 heap; native buffers, fetch responses, and queued retry payloads can grow well past that.
- `openai-codex` `refresh_token_reused` was retried in a tight loop instead of being treated as a terminal auth error → amplified memory usage and crash probability.

---

## 4. Proposed Solution

Three independent workstreams. (1) is the actual fix for the destroy-healthy-instance defect. (2) and (3) reduce the probability of getting into the `error` state in the first place.

### 4.1 Fix `stale_provisioning` so it cannot delete instances that ever became ready

`packages/orchestrator/src/services/onboarding-cleanup.ts` `decideOnboardingCleanupAction`:

- The `stale_provisioning` branch must only fire when the instance has **never reached ready**. Concretely, require **all** of:
  - `args.instance.status ∈ {provisioning, error}`
  - `args.onboardingState?.instance_ready_at` is null/absent
  - `ageMs ≥ STALE_PROVISIONING_MS` measured from `created_at`
- If `instance_ready_at` is set, an `error` status means transient runtime failure of a previously-healthy workspace. The sweep must **not** destroy it. At most, it can mark it for human attention or hand off to a separate "stuck-error" remediation path with stricter guards (extended duration + explicit retry attempts + telegram-unlinked check).
- Add a unit test that covers: instance created 30 days ago, `instance_ready_at` set, status flipped to `error` → decision must be `null` (skip), not `destroyed`.

### 4.2 Stop retrying terminal OAuth failures

In the Codex OAuth refresh client (search for `[openai-codex] Token refresh failed`):

- Treat HTTP 401 with `error.code === "refresh_token_reused"` (and the related `invalid_grant` family) as **non-retryable**.
- Surface a single deactivation event: stop dispatching lane work that depends on this provider, mark Codex OAuth as `disconnected` in sidecar/portal, and require re-authentication.
- Add a circuit-breaker around the refresh path so repeated 401s within N seconds short-circuit instead of fanning out per-lane retries.

### 4.3 Make the pod a worse eviction target

In the Zeabur service spec for OC instances (provisioner, `packages/orchestrator/src/providers/zeabur-provisioner.ts`):

- Set memory `request` (e.g. 512 MiB) and `limit` (e.g. 1.5 GiB) so the pod is not the first to be evicted under node MemoryPressure.
- Re-check `NODE_OPTIONS` — keep `--max-old-space-size` slightly below the limit, and consider `--max-semi-space-size` tuning if GC pressure is the contributor.
- Add a runtime guard for unbounded buffering in the agent/lane retry path (e.g. cap pending lane payload size, drop oldest on backpressure).

### 4.4 Operational follow-ups

- **Recover `member-a`'s instance:** member needs the workspace back. Decision needed on whether to (a) restore from the most recent backup (`instances.last_backup_id`) by reusing the same Zeabur volume after `restartService`, or (b) re-provision a fresh instance and ask the member to re-do Codex OAuth. Note `instances.status` is currently `destroyed`, so re-provision flow must clear or replace this row.
- **Audit:** scan `member_onboarding_states` for other rows with `cleanup_reason = "stale_provisioning"` AND `instance_ready_at IS NOT NULL` to identify any other healthy instances that were incorrectly destroyed by the same defect, and recover them as needed.
- **Alerting:** add an alert when the onboarding-cleanup sweep destroys any instance whose age > 24 h or whose `instance_ready_at` is set — that combination should never happen and is a signal of the defect recurring.

---

## 5. References

- Source: `packages/orchestrator/src/services/onboarding-cleanup.ts` (sweep + decision logic)
- Source: `packages/orchestrator/src/services/lifecycle.ts:189` (`destroyInstance`)
- Source: `packages/orchestrator/src/providers/zeabur-provisioner.ts` (`deleteService` soft-delete)
- Skill: `.claude/skills/zeabur-api/SKILL.md` (Zeabur GraphQL behaviors, incl. `deleteService` soft-delete semantics)
- Related: `INC-2026-04-14-codex-oauth-llm-api-issue` (prior Codex OAuth incident — may be related)
