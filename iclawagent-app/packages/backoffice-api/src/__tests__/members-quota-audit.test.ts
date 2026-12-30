import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockHset, mockListAllInstances, mockQuotaSelect } = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockHset: vi.fn(),
  mockListAllInstances: vi.fn(),
  mockQuotaSelect: vi.fn(),
}));

const beforeQuotaRow = {
  member_id: "member-1",
  daily_limit: 8,
  daily_used: 0,
  sidecar_daily_limit: 8,
  sidecar_daily_used: 0,
  trial_expires_at: null,
  reset_at: "2026-01-01T00:00:00.000Z",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      if (table === "quotas") {
        return {
          select: () => ({ eq: () => ({ single: mockQuotaSelect }) }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === "members") {
        return {
          select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { plan: "plus" } }) }) }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
  getRedis: () => ({ hset: mockHset }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  listAllInstances: mockListAllInstances,
}));

const { memberRouter } = await import("../routes/members.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("admin", { id: "admin-1", email: "admin@example.com", role: "admin" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", memberRouter);

describe("PATCH /members/:id/quota — partial outcome on sync failure (Edge Case 4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockListAllInstances.mockResolvedValue([]);
    mockQuotaSelect.mockResolvedValue({ data: beforeQuotaRow });
  });

  it("emits outcome=success with sanitized sync metadata when Redis + Orchestrator both succeed", async () => {
    mockHset.mockResolvedValue(1);

    const res = await app.request("/members/member-1/quota", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimit: 100 }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.quota.override");
    expect(row.outcome).toBe("success");
    expect(row.metadata).toEqual({ redisSync: true, instanceSync: true });
    expect(row.changes.daily_limit).toEqual({ before: 8, after: 100 });
  });

  it("emits outcome=partial when the Redis sync fails", async () => {
    mockHset.mockRejectedValue(new Error("redis down"));

    const res = await app.request("/members/member-1/quota", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimit: 100 }),
    });

    expect(res.status).toBe(200);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.outcome).toBe("partial");
    expect(row.metadata).toEqual({ redisSync: false, instanceSync: true });
  });

  it("never leaks the Orchestrator bearer token or internal URL in audit metadata", async () => {
    mockHset.mockResolvedValue(1);

    await app.request("/members/member-1/quota", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyLimit: 100 }),
    });

    const serialized = JSON.stringify(mockAuditInsert.mock.calls);
    expect(serialized).not.toContain("ORCHESTRATOR_INTERNAL_TOKEN");
    expect(serialized).not.toContain("Bearer");
  });
});
