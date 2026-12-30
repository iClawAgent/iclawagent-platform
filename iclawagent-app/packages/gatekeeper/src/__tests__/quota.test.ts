import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockEval, mockHset, mockSupabaseFrom } = vi.hoisted(() => ({
  mockEval: vi.fn(),
  mockHset: vi.fn(),
  mockSupabaseFrom: vi.fn(),
}));

vi.mock("../clients/redis.js", () => ({
  getRedis: () => ({ eval: mockEval, hset: mockHset }),
}));

vi.mock("../clients/supabase.js", () => ({
  getSupabase: () => ({ from: mockSupabaseFrom }),
}));

const { checkAndIncrementQuota } = await import("../services/quota.js");

describe("checkAndIncrementQuota", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows request when quota is available", async () => {
    mockEval.mockResolvedValue([1, 7, "free_trial", 0, "1700000000000"]);

    const result = await checkAndIncrementQuota("member-1", "free_trial");

    expect(result).toEqual({
      allowed: true,
      remaining: 7,
      plan: "free_trial",
      trialExpired: false,
      resetAt: "1700000000000",
    });
  });

  it("denies when daily quota exhausted", async () => {
    mockEval.mockResolvedValue([0, 0, "free_trial", 0, "1700000000000"]);

    const result = await checkAndIncrementQuota("member-1", "free_trial");

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
  });

  it("denies when trial expired", async () => {
    mockEval.mockResolvedValue([0, 0, "free_trial", 1, "1700000000000"]);

    const result = await checkAndIncrementQuota("member-1", "free_trial");

    expect(result.allowed).toBe(false);
    expect(result.trialExpired).toBe(true);
  });

  it("allows unlimited for plus plan", async () => {
    mockEval.mockResolvedValue([1, -1, "plus", 0, "1700000000000"]);

    const result = await checkAndIncrementQuota("member-1", "plus");

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(-1);
    expect(result.plan).toBe("plus");
  });

  it("falls back to allowed on Redis error", async () => {
    mockEval.mockRejectedValue(new Error("Redis unavailable"));

    const result = await checkAndIncrementQuota("member-1", "plus");

    expect(result).toEqual({ allowed: true, remaining: -1, plan: "plus" });
  });

  it("hydrates from Supabase when Redis hash missing", async () => {
    mockEval.mockResolvedValueOnce([-1, 0, "", 0, "0"]);
    mockEval.mockResolvedValueOnce([1, 7, "free_trial", 0, "1700000000000"]);

    const chain = () => ({
      select: () => ({
        eq: (..._args: unknown[]) => ({
          single: () =>
            Promise.resolve({
              data: {
                daily_limit: 8,
                daily_used: 0,
                sidecar_daily_limit: 8,
                sidecar_daily_used: 0,
                trial_expires_at: null,
                reset_at: new Date().toISOString(),
              },
            }),
          eq: (..._args2: unknown[]) => ({
            single: () =>
              Promise.resolve({
                data: { plan: "free_trial" },
              }),
          }),
        }),
      }),
    });

    mockSupabaseFrom.mockImplementation(chain);

    const result = await checkAndIncrementQuota("member-1", "free_trial");

    expect(result.allowed).toBe(true);
    expect(mockHset).toHaveBeenCalled();
  });

  it("allows when hydration fails and no retry", async () => {
    mockEval.mockResolvedValueOnce([-1, 0, "", 0, "0"]);

    mockSupabaseFrom.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null }),
        }),
      }),
    }));

    const result = await checkAndIncrementQuota("member-1", "free_trial");

    expect(result).toEqual({
      allowed: true,
      remaining: -1,
      plan: "free_trial",
    });
  });
});
