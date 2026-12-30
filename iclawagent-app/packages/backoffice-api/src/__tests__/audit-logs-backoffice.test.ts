import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { decodeAuditCursor } from "@iclawagent/shared";
import {
  ADMIN_ID,
  MEMBER_ID,
  SUPABASE_USER_ID,
  backofficeRow,
  callsOf,
  createQueryMock,
  supabaseUserDenialRow,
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

describe("GET /audit-logs/backoffice — pagination (T2)", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
  });

  it("over-fetches limit+1 with the default limit of 50", async () => {
    await app.request("/audit-logs/backoffice");
    expect(callsOf(state.backoffice, "limit")).toEqual([[51]]);
  });

  it("clamps limit to 200 max and falls back to the default for junk values", async () => {
    await app.request("/audit-logs/backoffice?limit=999");
    expect(callsOf(state.backoffice, "limit")).toEqual([[201]]);

    state.backoffice = createQueryMock({ data: [] });
    await app.request("/audit-logs/backoffice?limit=-3");
    expect(callsOf(state.backoffice, "limit")).toEqual([[51]]);

    state.backoffice = createQueryMock({ data: [] });
    await app.request("/audit-logs/backoffice?limit=abc");
    expect(callsOf(state.backoffice, "limit")).toEqual([[51]]);
  });

  it("orders by occurred_at DESC then id DESC (tie-break)", async () => {
    await app.request("/audit-logs/backoffice");
    expect(callsOf(state.backoffice, "order")).toEqual([
      ["occurred_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
  });

  it("derives hasMore from the surplus row and encodes the last EMITTED item as nextCursor", async () => {
    const rows = [
      backofficeRow({ occurred_at: "2026-07-09T10:00:03.000001+00:00" }),
      backofficeRow({ occurred_at: "2026-07-09T10:00:02.000001+00:00" }),
      backofficeRow({ occurred_at: "2026-07-09T10:00:01.000001+00:00" }),
    ];
    state.backoffice = createQueryMock({ data: rows });
    const res = await app.request("/audit-logs/backoffice?limit=2");
    const json = (await res.json()) as {
      items: Array<{ id: string; occurredAt: string }>;
      pageInfo: { nextCursor: string | null; hasMore: boolean };
    };
    expect(json.items).toHaveLength(2);
    expect(json.pageInfo.hasMore).toBe(true);
    const decoded = decodeAuditCursor(json.pageInfo.nextCursor as string);
    expect(decoded).toEqual({
      ok: true,
      cursor: { occurredAt: "2026-07-09T10:00:02.000001+00:00", id: rows[1].id },
    });
  });

  it("returns the empty envelope and a 400 on malformed cursor", async () => {
    const empty = await app.request("/audit-logs/backoffice");
    expect(await empty.json()).toEqual({
      items: [],
      pageInfo: { nextCursor: null, hasMore: false },
    });
    const bad = await app.request("/audit-logs/backoffice?cursor=@@@");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "malformed_cursor" });
  });

  it("applies filters to the correct columns", async () => {
    await app.request(
      `/audit-logs/backoffice?memberId=${MEMBER_ID}&actorUserId=${ADMIN_ID}` +
        `&actorEmail=admin%40example.com&action=backoffice.member.update_status` +
        `&category=member&outcome=success&requestId=req-bo-1`,
    );
    const eqCalls = callsOf(state.backoffice, "eq");
    expect(eqCalls).toContainEqual(["target_member_id", MEMBER_ID]);
    expect(eqCalls).toContainEqual(["actor_user_id_snapshot", ADMIN_ID]);
    expect(eqCalls).toContainEqual(["actor_email", "admin@example.com"]);
    expect(eqCalls).toContainEqual(["action", "backoffice.member.update_status"]);
    expect(eqCalls).toContainEqual(["category", "member"]);
    expect(eqCalls).toContainEqual(["outcome", "success"]);
    expect(eqCalls).toContainEqual(["request_id", "req-bo-1"]);
  });
});

describe("GET /audit-logs/backoffice — rendering contracts", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
  });

  it("exposes admin actor_email/role on this admin-only surface (D-email)", async () => {
    state.backoffice = createQueryMock({ data: [backofficeRow()] });
    const res = await app.request("/audit-logs/backoffice");
    const json = (await res.json()) as { items: Array<{ actor: Record<string, unknown> }> };
    expect(json.items[0].actor).toEqual({
      type: "admin",
      userId: ADMIN_ID,
      email: "admin@example.com",
      role: "admin",
    });
  });

  it("renders supabase_user denials as security events, never as admin actions (T5)", async () => {
    state.backoffice = createQueryMock({ data: [supabaseUserDenialRow()] });
    const res = await app.request("/audit-logs/backoffice");
    const json = (await res.json()) as {
      items: Array<{
        actor: Record<string, unknown>;
        category: string;
        outcome: string;
        summary: string;
      }>;
    };
    expect(json.items[0].category).toBe("security");
    expect(json.items[0].outcome).toBe("denied");
    expect(json.items[0].actor).toEqual({
      type: "supabase_user",
      supabaseUserId: SUPABASE_USER_ID,
      email: "intruder@example.com",
      userId: null,
      role: null,
    });
    expect(json.items[0].summary).toBe("Denied non-admin access attempt (denied)");
  });

  it("falls back to the generic buildAuditSummary phrase for unknown actions without dumping metadata (T8)", async () => {
    state.backoffice = createQueryMock({
      data: [
        backofficeRow({
          action: "backoffice.future.new_thing",
          target_type: "widget",
          metadata: { some_future_key: "hidden-value" },
        }),
      ],
    });
    const res = await app.request("/audit-logs/backoffice");
    const body = await res.text();
    const json = JSON.parse(body) as { items: Array<{ summary: string }> };
    expect(json.items[0].summary).toBe("backoffice.future.new_thing on widget (success)");
    expect(body).not.toContain("hidden-value");
  });

  it("never dumps raw target JSONB or user_agent in list items", async () => {
    state.backoffice = createQueryMock({ data: [backofficeRow()] });
    const res = await app.request("/audit-logs/backoffice");
    const body = await res.text();
    expect(body).not.toContain("leaked_raw_target");
    expect(body).not.toContain("admin-agent/1.0");
  });
});
