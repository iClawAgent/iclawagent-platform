import type { MemberRow } from "@iclawagent/shared";
import { getSupabase } from "../env.js";

/**
 * Member-status gate. Deliberately a SEPARATE module from `waitlist-gate.ts`,
 * and deliberately importing nothing from it.
 *
 * A disabled member must not be able to spend money on a container or a real
 * Telegram binding. That is a billing/abuse control with its own lifetime — it
 * has nothing to do with whether the waitlist is running. Folding it into
 * `assertWaitlistApproved` (where it originally lived) coupled it to
 * `WAITLIST_ENABLED`, so retiring the waitlist someday — a change that reads as
 * "we no longer need to approve signups" — would silently delete the control
 * too, with nothing in the name `waitlist-gate` to hint at it.
 *
 * The structural guarantee is that this file has no `isWaitlistEnabled` import
 * and no flag check anywhere. Keep it that way.
 *
 * Note what this does NOT cover: gatekeeper already filters Telegram ingress on
 * `members.status = 'active'` (`services/routing.ts`, `routes/reply-proxy.ts`),
 * so runtime AI traffic for a disabled member was never reachable. This module
 * closes the provisioning half.
 */

/**
 * Wire codes, unchanged from when they lived in `waitlist-gate.ts` — the portal
 * maps all three in `lib/onboarding.ts` and its copy is already status-agnostic.
 * `waitlist_check_unavailable` keeps its name despite now also covering a
 * flag-off failure: it is a public contract, and renaming it would buy nothing
 * a comment cannot.
 */
export type MemberGateErrorCode =
  | "waitlist_not_approved"
  | "member_disabled"
  | "waitlist_check_unavailable";

export class MemberGateError extends Error {
  readonly status: 403 | 503;
  readonly code: MemberGateErrorCode;

  constructor(status: 403 | 503, code: MemberGateErrorCode) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/**
 * Fails CLOSED: any DB error becomes a distinct 503, never a silent pass and
 * never a bare 403.
 *
 * A missing `members` row also lands on `member_disabled`. That is the
 * pre-existing behaviour from when this check lived inside the waitlist gate,
 * and it is unreachable in the normal flow (every portal surface awaits
 * `GET /auth/me`, which creates the row). It costs a direct API caller a
 * slightly-off code, which is preferable to widening the wire contract.
 */
export async function assertMemberActive(memberId: string): Promise<void> {
  let status: MemberRow["status"] | undefined;

  try {
    const db = getSupabase();
    const { data, error } = await db
      .from("members")
      .select("status")
      .eq("id", memberId)
      .maybeSingle();
    if (error) throw error;
    status = (data as unknown as Pick<MemberRow, "status"> | null)?.status;
  } catch (err) {
    console.error("[portal-api] assertMemberActive failed:", err);
    throw new MemberGateError(503, "waitlist_check_unavailable");
  }

  if (status !== "active") {
    throw new MemberGateError(403, "member_disabled");
  }
}

/**
 * Maps a caught error to its HTTP shape when it is a `MemberGateError`, or
 * `null` for anything else (the caller must rethrow those so they reach
 * `app.onError` as a 500, exactly as today).
 */
export function memberGateDenial(
  err: unknown,
): { code: MemberGateErrorCode; status: 403 | 503 } | null {
  if (err instanceof MemberGateError) return { code: err.code, status: err.status };
  return null;
}
