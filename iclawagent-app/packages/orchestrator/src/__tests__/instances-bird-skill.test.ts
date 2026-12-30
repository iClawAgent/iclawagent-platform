import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import type { BirdSkillSetupRequest } from "@iclawagent/shared";

const { mockFrom, mockFetch, mockProvisioner, mockRedisSet } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetch: vi.fn(),
  mockProvisioner: {
    exec: vi.fn(),
  },
  mockRedisSet: vi.fn().mockResolvedValue("OK"),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: mockRedisSet, get: vi.fn(), del: vi.fn(), eval: vi.fn() }),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => mockProvisioner,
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

describe("instances bird skill setup route", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  it("rejects non-running instance with 409", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        status: "stopped",
      }),
    );

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: "test-token",
        ct0: "test-ct0",
      } as BirdSkillSetupRequest),
    });

    expect(res.status).toBe(409);
  });

  it("rejects missing authToken with 400", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        ct0: "test-ct0",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects missing ct0 with 400", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: "test-token",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects non-cookies authMode with 400", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "sweetistics",
        sweetisticsApiKey: "test-key",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("forwards valid payload to sidecar for Fly via fetch", async () => {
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
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          installedSkill: true,
          installedDependency: false,
          enabled: true,
          verification: {
            command: "bird whoami --plain",
            ok: true,
            message: "user123",
          },
        }),
        { status: 200 },
      ),
    );

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: "test-token",
        ct0: "test-ct0",
      } as BirdSkillSetupRequest),
    });

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toContain("/admin/skills/bird/setup");
    const body = JSON.parse(init.body as string);
    expect(body.authToken).toBe("test-token");
    expect(body.ct0).toBe("test-ct0");
  });

  it("does not leak secrets in Zeabur curl command line args", async () => {
    // Token exchange architecture: credentials stay in Redis.
    // Exec carries only a one-time UUID token — never the raw credentials.
    process.env.TOKEN_CALLBACK_BASE_URL = "https://api.iclawagent.com";

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        member_id: "member-1",
        status: "running",
        provider: "zeabur",
        fly_machine_id: null,
        fly_app_name: "iclaw-openclaw",
        zeabur_service_id: "svc-1",
        zeabur_project_id: "proj-1",
        zeabur_environment_id: "env-1",
        sidecar_admin_token: "admin-token",
      }),
    );

    mockProvisioner.exec.mockResolvedValue({
      exitCode: 0,
      stdout:
        '{"ok":true,"installedSkill":true,"installedDependency":false,"enabled":true,"verification":{"command":"bird whoami --plain","ok":true,"message":"user123"}}\n200',
      stderr: "",
    });

    const tokenValue = "secret-auth-token-12345";
    const ct0Value = "secret-ct0-67890";

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: tokenValue,
        ct0: ct0Value,
      } as BirdSkillSetupRequest),
    });

    expect(res.status).toBe(200);
    expect(mockProvisioner.exec).toHaveBeenCalled();

    const execCall = mockProvisioner.exec.mock.calls[0];
    const cmdArray: string[] = execCall[1];
    const stdinArg: string | undefined = execCall[3];

    // P0: secrets must NOT appear anywhere in the command array (Zeabur logs argv).
    const cmdJoined = cmdArray.join(" ");
    expect(cmdJoined).not.toContain(tokenValue);
    expect(cmdJoined).not.toContain(ct0Value);
    // P1: sidecar admin token must not appear in the command.
    expect(cmdJoined).not.toContain("admin-token");

    // P0: secrets must NOT appear in stdin either — only a one-time UUID token travels there.
    expect(stdinArg).toBeDefined();
    expect(stdinArg).not.toContain(tokenValue);
    expect(stdinArg).not.toContain(ct0Value);

    // The stdin body carries only the non-secret token exchange payload.
    const stdinBody = JSON.parse(stdinArg!);
    expect(stdinBody).toHaveProperty("token");
    expect(stdinBody).toHaveProperty("instanceId", "inst-1");
    expect(stdinBody).toHaveProperty("tokenCallbackBaseUrl", "https://api.iclawagent.com");

    // Command must use curl with stdin transport and target /internal/ path (no adminAuth).
    expect(cmdArray).toContain("curl");
    expect(cmdArray).toContain("--data-binary");
    expect(cmdArray).toContain("@-");
    expect(cmdArray.join(" ")).toContain("/internal/skills/bird/setup-by-token");

    delete process.env.TOKEN_CALLBACK_BASE_URL;
  });

  it("fails closed when TOKEN_CALLBACK_BASE_URL is not configured", async () => {
    delete process.env.TOKEN_CALLBACK_BASE_URL;

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        member_id: "member-1",
        status: "running",
        provider: "zeabur",
        fly_machine_id: null,
        fly_app_name: "iclaw-openclaw",
        zeabur_service_id: "svc-1",
        zeabur_project_id: "proj-1",
        zeabur_environment_id: "env-1",
        sidecar_admin_token: "admin-token",
      }),
    );

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: "secret-token",
        ct0: "secret-ct0",
      }),
    });

    expect(res.status).toBe(500);
    const body = await res.json() as { error: string };
    expect(body.error).toContain("TOKEN_CALLBACK_BASE_URL");
    // Exec must NOT have been called — fail before reaching provisioner
    expect(mockProvisioner.exec).not.toHaveBeenCalled();
  });

  it("Redis set is called with short TTL when storing bird setup token for Zeabur", async () => {
    process.env.TOKEN_CALLBACK_BASE_URL = "https://api.iclawagent.com";

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        member_id: "member-1",
        status: "running",
        provider: "zeabur",
        fly_machine_id: null,
        fly_app_name: "iclaw-openclaw",
        zeabur_service_id: "svc-1",
        zeabur_project_id: "proj-1",
        zeabur_environment_id: "env-1",
        sidecar_admin_token: "admin-token",
      }),
    );

    mockProvisioner.exec.mockResolvedValue({
      exitCode: 0,
      stdout:
        '{"ok":true,"installedSkill":true,"installedDependency":false,"enabled":true,"verification":{"command":"bird whoami --plain","ok":true,"message":"user123"}}\n200',
      stderr: "",
    });

    await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: "secret-auth",
        ct0: "secret-ct0",
      }),
    });

    // Redis set must have been called with TTL 300s
    expect(mockRedisSet).toHaveBeenCalledOnce();
    const [key, , opts] = mockRedisSet.mock.calls[0];
    expect(key).toMatch(/^bird:setup:/);
    expect(opts).toMatchObject({ ex: 300 });

    // The stored value must contain instanceId and sidecarAdminToken but NOT be
    // passed in the exec command line
    const storedJson = JSON.parse(mockRedisSet.mock.calls[0][1] as string);
    expect(storedJson).toHaveProperty("instanceId", "inst-1");
    expect(storedJson).toHaveProperty("sidecarAdminToken", "admin-token");
    expect(storedJson).toHaveProperty("authToken", "secret-auth");
    expect(storedJson).toHaveProperty("ct0", "secret-ct0");

    delete process.env.TOKEN_CALLBACK_BASE_URL;
  });

  it("response from sidecar contains no secret values", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(
      singleInstanceQuery({
        id: "inst-1",
        status: "running",
        provider: "flyio",
        fly_machine_id: "machine-1",
        fly_app_name: "iclaw-openclaw",
        sidecar_admin_token: "admin-token",
      }),
    );
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          installedSkill: true,
          installedDependency: false,
          enabled: true,
          verification: {
            command: "bird whoami --plain",
            ok: true,
            message: "user123",
          },
        }),
        { status: 200 },
      ),
    );

    const tokenValue = "secret-token-abc123";
    const ct0Value = "secret-ct0-def456";

    const res = await app.request("/instances/inst-1/skills/bird/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "bird",
        authMode: "cookies",
        authToken: tokenValue,
        ct0: ct0Value,
      } as BirdSkillSetupRequest),
    });

    expect(res.status).toBe(200);
    const response = await res.json();
    const responseStr = JSON.stringify(response);
    // Response should only contain redacted secrets from sidecar
    expect(responseStr).not.toContain(tokenValue);
    expect(responseStr).not.toContain(ct0Value);
  });
});
