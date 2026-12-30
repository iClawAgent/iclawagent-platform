// Guards the §10 cutover ordering invariant: the backfill of existing active
// members MUST happen before WAITLIST_ENABLED is flipped on.
//
// The backfill stays a manual runbook step (it needs a snapshot taken at flip
// time, and auto-running it in dev/staging would approve every seeded member
// and make the gate untestable). What this module removes is the *silent*
// failure mode: getting the order wrong locks every existing member out of
// instance creation and Telegram binding, and today nothing would say so.
//
// Pure decision logic is separated from the DB call so it can be tested
// directly, mirroring `startup-env.ts`.

import { getSupabase } from "../env.js";
import { isWaitlistEnabled } from "./waitlist-gate.js";

/**
 * - "not_applicable"   — flag off; nothing to check.
 * - "ok"               — flag on, and either no active members exist yet (a
 *                        fresh environment) or approved entries are present.
 * - "missing_backfill" — flag on, active members exist, and not one of them is
 *                        approved. Every existing member is locked out.
 * - "unknown"          — the check itself could not run (DB unavailable).
 */
export type WaitlistBackfillVerdict =
  | "not_applicable"
  | "ok"
  | "missing_backfill"
  | "unknown";

/** Pure: no DB, no clock. The whole decision rule, directly testable. */
export function classifyWaitlistBackfill(input: {
  enabled: boolean;
  activeMemberCount: number;
  approvedWaitlistCount: number;
}): WaitlistBackfillVerdict {
  if (!input.enabled) return "not_applicable";
  // A deployment with no active members has nothing to backfill — treating
  // that as a misconfiguration would make every fresh environment cry wolf.
  if (input.activeMemberCount === 0) return "ok";
  return input.approvedWaitlistCount === 0 ? "missing_backfill" : "ok";
}

const RECHECK_INTERVAL_MS = 30_000;

let cached: { verdict: WaitlistBackfillVerdict; at: number } | null = null;

/** Test seam — module-level cache would otherwise leak across cases. */
export function resetWaitlistBackfillCache(): void {
  cached = null;
}

/**
 * Never throws: a DB problem reports "unknown", never a false
 * "missing_backfill" (crying wolf during an outage) and never a false "ok".
 *
 * Settled verdicts ("ok"/"not_applicable") are cached for the process
 * lifetime; "missing_backfill" and "unknown" are re-checked every
 * RECHECK_INTERVAL_MS so that running the backfill clears the warning without
 * a restart, and a boot-time DB blip self-heals — while still bounding the
 * cost of a frequently-polled /readyz.
 */
export async function getWaitlistBackfillVerdict(
  now: number = Date.now(),
): Promise<WaitlistBackfillVerdict> {
  if (cached) {
    const settled = cached.verdict === "ok" || cached.verdict === "not_applicable";
    if (settled || now - cached.at < RECHECK_INTERVAL_MS) return cached.verdict;
  }

  if (!isWaitlistEnabled()) {
    cached = { verdict: "not_applicable", at: now };
    return cached.verdict;
  }

  let verdict: WaitlistBackfillVerdict;
  try {
    const db = getSupabase();
    const [members, waitlist] = await Promise.all([
      db.from("members").select("id", { count: "exact", head: true }).eq("status", "active"),
      db
        .from("waitlist_entries")
        .select("member_id", { count: "exact", head: true })
        .eq("status", "approved"),
    ]);
    if (members.error) throw members.error;
    if (waitlist.error) throw waitlist.error;

    verdict = classifyWaitlistBackfill({
      enabled: true,
      activeMemberCount: members.count ?? 0,
      approvedWaitlistCount: waitlist.count ?? 0,
    });
  } catch (err) {
    console.error("[portal-api] waitlist backfill check failed:", err);
    verdict = "unknown";
  }

  cached = { verdict, at: now };
  return verdict;
}

/** Startup probe. Fire-and-forget; logs loudly on a missing backfill. */
export async function logWaitlistBackfillCheck(): Promise<void> {
  if ((await getWaitlistBackfillVerdict()) !== "missing_backfill") return;
  console.error(
    "[portal-api] WAITLIST MISCONFIGURED: WAITLIST_ENABLED=true but no waitlist_entries " +
      "row is approved while active members exist. Every existing member is blocked from " +
      "creating an instance and from binding Telegram. Run the cutover backfill " +
      "(approve the existing members in waitlist_entries) before serving traffic.",
  );
}
