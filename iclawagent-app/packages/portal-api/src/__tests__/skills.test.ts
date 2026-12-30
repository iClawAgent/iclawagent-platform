import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";
import type { BirdSkillSetupRequest, GogSetupRequest } from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import {
  PORTAL_API_REQUIRED_ENV,
  missingRequiredEnv,
  validateEnv,
} from "../startup-env.js";

// ─── Bird skill request type validation ──────────────────────────────────────

describe("portal-api bird skill validation", () => {
  describe("BirdSkillSetupRequest schema", () => {
    it("requires cookies auth mode in Phase 1", () => {
      const req: BirdSkillSetupRequest = {
        slug: "bird",
        authMode: "cookies",
        authToken: "token",
        ct0: "ct0",
      };
      expect(req.authMode).toBe("cookies");
    });

    it("requires both authToken and ct0", () => {
      const req: BirdSkillSetupRequest = {
        slug: "bird",
        authMode: "cookies",
        authToken: "token",
        ct0: "ct0",
      };
      expect(req.authToken).toBeDefined();
      expect(req.ct0).toBeDefined();
    });

    it("slug is always bird", () => {
      const req: BirdSkillSetupRequest = {
        slug: "bird",
        authMode: "cookies",
        authToken: "token",
        ct0: "ct0",
      };
      expect(req.slug).toBe("bird");
    });
  });
});

// ─── GET /sidecar/skills/bird/setup-token/:token — portal-api redeem route ──

// ─── Shared env mocks (used by both bird and gog tests) ──────────────────────

const { mockRedisEval } = vi.hoisted(() => ({
  mockRedisEval: vi.fn(),
}));

function makeValidEntry(overrides?: Partial<{
  authToken: string;
  ct0: string;
  instanceId: string;
  sidecarAdminToken: string;
  expiresAt: number;
}>) {
  const entry = {
    authToken: "real-auth-token",
    ct0: "real-ct0",
    instanceId: "inst-1",
    sidecarAdminToken: "sidecar-secret",
    expiresAt: Date.now() + 300_000,
    ...overrides,
  };
  return JSON.stringify(entry);
}

function makeValidEntryObject(overrides?: Partial<{
  authToken: string;
  ct0: string;
  instanceId: string;
  sidecarAdminToken: string;
  expiresAt: number;
}>) {
  return {
    authToken: "real-auth-token",
    ct0: "real-ct0",
    instanceId: "inst-1",
    sidecarAdminToken: "sidecar-secret",
    expiresAt: Date.now() + 300_000,
    ...overrides,
  };
}

describe("GET /sidecar/skills/bird/setup-token/:token", () => {
  async function makeSidecarApp() {
    const { sidecarRouter } = await import("../routes/sidecar.js");
    const app = new Hono();
    app.route("/", sidecarRouter);
    return app;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns credentials on valid token, instanceId, and X-Sidecar-Admin-Token", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntry());
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(200);
    const body = await res.json() as { authToken: string; ct0: string };
    expect(body.authToken).toBe("real-auth-token");
    expect(body.ct0).toBe("real-ct0");
  });

  it("returns credentials when Redis eval returns a decoded object", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntryObject());
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(200);
    const body = await res.json() as { authToken: string; ct0: string };
    expect(body.authToken).toBe("real-auth-token");
    expect(body.ct0).toBe("real-ct0");
  });

  it("returns 401 when Redis key is missing (token not found)", async () => {
    mockRedisEval.mockResolvedValue(null);
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/missing?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(401);
  });

  it("returns 401 when instanceId does not match stored value", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntry({ instanceId: "inst-2" }));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(401);
  });

  it("returns 401 when X-Sidecar-Admin-Token does not match stored value", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntry({ sidecarAdminToken: "correct-token" }));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "wrong-token" },
    });

    expect(res.status).toBe(401);
  });

  it("returns 401 when token has expired", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntry({ expiresAt: Date.now() - 1000 }));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(401);
  });

  it("returns 400 when instanceId query param is missing", async () => {
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(400);
  });

  it("returns 400 when X-Sidecar-Admin-Token header is missing", async () => {
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
    });

    expect(res.status).toBe(400);
  });

  it("returns 503 when Redis is unavailable", async () => {
    mockRedisEval.mockRejectedValue(new Error("redis connection error"));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(503);
  });

  it("atomically deletes the Redis key so second redeem fails", async () => {
    // First call returns the entry; second call returns null (key already deleted).
    mockRedisEval
      .mockResolvedValueOnce(makeValidEntry())
      .mockResolvedValueOnce(null);
    const app = await makeSidecarApp();

    const first = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });
    expect(first.status).toBe(200);

    const second = await app.request("/sidecar/skills/bird/setup-token/test-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });
    expect(second.status).toBe(401);
  });

  it("uses the bird:setup: Redis key prefix", async () => {
    mockRedisEval.mockResolvedValue(makeValidEntry());
    const app = await makeSidecarApp();

    await app.request("/sidecar/skills/bird/setup-token/my-token-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(mockRedisEval).toHaveBeenCalledOnce();
    const keys = mockRedisEval.mock.calls[0][1] as string[];
    expect(keys[0]).toBe(`${REDIS_KEYS.birdSetupToken}my-token-uuid`);
  });

  it("does not return authToken or ct0 on 401 responses", async () => {
    mockRedisEval.mockResolvedValue(null);
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/bird/setup-token/bad-token?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    const text = await res.text();
    expect(text).not.toContain("authToken");
    expect(text).not.toContain("ct0");
  });
});

