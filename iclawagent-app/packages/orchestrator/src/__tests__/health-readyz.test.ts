import { describe, it, expect, beforeEach, vi } from "vitest";

const mockDb = {
  from: vi.fn(),
};
const mockRedis = {
  ping: vi.fn(),
};

vi.mock("../env.js", () => ({
  getSupabase: vi.fn(() => mockDb),
  getRedis: vi.fn(() => mockRedis),
}));

import { healthRouter } from "../routes/health.js";

const dbSelectResult = (result: { error: unknown }) => ({
  select: () => ({
    limit: () => Promise.resolve(result),
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mockDb.from.mockReturnValue(dbSelectResult({ error: null }));
  mockRedis.ping.mockResolvedValue("PONG");
});

describe("GET /readyz", () => {
  it("returns ready when Supabase and Redis are reachable", async () => {
    const res = await healthRouter.request("/readyz");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ready" });
    expect(mockDb.from).toHaveBeenCalledWith("instances");
    expect(mockRedis.ping).toHaveBeenCalled();
  });

  it("returns 503 when Supabase query fails", async () => {
    mockDb.from.mockReturnValue(
      dbSelectResult({ error: { message: "connection refused" } }),
    );

    const res = await healthRouter.request("/readyz");

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "not_ready" });
  });

  it("returns 503 when Redis ping fails", async () => {
    mockRedis.ping.mockRejectedValue(new Error("redis down"));

    const res = await healthRouter.request("/readyz");

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "not_ready" });
  });
});

describe("GET /healthz", () => {
  it("returns ok without touching dependencies", async () => {
    const res = await healthRouter.request("/healthz");

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    expect(mockDb.from).not.toHaveBeenCalled();
  });
});
