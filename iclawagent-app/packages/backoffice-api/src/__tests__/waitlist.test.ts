import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockDbFrom, mockGetUser } = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockDbFrom: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    auth: { getUser: mockGetUser },
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      return mockDbFrom(table);
    },
  }),
  getRedis: () => ({ incr: vi.fn().mockResolvedValue(1), expire: vi.fn() }),
}));

const { waitlistRouter } = await import("../routes/waitlist.js");
const { adminAuthMiddleware } = await import("../middleware/admin-auth.js");

const ADMIN_ID = "admin-1";
const MEMBER_A = "11111111-1111-1111-1111-111111111111";
const MEMBER_B = "22222222-2222-2222-2222-222222222222";
const MEMBER_C = "33333333-3333-3333-3333-333333333333";

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("admin", { id: ADMIN_ID, email: "admin@example.com", role: "admin" });
  c.set("requestContext", { requestId: "req-1", sessionId: null, ipAddress: null, userAgent: "vitest" });
  await next();
});
app.route("/", waitlistRouter);

describe("GET /waitlist", () => {
  beforeEach(() => vi.clearAllMocks());

  function wireList(entries: Array<Record<string, unknown>>, members: Array<Record<string, unknown>>) {
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "waitlist_entries") {
        const query = {
          eq: () => query,
          order: () => query,
          range: () => Promise.resolve({ data: entries, count: entries.length, error: null }),
        };
        return { select: () => query };
      }
      if (table === "members") {
        return { select: () => ({ in: () => Promise.resolve({ data: members }) }) };
      }
      throw new Error(`unexpected table: ${table}`);
    });
  }

  it("FR-5: defaults to status=pending, enriches with member data", async () => {
    wireList(
      [{ member_id: MEMBER_A, status: "pending", applied_at: "2026-07-27T00:00:00Z", approved_at: null }],
      [{ id: MEMBER_A, email: "a@example.com", display_name: "A", plan: "free_trial", status: "active" }],
    );

    const res = await app.request("/waitlist");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    const entries = body.entries as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      memberId: MEMBER_A,
      email: "a@example.com",
      displayName: "A",
      plan: "free_trial",
      memberStatus: "active",
      waitlistStatus: "pending",
    });
  });

  it("FR-5: status=all omits the eq() filter", async () => {
    let sawEq = false;
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "waitlist_entries") {
        const query = {
          eq: () => {
            sawEq = true;
            return query;
          },
          order: () => query,
          range: () => Promise.resolve({ data: [], count: 0, error: null }),
        };
        return { select: () => query };
      }
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/waitlist?status=all");
    expect(res.status).toBe(200);
    expect(sawEq).toBe(false);
  });

  it("invalid status -> 400 invalid_status, no DB call", async () => {
    mockDbFrom.mockImplementation((table: string) => {
      throw new Error(`unexpected table: ${table}`);
    });
    const res = await app.request("/waitlist?status=bogus");
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("invalid_status");
  });

  it("paginates via page/limit", async () => {
    let seenRange: [number, number] | null = null;
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "waitlist_entries") {
        const query = {
          eq: () => query,
          order: () => query,
          range: (from: number, to: number) => {
            seenRange = [from, to];
            return Promise.resolve({ data: [], count: 0, error: null });
          },
        };
        return { select: () => query };
      }
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/waitlist?page=2&limit=10");
    expect(res.status).toBe(200);
    expect(seenRange).toEqual([10, 19]);
  });

  it("non-numeric page/limit fall back to defaults instead of producing NaN", async () => {
    let seenRange: [number, number] | null = null;
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "waitlist_entries") {
        const query = {
          eq: () => query,
          order: () => query,
          range: (from: number, to: number) => {
            seenRange = [from, to];
            return Promise.resolve({ data: [], count: 0, error: null });
          },
        };
        return { select: () => query };
      }
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/waitlist?page=abc&limit=-5");
    expect(res.status).toBe(200);
    expect(seenRange).toEqual([0, 19]);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.page).toBe(1);
    expect(body.limit).toBe(20);
  });

  it("missing members row -> member columns are null, never plausible defaults", async () => {
    wireList(
      [{ member_id: MEMBER_A, status: "pending", applied_at: "2026-07-27T00:00:00Z", approved_at: null }],
      [],
    );

    const res = await app.request("/waitlist");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    const entries = body.entries as Array<Record<string, unknown>>;
    expect(entries[0]).toMatchObject({
      memberId: MEMBER_A,
      email: null,
      displayName: null,
      plan: null,
      memberStatus: null,
    });
  });

  it("member join errors -> 500, never a 200 whose member columns read as missing rows", async () => {
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "waitlist_entries") {
        const query = {
          eq: () => query,
          order: () => query,
          range: () =>
            Promise.resolve({
              data: [
                {
                  member_id: MEMBER_A,
                  status: "pending",
                  applied_at: "2026-07-27T00:00:00Z",
                  approved_at: null,
                },
              ],
              count: 1,
              error: null,
            }),
        };
        return { select: () => query };
      }
      if (table === "members") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: null, error: { message: "connection reset" } }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/waitlist");
    // The distinction that matters: an outage must NOT be served as the same
    // all-null shape the "missing members row" case above produces.
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("internal_server_error");
    expect(body.entries).toBeUndefined();
  });
});

