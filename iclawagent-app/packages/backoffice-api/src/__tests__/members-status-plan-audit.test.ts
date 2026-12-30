import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockMemberSelect, mockMemberUpdate, mockQuotaUpdate, mockHset } =
  vi.hoisted(() => ({
    mockAuditInsert: vi.fn(),
    mockMemberSelect: vi.fn(),
    mockMemberUpdate: vi.fn(),
    mockQuotaUpdate: vi.fn(),
    mockHset: vi.fn(),
  }));

const beforeMemberRow = {
  id: "member-1",
  status: "active",
  plan: "free_trial",
};

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      if (table === "members") {
        return {
          select: () => ({ eq: () => ({ single: mockMemberSelect }) }),
          update: (patch: Record<string, unknown>) => ({
            eq: () => ({ select: () => ({ single: () => mockMemberUpdate(patch) }) }),
          }),
        };
      }
      if (table === "quotas") {
        return { update: () => ({ eq: () => mockQuotaUpdate() }) };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
  getRedis: () => ({ hset: mockHset }),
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

describe("PATCH /members/:id — status/plan audit events (D10-style separation, P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockMemberSelect.mockResolvedValue({ data: beforeMemberRow });
    mockQuotaUpdate.mockResolvedValue({ error: null });
    mockHset.mockResolvedValue(1);
  });

  it("emits only backoffice.member.update_status when only status changes", async () => {
    mockMemberUpdate.mockResolvedValue({
      data: { ...beforeMemberRow, status: "disabled" },
      error: null,
    });

    const res = await app.request("/members/member-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.member.update_status");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("member");
    expect(row.target_id).toBe("member-1");
    expect(row.changed_fields).toEqual(["status"]);
    expect(row.changes.status).toEqual({ before: "active", after: "disabled" });
  });

  it("emits only backoffice.member.override_plan when only plan changes, with quota metadata", async () => {
    mockMemberUpdate.mockResolvedValue({
      data: { ...beforeMemberRow, plan: "pro" },
      error: null,
    });

    const res = await app.request("/members/member-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: "pro" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.member.override_plan");
    expect(row.outcome).toBe("success");
    expect(row.changed_fields).toEqual(["plan"]);
    expect(row.changes.plan).toEqual({ before: "free_trial", after: "pro" });
    expect(row.metadata).toEqual({ dailyLimit: -1, sidecarDailyLimit: -1 });
  });

  it("emits two separate correlated rows when both status and plan change together (D10)", async () => {
    mockMemberUpdate.mockResolvedValue({
      data: { ...beforeMemberRow, status: "disabled", plan: "pro" },
      error: null,
    });

    const res = await app.request("/members/member-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled", plan: "pro" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(2);
    const actions = mockAuditInsert.mock.calls.map((call) => call[0].action);
    expect(actions).toEqual([
      "backoffice.member.update_status",
      "backoffice.member.override_plan",
    ]);
    const requestIds = mockAuditInsert.mock.calls.map((call) => call[0].request_id);
    expect(requestIds).toEqual(["req-1", "req-1"]);
  });

  it("writes no audit row when the member is not found", async () => {
    mockMemberUpdate.mockResolvedValue({ data: null, error: null });

    const res = await app.request("/members/nonexistent", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });

    expect(res.status).toBe(404);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("writes no audit row and returns 400 when no fields are provided", async () => {
    const res = await app.request("/members/member-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });
});
