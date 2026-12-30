import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";

const { mockFrom, mockExec, mockCreateSkillsAdminActionToken } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockExec: vi.fn(),
  mockCreateSkillsAdminActionToken: vi.fn().mockResolvedValue("skills-action-token-uuid"),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: vi.fn(), get: vi.fn(), del: vi.fn(), eval: vi.fn() }),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => ({ exec: mockExec }),
}));

vi.mock("../lib/skills-admin-action-token-store.js", () => ({
  createSidecarAdminActionToken: mockCreateSkillsAdminActionToken,
  createSkillsAdminActionToken: mockCreateSkillsAdminActionToken,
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

function zeaburInstance() {
  return {
    id: "inst-z1",
    status: "running",
    provider: "zeabur",
    fly_machine_id: null,
    fly_app_name: null,
    sidecar_admin_token: "zeabur-admin-secret",
    zeabur_service_id: "svc-1",
    zeabur_project_id: "proj-1",
    zeabur_environment_id: "env-1",
  };
}

describe("generic Skills sidecar admin relay on Zeabur", () => {
  const oldTokenCallbackBaseUrl = process.env.TOKEN_CALLBACK_BASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TOKEN_CALLBACK_BASE_URL = "https://api.iclawagent.com";
  });

  afterEach(() => {
    if (oldTokenCallbackBaseUrl === undefined) {
      delete process.env.TOKEN_CALLBACK_BASE_URL;
    } else {
      process.env.TOKEN_CALLBACK_BASE_URL = oldTokenCallbackBaseUrl;
    }
  });

  it("relays uninstall with DELETE through one-time token exchange, not admin-token argv", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":true,"message":"removed"}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/skills/uninstall", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "calendar" }),
    });

    expect(res.status).toBe(200);
    expect(mockCreateSkillsAdminActionToken).toHaveBeenCalledWith({
      instanceId: "inst-z1",
      sidecarAdminToken: "zeabur-admin-secret",
      method: "DELETE",
      path: "/admin/skills/uninstall",
      payload: { slug: "calendar" },
    });
    expect(mockExec).toHaveBeenCalledOnce();

    const [, command, , stdin] = mockExec.mock.calls[0];
    const commandText = (command as string[]).join(" ");
    expect(commandText).toContain("/internal/admin-action-by-token");
    expect(commandText).not.toContain("zeabur-admin-secret");
    expect(commandText).not.toContain("calendar");

    const tokenBody = JSON.parse(stdin as string);
    expect(tokenBody).toEqual({
      token: "skills-action-token-uuid",
      instanceId: "inst-z1",
      tokenCallbackBaseUrl: "https://api.iclawagent.com",
    });
  });

  it("relays payload sidecar admin calls through one-time token exchange", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":true}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/set-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "anthropic" }),
    });

    expect(res.status).toBe(200);
    expect(mockCreateSkillsAdminActionToken).toHaveBeenCalledWith({
      instanceId: "inst-z1",
      sidecarAdminToken: "zeabur-admin-secret",
      method: "POST",
      path: "/admin/set-provider",
      payload: {
        provider: "anthropic",
        upstreamUrl: "https://api.anthropic.com",
        apiStyle: "anthropic",
      },
    });

    const [, command, , stdin] = mockExec.mock.calls[0];
    const commandText = (command as string[]).join(" ");
    expect(commandText).toContain("/internal/admin-action-by-token");
    expect(commandText).not.toContain("zeabur-admin-secret");
    expect(commandText).not.toContain("anthropic");
    expect(stdin).toContain("skills-action-token-uuid");
  });

  it("fails closed without TOKEN_CALLBACK_BASE_URL", async () => {
    delete process.env.TOKEN_CALLBACK_BASE_URL;

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));

    const res = await app.request("/instances/inst-z1/skills/uninstall", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "calendar" }),
    });

    expect(res.status).toBe(500);
    expect(mockExec).not.toHaveBeenCalled();
  });
});