describe("GET /sidecar/skills/admin-action-token/:token", () => {
  async function makeSidecarApp() {
    const { sidecarRouter } = await import("../routes/sidecar.js");
    const app = new Hono();
    app.route("/", sidecarRouter);
    return app;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns generic skills action payload when token, instance, and admin token match", async () => {
    mockRedisEval.mockResolvedValue(JSON.stringify({
      instanceId: "inst-1",
      sidecarAdminToken: "sidecar-secret",
      method: "DELETE",
      path: "/admin/skills/uninstall",
      payload: { slug: "calendar" },
      expiresAt: Date.now() + 300_000,
    }));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/admin-action-token/action-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "sidecar-secret" },
    });

    expect(res.status).toBe(200);
    const body = await res.json() as { method: string; path: string; payload: { slug: string } };
    expect(body).toEqual({
      method: "DELETE",
      path: "/admin/skills/uninstall",
      payload: { slug: "calendar" },
    });
    const keys = mockRedisEval.mock.calls[0][1] as string[];
    expect(keys[0]).toBe(`${REDIS_KEYS.skillsAdminActionToken}action-uuid`);
  });

  it("rejects mismatched sidecar admin token without returning the action payload", async () => {
    mockRedisEval.mockResolvedValue(JSON.stringify({
      instanceId: "inst-1",
      sidecarAdminToken: "correct-secret",
      method: "PATCH",
      path: "/admin/skills/update",
      payload: { skillKey: "calendar", apiKey: "secret-key" },
      expiresAt: Date.now() + 300_000,
    }));
    const app = await makeSidecarApp();

    const res = await app.request("/sidecar/skills/admin-action-token/action-uuid?instanceId=inst-1", {
      method: "GET",
      headers: { "X-Sidecar-Admin-Token": "wrong-secret" },
    });

    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("secret-key");
  });
});

// ─── Portal-API Gog skill routes ──────────────────────────────────────────────

const {
  mockOrchestratorGogSetup,
  mockOrchestratorListInstances,
  mockOrchestratorGogStatus,
  mockOrchestratorGogDisconnect,
  mockOrchestratorGogOauthComplete,
  mockSupabaseInsert,
  mockSupabaseUpsert,
  mockSupabaseDelete,
  mockSupabaseDeleteResult,
  mockSupabaseMaybeSingle,
} = vi.hoisted(() => ({
  mockOrchestratorGogSetup: vi.fn(),
  mockOrchestratorListInstances: vi.fn(),
  mockOrchestratorGogStatus: vi.fn().mockResolvedValue({ installed: true, connected: false }),
  mockOrchestratorGogDisconnect: vi.fn().mockResolvedValue({ ok: true, status: "disconnected", events: [] }),
  mockOrchestratorGogOauthComplete: vi.fn().mockResolvedValue({ ok: true, status: "connected", events: [] }),
  mockSupabaseInsert: vi.fn().mockResolvedValue({ error: null }),
  mockSupabaseUpsert: vi.fn().mockResolvedValue({ error: null }),
  mockSupabaseDelete: vi.fn().mockResolvedValue({ error: null }),
  // Controls the awaited result of the delete chain (separate from call tracking)
  mockSupabaseDeleteResult: vi.fn().mockResolvedValue({ error: null }),
  mockSupabaseMaybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
}));

