import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";

const { mockFrom, mockFetch } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetch: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: vi.fn(), get: vi.fn(), del: vi.fn(), eval: vi.fn() }),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => ({ exec: vi.fn() }),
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

function runningInstance() {
  return {
    id: "inst-1",
    status: "running",
    provider: "flyio",
    fly_machine_id: "mach-1",
    fly_app_name: "app-1",
    sidecar_admin_token: "admin-secret",
  };
}

describe("instances dep-install route", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  it("forwards { name, installId, timeoutMs } to sidecar without rewriting body to { slug }", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance()));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "80" },
      json: () => Promise.resolve({ ok: true, message: "installed", method: "gateway_rpc" }),
      text: () => Promise.resolve(""),
    });

    const payload = { name: "agent-browser", installId: "install-abc-123", timeoutMs: 60000 };
    const res = await app.request("/instances/inst-1/skills/dep-install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(200);

    // Verify the body forwarded to sidecar contains { name, installId, timeoutMs }
    const fetchCall = mockFetch.mock.calls[0];
    const forwardedBody = JSON.parse(fetchCall[1].body as string);

    expect(forwardedBody).toHaveProperty("name", "agent-browser");
    expect(forwardedBody).toHaveProperty("installId", "install-abc-123");
    expect(forwardedBody).toHaveProperty("timeoutMs", 60000);
    // Must NOT contain 'slug' key (regression guard)
    expect(forwardedBody).not.toHaveProperty("slug");
  });

  it("non-running instance returns 409 without calling sidecar", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/dep-install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "agent-browser", installId: "install-abc-123" }),
    });

    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
