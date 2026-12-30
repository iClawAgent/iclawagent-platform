import { describe, expect, it } from "vitest";
import { pairingPollDecision, regenerateCooldownMsRemaining } from "../mobile-pairing";

const FUTURE = new Date(Date.now() + 5 * 60 * 1000).toISOString();
const PAST = new Date(Date.now() - 1000).toISOString();

describe("pairingPollDecision", () => {
  it("continues waiting when status is waiting and not yet expired", () => {
    expect(
      pairingPollDecision({ status: "waiting", now: Date.now(), expiresAt: FUTURE }),
    ).toEqual({ next: "continue", display: "waiting" });
  });

  it("stops with connected when the server reports connected", () => {
    expect(
      pairingPollDecision({ status: "connected", now: Date.now(), expiresAt: FUTURE }),
    ).toEqual({ next: "stop", display: "connected" });
  });

  it("stops with expired when the server reports expired", () => {
    expect(
      pairingPollDecision({ status: "expired", now: Date.now(), expiresAt: FUTURE }),
    ).toEqual({ next: "stop", display: "expired" });
  });

  it("stops with expired via the client-side now >= expiresAt short-circuit, even if status is waiting", () => {
    expect(
      pairingPollDecision({ status: "waiting", now: Date.now(), expiresAt: PAST }),
    ).toEqual({ next: "stop", display: "expired" });
  });

  it("client-side expiry short-circuit takes priority over a connected status (defensive ordering)", () => {
    expect(
      pairingPollDecision({ status: "connected", now: Date.now(), expiresAt: PAST }),
    ).toEqual({ next: "stop", display: "expired" });
  });

  it("treats now === expiresAt as expired (inclusive boundary)", () => {
    const boundary = Date.now();
    expect(
      pairingPollDecision({
        status: "waiting",
        now: boundary,
        expiresAt: new Date(boundary).toISOString(),
      }),
    ).toEqual({ next: "stop", display: "expired" });
  });

  it("never conflates the 5-min pending-approval TTL — only the 10-min expiresAt drives the stop", () => {
    // 6 minutes elapsed: past a hypothetical 5-min pending-approval window,
    // but still within the 10-min bootstrapToken TTL — must keep polling.
    const sixMinutesAgo = new Date(Date.now() - 6 * 60 * 1000);
    const tenMinuteExpiry = new Date(sixMinutesAgo.getTime() + 10 * 60 * 1000).toISOString();
    expect(
      pairingPollDecision({ status: "waiting", now: Date.now(), expiresAt: tenMinuteExpiry }),
    ).toEqual({ next: "continue", display: "waiting" });
  });
});

describe("regenerateCooldownMsRemaining (AC-3.2 client-side mirror of the server debounce)", () => {
  const DEBOUNCE = 15_000;

  it("no cooldown before any code was generated", () => {
    expect(regenerateCooldownMsRemaining(null, 1_000_000, DEBOUNCE)).toBe(0);
  });

  it("full window immediately after generating", () => {
    expect(regenerateCooldownMsRemaining(1_000_000, 1_000_000, DEBOUNCE)).toBe(DEBOUNCE);
  });

  it("counts down as time passes", () => {
    expect(regenerateCooldownMsRemaining(1_000_000, 1_006_000, DEBOUNCE)).toBe(9_000);
  });

  it("clamps to 0 once the window has passed (never negative)", () => {
    expect(regenerateCooldownMsRemaining(1_000_000, 1_000_000 + DEBOUNCE, DEBOUNCE)).toBe(0);
    expect(regenerateCooldownMsRemaining(1_000_000, 2_000_000, DEBOUNCE)).toBe(0);
  });
});
