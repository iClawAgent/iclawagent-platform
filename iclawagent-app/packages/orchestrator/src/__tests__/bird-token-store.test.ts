import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRedisEval } = vi.hoisted(() => ({
  mockRedisEval: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getRedis: () => ({ eval: mockRedisEval }),
}));

describe("bird token store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exchanges a token when Redis eval returns a decoded object", async () => {
    const { exchangeBirdSetupToken } = await import("../lib/bird-token-store.js");
    mockRedisEval.mockResolvedValue({
      authToken: "real-auth-token",
      ct0: "real-ct0",
      instanceId: "inst-1",
      sidecarAdminToken: "sidecar-secret",
      expiresAt: Date.now() + 300_000,
    });

    const result = await exchangeBirdSetupToken("token-1", "inst-1", "sidecar-secret");

    expect(result).toEqual({ authToken: "real-auth-token", ct0: "real-ct0" });
  });

  it("exchanges a token when Redis eval returns a JSON string", async () => {
    const { exchangeBirdSetupToken } = await import("../lib/bird-token-store.js");
    mockRedisEval.mockResolvedValue(JSON.stringify({
      authToken: "real-auth-token",
      ct0: "real-ct0",
      instanceId: "inst-1",
      sidecarAdminToken: "sidecar-secret",
      expiresAt: Date.now() + 300_000,
    }));

    const result = await exchangeBirdSetupToken("token-1", "inst-1", "sidecar-secret");

    expect(result).toEqual({ authToken: "real-auth-token", ct0: "real-ct0" });
  });
});
