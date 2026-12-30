import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import {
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

const RECORD_ID = "00000000-0000-4000-8000-00000000dddd";

describe("GET /audit-logs/:domain/:id — detail endpoint (T7)", () => {
  beforeEach(() => {
    state.portal = createQueryMock({ data: null });
    state.backoffice = createQueryMock({ data: null });
  });

  it("rejects invalid domains with 400 (route-collision guard included)", async () => {
    for (const domain of ["ops", "zeabur", "MEMBERS"]) {
      const res = await app.request(`/audit-logs/${domain}/${RECORD_ID}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_domain" });
    }
    // no table was ever queried
    expect(state.portal.calls).toHaveLength(0);
    expect(state.backoffice.calls).toHaveLength(0);
  });

  it("routes /audit-logs/members/:memberId to the timeline, never the :domain handler", async () => {
    state.portal = createQueryMock({ data: [] });
    state.backoffice = createQueryMock({ data: [] });
    const res = await app.request(`/audit-logs/members/${MEMBER_ID}`);
    expect(res.status).toBe(200);
    // timeline shape, not detail/400
    expect(await res.json()).toEqual({
      items: [],
      pageInfo: { nextCursor: null, hasMore: false },
    });
  });

  it("returns 404 for a non-uuid id without querying", async () => {
    const res = await app.request("/audit-logs/portal/not-a-uuid");
    expect(res.status).toBe(404);
    expect(state.portal.calls).toHaveLength(0);
  });

  it("returns 404 when the record is absent, and only queries the requested domain's table (cross-domain isolation)", async () => {
    const res = await app.request(`/audit-logs/backoffice/${RECORD_ID}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(state.backoffice.calls.length).toBeGreaterThan(0);
    expect(state.portal.calls).toHaveLength(0);
  });

  it("renders a portal detail with visibility-gated metadata and pass-through secret_state changes (T4/T9)", async () => {
    state.portal = createQueryMock({
      data: portalRow({
        id: RECORD_ID,
        metadata: {
          bot_username: "my_custom_bot",
          redis_cache: "failed",
          bot_token: "RAW-SECRET",
          webhook_url: "https://gk.example/wh/abc",
        },
      }),
    });
    const res = await app.request(`/audit-logs/portal/${RECORD_ID}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    const json = JSON.parse(body) as Record<string, unknown>;

    expect(json.domain).toBe("portal");
    expect(json.id).toBe(RECORD_ID);
    expect(json.targetMemberId).toBe(MEMBER_ID);
    // metadata: only the allowlisted key survives (fail-closed)
    expect(json.metadata).toEqual({ bot_username: "my_custom_bot" });
    // changes: write-time secret_state markers pass through unchanged
    expect(json.changes).toEqual({
      bot_username: { before: null, after: "my_custom_bot" },
      bot_token: { before: "absent", after: "present", redacted: true },
    });
    // §9.4 / PII boundary on the serialized payload
    expect(body).not.toContain("RAW-SECRET");
    expect(body).not.toContain("/wh/");
    expect(body).not.toContain("redis_cache");
    expect(body).not.toContain("pii-snapshot@example.com");
    expect(body).not.toContain("leaked_raw_target");
    // user_agent / ip_address hidden unless flagged
    expect(json).not.toHaveProperty("userAgent");
    expect(json).not.toHaveProperty("ipAddress");
    expect(body).not.toContain("member-agent/1.0");
    // derived target only
    expect(json.target).toEqual({ type: "member_telegram_bots", id: "byob-1" });
    // portal SELECT never includes member_email_snapshot
    const selectColumns = String(callsOf(state.portal, "select")[0][0]);
    expect(selectColumns).not.toContain("member_email_snapshot");
  });

  it("renders a backoffice detail with admin actor attribution and targetMemberId", async () => {
    state.backoffice = createQueryMock({
      data: backofficeRow({ id: RECORD_ID, metadata: { dailyLimit: 100, redisSync: true } }),
    });
    const res = await app.request(`/audit-logs/backoffice/${RECORD_ID}`);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.domain).toBe("backoffice");
    expect(json.targetMemberId).toBe(MEMBER_ID);
    expect(json.actor).toMatchObject({ type: "admin", email: "admin@example.com" });
    expect(json.summary).toBe("Admin updated member status");
    // dailyLimit allowlisted; redisSync (runtime-infra) hidden
    expect(json.metadata).toEqual({ dailyLimit: 100 });
  });
});