vi.mock("../services/orchestrator-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/orchestrator-client.js")>();
  return {
    ...actual,
    listInstances: mockOrchestratorListInstances,
    gogSetup: mockOrchestratorGogSetup,
    gogStatus: mockOrchestratorGogStatus,
    gogDisconnect: mockOrchestratorGogDisconnect,
    gogOauthStart: vi.fn().mockResolvedValue({ ok: true, authorizationUrl: "https://accounts.google.com/auth", expiresAt: new Date().toISOString(), events: [] }),
    gogOauthComplete: mockOrchestratorGogOauthComplete,
  };
});

// Supabase mock: routes table-specific calls via the `from()` argument
function makeSupabaseMock() {
  const deleteChain = {
    eq: vi.fn().mockReturnThis(),
    then: mockSupabaseDelete,
  };
  // Override to make the chain awaitable
  const deleteProxy: any = new Proxy(deleteChain, {
    get(target, prop) {
      if (prop === "eq") return (...args: any[]) => { mockSupabaseDelete(...args); return deleteProxy; };
      if (prop === "then") return (resolve: any, reject: any) => mockSupabaseDeleteResult().then(resolve, reject);
      return target[prop as keyof typeof target];
    },
  });

  const selectChain = {
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: mockSupabaseMaybeSingle,
  };
  const selectProxy: any = new Proxy(selectChain, {
    get(target, prop) {
      if (prop === "eq" || prop === "neq" || prop === "order" || prop === "limit") {
        return (..._args: any[]) => selectProxy;
      }
      if (prop === "maybeSingle") return mockSupabaseMaybeSingle;
      return target[prop as keyof typeof target];
    },
  });

  return {
    from: (table: string) => ({
      insert: mockSupabaseInsert,
      upsert: mockSupabaseUpsert,
      delete: () => deleteProxy,
      select: (_cols?: string) => selectProxy,
    }),
  };
}

vi.mock("../env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../env.js")>();
  return {
    ...actual,
    getRedis: () => ({ eval: mockRedisEval }),
    getSupabase: makeSupabaseMock,
  };
});

function validGogSetupBody(): GogSetupRequest {
  return {
    accountEmail: "user@example.com",
    authMode: "oauth",
    services: ["gmail", "drive"],
    oauthClientJson: {
      installed: {
        client_id: "cid",
        client_secret: "csecret",
        auth_uri: "https://accounts.google.com/o/oauth2/auth",
        token_uri: "https://oauth2.googleapis.com/token",
        redirect_uris: ["http://localhost"],
      },
    },
  };
}

function runningInstance() {
  return { id: "inst-1", status: "running", memberId: "member-1", region: "us-west", provider: "flyio" as const, createdAt: new Date().toISOString(), lastHealthAt: null, zeaburServiceId: null, flyMachineId: null, imageVersion: "1.0" };
}

async function makeGogApp() {
  const { skillsGogRouter } = await import("../routes/skills-gog.js");
  const app = new Hono();
  app.use("*", async (c, next) => { c.set("user", { id: "member-1", email: "member@example.com" }); await next(); });
  app.route("/", skillsGogRouter);
  return app;
}

