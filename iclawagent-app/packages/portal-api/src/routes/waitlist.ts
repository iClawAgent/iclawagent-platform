import { Hono } from "hono";
import type { PortalWaitlistApplyResponse, WaitlistEntryRow } from "@iclawagent/shared";
import { PORTAL_ACTIONS, buildChange } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { isWaitlistEnabled } from "../lib/waitlist-gate.js";
import { writePortalAudit } from "../services/audit-log.js";

export const waitlistRouter = new Hono();

// ─── POST /waitlist — Apply ────────────────────────────────────────────────
//
// D7: a single upsert(..., { ignoreDuplicates: true }).select() call satisfies
// FR-2's 201/200 split, E1 concurrency, E-B non-destructiveness, and E10 all
// at once. `ignoreDuplicates: true` is mandatory — a default merge-mode
// upsert would reset an already-approved member back to "pending" and wipe
// approved_at/approved_by on any double-click or second tab.

waitlistRouter.post("/waitlist", async (c) => {
  if (!isWaitlistEnabled()) {
    return c.json({ error: "waitlist_disabled" }, 409);
  }

  const user = c.get("user");
  const db = getSupabase();

  const { data, error } = await db
    .from("waitlist_entries")
    .upsert({ member_id: user.id }, { onConflict: "member_id", ignoreDuplicates: true })
    .select();

  if (error) {
    if (error.code === "23503") {
      // FK violation — valid JWT, no `members` row yet (E10). Normal flow
      // cannot hit this because SetupGate awaits /auth/me first (D20).
      return c.json({ error: "member_not_found" }, 404);
    }
    console.error("[portal-api] POST /waitlist failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const rows = (data ?? []) as unknown as WaitlistEntryRow[];

  if (rows.length === 1) {
    // Newly created row (201 branch) — the only branch that writes an audit
    // row (D19): the idempotent 200 branch below has not changed anything,
    // so writing null -> 'pending' there would be a false forensic record.
    const row = rows[0];
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.WAITLIST_APPLY,
        outcome: "success",
        targetType: "member",
        targetId: user.id,
        changedFields: ["status"],
        changes: { status: buildChange(undefined, "pending") },
      },
      c.get("requestContext"),
    );

    const resp: PortalWaitlistApplyResponse = {
      status: row.status,
      appliedAt: row.applied_at,
    };
    return c.json(resp, 201);
  }

  // Zero rows returned — ignoreDuplicates suppressed the write because a row
  // already existed (E1/E-B). Re-select it to report the current status.
  const { data: existing, error: existingErr } = await db
    .from("waitlist_entries")
    .select("*")
    .eq("member_id", user.id)
    .maybeSingle();

  if (existingErr || !existing) {
    console.error("[portal-api] POST /waitlist re-select failed:", existingErr);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const existingRow = existing as unknown as WaitlistEntryRow;
  const resp: PortalWaitlistApplyResponse = {
    status: existingRow.status,
    appliedAt: existingRow.applied_at,
  };
  return c.json(resp, 200);
});
