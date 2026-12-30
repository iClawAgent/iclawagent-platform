import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";
import { pairingConnectedFromDiff } from "../routes/mobile-pairing.js";

const OWNER_ID = "user-owner-aaa";
const OTHER_ID = "user-other-bbb";

const {
  mockGetUser,
  mockGetInstance,
  mockPairingSetupCode,
  mockPairingDevices,
  mockPairingRevoke,
  OrchestratorPairingError,
} = vi.hoisted(() => {
  class OrchestratorPairingError extends Error {
    code: string;
    status: number;
    constructor(code: string, status: number) {
      super(code);
      this.name = "OrchestratorPairingError";
      this.code = code;
      this.status = status;
    }
  }
  return {
    mockGetUser: vi.fn(),
    mockGetInstance: vi.fn(),
    mockPairingSetupCode: vi.fn(),
    mockPairingDevices: vi.fn(),
    mockPairingRevoke: vi.fn(),
    OrchestratorPairingError,
  };
});

vi.mock("../env.js", () => ({
  getSupabase: () => ({ auth: { getUser: mockGetUser } }),
  getRedis: () => ({ incr: vi.fn().mockResolvedValue(1), expire: vi.fn() }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  getInstance: mockGetInstance,
  pairingSetupCode: mockPairingSetupCode,
  pairingDevices: mockPairingDevices,
  pairingRevoke: mockPairingRevoke,
  OrchestratorPairingError,
}));

const { mobilePairingRouter } = await import("../routes/mobile-pairing.js");
const { authMiddleware } = await import("../middleware/auth.js");
const { rateLimiter } = await import("../middleware/rate-limit.js");

function runningInstance(overrides: Record<string, unknown> = {}) {
  return {
    id: "inst-owned",
    memberId: OWNER_ID,
    status: "running",
    region: "tencent-sv",
    provider: "zeabur",
    flyMachineId: null,
    imageVersion: "1.0.0",
    createdAt: "2026-01-01T00:00:00Z",
    lastHealthAt: null,
    zeaburServiceId: "svc-1",
    ...overrides,
  };
}

// App wired to mirror index.ts's real /workspace/* middleware mount — used
// ONLY for the AC-1.4 unauthenticated tests, which must exercise real auth.
const authedApp = new Hono();
authedApp.use("/workspace/*", authMiddleware, rateLimiter);
authedApp.route("/", mobilePairingRouter);

// App with a synthetic user-setting middleware — used for ownership/business
// logic tests (mirrors the existing instances.test.ts / telegram.test.ts style).
const app = new Hono();
app.use("*", async (c, next) => {
  const userId = c.req.header("x-test-user-id") ?? OWNER_ID;
  c.set("user", { id: userId, email: `${userId}@test.com` });
  await next();
});
app.route("/", mobilePairingRouter);

describe("mobile-pairing routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInstance.mockResolvedValue(runningInstance());
  });

  // ── AC-1.4: unauthenticated -> 401, no orchestrator forward ────────────

  describe("AC-1.4 unauthenticated requests", () => {
    it("POST /workspace/mobile-pairing/setup-code -> 401 without a session, never forwards", async () => {
      const res = await authedApp.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-auth" }),
      });
      expect(res.status).toBe(401);
      expect(mockGetInstance).not.toHaveBeenCalled();
    });

    it("GET /workspace/mobile-pairing/status -> 401 without a session, never forwards", async () => {
      const res = await authedApp.request(
        "/workspace/mobile-pairing/status?instanceId=inst-auth&expiresAt=2026-07-02T00:10:00Z",
      );
      expect(res.status).toBe(401);
      expect(mockGetInstance).not.toHaveBeenCalled();
    });

    it("GET /workspace/mobile-pairing/devices -> 401 without a session, never forwards", async () => {
      const res = await authedApp.request("/workspace/mobile-pairing/devices?instanceId=inst-auth");
      expect(res.status).toBe(401);
      expect(mockGetInstance).not.toHaveBeenCalled();
    });

    it("POST /workspace/mobile-pairing/revoke -> 401 without a session, never forwards", async () => {
      const res = await authedApp.request("/workspace/mobile-pairing/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-auth", deviceId: "dev-1" }),
      });
      expect(res.status).toBe(401);
      expect(mockGetInstance).not.toHaveBeenCalled();
    });
  });

  // ── NFR-3 / AC-5.3 / AC-6.3: tenant isolation ───────────────────────────

  describe("tenant isolation (IDOR)", () => {
    it("POST setup-code returns 404 for a non-owner instanceId, never forwards", async () => {
      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user-id": OTHER_ID },
        body: JSON.stringify({ instanceId: "inst-owned" }),
      });
      expect(res.status).toBe(404);
      expect(mockPairingSetupCode).not.toHaveBeenCalled();
    });

    it("GET status returns 404 for a non-owner instanceId, never forwards", async () => {
      const res = await app.request(
        "/workspace/mobile-pairing/status?instanceId=inst-owned&expiresAt=2026-07-02T00:10:00Z",
        { headers: { "x-test-user-id": OTHER_ID } },
      );
      expect(res.status).toBe(404);
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });

    it("GET devices returns 404 for a non-owner instanceId, never forwards", async () => {
      const res = await app.request("/workspace/mobile-pairing/devices?instanceId=inst-owned", {
        headers: { "x-test-user-id": OTHER_ID },
      });
      expect(res.status).toBe(404);
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });

    it("POST revoke returns 404 for a non-owner instanceId, never forwards", async () => {
      const res = await app.request("/workspace/mobile-pairing/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user-id": OTHER_ID },
        body: JSON.stringify({ instanceId: "inst-owned", deviceId: "dev-1" }),
      });
      expect(res.status).toBe(404);
      expect(mockPairingRevoke).not.toHaveBeenCalled();
    });
  });

  // ── Nonexistent instance -> 404, not 500 (ownership 404-normalization) ──

  describe("nonexistent instance -> 404 (not 500)", () => {
    it("POST setup-code returns 404 when the instance does not exist, never forwards", async () => {
      mockGetInstance.mockRejectedValue(new Error("Orchestrator 404: Not Found"));

      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-missing" }),
      });
      expect(res.status).toBe(404);
      expect(mockPairingSetupCode).not.toHaveBeenCalled();
    });

    it("GET status returns 404 when the instance does not exist, never forwards", async () => {
      mockGetInstance.mockRejectedValue(new Error("Orchestrator 404: Not Found"));

      const res = await app.request(
        "/workspace/mobile-pairing/status?instanceId=inst-missing&expiresAt=2026-07-02T00:10:00Z",
      );
      expect(res.status).toBe(404);
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });

    it("GET devices returns 404 when the instance does not exist, never forwards", async () => {
      mockGetInstance.mockRejectedValue(new Error("Orchestrator 404: Not Found"));

      const res = await app.request("/workspace/mobile-pairing/devices?instanceId=inst-missing");
      expect(res.status).toBe(404);
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });

    it("POST revoke returns 404 when the instance does not exist, never forwards", async () => {
      mockGetInstance.mockRejectedValue(new Error("Orchestrator 404: Not Found"));

      const res = await app.request("/workspace/mobile-pairing/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-missing", deviceId: "dev-1" }),
      });
      expect(res.status).toBe(404);
      expect(mockPairingRevoke).not.toHaveBeenCalled();
    });
  });

  // ── Stopped / non-running guard (Edge 5b/5c) ────────────────────────────

  describe("running-state guard", () => {
    it("POST setup-code short-circuits with instance_not_running (409) when the instance is stopped, never forwards", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-stopped", status: "stopped" }));

      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-stopped" }),
      });

      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("instance_not_running");
      expect(mockPairingSetupCode).not.toHaveBeenCalled();
    });

    it("GET devices short-circuits with instance_not_running (409) when the instance is stopped, never forwards", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-stopped-2", status: "stopped" }));

      const res = await app.request("/workspace/mobile-pairing/devices?instanceId=inst-stopped-2");
      expect(res.status).toBe(409);
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });
  });

  // ── NFR-1 / AC-1.3 / AC-X.2: credential isolation ───────────────────────

  describe("credential isolation", () => {
    it("setup-code response never carries gateway_token / sidecar_admin_token, even if the ownership lookup response is polluted with them", async () => {
      mockGetInstance.mockResolvedValue({
        ...runningInstance({ id: "inst-cred" }),
        gateway_token: "SHOULD-NEVER-LEAK-GATEWAY-TOKEN",
        sidecar_admin_token: "SHOULD-NEVER-LEAK-SIDECAR-TOKEN",
      });
      mockPairingSetupCode.mockResolvedValue({
        setupCode: "OPAQUE-CODE",
        expiresAt: "2026-07-02T00:10:00Z",
        baselineNodeIds: [],
      });

      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-cred" }),
      });

      const bodyText = await res.text();
      expect(bodyText).not.toContain("SHOULD-NEVER-LEAK");
      expect(JSON.parse(bodyText)).toEqual({
        instanceId: "inst-cred",
        setupCode: "OPAQUE-CODE",
        expiresAt: "2026-07-02T00:10:00Z",
        baselineNodeIds: [],
      });
    });

    it("devices response body contains only { devices }, no instance/credential fields", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-cred-2" }));
      mockPairingDevices.mockResolvedValue({ devices: [{ id: "node-1", label: "iPhone" }] });

      const res = await app.request("/workspace/mobile-pairing/devices?instanceId=inst-cred-2");
      const body = await res.json();
      expect(body).toEqual({ devices: [{ id: "node-1", label: "iPhone" }] });
    });
  });

  // ── Error-code passthrough (Edge 2/3/5b) ────────────────────────────────

  describe("error-code passthrough", () => {
    it("surfaces the orchestrator's structured error code verbatim (setup_code_unsupported), never a raw message", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-err-1" }));
      mockPairingSetupCode.mockRejectedValue(
        new OrchestratorPairingError("setup_code_unsupported", 502),
      );

      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-err-1" }),
      });

      expect(res.status).toBe(502);
      const body = (await res.json()) as { error: { code: string } };
      expect(body).toEqual({ error: { code: "setup_code_unsupported" } });
    });

    it("surfaces public_endpoint_missing (409) verbatim", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-err-2" }));
      mockPairingSetupCode.mockRejectedValue(
        new OrchestratorPairingError("public_endpoint_missing", 409),
      );

      const res = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-err-2" }),
      });

      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("public_endpoint_missing");
    });

    it("surfaces cli_device_protected (403) verbatim on revoke", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-err-3" }));
      mockPairingRevoke.mockRejectedValue(
        new OrchestratorPairingError("cli_device_protected", 403),
      );

      const res = await app.request("/workspace/mobile-pairing/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-err-3", deviceId: "cli-1" }),
      });

      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("cli_device_protected");
    });
  });

  // ── FR-2 / AC-2.2 connected-detection diff (P0 central behavior) ───────

  describe("pairingConnectedFromDiff — pure helper", () => {
    it("(a) an id present in currentNodeIds but absent from baselineNodeIds -> connected", () => {
      expect(pairingConnectedFromDiff(["node-1"], ["node-1", "node-2"])).toBe(true);
    });

    it("(b) an identical id set -> waiting (not connected)", () => {
      expect(pairingConnectedFromDiff(["node-1", "node-2"], ["node-1", "node-2"])).toBe(false);
    });

    it("(c) an id present in both sets (e.g. the CLI identity, which pre-exists baseline capture) never causes a false connected", () => {
      // The CLI identity is created at provision time, long before any pairing
      // flow starts — it is present in baselineNodeIds AND every subsequent
      // live snapshot, so it can never register as newly "connected" via a
      // pure set-diff, independent of any upstream clientMode filtering.
      expect(pairingConnectedFromDiff(["cli-identity-abc"], ["cli-identity-abc"])).toBe(false);
    });

    it("empty baseline with any current id -> connected", () => {
      expect(pairingConnectedFromDiff([], ["node-1"])).toBe(true);
    });

    it("empty current -> never connected", () => {
      expect(pairingConnectedFromDiff(["node-1"], [])).toBe(false);
    });
  });

  describe("GET status — (d) currentNodeIds never reach the response body", () => {
    it("responds with { status } only — no device ids leak to the client", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-status-1" }));
      mockPairingDevices.mockResolvedValue({
        devices: [{ id: "node-1" }, { id: "node-2" }],
      });

      const futureExpiry = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const res = await app.request(
        `/workspace/mobile-pairing/status?instanceId=inst-status-1&expiresAt=${encodeURIComponent(futureExpiry)}&baselineNodeIds=node-1`,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ status: "connected" });
      expect(JSON.stringify(body)).not.toContain("node-2");
    });

    it("DEC-6: now >= expiresAt short-circuits to expired, with NO gateway call", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-status-2" }));
      const pastExpiry = new Date(Date.now() - 1000).toISOString();

      const res = await app.request(
        `/workspace/mobile-pairing/status?instanceId=inst-status-2&expiresAt=${encodeURIComponent(pastExpiry)}&baselineNodeIds=`,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ status: "expired" });
      expect(mockPairingDevices).not.toHaveBeenCalled();
    });

    it("waiting when the live device list matches the baseline exactly", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-status-3" }));
      mockPairingDevices.mockResolvedValue({ devices: [{ id: "node-1" }] });
      const futureExpiry = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const res = await app.request(
        `/workspace/mobile-pairing/status?instanceId=inst-status-3&expiresAt=${encodeURIComponent(futureExpiry)}&baselineNodeIds=node-1`,
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "waiting" });
    });
  });

  // ── AC-3.2: rapid regenerate is throttled ───────────────────────────────

  describe("generate debounce (AC-3.2)", () => {
    it("throttles a rapid second setup-code request for the same member+instance", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-debounce-1" }));
      mockPairingSetupCode.mockResolvedValue({
        setupCode: "CODE-1",
        expiresAt: "2026-07-02T00:10:00Z",
        baselineNodeIds: [],
      });

      const first = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-debounce-1" }),
      });
      expect(first.status).toBe(200);

      const second = await app.request("/workspace/mobile-pairing/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instanceId: "inst-debounce-1" }),
      });
      expect(second.status).toBe(429);
      expect(mockPairingSetupCode).toHaveBeenCalledOnce();
    });
  });

  // ── Edge Case 10: status min-interval guard bounds the exec relay ──────

  describe("status min-interval guard (Edge Case 10)", () => {
    it("throttles a rapid second status poll for the same member+instance, exec relay called only once", async () => {
      mockGetInstance.mockResolvedValue(runningInstance({ id: "inst-status-debounce-1" }));
      mockPairingDevices.mockResolvedValue({ devices: [{ id: "node-1" }] });
      const futureExpiry = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const url = `/workspace/mobile-pairing/status?instanceId=inst-status-debounce-1&expiresAt=${encodeURIComponent(futureExpiry)}&baselineNodeIds=node-1`;

      const first = await app.request(url);
      expect(first.status).toBe(200);

      const second = await app.request(url);
      expect(second.status).toBe(429);
      expect(mockPairingDevices).toHaveBeenCalledOnce();
    });
  });
});
