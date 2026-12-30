import { describe, expect, it } from "vitest";
import { computeCodexUiPhase, normaliseCodexOAuthStatus } from "../onboarding";

const base = {
  codexOAuthStatus: "disconnected" as const,
  deviceCodeData: null,
  syncingCodex: false,
  waitingForCodexSync: false,
  codexSyncTimedOut: false,
};

describe("computeCodexUiPhase", () => {
  it("returns connected when codexOAuthStatus is connected regardless of other flags", () => {
    expect(
      computeCodexUiPhase({
        ...base,
        codexOAuthStatus: "connected",
        deviceCodeData: { userCode: "X", verificationUrl: "https://example.com", expiresIn: 900, interval: 5 },
        syncingCodex: true,
        waitingForCodexSync: true,
        codexSyncTimedOut: true,
      }),
    ).toBe("connected");
  });

  it("returns device-code when deviceCodeData is set and not connected", () => {
    expect(
      computeCodexUiPhase({ ...base, deviceCodeData: { userCode: "X", verificationUrl: "https://example.com", expiresIn: 900, interval: 5 } }),
    ).toBe("device-code");
  });

  it("returns syncing-post-auth when only syncingCodex is true", () => {
    expect(computeCodexUiPhase({ ...base, syncingCodex: true })).toBe(
      "syncing-post-auth",
    );
  });

  it("syncingCodex wins over waitingForCodexSync when both are true", () => {
    expect(
      computeCodexUiPhase({
        ...base,
        syncingCodex: true,
        waitingForCodexSync: true,
      }),
    ).toBe("syncing-post-auth");
  });

  it("returns syncing-long-wait when only waitingForCodexSync is true", () => {
    expect(
      computeCodexUiPhase({ ...base, waitingForCodexSync: true }),
    ).toBe("syncing-long-wait");
  });

  it("returns timed-out when only codexSyncTimedOut is true", () => {
    expect(computeCodexUiPhase({ ...base, codexSyncTimedOut: true })).toBe(
      "timed-out",
    );
  });

  it("returns idle for all-false default", () => {
    expect(computeCodexUiPhase(base)).toBe("idle");
  });

  it("connected overrides truthy deviceCodeData", () => {
    expect(
      computeCodexUiPhase({
        ...base,
        codexOAuthStatus: "connected",
        deviceCodeData: { userCode: "ABC", verificationUrl: "https://example.com", expiresIn: 900, interval: 5 },
      }),
    ).toBe("connected");
  });
});

describe("normaliseCodexOAuthStatus", () => {
  it("returns connected for connected", () => {
    expect(normaliseCodexOAuthStatus("connected")).toBe("connected");
  });

  it("returns disconnected for pending", () => {
    expect(normaliseCodexOAuthStatus("pending")).toBe("disconnected");
  });

  it("returns disconnected for disconnected", () => {
    expect(normaliseCodexOAuthStatus("disconnected")).toBe("disconnected");
  });

  it("returns disconnected for null", () => {
    expect(normaliseCodexOAuthStatus(null)).toBe("disconnected");
  });

  it("returns disconnected for undefined", () => {
    expect(normaliseCodexOAuthStatus(undefined)).toBe("disconnected");
  });
});