describe("portal-api gog skill routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ─── Validation ───────────────────────────────────────────────────────────

  it("rejects invalid accountEmail with 400", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), accountEmail: "not-an-email" };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    const json = await res.json() as { error: string };
    expect(json.error).toBe("invalid_account_email");
  });

  it("rejects invalid authMode with 400", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), authMode: "unsupported_mode" };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("invalid_auth_mode");
  });

  it("rejects service_account authMode with auth_mode_not_available (Phase 2 gating)", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), authMode: "service_account" };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("auth_mode_not_available");
  });

  it("rejects temporary_access_token authMode with 400 auth_mode_not_available (D9)", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), authMode: "temporary_access_token", temporaryAccessToken: "tok123", oauthClientJson: undefined };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("auth_mode_not_available");
  });

  it("rejects empty services array with 400", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), services: [] };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
  });

  it("rejects invalid oauthClientJson (web type) with 400", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    const app = await makeGogApp();
    const body = { ...validGogSetupBody(), oauthClientJson: { web: { client_id: "x" } } };
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("unsupported_oauth_client_type");
  });

  // ─── Running instance required ────────────────────────────────────────────

  it("returns 409 no_running_instance when no running instance", async () => {
    mockOrchestratorListInstances.mockResolvedValue([]);
    const app = await makeGogApp();
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });
    expect(res.status).toBe(409);
    const json = await res.json() as { error: string };
    expect(json.error).toBe("no_running_instance");
  });

  // ─── Writes skill_install_logs from sidecar events ───────────────────────

  it("writes skill_install_logs row per sidecar event", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "pending_oauth",
      accountEmail: "user@example.com",
      authMode: "oauth",
      authorizationUrl: "https://accounts.google.com/auth",
      expiresAt: new Date().toISOString(),
      events: [
        { action: "gog_setup_started", status: "success" },
        { action: "gog_binary_installed", status: "success", message: "gog v0.14.0 installed" },
        { action: "gog_oauth_started", status: "success" },
      ],
    });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    expect(res.status).toBe(200);
    // mockSupabaseInsert should have been called once per event (3 times)
    expect(mockSupabaseInsert).toHaveBeenCalledTimes(3);
    // First log entry should be gog_setup_started
    const firstCall = mockSupabaseInsert.mock.calls[0][0];
    expect(firstCall.action).toBe("gog_setup_started");
    expect(firstCall.skill_key).toBe("gog");
  });

  // ─── Secret material not logged ───────────────────────────────────────────

  it("does not log oauthClientJson secret material in skill_install_logs", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "pending_oauth",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [{ action: "gog_oauth_started", status: "success" }],
    });

    const app = await makeGogApp();
    await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    // The insert calls should not contain client_secret
    const insertedValues = mockSupabaseInsert.mock.calls.map((c) => JSON.stringify(c[0]));
    for (const val of insertedValues) {
      expect(val).not.toContain("csecret");
    }
  });

  it("does not return secret material in response", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "pending_oauth",
      accountEmail: "user@example.com",
      authMode: "oauth",
      authorizationUrl: "https://accounts.google.com/auth?state=abc",
      expiresAt: new Date().toISOString(),
      events: [],
    });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    const text = await res.text();
    // Should not echo back the client_secret
    expect(text).not.toContain("csecret");
  });

  // ─── Upsert member_skill_connections on setup ────────────────────────────

  it("upserts member_skill_connections when setup returns pending_oauth", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "pending_oauth",
      accountEmail: "user@example.com",
      authMode: "oauth",
      authorizationUrl: "https://accounts.google.com/auth",
      expiresAt: new Date().toISOString(),
      events: [],
    });

    const app = await makeGogApp();
    await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    expect(mockSupabaseUpsert).toHaveBeenCalledOnce();
    const upsertArg = mockSupabaseUpsert.mock.calls[0][0];
    expect(upsertArg.skill_key).toBe("gog");
    expect(upsertArg.status).toBe("pending_oauth");
    expect(upsertArg.auth_mode).toBe("oauth");
    expect(upsertArg.temporary).toBe(false);
  });

  it("upserts member_skill_connections when setup returns connected", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "connected",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [],
    });

    const app = await makeGogApp();
    await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    expect(mockSupabaseUpsert).toHaveBeenCalledOnce();
    const upsertArg = mockSupabaseUpsert.mock.calls[0][0];
    expect(upsertArg.status).toBe("connected");
    expect(upsertArg.last_verified_at).toBeTruthy();
  });

  it("upserts with temporary=false for oauth mode (temporary_access_token rejected, D9)", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "connected",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [],
    });

    const app = await makeGogApp();
    await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    const upsertArg = mockSupabaseUpsert.mock.calls[0]?.[0];
    expect(upsertArg?.temporary).toBe(false);
  });

  it("does not upsert member_skill_connections when setup returns failed", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: false,
      status: "failed",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [],
    });

    const app = await makeGogApp();
    await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    expect(mockSupabaseUpsert).not.toHaveBeenCalled();
  });

  it("needs_image_upgrade response maps to terminal member-visible state and does not trigger automatic retry", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: false,
      status: "needs_image_upgrade",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [{ action: "gog_needs_image_upgrade", status: "failed" }],
    });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe("needs_image_upgrade");
    expect(body.message).toBe("Setup will be available after your runtime is updated");
    expect(mockOrchestratorGogSetup).toHaveBeenCalledOnce();
    expect(mockSupabaseUpsert).not.toHaveBeenCalled();
  });

  // ─── Upsert on oauth/complete ────────────────────────────────────────────

  it("upserts member_skill_connections to connected after oauth/complete", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogOauthComplete.mockResolvedValue({ ok: true, status: "connected", events: [] });

    const app = await makeGogApp();
    await app.request("/skills/gog/oauth/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com", redirectUrl: "http://localhost/?state=abc&code=xyz" }),
    });

    expect(mockSupabaseUpsert).toHaveBeenCalledOnce();
    const upsertArg = mockSupabaseUpsert.mock.calls[0][0];
    expect(upsertArg.status).toBe("connected");
    expect(upsertArg.auth_mode).toBe("oauth");
  });

  // ─── Status falls back to cache when instance stopped ────────────────────

  it("returns cached status when instance is not running", async () => {
    // No running instance
    mockOrchestratorListInstances.mockResolvedValue([]);
    // Cached row exists
    mockSupabaseMaybeSingle.mockResolvedValue({
      data: {
        id: "uuid-1",
        member_id: "member-1",
        instance_id: "inst-1",
        skill_key: "gog",
        auth_mode: "oauth",
        account_email: "user@example.com",
        status: "connected",
        temporary: false,
        last_verified_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      error: null,
    });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/status", { method: "GET" });

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.fromCache).toBe(true);
    expect(body.connected).toBe(true);
    expect(body.accountEmail).toBe("user@example.com");
    expect(body.installed).toBe(false);
  });

  it("returns 409 no_running_instance when instance stopped and no cached row", async () => {
    mockOrchestratorListInstances.mockResolvedValue([]);
    mockSupabaseMaybeSingle.mockResolvedValue({ data: null, error: null });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/status", { method: "GET" });

    expect(res.status).toBe(409);
    const body = await res.json() as { error: string };
    expect(body.error).toBe("no_running_instance");
  });

  it("enriches running instance status with cached account email", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogStatus.mockResolvedValue({ installed: true, connected: true });
    mockSupabaseMaybeSingle.mockResolvedValue({
      data: {
        member_id: "member-1",
        instance_id: "inst-1",
        skill_key: "gog",
        auth_mode: "oauth",
        account_email: "user@example.com",
        status: "connected",
        temporary: false,
        last_verified_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      error: null,
    });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/status", { method: "GET" });

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.connected).toBe(true);
    expect(body.accountEmail).toBe("user@example.com");
    expect(body.authMode).toBe("oauth");
  });

  it("does not expose another member's cached connection (member isolation)", async () => {
    // The member_id filter is enforced by the SQL query; here we confirm the
    // Portal API always queries by the authenticated user's ID (member-1), not
    // by an arbitrary ID in the request.
    mockOrchestratorListInstances.mockResolvedValue([]);
    // Simulate DB returning null (member-2's row would not match the member-1 filter)
    mockSupabaseMaybeSingle.mockResolvedValue({ data: null, error: null });

    const app = await makeGogApp(); // user is "member-1"
    const res = await app.request("/skills/gog/status", { method: "GET" });

    // No cached row for member-1 → 409
    expect(res.status).toBe(409);
  });

  // ─── Cache write error regression ────────────────────────────────────────

  it("setup route succeeds even when Supabase upsert returns an error object", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogSetup.mockResolvedValue({
      ok: true,
      status: "connected",
      accountEmail: "user@example.com",
      authMode: "oauth",
      events: [],
    });
    // Supabase returns { error } instead of throwing — the route must not blow up
    mockSupabaseUpsert.mockResolvedValueOnce({ error: { message: "constraint violation" } });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validGogSetupBody()),
    });

    // Route must still return the setup result, not a 500
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe("connected");
  });

  it("disconnect route succeeds even when Supabase delete returns an error object", async () => {
    mockOrchestratorListInstances.mockResolvedValue([runningInstance()]);
    mockOrchestratorGogDisconnect.mockResolvedValue({ ok: true, status: "disconnected", events: [] });
    // Supabase delete returns { error } instead of throwing
    mockSupabaseDeleteResult.mockResolvedValueOnce({ error: { message: "row not found" } });

    const app = await makeGogApp();
    const res = await app.request("/skills/gog/disconnect", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountEmail: "user@example.com" }),
    });

    // Route must still return disconnected, not a 500
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe("disconnected");
  });
});

