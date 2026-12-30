import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockCreateCheckout } = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockCreateCheckout: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../payment/paddle-adapter.js", () => ({
  createCheckout: mockCreateCheckout,
}));

vi.mock("../services/subscription-manager.js", () => ({
  handleCancellation: vi.fn(),
}));

const { checkoutRouter } = await import("../routes/checkout.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", checkoutRouter);

describe("POST /checkout — audit coverage (portal.checkout.start)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  it("emits portal.checkout.start on a successful checkout session (plan-naming deviation per plan)", async () => {
    mockCreateCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.paddle.com/session-1",
      transactionId: "txn-1",
    });

    const res = await app.request("/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: "plus" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    // The handoff plan bullet groups checkout.ts under `portal.subscription.webhook_update`,
    // but the actual implementation (matching the design doc's §6.1 taxonomy and ADR-0002)
    // uses the dedicated `portal.checkout.start` action for the member-initiated checkout
    // start, reserving `webhook_update` for the payment_provider-actor webhook path.
    expect(row.action).toBe("portal.checkout.start");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("subscription");
    expect(row.target_id).toBe("member-1");
    expect(row.changes.plan).toEqual({ before: null, after: "plus" });
    expect(row.metadata).toEqual({ provider: "paddle" });
  });

  it("does not write an audit row when checkout creation fails", async () => {
    mockCreateCheckout.mockRejectedValue(new Error("paddle_unavailable"));

    const res = await app.request("/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: "pro" }),
    });

    expect(res.status).toBe(500);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("does not write an audit row for an invalid plan (rejected before checkout attempt)", async () => {
    const res = await app.request("/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: "invalid" }),
    });

    expect(res.status).toBe(400);
    expect(mockAuditInsert).not.toHaveBeenCalled();
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });
});
