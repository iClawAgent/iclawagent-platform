import type { PortalWaitlistStatus, WaitlistEntryRow } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { MemberGateError, assertMemberActive } from "./member-gate.js";

/**
 * Whether the waitlist gate is on. Kill switch for FR-1: unset or any
 * non-"true" value = today's behaviour, byte-for-byte.
 *
 * D17: reads `process.env` directly, never via `getEnv` from `../env.js`.
 * `getEnv` throws when the var is absent, and 16 portal-api test files
 * replace `../env.js` with a total partial `vi.mock` that does not export
 * `getEnv` — using it here would turn 3 currently-green suites red on the
 * flag-off path (see the handoff plan's D17 rationale).
 *
 * Read inside the function, never cached at module scope, so the on/off
 * matrix is testable via `vi.stubEnv` (D17 test-plan note).
 */
export function isWaitlistEnabled(): boolean {
  return process.env.WAITLIST_ENABLED === "true";
}

/**
 * Cost gate — decides whether a member may spend money on a container or a
 * real Telegram binding. Fails CLOSED (D3): any DB error becomes a distinct
 * 503, never silently passes and never a bare 403.
 *
 * The member-status half runs UNCONDITIONALLY, before the flag check, and now
 * lives in `member-gate.ts`. Blocking a disabled member from provisioning is a
 * billing control, not a waitlist rule; leaving it behind `WAITLIST_ENABLED`
 * meant retiring the waitlist would silently retire it too. See member-gate.ts.
 *
 * Query cost: 1 with the flag off (was 0 — a deliberate, reviewed departure
 * from D17's "zero extra DB I/O when off", because adding the disabled check
 * IS the intended behaviour change); 1 for a disabled member with the flag on
 * (D12's short-circuit is preserved — no second query is spent on someone
 * already denied); 2 for an active member with the flag on, as before.
 */
export async function assertWaitlistApproved(memberId: string): Promise<void> {
  await assertMemberActive(memberId);
  if (!isWaitlistEnabled()) return;

  let entryStatus: WaitlistEntryRow["status"] | undefined;

  try {
    const db = getSupabase();
    const { data: entryRow, error: entryErr } = await db
      .from("waitlist_entries")
      .select("status")
      .eq("member_id", memberId)
      .maybeSingle();
    if (entryErr) throw entryErr;
    entryStatus = (entryRow as unknown as Pick<WaitlistEntryRow, "status"> | null)?.status;
  } catch (err) {
    console.error("[portal-api] assertWaitlistApproved failed:", err);
    throw new MemberGateError(503, "waitlist_check_unavailable");
  }

  if (entryStatus !== "approved") {
    throw new MemberGateError(403, "waitlist_not_approved");
  }
}

/**
 * Status decoration for `/auth/me`, `GET /members/me`, `PATCH /members/me`.
 * Fails SOFT (D23) — the opposite direction from `assertWaitlistApproved`.
 * `GET /auth/me` has no try/catch, so any rethrow here becomes a 500 via
 * `app.onError`, which `useMember()` renders as signed-out on every page,
 * including the public landing page. Never used as a gate — only decorates
 * an identity response.
 */
export async function getWaitlistState(
  memberId: string,
): Promise<{ enabled: boolean; status: PortalWaitlistStatus }> {
  const enabled = isWaitlistEnabled();
  if (!enabled) return { enabled: false, status: "none" };

  try {
    const db = getSupabase();
    const { data, error } = await db
      .from("waitlist_entries")
      .select("status")
      .eq("member_id", memberId)
      .maybeSingle();
    if (error) throw error;
    const status = (data as unknown as Pick<WaitlistEntryRow, "status"> | null)?.status;
    return { enabled: true, status: status ?? "none" };
  } catch (err) {
    console.error("[portal-api] getWaitlistState failed:", err);
    // Fail soft — degrade toward "show the apply gate", never rethrow.
    return { enabled: true, status: "none" };
  }
}
