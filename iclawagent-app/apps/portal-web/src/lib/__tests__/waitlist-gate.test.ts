import { describe, expect, it } from "vitest";
import {
  resolveWaitlistGate,
  memberGateMessage,
  isMemberGateErrorTerminal,
  waitlistApplyMessage,
  isWaitlistApplyErrorTerminal,
} from "../onboarding";

class FakeApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

describe("resolveWaitlistGate (D15 — no hasInstance axis)", () => {
  it("flag off -> open regardless of status", () => {
    expect(resolveWaitlistGate({ enabled: false, status: "none" })).toBe("open");
    expect(resolveWaitlistGate({ enabled: false, status: "pending" })).toBe("open");
    expect(resolveWaitlistGate({ enabled: false, status: "approved" })).toBe("open");
  });

  it("flag on, approved -> open", () => {
    expect(resolveWaitlistGate({ enabled: true, status: "approved" })).toBe("open");
  });

  it("flag on, pending -> gate-pending", () => {
    expect(resolveWaitlistGate({ enabled: true, status: "pending" })).toBe("gate-pending");
  });

  it("flag on, none -> gate-apply", () => {
    expect(resolveWaitlistGate({ enabled: true, status: "none" })).toBe("gate-apply");
  });
});

describe("memberGateMessage (§5 error mapping, D22)", () => {
  it("maps waitlist_not_approved", () => {
    const msg = memberGateMessage(new FakeApiError(403, "waitlist_not_approved"));
    expect(msg).toContain("access request");
    expect(isMemberGateErrorTerminal(new FakeApiError(403, "waitlist_not_approved"))).toBe(true);
  });

  it("maps member_disabled", () => {
    const msg = memberGateMessage(new FakeApiError(403, "member_disabled"));
    expect(msg).toContain("disabled");
    expect(isMemberGateErrorTerminal(new FakeApiError(403, "member_disabled"))).toBe(true);
  });

  it("maps waitlist_check_unavailable as retryable (D3 — never access-request copy)", () => {
    const err = new FakeApiError(503, "waitlist_check_unavailable");
    const msg = memberGateMessage(err);
    expect(msg).not.toContain("access request");
    expect(msg).toContain("temporary");
    expect(isMemberGateErrorTerminal(err)).toBe(false);
  });

  it("returns null for unmapped codes (caller keeps its own generic copy)", () => {
    expect(memberGateMessage(new FakeApiError(500, "provision_failed"))).toBeNull();
    expect(memberGateMessage(new FakeApiError(409, "PLACEMENT_POOL_EXHAUSTED"))).toBeNull();
  });

  it("returns null for a non-ApiError (e.g. a raw TypeError from a network failure)", () => {
    expect(memberGateMessage(new TypeError("Failed to fetch"))).toBeNull();
  });
});

describe("waitlistApplyMessage (D24 — always returns copy, never null)", () => {
  it("maps waitlist_disabled as terminal with Refresh copy", () => {
    const err = new FakeApiError(409, "waitlist_disabled");
    expect(waitlistApplyMessage(err)).toContain("Refresh");
    expect(isWaitlistApplyErrorTerminal(err)).toBe(true);
  });

  it("maps member_not_found as terminal", () => {
    const err = new FakeApiError(404, "member_not_found");
    expect(waitlistApplyMessage(err)).toContain("account");
    expect(isWaitlistApplyErrorTerminal(err)).toBe(true);
  });

  it("maps rate_limit_exceeded as retryable", () => {
    const err = new FakeApiError(429, "rate_limit_exceeded");
    expect(waitlistApplyMessage(err)).toContain("Too many requests");
    expect(isWaitlistApplyErrorTerminal(err)).toBe(false);
  });

  it("maps a raw TypeError (network failure) as retryable, distinct copy", () => {
    const err = new TypeError("Failed to fetch");
    expect(waitlistApplyMessage(err)).toContain("connection");
    expect(isWaitlistApplyErrorTerminal(err)).toBe(false);
  });

  it("maps an unmapped 500 to generic retryable copy", () => {
    const err = new FakeApiError(500, "internal_server_error");
    expect(waitlistApplyMessage(err)).toBe("Something went wrong. Please try again.");
    expect(isWaitlistApplyErrorTerminal(err)).toBe(false);
  });

  it("never returns null/empty, unlike memberGateMessage", () => {
    expect(waitlistApplyMessage(null)).toBeTruthy();
    expect(waitlistApplyMessage(undefined)).toBeTruthy();
    expect(waitlistApplyMessage("random string")).toBeTruthy();
  });

  it("all five mapped triggers produce distinct non-empty copy", () => {
    const messages = new Set([
      waitlistApplyMessage(new FakeApiError(409, "waitlist_disabled")),
      waitlistApplyMessage(new FakeApiError(404, "member_not_found")),
      waitlistApplyMessage(new FakeApiError(429, "rate_limit_exceeded")),
      waitlistApplyMessage(new TypeError("network")),
      waitlistApplyMessage(new FakeApiError(500, "internal_server_error")),
    ]);
    expect(messages.size).toBe(5);
    for (const m of messages) expect(m.length).toBeGreaterThan(0);
  });
});
