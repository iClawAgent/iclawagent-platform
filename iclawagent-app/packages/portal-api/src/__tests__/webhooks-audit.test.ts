import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockVerifySignature,
  mockParseWebhookEvent,
  mockPriceIdToPlan,
  mockHandlePlanChange,
  mockHandleCancellation,
  mockRedisSet,
  mockMembersSelect,
  mockAuditInsert,
} = vi.hoisted(() => ({
  mockVerifySignature: vi.fn(),
  mockParseWebhookEvent: vi.fn(),
  mockPriceIdToPlan: vi.fn(),
  mockHandlePlanChange: vi.fn(),
  mockHandleCancellation: vi.fn(),
  mockRedisSet: vi.fn(),
  mockMembersSelect: vi.fn(),
  mockAuditInsert: vi.fn(),
}));

vi.mock("../payment/paddle-adapter.js", () => ({
  verifyWebhookSignature: mockVerifySignature,
  parseWebhookEvent: mockParseWebhookEvent,
  priceIdToPlan: mockPriceIdToPlan,
}));

vi.mock("../services/subscription-manager.js", () => ({
  handlePlanChange: mockHandlePlanChange,
  handleCancellation: mockHandleCancellation,
}));

vi.mock("../env.js", () => ({
  getRedis: () => ({ set: mockRedisSet }),
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      if (table === "members") {
        return { select: () => ({ eq: () => ({ single: mockMembersSelect }) }) };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { webhookRouter } = await import("../routes/webhooks.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", webhookRouter);

function baseEvent() {
  return {
    eventType: "subscription.updated" as const,
    memberId: "member-1",
    customerId: "cus_1",
    subscriptionId: "sub_1",
    priceId: "pri_plus_123",
  };
}

describe("POST /webhooks/paddle — audit coverage (D7)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifySignature.mockReturnValue(true);
    mockRedisSet.mockResolvedValue("OK"); // idempotency accepted
    mockMembersSelect.mockResolvedValue({ data: { plan: "free_trial" } });
    mockAuditInsert.mockResolvedValue({ error: null });
    mockPriceIdToPlan.mockReturnValue("plus");
  });

  it("writes a success row with actor_type=payment_provider after idempotency acceptance", async () => {
    mockParseWebhookEvent.mockReturnValue(baseEvent());
    mockHandlePlanChange.mockResolvedValue(undefined);

    const res = await app.request("/webhooks/paddle", {
      method: "POST",
      headers: { "paddle-signature": "sig" },
      body: "{}",
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("payment_provider");
    expect(row.actor_member_id).toBeNull();
    expect(row.source).toBe("payment-webhook");
    expect(row.outcome).toBe("success");
    expect(row.member_id_snapshot).toBe("member-1");
    expect(row.changes.plan).toEqual({ before: "free_trial", after: "plus" });
  });

  it("writes outcome=failure (not a success row) when the business block throws", async () => {
    mockParseWebhookEvent.mockReturnValue(baseEvent());
    mockHandlePlanChange.mockRejectedValue(new Error("db down"));

    const res = await app.request("/webhooks/paddle", {
      method: "POST",
      headers: { "paddle-signature": "sig" },
      body: "{}",
    });

    // Existing ok:true ack / control flow is preserved (D7).
    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.outcome).toBe("failure");
  });

  it("does not write a second audit row for a duplicate delivery (idempotency skip)", async () => {
    mockParseWebhookEvent.mockReturnValue(baseEvent());
    mockRedisSet.mockResolvedValue(null); // NX rejected: already processed

    const res = await app.request("/webhooks/paddle", {
      method: "POST",
      headers: { "paddle-signature": "sig" },
      body: "{}",
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).not.toHaveBeenCalled();
    expect(mockHandlePlanChange).not.toHaveBeenCalled();
  });
});
