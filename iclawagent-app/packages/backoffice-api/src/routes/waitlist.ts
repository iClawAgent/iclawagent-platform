import { Hono } from "hono";
import type {
  MemberRow,
  WaitlistEntryRow,
  BackofficeWaitlistApproveResponse,
  BackofficeWaitlistListItem,
  BackofficeWaitlistListResponse,
} from "@iclawagent/shared";
import { BACKOFFICE_ACTIONS, buildChange } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { writeBackofficeAudit, type BackofficeAuditWriteInput } from "../services/audit-log.js";

export const waitlistRouter = new Hono();

const STATUS_FILTERS = new Set(["pending", "approved", "all"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_APPROVE_BATCH = 100;

/**
 * `Number("abc")` is NaN and `Math.max(1, NaN)` is still NaN, which reaches
 * PostgREST as `range(NaN, NaN)` and serialises back as `page: null`. Anything
 * that is not a finite integer >= 1 falls back instead.
 */
function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

// ─── GET /waitlist — List + filter + pagination ────────────────────────────

waitlistRouter.get("/waitlist", async (c) => {
  const db = getSupabase();
  const page = parsePositiveInt(c.req.query("page"), 1);
  const limit = Math.min(100, parsePositiveInt(c.req.query("limit"), 20));
  const offset = (page - 1) * limit;

  const status = c.req.query("status") ?? "pending";
  if (!STATUS_FILTERS.has(status)) {
    return c.json({ error: "invalid_status" }, 400);
  }

  let query = db.from("waitlist_entries").select("*", { count: "exact" });
  if (status !== "all") {
    query = query.eq("status", status);
  }
  query = query.order("applied_at", { ascending: false }).range(offset, offset + limit - 1);

  const { data, count, error } = await query;
  if (error) {
    console.error("[backoffice-api] GET /waitlist failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const rows = (data ?? []) as unknown as WaitlistEntryRow[];
  const memberIds = [...new Set(rows.map((r) => r.member_id))];

  const memberMap = new Map<string, Pick<MemberRow, "email" | "display_name" | "plan" | "status">>();
  if (memberIds.length > 0) {
    const { data: members, error: membersErr } = await db
      .from("members")
      .select("id, email, display_name, plan, status")
      .in("id", memberIds);
    // A failed join and a genuinely missing `members` row both produce null
    // member columns, but they mean opposite things: the latter is the
    // data-integrity signal described below, the former is an outage.
    // Rendering an outage as a table of "—" would leave the admin approving
    // against rows whose plan and member status could not be read, so fail the
    // request instead of silently degrading it.
    if (membersErr) {
      console.error("[backoffice-api] GET /waitlist member join failed:", membersErr);
      return c.json({ error: "internal_server_error" }, 500);
    }
    for (const m of (members ?? []) as unknown as Array<
      Pick<MemberRow, "id" | "email" | "display_name" | "plan" | "status">
    >) {
      memberMap.set(m.id, m);
    }
  }

  const entries: BackofficeWaitlistListItem[] = rows.map((row) => {
    const member = memberMap.get(row.member_id);
    if (!member) {
      // Unreachable through the FK (member_id REFERENCES members ON DELETE
      // CASCADE), so treat it as a data-integrity signal rather than papering
      // over it. The member columns stay null instead of defaulting to
      // plausible-but-wrong values ("free_trial"/"active") that an admin could
      // approve against.
      console.warn(`[backoffice-api] GET /waitlist: no members row for ${row.member_id}`);
    }
    return {
      memberId: row.member_id,
      email: member?.email ?? null,
      displayName: member?.display_name ?? null,
      plan: member?.plan ?? null,
      memberStatus: member?.status ?? null,
      appliedAt: row.applied_at,
      waitlistStatus: row.status,
      approvedAt: row.approved_at,
    };
  });

  const resp: BackofficeWaitlistListResponse = { entries, total: count ?? 0, page, limit };
  return c.json(resp);
});

// ─── POST /waitlist/approve — Batch approve ────────────────────────────────
//
// D18: "already approved" and "row does not exist" both update zero rows, so
// the conditional UPDATE alone cannot classify the zero-row case. A re-read
// distinguishes them. D19: audit rows never claim a transition that did not
// happen — each row states outcome/changes for its own branch.
//
// Batched, not per-id: the original loop issued 2-3 sequential queries per
// member, so a full 100-id batch ran ~300 round trips in series (several
// seconds of held connection, well into gateway-timeout territory). One
// conditional UPDATE now transitions every pending row, and one re-read
// classifies whatever it did not touch — 2 queries regardless of batch size.
// The D18 classification is unchanged; it just resolves per batch.

function approveAudit(memberId: string, transitioned: boolean, ok: boolean): BackofficeAuditWriteInput {
  return {
    action: BACKOFFICE_ACTIONS.WAITLIST_APPROVE,
    outcome: ok ? "success" : "failure",
    targetType: "member",
    targetId: memberId,
    targetMemberId: memberId,
    changedFields: transitioned ? ["status", "approved_at", "approved_by"] : [],
    changes: transitioned ? { status: buildChange("pending", "approved") } : {},
  };
}

waitlistRouter.post("/waitlist/approve", async (c) => {
  const admin = c.get("admin");
  const requestContext = c.get("requestContext");
  const db = getSupabase();

  let body: { memberIds?: unknown };
  try {
    body = await c.req.json<{ memberIds?: unknown }>();
  } catch {
    return c.json({ error: "invalid_member_ids" }, 400);
  }
  if (!Array.isArray(body.memberIds)) {
    return c.json({ error: "invalid_member_ids" }, 400);
  }

  const deduped = [...new Set(body.memberIds)];
  if (
    deduped.length === 0 ||
    deduped.length > MAX_APPROVE_BATCH ||
    !deduped.every((id): id is string => typeof id === "string" && UUID_RE.test(id))
  ) {
    return c.json({ error: "invalid_member_ids" }, 400);
  }
  const memberIds = deduped as string[];

  const nowIso = new Date().toISOString();

  const { data: updatedRows, error: updateErr } = await db
    .from("waitlist_entries")
    .update({ status: "approved", approved_at: nowIso, approved_by: admin.id })
    .in("member_id", memberIds)
    .eq("status", "pending")
    .select("member_id");

  if (updateErr) {
    console.error("[backoffice-api] POST /waitlist/approve update failed:", updateErr);
  }

  const transitioned = new Set(
    updateErr
      ? []
      : (
          (updatedRows ?? []) as unknown as Array<Pick<WaitlistEntryRow, "member_id">>
        ).map((r) => r.member_id),
  );

  // Only ids the UPDATE did not move need classifying (D18).
  const unresolved = updateErr ? [] : memberIds.filter((id) => !transitioned.has(id));
  const existingStatus = new Map<string, WaitlistEntryRow["status"]>();
  let reReadFailed = false;

  if (unresolved.length > 0) {
    const { data: rows, error: readErr } = await db
      .from("waitlist_entries")
      .select("member_id, status")
      .in("member_id", unresolved);
    if (readErr) {
      console.error("[backoffice-api] POST /waitlist/approve re-read failed:", readErr);
      reReadFailed = true;
    } else {
      for (const row of (rows ?? []) as unknown as Array<
        Pick<WaitlistEntryRow, "member_id" | "status">
      >) {
        existingStatus.set(row.member_id, row.status);
      }
    }
  }

  const actor = {
    type: "admin" as const,
    userId: admin.id,
    supabaseUserId: null,
    email: admin.email,
    role: admin.role,
  };

  const results: BackofficeWaitlistApproveResponse["results"] = [];
  const audits: BackofficeAuditWriteInput[] = [];

  for (const id of memberIds) {
    if (transitioned.has(id)) {
      // Real transition: pending -> approved.
      results.push({ memberId: id, ok: true });
      audits.push(approveAudit(id, true, true));
      continue;
    }
    if (updateErr || reReadFailed) {
      results.push({ memberId: id, ok: false, error: "update_failed" });
      audits.push(approveAudit(id, false, false));
      continue;
    }

    const status = existingStatus.get(id);
    if (!status) {
      results.push({ memberId: id, ok: false, error: "not_found" });
      audits.push(approveAudit(id, false, false));
    } else if (status === "approved") {
      // Idempotent success — already approved, nothing changed.
      results.push({ memberId: id, ok: true });
      audits.push(approveAudit(id, false, true));
    } else {
      // Unreachable while the enum is pending|approved; kept for a future
      // 'rejected' value.
      results.push({ memberId: id, ok: false, error: "conflict" });
      audits.push(approveAudit(id, false, false));
    }
  }

  // `results` is complete before the first audit write, so an audit failure
  // can never append a second, contradictory entry for an id. (The writer is
  // fail-open internally; this makes the 1:1 results contract structural.)
  await Promise.all(audits.map((input) => writeBackofficeAudit(actor, input, requestContext)));

  const resp: BackofficeWaitlistApproveResponse = { results };
  return c.json(resp);
});
