import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { decodeMergedAuditCursor, encodeAuditCursor } from "@iclawagent/shared";
import {
  ADMIN_ID,
  MEMBER_ID,
  backofficeRow,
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

const T1 = "2026-07-09T10:00:02.000001+00:00";
const T2 = "2026-07-09T10:00:01.000001+00:00";
const T3 = "2026-07-09T10:00:00.000001+00:00";

describe("GET /audit-logs/members/:memberId — merged timeline (T3/T5/T10)", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
  });

  it("rejects a non-uuid memberId with 400", async () => {
    const res = await app.request("/audit-logs/members/not-a-uuid");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_member_id" });
  });

  it("filters portal on member_id_snapshot and backoffice on target_member_id — denial rows (null target_member_id) are structurally absent (T5)", async () => {
    await app.request(`/audit-logs/members/${MEMBER_ID}`);
    expect(callsOf(state.portal, "eq")).toEqual([["member_id_snapshot", MEMBER_ID]]);
    expect(callsOf(state.backoffice, "eq")).toEqual([["target_member_id", MEMBER_ID]]);
    expect(callsOf(state.portal, "limit")).toEqual([[51]]);
    expect(callsOf(state.backoffice, "limit")).toEqual([[51]]);
  });

  it("merges on occurredAt DESC, domain ASC (backoffice first at ties), id DESC (T3)", async () => {
    const portalTie = portalRow({ occurred_at: T1 });
    const portalOld = portalRow({ occurred_at: T2 });
    const backofficeTie = backofficeRow({ occurred_at: T1 });
    const backofficeOldest = backofficeRow({ occurred_at: T3 });
    state.portal = createQueryMock({ data: [portalTie, portalOld] });
    state.backoffice = createQueryMock({ data: [backofficeTie, backofficeOldest] });

    const res = await app.request(`/audit-logs/members/${MEMBER_ID}`);
    const json = (await res.json()) as {
      items: Array<{ id: string; domain: string; occurredAt: string }>;
    };
    expect(json.items.map((i) => [i.domain, i.id])).toEqual([
      ["backoffice", backofficeTie.id],
      ["portal", portalTie.id],
      ["portal", portalOld.id],
      ["backoffice", backofficeOldest.id],
    ]);
  });

  it("breaks identical (occurredAt, domain) ties by id DESC", async () => {
    const lowId = portalRow({ occurred_at: T1, id: "00000000-0000-4000-8000-0000000000aa" });
    const highId = portalRow({ occurred_at: T1, id: "00000000-0000-4000-8000-0000000000bb" });
    state.portal = createQueryMock({ data: [lowId, highId] });

    const res = await app.request(`/audit-logs/members/${MEMBER_ID}`);
    const json = (await res.json()) as { items: Array<{ id: string }> };
    expect(json.items.map((i) => i.id)).toEqual([highId.id, lowId.id]);
  });

  it("handles one-sided members (portal-only) and payment_provider actor rows", async () => {
    state.portal = createQueryMock({
      data: [
        portalRow({
          actor_type: "payment_provider",
          actor_member_id: null,
          actor_email: null,
          action: "portal.subscription.webhook_update",
          category: "billing",
        }),
      ],
    });
    const res = await app.request(`/audit-logs/members/${MEMBER_ID}`);
    const json = (await res.json()) as {
      items: Array<{ domain: string; actor: Record<string, unknown>; targetMemberId: string }>;
    };
    expect(json.items).toHaveLength(1);
    expect(json.items[0].domain).toBe("portal");
    expect(json.items[0].targetMemberId).toBe(MEMBER_ID);
    expect(json.items[0].actor).toEqual({
      type: "payment_provider",
      memberId: MEMBER_ID,
      email: null,
    });
  });

  it("disambiguates same-category rows by domain + actor_type (T10)", async () => {
    state.portal = createQueryMock({
      data: [portalRow({ occurred_at: T2, action: "portal.telegram.byob_setup" })],
    });
    state.backoffice = createQueryMock({
      data: [
        backofficeRow({
          occurred_at: T1,
          action: "backoffice.bot_binding.revoke",
          category: "telegram",
          target_type: "bot_binding",
          target_id: "binding-1",
        }),
      ],
    });
    const res = await app.request(`/audit-logs/members/${MEMBER_ID}`);
    const json = (await res.json()) as {
      items: Array<{ domain: string; category: string; actor: { type: string } }>;
    };
    expect(json.items.map((i) => [i.domain, i.category, i.actor.type])).toEqual([
      ["backoffice", "telegram", "admin"],
      ["portal", "telegram", "member"],
    ]);
    expect(json.items[0].actor).toMatchObject({ userId: ADMIN_ID });
  });

  it("paginates across the merge with limit+1 per domain and a merged nextCursor", async () => {
    state.portal = createQueryMock({
      data: [portalRow({ occurred_at: T1 }), portalRow({ occurred_at: T3 })],
    });
    state.backoffice = createQueryMock({
      data: [backofficeRow({ occurred_at: T2 })],
    });
    const res = await app.request(`/audit-logs/members/${MEMBER_ID}?limit=2`);
    const json = (await res.json()) as {
      items: Array<{ id: string; domain: string }>;
      pageInfo: { nextCursor: string | null; hasMore: boolean };
    };
    expect(json.items).toHaveLength(2);
    expect(json.pageInfo.hasMore).toBe(true);
    const decoded = decodeMergedAuditCursor(json.pageInfo.nextCursor as string);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.cursor).toEqual({
        occurredAt: T2,
        domain: "backoffice",
        id: json.items[1].id,
      });
    }
  });

  it("resumes from a merged cursor with per-domain conditions (cursor on a backoffice row)", async () => {
    const cursor = encodeAuditCursor({
      occurredAt: T2,
      domain: "backoffice" as const,
      id: "00000000-0000-4000-8000-0000000000cc",
    });
    await app.request(`/audit-logs/members/${MEMBER_ID}?cursor=${cursor}`);
    // same-domain table resumes via keyset or(); the other domain sorts AFTER
    // backoffice at equal timestamps, so it must include ties (lte).
    expect(callsOf(state.backoffice, "or")).toHaveLength(1);
    expect(callsOf(state.portal, "lte")).toEqual([["occurred_at", T2]]);
    expect(callsOf(state.portal, "or")).toHaveLength(0);
  });

  it("resumes from a merged cursor with per-domain conditions (cursor on a portal row)", async () => {
    const cursor = encodeAuditCursor({
      occurredAt: T2,
      domain: "portal" as const,
      id: "00000000-0000-4000-8000-0000000000cc",
    });
    await app.request(`/audit-logs/members/${MEMBER_ID}?cursor=${cursor}`);
    // backoffice ties were already emitted before the portal cursor row.
    expect(callsOf(state.portal, "or")).toHaveLength(1);
    expect(callsOf(state.backoffice, "lt")).toEqual([["occurred_at", T2]]);
  });

  it("rejects a single-domain-shaped cursor on the merged endpoint with 400", async () => {
    const cursor = encodeAuditCursor({ occurredAt: T2, id: MEMBER_ID });
    const res = await app.request(`/audit-logs/members/${MEMBER_ID}?cursor=${cursor}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "malformed_cursor" });
  });
});