describe("POST /waitlist/approve", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  /**
   * The route batches: one conditional UPDATE ... IN (...) that returns the
   * rows it actually transitioned, then one SELECT ... IN (...) over whatever
   * is left. `byId[id].existing` is the row's stored status (undefined = no
   * row); ids with `existing === "pending"` are the ones the UPDATE moves.
   */
  function wireApprove(
    byId: Record<string, { existing?: string | null }>,
    errors: { update?: unknown; reRead?: unknown } = {},
  ) {
    mockDbFrom.mockImplementation((table: string) => {
      if (table !== "waitlist_entries") throw new Error(`unexpected table: ${table}`);
      return {
        update: () => ({
          in: (_col: string, ids: string[]) => ({
            eq: () => ({
              select: () =>
                Promise.resolve(
                  errors.update
                    ? { data: null, error: errors.update }
                    : {
                        data: ids
                          .filter((id) => byId[id]?.existing === "pending")
                          .map((id) => ({ member_id: id })),
                        error: null,
                      },
                ),
            }),
          }),
        }),
        select: () => ({
          in: (_col: string, ids: string[]) =>
            Promise.resolve(
              errors.reRead
                ? { data: null, error: errors.reRead }
                : {
                    data: ids
                      .filter((id) => byId[id]?.existing)
                      .map((id) => ({ member_id: id, status: byId[id]!.existing })),
                    error: null,
                  },
            ),
        }),
      };
    });
  }

  it("D18: transition -> ok:true, audit row carries status pending->approved", async () => {
    wireApprove({ [MEMBER_A]: { existing: "pending" } });

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([{ memberId: MEMBER_A, ok: true }]);

    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.waitlist.approve");
    expect(row.outcome).toBe("success");
    expect(row.changes.status).toEqual({ before: "pending", after: "approved" });
    expect(row.request_id).toBe("req-1");
  });

  it("D18: already approved -> ok:true (NOT not_found), audit row has empty changes", async () => {
    wireApprove({ [MEMBER_A]: { existing: "approved" } });

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([{ memberId: MEMBER_A, ok: true }]);

    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.outcome).toBe("success");
    expect(row.changes).toEqual({});
  });

  it("D18/FR-6/E4: nonexistent id -> ok:false error:not_found, audit outcome:failure", async () => {
    wireApprove({ [MEMBER_A]: { existing: null } });

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([{ memberId: MEMBER_A, ok: false, error: "not_found" }]);

    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.outcome).toBe("failure");
  });

  it("FR-6/D19: one audit row per id, all sharing the same requestId, batch does not fail wholesale on one bad outcome", async () => {
    wireApprove({
      [MEMBER_A]: { existing: "pending" },
      [MEMBER_B]: { existing: null },
      [MEMBER_C]: { existing: "approved" },
    });

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A, MEMBER_B, MEMBER_C] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([
      { memberId: MEMBER_A, ok: true },
      { memberId: MEMBER_B, ok: false, error: "not_found" },
      { memberId: MEMBER_C, ok: true },
    ]);
    expect(mockAuditInsert).toHaveBeenCalledTimes(3);
    for (const call of mockAuditInsert.mock.calls) {
      expect(call[0].request_id).toBe("req-1");
    }
  });

  it("E-D: malformed uuid -> 400 invalid_member_ids, not a 500, no DB call", async () => {
    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: ["not-a-uuid"] }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("invalid_member_ids");
    expect(mockDbFrom).not.toHaveBeenCalled();
  });

  it("more than 100 ids -> 400 invalid_member_ids", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `11111111-1111-1111-1111-${String(i).padStart(12, "0")}`);
    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: ids }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("invalid_member_ids");
  });

  it("non-array memberIds -> 400 invalid_member_ids", async () => {
    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: MEMBER_A }),
    });
    expect(res.status).toBe(400);
  });

  it("malformed JSON body -> 400 invalid_member_ids, not a 500", async () => {
    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("invalid_member_ids");
  });

  it("batches: query count is 2 regardless of batch size, and result order matches input", async () => {
    const ids = Array.from(
      { length: 60 },
      (_, i) => `11111111-1111-1111-1111-${String(i).padStart(12, "0")}`,
    );
    // Alternate pending / already-approved / missing so all three branches are
    // exercised inside a single batch.
    const byId: Record<string, { existing?: string | null }> = {};
    ids.forEach((id, i) => {
      byId[id] = { existing: i % 3 === 0 ? "pending" : i % 3 === 1 ? "approved" : null };
    });
    wireApprove(byId);

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: ids }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    const results = body.results as Array<Record<string, unknown>>;

    // One UPDATE ... IN (...) plus one re-read SELECT ... IN (...) — the whole
    // point of the batched rewrite. The per-id loop issued ~120 here.
    expect(mockDbFrom).toHaveBeenCalledTimes(2);

    expect(results).toHaveLength(60);
    expect(results.map((r) => r.memberId)).toEqual(ids);
    expect(results[0]).toEqual({ memberId: ids[0], ok: true });
    expect(results[1]).toEqual({ memberId: ids[1], ok: true });
    expect(results[2]).toEqual({ memberId: ids[2], ok: false, error: "not_found" });
    // Still exactly one audit row per id (D19), no duplicates.
    expect(mockAuditInsert).toHaveBeenCalledTimes(60);
  });

  it("UPDATE fails -> every id reports update_failed with a failure audit row, no re-read", async () => {
    wireApprove(
      { [MEMBER_A]: { existing: "pending" }, [MEMBER_B]: { existing: "pending" } },
      { update: { message: "connection reset" } },
    );

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A, MEMBER_B] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([
      { memberId: MEMBER_A, ok: false, error: "update_failed" },
      { memberId: MEMBER_B, ok: false, error: "update_failed" },
    ]);
    // Only the failed UPDATE — classification is pointless once it errored.
    expect(mockDbFrom).toHaveBeenCalledTimes(1);
    expect(mockAuditInsert).toHaveBeenCalledTimes(2);
    for (const call of mockAuditInsert.mock.calls) {
      expect(call[0].outcome).toBe("failure");
    }
  });

  it("re-read fails -> transitioned ids stay ok, only unclassifiable ids report update_failed", async () => {
    wireApprove(
      { [MEMBER_A]: { existing: "pending" }, [MEMBER_B]: { existing: "approved" } },
      { reRead: { message: "connection reset" } },
    );

    const res = await app.request("/waitlist/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A, MEMBER_B] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.results).toEqual([
      { memberId: MEMBER_A, ok: true },
      { memberId: MEMBER_B, ok: false, error: "update_failed" },
    ]);
  });
});

describe("POST /waitlist/approve — non-admin denied (adminAuthMiddleware wired)", () => {
  const authedApp = new Hono();
  authedApp.use("/waitlist/*", adminAuthMiddleware);
  authedApp.route("/", waitlistRouter);

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  it("non-admin -> 403 forbidden_not_admin, route handler never runs", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "u1", email: "user@test.com" } }, error: null });
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "users") {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }) };
      }
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await authedApp.request("/waitlist/approve", {
      method: "POST",
      headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
      body: JSON.stringify({ memberIds: [MEMBER_A] }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("forbidden_not_admin");
  });
});
