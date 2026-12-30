import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import type { InstanceRow } from "@iclawagent/shared";
import {
  derivePublicWssUrl,
  generateSetupCode,
  listDevices,
  revokeDevice,
  PairingRelayError,
} from "../services/pairing-relay.js";
import { SidecarHttpError } from "../lib/sidecar-http-error.js";

// ---------------------------------------------------------------------------
// Unit tests — pairing-relay.ts service (no DB/exec mocking needed; the
// sidecar relay is injected via the same DI pattern as services/backup.ts).
// ---------------------------------------------------------------------------

function makeInstance(overrides: Partial<InstanceRow> = {}): InstanceRow {
  return {
    id: "inst-1",
    member_id: "member-1",
    fly_machine_id: null,
    fly_volume_id: null,
    fly_app_name: "iclaw-openclaw",
    provider: "zeabur",
    region: "tencent-sv",
    status: "running",
    internal_endpoint: "",
    gateway_token: "secret-gateway-token",
    hooks_token: "secret-hooks-token",
    sidecar_admin_token: "secret-sidecar-admin-token",
    image_version: "1.0.0",
    created_at: "2026-01-01T00:00:00Z",
    last_health_at: null,
    zeabur_service_id: "svc-1",
    zeabur_project_id: "proj-1",
    zeabur_environment_id: "env-1",
    public_endpoint: "https://openclaw-x.zeabur.app",
    last_restored_at: null,
    last_backup_id: null,
    ...overrides,
  } as InstanceRow;
}

describe("derivePublicWssUrl (AC-1.2, DEC-3)", () => {
  it("converts https://openclaw-x.zeabur.app -> wss://openclaw-x.zeabur.app (port stripped)", () => {
    expect(
      derivePublicWssUrl(makeInstance({ public_endpoint: "https://openclaw-x.zeabur.app:443" })),
    ).toBe("wss://openclaw-x.zeabur.app");
  });

  it("throws public_endpoint_missing (409) when public_endpoint is NULL (legacy Fly row)", () => {
    try {
      derivePublicWssUrl(makeInstance({ provider: "flyio", public_endpoint: null }));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PairingRelayError);
      expect((err as PairingRelayError).code).toBe("public_endpoint_missing");
      expect((err as PairingRelayError).status).toBe(409);
    }
  });

  it("throws public_endpoint_missing for a non-Zeabur provider even with public_endpoint set", () => {
    try {
      derivePublicWssUrl(makeInstance({ provider: "flyio", public_endpoint: "https://example.com" }));
      expect.unreachable();
    } catch (err) {
      expect((err as PairingRelayError).code).toBe("public_endpoint_missing");
    }
  });
});

