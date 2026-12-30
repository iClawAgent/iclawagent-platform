import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockRedisDel, mockBindingSingle, mockBindingUpdate, mockMemberUpdate } =
  vi.hoisted(() => ({
    mockAuditInsert: vi.fn(),
    mockRedisDel: vi.fn(),
    mockBindingSingle: vi.fn(),
    mockBindingUpdate: vi.fn(),
    mockMemberUpdate: vi.fn(),
  }));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      if (table === "member_telegram_bots") {
        return {
          select: () => ({ eq: () => ({ single: mockBindingSingle }) }),
          update: () => ({ eq: mockBindingUpdate }),
        };
      }
      if (table === "members") {
        return { update: () => ({ eq: mockMemberUpdate }) };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
  // Edge Case 9 regression: the revoke route must never touch Redis at all
  // (the byobBotToken/routeByob reply-proxy cache is deliberately left intact).
  getRedis: () => ({ del: mockRedisDel }),
}));

const { botBindingRouter } = await import("../routes/bot-bindings.js");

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
app.route("/", botBindingRouter);

describe("POST /bot-bindings/:id/revoke — audit coverage (backoffice.bot_binding.revoke)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockBindingUpdate.mockResolvedValue({ error: null });
    mockMemberUpdate.mockResolvedValue({ error: null });
  });

  it("emits backoffice.bot_binding.revoke with status + telegram_bot_type change, and never touches Redis", async () => {
    mockBindingSingle.mockResolvedValue({
      data: { member_id: "member-1", status: "active" },
      error: null,
    });

    const res = await app.request("/bot-bindings/binding-1/revoke", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.bot_binding.revoke");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("bot_binding");
    expect(row.target_id).toBe("binding-1");
    expect(row.target_member_id).toBe("member-1");
    expect(row.changes).toEqual({
      status: { before: "active", after: "disconnected" },
      telegram_bot_type: { before: "byob", after: "platform" },
    });

    // Edge Case 9: revoke deliberately does NOT clear the Redis
    // byobBotToken/routeByob cache that portal DELETE /telegram/byob does.
    expect(mockRedisDel).not.toHaveBeenCalled();
  });

  it("does not write an audit row when the binding is not found", async () => {
    mockBindingSingle.mockResolvedValue({ data: null, error: null });

    const res = await app.request("/bot-bindings/binding-missing/revoke", { method: "POST" });

    expect(res.status).toBe(404);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("does not write an audit row when the binding is already revoked", async () => {
    mockBindingSingle.mockResolvedValue({
      data: { member_id: "member-1", status: "disconnected" },
      error: null,
    });

    const res = await app.request("/bot-bindings/binding-1/revoke", { method: "POST" });

    expect(res.status).toBe(400);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });
});
