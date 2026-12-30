import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { encodeAuditCursor } from "@iclawagent/shared";
import {
  MEMBER_ID,
  callsOf,
  createQueryMock,
  portalRow,
} from "./audit-read-fixtures.js";

const { state } = vi.hoisted(() => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: { portal: null as any, backoffice: null as any },
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return state.portal;
      if (table === "backoffice_audit_logs") return state.backoffice;
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { auditLogsRouter } = await import("../routes/audit-logs.js");

const app = new Hono();
app.route("/", auditLogsRouter);

describe("GET /audit-logs/portal — mandatory filter enforcement (T1)", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
  });

  it.each([
    ["empty query", ""],
    ["action-only", "?action=portal.member.update_profile"],
    ["outcome-only", "?outcome=success"],
    ["unbounded range (from only)", "?from=2026-07-01T00:00:00Z"],
    ["unbounded range (to only)", "?to=2026-07-09T00:00:00Z"],
    ["targetType without targetId", "?targetType=member_telegram_bots"],
  ])("rejects %s with 400 and never queries the table", async (_label, qs) => {
    const res = await app.request(`/audit-logs/portal${qs}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "portal_filter_required" });
    expect(state.portal.calls).toHaveLength(0);
  });

  it.each([
    ["memberId", `?memberId=${MEMBER_ID}`],
    ["requestId", "?requestId=req-portal-1"],
    ["targetType+targetId", "?targetType=member_telegram_bots&targetId=byob-1"],
    ["bounded range", "?from=2026-07-01T00:00:00Z&to=2026-07-09T00:00:00Z"],
  ])("accepts %s", async (_label, qs) => {
    const res = await app.request(`/audit-logs/portal${qs}`);
    expect(res.status).toBe(200);
  });

  it("applies the memberId filter to member_id_snapshot", async () => {
    await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}`);
    expect(callsOf(state.portal, "eq")).toContainEqual(["member_id_snapshot", MEMBER_ID]);
  });

  it("re-validates filters from query params on every page — a cursor cannot smuggle around the rule", async () => {
    const cursor = encodeAuditCursor({
      occurredAt: "2026-07-09T10:00:00.000001+00:00",
      id: MEMBER_ID,
    });
    const res = await app.request(`/audit-logs/portal?cursor=${cursor}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "portal_filter_required" });
  });
});

describe("GET /audit-logs/portal — pagination + PII boundary", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
  });

  it("returns the empty envelope for no rows", async () => {
    const res = await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}`);
    expect(await res.json()).toEqual({
      items: [],
      pageInfo: { nextCursor: null, hasMore: false },
    });
  });

  it("rejects a malformed cursor with 400, never 500", async () => {
    const res = await app.request(
      `/audit-logs/portal?memberId=${MEMBER_ID}&cursor=%%%not-a-cursor`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "malformed_cursor" });
  });

  it("applies the keyset cursor AND keeps the mandatory filter on page 2", async () => {
    const cursor = encodeAuditCursor({
      occurredAt: "2026-07-09T10:00:00.000001+00:00",
      id: "00000000-0000-4000-8000-000000000123",
    });
    const res = await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}&cursor=${cursor}`);
    expect(res.status).toBe(200);
    expect(callsOf(state.portal, "eq")).toContainEqual(["member_id_snapshot", MEMBER_ID]);
    const orCalls = callsOf(state.portal, "or");
    expect(orCalls).toHaveLength(1);
    expect(orCalls[0][0]).toBe(
      'occurred_at.lt."2026-07-09T10:00:00.000001+00:00",' +
        'and(occurred_at.eq."2026-07-09T10:00:00.000001+00:00",id.lt."00000000-0000-4000-8000-000000000123")',
    );
  });

  it("never SELECTs member_email_snapshot and never exposes it, raw target, or secret values (T6/T9)", async () => {
    state.portal = createQueryMock({
      data: [portalRow({ metadata: { bot_username: "my_bot", redis_cache: "failed" } })],
    });
    const res = await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}`);
    expect(res.status).toBe(200);

    const selectColumns = String(callsOf(state.portal, "select")[0][0]);
    expect(selectColumns).not.toContain("member_email_snapshot");
    expect(selectColumns.split(",").map((c) => c.trim())).not.toContain("target");

    const body = await res.text();
    expect(body).not.toContain("pii-snapshot@example.com");
    expect(body).not.toContain("member_email_snapshot");
    expect(body).not.toContain("leaked_raw_target");
    // list items carry no metadata at all
    expect(body).not.toContain("redis_cache");
    // secret_state markers in `changes` are a detail-only field; the list item
    // must not dump changes values either — but changed_fields are fine.
    const secondRes = await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}`);
    const json = (await secondRes.json()) as { items: Array<Record<string, unknown>> };
    expect(Object.keys(json.items[0]).sort()).toEqual(
      [
        "action",
        "actor",
        "category",
        "changedFields",
        "id",
        "occurredAt",
        "outcome",
        "requestId",
        "summary",
        "target",
      ].sort(),
    );
  });

  it("maps member and payment_provider actors from the correct columns", async () => {
    state.portal = createQueryMock({
      data: [
        portalRow(),
        portalRow({
          actor_type: "payment_provider",
          actor_member_id: null,
          actor_email: null,
          action: "portal.subscription.webhook_update",
          category: "billing",
          source: "payment-webhook",
        }),
      ],
    });
    const res = await app.request(`/audit-logs/portal?memberId=${MEMBER_ID}`);
    const json = (await res.json()) as { items: Array<{ actor: Record<string, unknown> }> };
    expect(json.items[0].actor).toEqual({
      type: "member",
      memberId: MEMBER_ID,
      email: "member@example.com",
    });
    expect(json.items[1].actor).toEqual({
      type: "payment_provider",
      memberId: MEMBER_ID,
      email: null,
    });
  });

  it("rejects invalid enum filters with 400", async () => {
    const badCategory = await app.request(
      `/audit-logs/portal?memberId=${MEMBER_ID}&category=nonsense`,
    );
    expect(badCategory.status).toBe(400);
    const badOutcome = await app.request(
      `/audit-logs/portal?memberId=${MEMBER_ID}&outcome=exploded`,
    );
    expect(badOutcome.status).toBe(400);
    const badRange = await app.request(
      `/audit-logs/portal?from=garbage&to=2026-07-09T00:00:00Z`,
    );
    expect(badRange.status).toBe(400);
  });
});
