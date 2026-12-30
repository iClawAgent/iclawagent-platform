import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";
import { RATE_LIMITS } from "@iclawagent/shared";

const { mockGetUser, mockFrom, mockAuditInsert, mockRedisIncr, mockRedisExpire } = vi.hoisted(
  () => ({
    mockGetUser: vi.fn(),
    mockFrom: vi.fn(),
    mockAuditInsert: vi.fn(),
    mockRedisIncr: vi.fn(),
    mockRedisExpire: vi.fn(),
  }),
);

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    auth: { getUser: mockGetUser },
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      return mockFrom(table);
    },
  }),
  getRedis: () => ({ incr: mockRedisIncr, expire: mockRedisExpire }),
}));

const { adminAuthMiddleware } = await import("../middleware/admin-auth.js");

const app = new Hono();
app.use("/admin/*", adminAuthMiddleware);
app.get("/admin/dashboard", (c) => c.json(c.var.admin));

describe("adminAuthMiddleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  it("rejects missing Authorization header", async () => {
    const res = await app.request("/admin/dashboard");
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("missing_authorization");
  });

  it("rejects empty Bearer token (Headers API trims trailing space)", async () => {
    const res = await app.request("/admin/dashboard", {
      headers: { Authorization: "Bearer " },
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("missing_authorization");
  });

  it("rejects invalid JWT", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: new Error("bad jwt"),
    });

    const res = await app.request("/admin/dashboard", {
      headers: { Authorization: "Bearer bad" },
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("invalid_token");
  });

  it("rejects authenticated user who is not admin", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "u1", email: "user@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    });

    const res = await app.request("/admin/dashboard", {
      headers: { Authorization: "Bearer valid" },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("forbidden_not_admin");
  });

  it("rejects user with non-admin role", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "u1", email: "user@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: { id: "u1", email: "user@test.com", role: "viewer" },
              error: null,
            }),
        }),
      }),
    });

    const res = await app.request("/admin/dashboard", {
      headers: { Authorization: "Bearer valid" },
    });
    expect(res.status).toBe(403);
  });

  it("passes admin user to context", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "admin-1", email: "admin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: {
                id: "admin-1",
                email: "admin@test.com",
                role: "admin",
                created_at: "2024-01-01",
              },
              error: null,
            }),
        }),
      }),
    });

    const res = await app.request("/admin/dashboard", {
      headers: { Authorization: "Bearer valid" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      id: "admin-1",
      email: "admin@test.com",
      role: "admin",
    });
  });
});

// D8 (resolves former Q3): supabase_user-denied auditing, gated by the
// hardcoded high-risk method+path allowlist, without changing the 403 body.
describe("adminAuthMiddleware — supabase_user denial auditing (D8)", () => {
  const requestContextApp = new Hono();
  requestContextApp.use("*", async (c, next) => {
    c.set("requestContext", {
      requestId: "req-1",
      sessionId: null,
      ipAddress: null,
      userAgent: "vitest",
    });
    await next();
  });
  requestContextApp.use("/members/*", adminAuthMiddleware);
  requestContextApp.patch("/members/:id", (c) => c.json({ ok: true }));
  requestContextApp.use("/admin/*", adminAuthMiddleware);
  requestContextApp.get("/admin/dashboard", (c) => c.json(c.var.admin));

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockRedisIncr.mockResolvedValue(1);
    mockRedisExpire.mockResolvedValue(1);
  });

  it("writes a denied audit row on an allowlisted high-risk route (no users row)", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "supabase-user-1", email: "notadmin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
    });

    const res = await requestContextApp.request("/members/member-1", {
      method: "PATCH",
      headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("forbidden_not_admin");
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("supabase_user");
    expect(row.actor_supabase_user_id).toBe("supabase-user-1");
    expect(row.actor_user_id).toBeNull();
    expect(row.actor_user_id_snapshot).toBeNull();
    expect(row.outcome).toBe("denied");
    expect(row.action).toBe("backoffice.auth.denied");
  });

  it("writes a denied audit row for a users-row-with-non-admin-role denial (Branch B)", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "u1", email: "user@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: { id: "u1", email: "user@test.com", role: "viewer" }, error: null }),
        }),
      }),
    });

    const res = await requestContextApp.request("/members/member-1", {
      method: "PATCH",
      headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(403);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("supabase_user");
    expect(row.actor_user_id).toBeNull();
  });

  it("does NOT write an audit row on a non-allowlisted route (/admin/dashboard)", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "supabase-user-1", email: "notadmin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
    });

    const res = await requestContextApp.request("/admin/dashboard", {
      headers: { Authorization: "Bearer valid" },
    });

    expect(res.status).toBe(403);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("response body stays byte-identical even when the audit write itself fails", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "supabase-user-1", email: "notadmin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
    });
    mockAuditInsert.mockRejectedValue(new Error("db down"));

    const res = await requestContextApp.request("/members/member-1", {
      method: "PATCH",
      headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("forbidden_not_admin");
  });

  it("stops writing denial-audit rows once the per-user rate limit is exceeded (P1 fix)", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "supabase-user-1", email: "notadmin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
    });

    const { max } = RATE_LIMITS.backofficeAuthDenialAudit;
    let count = 0;
    mockRedisIncr.mockImplementation(() => Promise.resolve(++count));

    // Fire max+2 denied requests against the same allowlisted route.
    for (let i = 0; i < max + 2; i++) {
      const res = await requestContextApp.request("/members/member-1", {
        method: "PATCH",
        headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
        body: JSON.stringify({ status: "disabled" }),
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as Record<string, unknown>).error).toBe("forbidden_not_admin");
    }

    // Every request still gets a 403, but the audit write is capped at `max`
    // — rateLimiter (keyed on admin.id, only wired via next() after success)
    // cannot see this path, so the cap must live inside the denial-audit
    // write site itself.
    expect(mockAuditInsert).toHaveBeenCalledTimes(max);
  });

  it("fails open (still writes) if the Redis rate-limit check errors", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "supabase-user-1", email: "notadmin@test.com" } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }),
    });
    mockRedisIncr.mockRejectedValue(new Error("redis unreachable"));

    const res = await requestContextApp.request("/members/member-1", {
      method: "PATCH",
      headers: { Authorization: "Bearer valid", "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(403);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
  });
});
