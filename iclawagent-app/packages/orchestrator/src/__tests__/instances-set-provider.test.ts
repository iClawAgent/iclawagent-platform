import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import { buildSidecarUrl } from "@iclawagent/shared";

const { mockFrom, mockFetch } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetch: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: vi.fn(), get: vi.fn(), del: vi.fn() }),
}));

function singleInstanceQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data, error: null }),
      }),
    }),
  };
}

describe("instances set-provider route", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  it("derives upstreamUrl server-side before forwarding to sidecar", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        member_id: "member-1",
        status: "running",
        provider: "flyio",
        fly_machine_id: "machine-1",
        fly_app_name: "iclaw-openclaw",
        sidecar_admin_token: "admin-token",
      }),
    );
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await app.request("/instances/inst-1/set-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "anthropic",
        upstreamUrl: "https://attacker.example",
      }),
    });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${buildSidecarUrl("machine-1")}/admin/set-provider`);
    expect(JSON.parse(init.body)).toEqual({
      provider: "anthropic",
      upstreamUrl: "https://api.anthropic.com",
      apiStyle: "anthropic",
    });
  });

  it("rejects unsupported providers before sidecar sync", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    const res = await app.request("/instances/inst-1/set-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "unknown-provider",
      }),
    });

    expect(res.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
