import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";

vi.stubEnv("PADDLE_WEBHOOK_SECRET", "test-paddle-secret-key");
vi.stubEnv("PADDLE_PRICE_PLUS", "pri_plus_123");
vi.stubEnv("PADDLE_PRICE_PRO", "pri_pro_456");

const { verifyWebhookSignature, parseWebhookEvent, priceIdToPlan } =
  await import("../payment/paddle-adapter.js");

function makeSignature(
  body: string,
  secret: string,
  tsEpoch: number,
): string {
  const payload = `${tsEpoch}:${body}`;
  const h1 = createHmac("sha256", secret).update(payload).digest("hex");
  return `ts=${tsEpoch};h1=${h1}`;
}

describe("verifyWebhookSignature", () => {
  const secret = "test-paddle-secret-key";
  const body = '{"event_type":"subscription.activated","data":{}}';

  it("accepts a valid signature with recent timestamp", () => {
    const now = Math.floor(Date.now() / 1000);
    const sig = makeSignature(body, secret, now);
    expect(verifyWebhookSignature(body, sig, now)).toBe(true);
  });

  it("rejects signature with timestamp older than 5 minutes", () => {
    const now = Math.floor(Date.now() / 1000);
    const oldTs = now - 301;
    const sig = makeSignature(body, secret, oldTs);
    expect(verifyWebhookSignature(body, sig, now)).toBe(false);
  });

  it("rejects signature with timestamp 5 minutes in the future", () => {
    const now = Math.floor(Date.now() / 1000);
    const futureTs = now + 301;
    const sig = makeSignature(body, secret, futureTs);
    expect(verifyWebhookSignature(body, sig, now)).toBe(false);
  });

  it("accepts signature within tolerance window (edge: 300s ago)", () => {
    const now = Math.floor(Date.now() / 1000);
    const edgeTs = now - 300;
    const sig = makeSignature(body, secret, edgeTs);
    expect(verifyWebhookSignature(body, sig, now)).toBe(true);
  });

  it("rejects missing ts or h1 in signature", () => {
    expect(verifyWebhookSignature(body, "h1=abc")).toBe(false);
    expect(verifyWebhookSignature(body, "ts=123")).toBe(false);
    expect(verifyWebhookSignature(body, "")).toBe(false);
  });

  it("rejects non-numeric timestamp", () => {
    expect(verifyWebhookSignature(body, "ts=abc;h1=def")).toBe(false);
  });

  it("rejects tampered body", () => {
    const now = Math.floor(Date.now() / 1000);
    const sig = makeSignature(body, secret, now);
    expect(verifyWebhookSignature(body + "x", sig, now)).toBe(false);
  });

  it("rejects wrong secret", () => {
    const now = Math.floor(Date.now() / 1000);
    const sig = makeSignature(body, "wrong-secret", now);
    expect(verifyWebhookSignature(body, sig, now)).toBe(false);
  });
});

describe("parseWebhookEvent", () => {
  it("extracts member ID from custom_data", () => {
    const result = parseWebhookEvent({
      event_type: "subscription.activated",
      data: {
        id: "sub_123",
        customer_id: "cust_456",
        custom_data: { member_id: "mem_789" },
        items: [{ price: { id: "pri_plus_123" } }],
      },
    });
    expect(result.memberId).toBe("mem_789");
    expect(result.customerId).toBe("cust_456");
    expect(result.priceId).toBe("pri_plus_123");
  });

  it("returns null for missing fields", () => {
    const result = parseWebhookEvent({
      event_type: "subscription.canceled",
      data: { id: "sub_123" },
    });
    expect(result.memberId).toBeNull();
    expect(result.customerId).toBeNull();
    expect(result.priceId).toBeNull();
  });
});

describe("priceIdToPlan", () => {
  it("maps plus price ID", () => {
    expect(priceIdToPlan("pri_plus_123")).toBe("plus");
  });

  it("maps pro price ID", () => {
    expect(priceIdToPlan("pri_pro_456")).toBe("pro");
  });

  it("returns null for unknown price ID", () => {
    expect(priceIdToPlan("pri_unknown")).toBeNull();
  });
});
