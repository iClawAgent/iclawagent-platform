import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import { getEnvOrThrow } from "@iclawagent/shared";

const { mockFrom, mockFetch, mockRedisSet, mockCreateGogSetupToken, mockExec } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockFetch: vi.fn(),
  mockRedisSet: vi.fn().mockResolvedValue("OK"),
  mockCreateGogSetupToken: vi.fn().mockResolvedValue("mock-gog-token-uuid"),
  mockExec: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: mockRedisSet, get: vi.fn(), del: vi.fn(), eval: vi.fn() }),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => ({ exec: mockExec }),
}));

vi.mock("../lib/gog-token-store.js", () => ({
  createGogSetupToken: mockCreateGogSetupToken,
}));

/** Helper: a singleInstanceQuery that returns `data` from .from().select().eq().single() */
function singleInstanceQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data, error: null }),
      }),
    }),
  };
}

function runningInstance(overrides?: Record<string, unknown>) {
  return {
    id: "inst-1",
    status: "running",
    provider: "flyio",
    fly_machine_id: "mach-1",
    fly_app_name: "app-1",
    sidecar_admin_token: "admin-secret",
    ...overrides,
  };
}

function zeaburInstance(overrides?: Record<string, unknown>) {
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
    ...overrides,
  };
}

describe("instances gog skill routes", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
  });

  // ─── non-running instance returns 409 ────────────────────────────────────

  it("POST /instances/:id/skills/gog/setup — non-running returns 409 without calling sidecar", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("GET /instances/:id/skills/gog/status — non-running returns 409 without calling sidecar", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/gog/status");
    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("DELETE /instances/:id/skills/gog/disconnect — non-running returns 409 without calling sidecar", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/gog/disconnect", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com" }),
    });

    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("POST /instances/:id/skills/gog/oauth/start — non-running returns 409", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/gog/oauth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com" }),
    });

    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("POST /instances/:id/skills/gog/oauth/complete — non-running returns 409", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery({ id: "inst-1", status: "stopped" }));

    const res = await app.request("/instances/inst-1/skills/gog/oauth/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", redirectUrl: "http://localhost/?state=x&code=y" }),
    });

    expect(res.status).toBe(409);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // ─── routes relay to correct sidecar admin paths ──────────────────────────

  it("POST /instances/:id/skills/gog/setup — relays to /admin/skills/gog/setup", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance()));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "100" },
      json: () => Promise.resolve({ ok: true, status: "pending_oauth", authMode: "oauth", events: [] }),
      text: () => Promise.resolve(""),
    });

    const res = await app.request("/instances/inst-1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(200);
    const fetchCall = mockFetch.mock.calls[0];
    expect(fetchCall[0]).toContain("/admin/skills/gog/setup");
  });

  it("GET /instances/:id/skills/gog/status — relays to /admin/skills/gog/status", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance()));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "50" },
      json: () => Promise.resolve({ installed: true, connected: false }),
      text: () => Promise.resolve(""),
    });

    const res = await app.request("/instances/inst-1/skills/gog/status");
    expect(res.status).toBe(200);
    const fetchCall = mockFetch.mock.calls[0];
    expect(fetchCall[0]).toContain("/admin/skills/gog/status");
  });

  it("POST /instances/:id/skills/gog/oauth/complete — relays to /admin/skills/gog/oauth/complete", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance()));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "50" },
      json: () => Promise.resolve({ ok: true, status: "connected", events: [] }),
      text: () => Promise.resolve(""),
    });

    const res = await app.request("/instances/inst-1/skills/gog/oauth/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", redirectUrl: "http://localhost/?state=x&code=y" }),
    });

    expect(res.status).toBe(200);
    const fetchCall = mockFetch.mock.calls[0];
    expect(fetchCall[0]).toContain("/admin/skills/gog/oauth/complete");
  });

  // ─── Fly.io uses callSidecarApi directly (no token exchange) ──────────────

  it("POST /instances/:id/skills/gog/setup — Fly.io uses fetch, not exec", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance({ provider: "flyio" })));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "100" },
      json: () => Promise.resolve({ ok: true, status: "pending_oauth", authMode: "oauth", events: [] }),
      text: () => Promise.resolve(""),
    });

    const res = await app.request("/instances/inst-1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(200);
    // Fly.io: direct fetch, no exec, no createGogSetupToken
    expect(mockFetch).toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
    expect(mockCreateGogSetupToken).not.toHaveBeenCalled();
  });

  // ─── Zeabur uses token exchange (exec, no secrets in argv) ───────────────

  it("POST /instances/:id/skills/gog/setup — Zeabur uses createGogSetupToken and exec", async () => {
    vi.stubEnv("TOKEN_CALLBACK_BASE_URL", "https://portal-api.example.com");

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":true,"status":"pending_oauth","authMode":"oauth","events":[]}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(200);
    // Zeabur: uses token exchange — createGogSetupToken called, no direct fetch
    expect(mockCreateGogSetupToken).toHaveBeenCalledWith(
      "inst-z1",
      "zeabur-admin-secret",
      expect.objectContaining({ accountEmail: "user@example.com" }),
    );
    expect(mockExec).toHaveBeenCalled();
    // The exec argv must not contain secret material — only curl with --data-binary @-
    const execArgs = mockExec.mock.calls[0];
    const command = execArgs[1] as string[];
    expect(command).toContain("curl");
    // The exec command must use stdin piping (--data-binary @-), not inline base64
    expect(command).toContain("--data-binary");
    expect(command).toContain("@-");

    vi.unstubAllEnvs();
  });

  it("DELETE /instances/:id/skills/gog/disconnect — Zeabur skips Redis token exchange for non-secret payload", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":true,"status":"disconnected","events":[]}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/skills/gog/disconnect", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com" }),
    });

    expect(res.status).toBe(200);
    expect(mockCreateGogSetupToken).not.toHaveBeenCalled();
    expect(mockExec).toHaveBeenCalledOnce();

    const execArgs = mockExec.mock.calls[0];
    const command = execArgs[1] as string[];
    const stdin = execArgs[3] as string;
    expect(command.join(" ")).toContain("/admin/skills/gog/disconnect");
    expect(command.join(" ")).not.toContain("zeabur-admin-secret");
    expect(command.join(" ")).not.toContain("user@example.com");
    expect(stdin).toContain("zeabur-admin-secret");
    expect(stdin).toContain("user@example.com");
  });

  it("POST /instances/:id/skills/gog/setup — Zeabur returns 500 when TOKEN_CALLBACK_BASE_URL missing", async () => {
    vi.stubEnv("TOKEN_CALLBACK_BASE_URL", "");

    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));

    const res = await app.request("/instances/inst-z1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(500);
    expect(mockExec).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
  });

  it("needs_image_upgrade response maps to terminal member-visible state and does not trigger automatic retry", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(runningInstance()));
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "100" },
      json: () => Promise.resolve({
        ok: false,
        status: "needs_image_upgrade",
        authMode: "oauth",
        message: "Setup will be available after your runtime is updated",
        events: [{ action: "gog_needs_image_upgrade", status: "failed" }],
      }),
      text: () => Promise.resolve(""),
    });

    const res = await app.request("/instances/inst-1/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", authMode: "oauth", services: ["gmail"] }),
    });

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe("needs_image_upgrade");
    expect(body.message).toBe("Setup will be available after your runtime is updated");
    expect(mockFetch).toHaveBeenCalledOnce();
  });
});

