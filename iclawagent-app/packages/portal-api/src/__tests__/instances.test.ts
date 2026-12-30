import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";

const {
  mockGetInstance,
  mockListInstances,
  mockProvisionInstance,
  mockStopInstance,
  mockStartInstance,
  mockDestroyInstance,
  mockListPortalPlacements,
} = vi.hoisted(() => ({
  mockGetInstance: vi.fn(),
  mockListInstances: vi.fn(),
  mockProvisionInstance: vi.fn(),
  mockStopInstance: vi.fn(),
  mockStartInstance: vi.fn(),
  mockDestroyInstance: vi.fn(),
  mockListPortalPlacements: vi.fn(),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  getInstance: mockGetInstance,
  listInstances: mockListInstances,
  provisionInstance: mockProvisionInstance,
  stopInstance: mockStopInstance,
  startInstance: mockStartInstance,
  destroyInstance: mockDestroyInstance,
  listPortalPlacements: mockListPortalPlacements,
}));

// This suite previously needed no env mock because nothing in it touched the
// DB. `assertMemberActive` (member-gate.ts) now gates POST /instances and
// POST /instances/:id/start unconditionally, so without a stub getSupabase()
// would reach the real client, throw on missing env, and the gate would fail
// closed with 503 on every spend route here. Every member in this suite is
// active; the disabled paths are covered in waitlist-guard.test.ts.
vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
            }),
          }),
        };
      }
      // Audit writes only; writePortalAudit is fail-open by design.
      return { insert: () => Promise.resolve({ error: null }) };
    },
  }),
  getRedis: () => ({ set: vi.fn(), hset: vi.fn(), del: vi.fn() }),
}));

const { instanceRouter } = await import("../routes/instances.js");

const OWNER_ID = "user-owner-aaa";
const OTHER_ID = "user-other-bbb";

const app = new Hono();
app.use("*", async (c, next) => {
  const userId = c.req.header("x-test-user-id") ?? OWNER_ID;
  c.set("user", { id: userId, email: `${userId}@test.com` });
  await next();
});
app.route("/", instanceRouter);

const INSTANCE = {
  id: "inst-1",
  memberId: OWNER_ID,
  status: "running" as const,
  region: "iad",
  flyMachineId: "m-123",
  imageVersion: "1.0.0",
  createdAt: "2026-01-01T00:00:00Z",
  lastHealthAt: null,
};

