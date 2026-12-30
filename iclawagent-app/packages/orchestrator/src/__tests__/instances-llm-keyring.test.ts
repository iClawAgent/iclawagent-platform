import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";

const { mockFrom, mockSeedLlmKeyringOnSidecar } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockSeedLlmKeyringOnSidecar: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: vi.fn(), get: vi.fn(), del: vi.fn() }),
}));

vi.mock("../services/sidecar-key.js", () => ({
  resolveLlmProviderBaseUrl: (provider: string) => `https://api.${provider}.com`,
  rotateApiKey: vi.fn(),
  seedLlmKeyringOnSidecar: mockSeedLlmKeyringOnSidecar,
  toSidecarKeyTarget: (inst: Record<string, unknown>) => ({
    instanceId: inst.id,
    provider: inst.provider ?? "flyio",
    flyMachineId: inst.fly_machine_id,
    zeaburServiceId: inst.zeabur_service_id ?? null,
    flyAppName: inst.fly_app_name,
    sidecarAdminToken: inst.sidecar_admin_token,
  }),
}));

function singleInstanceQuery(data: unknown, error?: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: data ?? null, error: error ?? null }),
      }),
    }),
  };
}

describe("instances POST /instances/:id/llm-keyring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSeedLlmKeyringOnSidecar.mockResolvedValue(undefined);
  });

  async function makeApp() {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);
    return app;
  }

  it("returns 400 when entries is not an array", async () => {
    const app = await makeApp();
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: "not-an-array" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/entries/);
  });

  it("returns 404 when instance is not found", async () => {
    mockFrom.mockReturnValue(singleInstanceQuery(null, { message: "not found" }));
    const app = await makeApp();
    const res = await app.request("/instances/inst-missing/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [] }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("not_found");
  });

  it("returns 409 when instance is not running", async () => {
    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        member_id: "member-1",
        status: "stopped",
        provider: "flyio",
        fly_machine_id: "machine-1",
        fly_app_name: "iclaw-openclaw",
        sidecar_admin_token: "admin-token",
      }),
    );
    const app = await makeApp();
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [] }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("instance_not_running");
  });

  it("seeds keyring and returns ok:true for running instance", async () => {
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
    const app = await makeApp();
    const entries = [
      { provider: "openai", apiKey: "sk-test", baseUrl: "https://api.openai.com", apiStyle: "openai" },
    ];
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries, activeProvider: "openai" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(mockSeedLlmKeyringOnSidecar).toHaveBeenCalledOnce();
  });

  it("narrows unknown apiStyle to undefined before forwarding", async () => {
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
    const app = await makeApp();
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: [{ provider: "openai", apiKey: "sk-test", apiStyle: "unknown-style" }],
      }),
    });
    expect(res.status).toBe(200);
    const [, payload] = mockSeedLlmKeyringOnSidecar.mock.calls[0];
    // unknown apiStyle must be narrowed to undefined — never forwarded raw
    expect(payload.entries[0].apiStyle).toBeUndefined();
  });

  it("preserves valid anthropic apiStyle through narrowing", async () => {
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
    const app = await makeApp();
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: [{ provider: "anthropic", apiKey: "sk-ant-test", apiStyle: "anthropic" }],
      }),
    });
    expect(res.status).toBe(200);
    const [, payload] = mockSeedLlmKeyringOnSidecar.mock.calls[0];
    expect(payload.entries[0].apiStyle).toBe("anthropic");
  });

  it("returns 500 when seedLlmKeyringOnSidecar throws", async () => {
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
    mockSeedLlmKeyringOnSidecar.mockRejectedValue(new Error("sidecar unreachable"));
    const app = await makeApp();
    const res = await app.request("/instances/inst-1/llm-keyring", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [] }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("sidecar unreachable");
  });
});
