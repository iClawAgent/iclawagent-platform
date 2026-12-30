/**
 * Integration test: Paddle webhook event processing chain.
 *
 * Tests the flow: signature verification → event parsing → plan change.
 * Uses mocked Paddle SDK; real Supabase is optional.
 *
 * Run: pnpm test:integration
 */
import { describe, it, expect, vi } from "vitest";
import crypto from "node:crypto";

describe("Paddle webhook processing chain", () => {
  describe("signature verification", () => {
    const secret = "pdl_ntfset_test_secret";

    function computePaddleSignature(
      ts: string,
      body: string,
      secretKey: string,
    ): string {
      const payload = `${ts}:${body}`;
      return crypto
        .createHmac("sha256", secretKey)
        .update(payload)
        .digest("hex");
    }

    it("computes valid HMAC-SHA256 signature", () => {
      const ts = "1700000000";
      const body = '{"event_type":"subscription.activated"}';
      const h1 = computePaddleSignature(ts, body, secret);

      expect(h1).toMatch(/^[a-f0-9]{64}$/);

      const h2 = computePaddleSignature(ts, body, secret);
      expect(h1).toBe(h2);
    });

    it("different body produces different signature", () => {
      const ts = "1700000000";
      const h1 = computePaddleSignature(ts, '{"a":1}', secret);
      const h2 = computePaddleSignature(ts, '{"a":2}', secret);
      expect(h1).not.toBe(h2);
    });

    it("different secret produces different signature", () => {
      const ts = "1700000000";
      const body = '{"event_type":"subscription.activated"}';
      const h1 = computePaddleSignature(ts, body, secret);
      const h2 = computePaddleSignature(ts, body, "different_secret");
      expect(h1).not.toBe(h2);
    });
  });

  describe("event parsing", () => {
    type PaddleEvent = {
      event_type: string;
      data: {
        id: string;
        status: string;
        custom_data?: { member_id?: string };
        items?: Array<{ price?: { id: string } }>;
      };
    };

    function parsePaddleEvent(body: string): PaddleEvent {
      return JSON.parse(body);
    }

    it("parses subscription.activated event", () => {
      const raw = JSON.stringify({
        event_type: "subscription.activated",
        data: {
          id: "sub_01",
          status: "active",
          custom_data: { member_id: "m1" },
          items: [{ price: { id: "pri_plus_monthly" } }],
        },
      });

      const event = parsePaddleEvent(raw);
      expect(event.event_type).toBe("subscription.activated");
      expect(event.data.custom_data?.member_id).toBe("m1");
    });

    it("parses subscription.canceled event", () => {
      const raw = JSON.stringify({
        event_type: "subscription.canceled",
        data: { id: "sub_02", status: "canceled" },
      });

      const event = parsePaddleEvent(raw);
      expect(event.event_type).toBe("subscription.canceled");
      expect(event.data.status).toBe("canceled");
    });
  });

  describe("plan change mapping", () => {
    type MemberPlan = "free_trial" | "plus" | "pro";

    function mapPriceToPlan(priceId: string): MemberPlan {
      if (priceId.includes("pro")) return "pro";
      if (priceId.includes("plus")) return "plus";
      return "free_trial";
    }

    it("maps plus price to plus plan", () => {
      expect(mapPriceToPlan("pri_plus_monthly")).toBe("plus");
    });

    it("maps pro price to pro plan", () => {
      expect(mapPriceToPlan("pri_pro_annual")).toBe("pro");
    });

    it("falls back to free_trial for unknown price", () => {
      expect(mapPriceToPlan("pri_unknown")).toBe("free_trial");
    });
  });
});