describe("instance routes — ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInstance.mockResolvedValue(INSTANCE);
    mockListInstances.mockResolvedValue([INSTANCE]);
    mockProvisionInstance.mockResolvedValue({
      instanceId: "inst-1",
      status: "provisioning",
      internalEndpoint: "http://[fdaa::1]:3000",
    });
    mockStopInstance.mockResolvedValue({ ok: true });
    mockStartInstance.mockResolvedValue({ ok: true });
    mockDestroyInstance.mockResolvedValue({ ok: true });
    // Default: no placements (overridden per-test when needed)
    mockListPortalPlacements.mockResolvedValue([]);
  });

  // ── GET /instances/:id ──────────────────────────────────────────────────

  describe("GET /instances/:id", () => {
    it("returns instance for owner", async () => {
      const res = await app.request("/instances/inst-1");
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.id).toBe("inst-1");
      expect(body.status).toBe("running");
    });

    it("returns 404 for non-owner (IDOR blocked)", async () => {
      const res = await app.request("/instances/inst-1", {
        headers: { "x-test-user-id": OTHER_ID },
      });
      expect(res.status).toBe(404);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("not_found");
    });

    it("returns 404 when instance does not exist", async () => {
      mockGetInstance.mockRejectedValue(
        new Error("Orchestrator 404: Not Found"),
      );
      const res = await app.request("/instances/no-such");
      expect(res.status).toBe(404);
    });
  });

  // ── POST /instances/:id/stop ────────────────────────────────────────────

  describe("POST /instances/:id/stop", () => {
    it("allows owner to stop", async () => {
      const res = await app.request("/instances/inst-1/stop", {
        method: "POST",
      });
      expect(res.status).toBe(200);
      expect(mockStopInstance).toHaveBeenCalledWith("inst-1");
    });

    it("returns 404 and does NOT call stop for non-owner", async () => {
      const res = await app.request("/instances/inst-1/stop", {
        method: "POST",
        headers: { "x-test-user-id": OTHER_ID },
      });
      expect(res.status).toBe(404);
      expect(mockStopInstance).not.toHaveBeenCalled();
    });
  });

  // ── POST /instances/:id/start ───────────────────────────────────────────

  describe("POST /instances/:id/start", () => {
    it("allows owner to start", async () => {
      const res = await app.request("/instances/inst-1/start", {
        method: "POST",
      });
      expect(res.status).toBe(200);
      expect(mockStartInstance).toHaveBeenCalledWith("inst-1");
    });

    it("returns 404 and does NOT call start for non-owner", async () => {
      const res = await app.request("/instances/inst-1/start", {
        method: "POST",
        headers: { "x-test-user-id": OTHER_ID },
      });
      expect(res.status).toBe(404);
      expect(mockStartInstance).not.toHaveBeenCalled();
    });
  });

  // ── DELETE /instances/:id ───────────────────────────────────────────────

  describe("DELETE /instances/:id", () => {
    it("allows owner to destroy", async () => {
      const res = await app.request("/instances/inst-1", {
        method: "DELETE",
      });
      expect(res.status).toBe(200);
      expect(mockDestroyInstance).toHaveBeenCalledWith("inst-1");
    });

    it("returns 404 and does NOT call destroy for non-owner", async () => {
      const res = await app.request("/instances/inst-1", {
        method: "DELETE",
        headers: { "x-test-user-id": OTHER_ID },
      });
      expect(res.status).toBe(404);
      expect(mockDestroyInstance).not.toHaveBeenCalled();
    });
  });

  // ── GET /instances (list) — already safe ────────────────────────────────

  describe("GET /instances", () => {
    it("lists only the requesting user's instances", async () => {
      const res = await app.request("/instances");
      expect(res.status).toBe(200);
      expect(mockListInstances).toHaveBeenCalledWith(OWNER_ID);
    });
  });

  // ── Q-1: error messages never leak internal details ───────────────────

  describe("error message sanitisation (Q-1)", () => {
    it("GET /instances/:id returns generic error, not internal message", async () => {
      mockGetInstance.mockRejectedValue(
        new Error("connect ECONNREFUSED 127.0.0.1:8081"),
      );
      const res = await app.request("/instances/inst-1");
      expect(res.status).toBe(500);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("internal_server_error");
    });

    it("POST /instances/:id/stop returns generic error on orchestrator failure", async () => {
      mockStopInstance.mockRejectedValue(
        new Error("Fly API 500: internal error"),
      );
      const res = await app.request("/instances/inst-1/stop", {
        method: "POST",
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("internal_server_error");
    });

    it("POST /instances returns generic error on provision failure", async () => {
      mockProvisionInstance.mockRejectedValue(
        new Error("Fly Machine creation failed: quota exceeded"),
      );
      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("provision_failed");
    });

    it("POST /instances returns 409 on instance conflict", async () => {
      mockProvisionInstance.mockRejectedValue(
        new Error('Orchestrator 409: {"error":"instance_already_exists"}'),
      );
      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("instance_already_exists");
    });
  });

  // ── POST /instances — Zeabur placement code validation ────────────────────

  describe("POST /instances — Zeabur placement code validation", () => {
    it("returns 400 placement_unknown when region code is not in the placement list", async () => {
      mockListPortalPlacements.mockResolvedValue([
        { code: "tencent-sv", label: "Santa Clara", cloud: "Tencent", regionHint: "us", available: true },
      ]);

      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "zeabur", region: "nonexistent-code" }),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("placement_unknown");
      expect(mockProvisionInstance).not.toHaveBeenCalled();
    });

    it("forwards provision when region code matches a known placement (even if unavailable)", async () => {
      mockListPortalPlacements.mockResolvedValue([
        { code: "hetzner-nbg", label: "Nuremberg", cloud: "Hetzner", regionHint: "eu", available: false },
      ]);

      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "zeabur", region: "hetzner-nbg" }),
      });

      // Portal does NOT check availability — orchestrator owns capacity
      expect(res.status).toBe(202);
      expect(mockProvisionInstance).toHaveBeenCalledWith(
        expect.objectContaining({ region: "hetzner-nbg", provider: "zeabur" }),
      );
    });

    it("skips placement validation and calls provision when region is not provided (auto-balance)", async () => {
      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "zeabur" }),
      });

      expect(mockListPortalPlacements).not.toHaveBeenCalled();
      expect(res.status).toBe(202);
    });

    it("returns 400 placement_unknown when orchestrator reports UNKNOWN_PLACEMENT_CODE (race condition)", async () => {
      mockListPortalPlacements.mockResolvedValue([
        { code: "tencent-sv", label: "Santa Clara", cloud: "Tencent", regionHint: "us", available: true },
      ]);
      mockProvisionInstance.mockRejectedValue(
        new Error("Orchestrator 400: UNKNOWN_PLACEMENT_CODE"),
      );

      const res = await app.request("/instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "zeabur", region: "tencent-sv" }),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("placement_unknown");
    });
  });
});