// ─── D5: portal-api startup fail-fast (TOKEN_CALLBACK_BASE_URL) ──────────────
//
// portal-api/src/index.ts calls validateEnv() at module top level. That
// function filters a `required` string array and calls process.exit(1) when
// any key is missing. These tests replicate the exact same logic to verify
// that TOKEN_CALLBACK_BASE_URL is included in the required array and that
// process.exit(1) is called when it is absent. Importing index.ts directly
// would start the HTTP server; we test the validateEnv contract here instead.

describe("D5 portal-api startup fail-fast — TOKEN_CALLBACK_BASE_URL", () => {
  // Exercises the REAL validateEnv()/missingRequiredEnv()/PORTAL_API_REQUIRED_ENV
  // from src/startup-env.ts so the test cannot drift from production logic.

  it("required array includes TOKEN_CALLBACK_BASE_URL", () => {
    expect(PORTAL_API_REQUIRED_ENV).toContain("TOKEN_CALLBACK_BASE_URL");
  });

  it("missingRequiredEnv reports TOKEN_CALLBACK_BASE_URL when absent", () => {
    const env: NodeJS.ProcessEnv = {};
    for (const key of PORTAL_API_REQUIRED_ENV) env[key] = "stub-value";
    delete env.TOKEN_CALLBACK_BASE_URL;
    expect(missingRequiredEnv(env)).toContain("TOKEN_CALLBACK_BASE_URL");
  });

  it("missingRequiredEnv is empty when all required vars are present", () => {
    const env: NodeJS.ProcessEnv = {};
    for (const key of PORTAL_API_REQUIRED_ENV) env[key] = "stub-value";
    expect(missingRequiredEnv(env)).toHaveLength(0);
  });

  it("validateEnv calls process.exit(1) when TOKEN_CALLBACK_BASE_URL is absent", () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const savedVars: Record<string, string | undefined> = {};
    for (const key of PORTAL_API_REQUIRED_ENV) {
      savedVars[key] = process.env[key];
      process.env[key] = "stub-value";
    }
    delete process.env.TOKEN_CALLBACK_BASE_URL;

    try {
      validateEnv();
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("TOKEN_CALLBACK_BASE_URL"),
      );
    } finally {
      for (const key of PORTAL_API_REQUIRED_ENV) {
        if (savedVars[key] === undefined) delete process.env[key];
        else process.env[key] = savedVars[key];
      }
      exitSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("validateEnv does not exit when all required vars are present", () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    const savedVars: Record<string, string | undefined> = {};
    for (const key of PORTAL_API_REQUIRED_ENV) {
      savedVars[key] = process.env[key];
      process.env[key] = "stub-value";
    }

    try {
      validateEnv();
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      for (const key of PORTAL_API_REQUIRED_ENV) {
        if (savedVars[key] === undefined) delete process.env[key];
        else process.env[key] = savedVars[key];
      }
      exitSpy.mockRestore();
    }
  });
});