// ─── D5: orchestrator module-boot fail-fast (TOKEN_CALLBACK_BASE_URL) ────────
//
// orchestrator/src/index.ts calls getEnvOrThrow("TOKEN_CALLBACK_BASE_URL") at
// module top level alongside ORCHESTRATOR_INTERNAL_TOKEN. These tests verify
// the exact function used at boot — getEnvOrThrow — throws when the var is
// absent and succeeds when present. Tests import routes/instances.js (not
// index.ts) so the server never starts; the module-boot behavior is covered
// here by calling getEnvOrThrow directly, which is the identical production
// code path.

describe("D5 orchestrator module-boot fail-fast — TOKEN_CALLBACK_BASE_URL", () => {
  const ORIGINAL = process.env.TOKEN_CALLBACK_BASE_URL;

  afterEach(() => {
    if (ORIGINAL === undefined) {
      delete process.env.TOKEN_CALLBACK_BASE_URL;
    } else {
      process.env.TOKEN_CALLBACK_BASE_URL = ORIGINAL;
    }
  });

  it("getEnvOrThrow throws when TOKEN_CALLBACK_BASE_URL is absent", () => {
    delete process.env.TOKEN_CALLBACK_BASE_URL;
    expect(() => getEnvOrThrow("TOKEN_CALLBACK_BASE_URL")).toThrow(
      "Missing required environment variable: TOKEN_CALLBACK_BASE_URL",
    );
  });

  it("getEnvOrThrow returns the value when TOKEN_CALLBACK_BASE_URL is present", () => {
    process.env.TOKEN_CALLBACK_BASE_URL = "https://portal.example.com";
    expect(getEnvOrThrow("TOKEN_CALLBACK_BASE_URL")).toBe(
      "https://portal.example.com",
    );
  });
});