describe("pairing-relay service functions — running guard + envelope unwrap", () => {
  it("throws instance_not_running (409) before ever calling the relay when status !== running", async () => {
    const callSidecar = vi.fn();
    try {
      await generateSetupCode(makeInstance({ status: "stopped" }), callSidecar);
      expect.unreachable();
    } catch (err) {
      expect((err as PairingRelayError).code).toBe("instance_not_running");
      expect((err as PairingRelayError).status).toBe(409);
    }
    expect(callSidecar).not.toHaveBeenCalled();
  });

  it("generateSetupCode relays a SINGLE POST /admin/pairing/setup-code call (baseline folded into one relay)", async () => {
    const callSidecar = vi.fn().mockResolvedValue({
      ok: true,
      setupCode: "SETUP-CODE-VALUE",
      expiresAt: "2026-07-02T00:10:00Z",
      baselineNodeIds: ["node-1"],
    });

    const result = await generateSetupCode(makeInstance(), callSidecar);
    expect(result).toEqual({
      setupCode: "SETUP-CODE-VALUE",
      expiresAt: "2026-07-02T00:10:00Z",
      baselineNodeIds: ["node-1"],
    });
    expect(callSidecar).toHaveBeenCalledTimes(1);
    expect(callSidecar).toHaveBeenCalledWith(
      expect.objectContaining({ id: "inst-1" }),
      "POST",
      "/admin/pairing/setup-code",
      { publicWssUrl: "wss://openclaw-x.zeabur.app" },
      expect.any(Number),
    );
  });

  it("listDevices forwards no payload (GET has no body)", async () => {
    const callSidecar = vi.fn().mockResolvedValue({ ok: true, devices: [] });
    await listDevices(makeInstance(), callSidecar);
    expect(callSidecar).toHaveBeenCalledWith(
      expect.anything(),
      "GET",
      "/admin/pairing/devices",
      undefined,
      expect.any(Number),
    );
  });

  it("unwraps a { ok: false, code } sidecar envelope into a PairingRelayError carrying the propagated code (never a raw message)", async () => {
    const callSidecar = vi.fn().mockResolvedValue({ ok: false, code: "setup_code_unsupported" });
    try {
      await generateSetupCode(makeInstance(), callSidecar);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PairingRelayError);
      expect((err as PairingRelayError).code).toBe("setup_code_unsupported");
      expect((err as PairingRelayError).status).toBe(502);
    }
  });

  it("maps { ok: false, code: 'cli_device_protected' } to HTTP 403", async () => {
    const callSidecar = vi.fn().mockResolvedValue({ ok: false, code: "cli_device_protected" });
    try {
      await revokeDevice(makeInstance(), callSidecar, "cli-1");
      expect.unreachable();
    } catch (err) {
      expect((err as PairingRelayError).status).toBe(403);
    }
  });

  it("maps a THROWN relay/exec failure on a row marked running to instance_not_running (503) — Edge Case 5b", async () => {
    const callSidecar = vi
      .fn()
      .mockRejectedValue(new Error("sidecar /admin/pairing/devices via exec failed (exit 1)"));
    try {
      await listDevices(makeInstance(), callSidecar);
      expect.unreachable();
    } catch (err) {
      expect((err as PairingRelayError).code).toBe("instance_not_running");
      expect((err as PairingRelayError).status).toBe(503);
    }
  });

  it("maps a sidecar HTTP error (sidecar answered non-2xx — container is up) to pairing_failed (502), never a down-instance misdiagnosis", async () => {
    const callSidecar = vi
      .fn()
      .mockRejectedValue(
        new SidecarHttpError(401, "sidecar /admin/pairing/devices failed: 401 unauthorized"),
      );
    try {
      await listDevices(makeInstance(), callSidecar);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PairingRelayError);
      expect((err as PairingRelayError).code).toBe("pairing_failed");
      expect((err as PairingRelayError).status).toBe(502);
    }
  });

  it("listDevices and revokeDevice reject a legacy Fly row with public_endpoint_missing before any relay attempt (Edge Case 2)", async () => {
    const callSidecar = vi.fn();
    const flyRow = makeInstance({ provider: "flyio", public_endpoint: null });
    for (const attempt of [
      () => listDevices(flyRow, callSidecar),
      () => revokeDevice(flyRow, callSidecar, "node-1"),
    ]) {
      try {
        await attempt();
        expect.unreachable();
      } catch (err) {
        expect((err as PairingRelayError).code).toBe("public_endpoint_missing");
        expect((err as PairingRelayError).status).toBe(409);
      }
    }
    expect(callSidecar).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Route-level tests — /instances/:id/pairing/* on the real instanceRouter.
// Mirrors instances-skills-admin-token-relay.test.ts / instances-bird-skill.test.ts:
// Zeabur payload calls go through the one-time-token exec relay; Zeabur
// GET-only calls use direct exec+curl; Fly uses direct fetch.
// ---------------------------------------------------------------------------

const { mockFrom, mockExec, mockFetch, mockCreateSkillsAdminActionToken } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockExec: vi.fn(),
  mockFetch: vi.fn(),
  mockCreateSkillsAdminActionToken: vi.fn().mockResolvedValue("pairing-action-token-uuid"),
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

function notFoundQuery() {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: null, error: new Error("not found") }),
      }),
    }),
  };
}

function zeaburInstance(overrides: Record<string, unknown> = {}) {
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
    public_endpoint: "https://openclaw-x.zeabur.app",
    ...overrides,
  };
}

function flyInstance(overrides: Record<string, unknown> = {}) {
  return {
    id: "inst-f1",
    status: "running",
    provider: "flyio",
    fly_machine_id: "machine-1",
    fly_app_name: "iclaw-openclaw",
    sidecar_admin_token: "fly-admin-secret",
    public_endpoint: null,
    ...overrides,
  };
}

describe("orchestrator /instances/:id/pairing/* routes", () => {
  const oldTokenCallbackBaseUrl = process.env.TOKEN_CALLBACK_BASE_URL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateSkillsAdminActionToken.mockResolvedValue("pairing-action-token-uuid");
    process.env.TOKEN_CALLBACK_BASE_URL = "https://api.iclawagent.com";
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    if (oldTokenCallbackBaseUrl === undefined) {
      delete process.env.TOKEN_CALLBACK_BASE_URL;
    } else {
      process.env.TOKEN_CALLBACK_BASE_URL = oldTokenCallbackBaseUrl;
    }
    vi.stubGlobal("fetch", originalFetch);
  });

  it("POST .../pairing/setup-code on Zeabur relays via the one-time token exchange, with wss derived from public_endpoint", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout:
        '{"ok":true,"setupCode":"SETUP-CODE-VALUE","expiresAt":"2026-07-02T00:10:00.000Z","baselineNodeIds":["node-1"]}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/pairing/setup-code", { method: "POST" });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { setupCode: string; baselineNodeIds: string[] };
    expect(body.setupCode).toBe("SETUP-CODE-VALUE");
    expect(body.baselineNodeIds).toEqual(["node-1"]);

    expect(mockCreateSkillsAdminActionToken).toHaveBeenCalledWith({
      instanceId: "inst-z1",
      sidecarAdminToken: "zeabur-admin-secret",
      method: "POST",
      path: "/admin/pairing/setup-code",
      payload: { publicWssUrl: "wss://openclaw-x.zeabur.app" },
    });

    const [, command] = mockExec.mock.calls[0];
    const commandText = (command as string[]).join(" ");
    expect(commandText).not.toContain("zeabur-admin-secret");
  });

  it("GET .../pairing/devices on Zeabur uses direct exec+curl (no payload -> no token exchange)", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":true,"devices":[{"id":"node-1","label":"iPhone"}]}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/pairing/devices");

    expect(res.status).toBe(200);
    const body = (await res.json()) as { devices: { id: string }[] };
    expect(body.devices).toEqual([{ id: "node-1", label: "iPhone" }]);
    expect(mockCreateSkillsAdminActionToken).not.toHaveBeenCalled();
  });

  it("POST .../pairing/revoke on Zeabur relays via the one-time token exchange", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({ exitCode: 0, stdout: '{"ok":true}\n200', stderr: "" });

    const res = await app.request("/instances/inst-z1/pairing/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: "node-1" }),
    });

    expect(res.status).toBe(200);
    expect(mockCreateSkillsAdminActionToken).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/admin/pairing/revoke", payload: { deviceId: "node-1" } }),
    );
  });

  it("POST .../pairing/setup-code on a legacy Fly.io row is rejected with public_endpoint_missing before any relay attempt (Edge Case 2)", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(flyInstance({ public_endpoint: null })));

    const res = await app.request("/instances/inst-f1/pairing/setup-code", { method: "POST" });

    // Legacy Fly rows never carry public_endpoint -> guarded before any relay
    // attempt, regardless of provider (mobile pairing is Zeabur-only today).
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("public_endpoint_missing");
    expect(mockExec).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("GET .../pairing/devices on a legacy Fly.io row is rejected with public_endpoint_missing before any relay attempt (Edge Case 2)", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(flyInstance()));

    const res = await app.request("/instances/inst-f1/pairing/devices");

    // Pairing is Zeabur-only: the devices/revoke endpoints share the same
    // pairable-instance guard as setup-code, so a legacy Fly row never
    // reaches the (dead) Fly fetch branch.
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("public_endpoint_missing");
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it("returns 404 not_found for an unknown instance id, before any relay attempt", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(notFoundQuery());

    const res = await app.request("/instances/no-such/pairing/devices");
    expect(res.status).toBe(404);
    expect(mockExec).not.toHaveBeenCalled();
  });

  it("returns 409 instance_not_running when the row status is not running, before any relay attempt", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance({ status: "stopped" })));

    const res = await app.request("/instances/inst-z1/pairing/devices");
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("instance_not_running");
    expect(mockExec).not.toHaveBeenCalled();
  });

  it("propagates a { ok: false, code: 'setup_code_unsupported' } sidecar envelope as { error: { code } } (502), never a raw message", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"ok":false,"code":"setup_code_unsupported"}\n200',
      stderr: "",
    });

    const res = await app.request("/instances/inst-z1/pairing/setup-code", { method: "POST" });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string } };
    expect(body).toEqual({ error: { code: "setup_code_unsupported" } });
  });

  it("maps a thrown exec failure (container down) to 503 instance_not_running", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({ exitCode: 1, stdout: "", stderr: "connection refused" });

    const res = await app.request("/instances/inst-z1/pairing/devices");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("instance_not_running");
  });

  // ── Exec-log hygiene (REQUIRED — Edge Case 11, merge blocker) ────────────

  it("never logs the setup-code / bootstrapToken carried in the sidecar exec response", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout:
        '{"ok":true,"setupCode":"TOP-SECRET-BOOTSTRAP-TOKEN-VALUE","expiresAt":"2026-07-02T00:10:00.000Z","baselineNodeIds":[]}\n200',
      stderr: "",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await app.request("/instances/inst-z1/pairing/setup-code", { method: "POST" });
    expect(res.status).toBe(200);

    const allLoggedText = [...errorSpy.mock.calls, ...logSpy.mock.calls, ...warnSpy.mock.calls]
      .flat()
      .join(" ");
    expect(allLoggedText).not.toContain("TOP-SECRET-BOOTSTRAP-TOKEN-VALUE");

    errorSpy.mockRestore();
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("never logs the setup-code even on a downstream failure path (error branch)", async () => {
    const { instanceRouter } = await import("../routes/instances.js");
    const app = new Hono();
    app.route("/", instanceRouter);

    mockFrom.mockReturnValue(singleInstanceQuery(zeaburInstance()));
    // Simulate a non-2xx sidecar response whose body happens to still carry a
    // setup-code-shaped string (defensive: even in the reject path, nothing
    // should ever echo it into a log line).
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: '{"error":"unexpected TOP-SECRET-BOOTSTRAP-TOKEN-VALUE"}\n500',
      stderr: "",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await app.request("/instances/inst-z1/pairing/setup-code", { method: "POST" });
    // Sidecar answered with a 500 — the container is up, so this surfaces as
    // pairing_failed (502), not a down-instance misdiagnosis.
    expect(res.status).toBe(502);

    const allLoggedText = errorSpy.mock.calls.flat().join(" ");
    expect(allLoggedText).not.toContain("TOP-SECRET-BOOTSTRAP-TOKEN-VALUE");

    errorSpy.mockRestore();
  });
});
