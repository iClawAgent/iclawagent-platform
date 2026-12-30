import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockProvisionInstance,
  mockGetInstance,
  mockStopInstance,
  mockStartInstance,
  mockDestroyInstance,
  mockListPortalPlacements,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockProvisionInstance: vi.fn(),
  mockGetInstance: vi.fn(),
  mockStopInstance: vi.fn(),
  mockStartInstance: vi.fn(),
  mockDestroyInstance: vi.fn(),
  mockListPortalPlacements: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      // assertMemberActive (member-gate.ts) now gates POST /instances and
      // POST /instances/:id/start unconditionally, not just when the waitlist
      // flag is on.
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  provisionInstance: mockProvisionInstance,
  getInstance: mockGetInstance,
  stopInstance: mockStopInstance,
  startInstance: mockStartInstance,
  destroyInstance: mockDestroyInstance,
  listPortalPlacements: mockListPortalPlacements,
}));

const { instanceRouter } = await import("../routes/instances.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", instanceRouter);

describe("Instance routes — audit coverage (portal.instance.*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  it("portal.instance.provision logs instance_id + provider/region/status, excludes machineId/deepLinkToken", async () => {
    mockProvisionInstance.mockResolvedValue({
      instanceId: "inst-1",
      status: "provisioning",
      internalEndpoint: "http://10.0.0.5:8787",
      machineId: "machine-secret-internal-id",
      deepLinkToken: "deep-link-super-secret-token",
    });

    const res = await app.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "zeabur" }),
    });

    expect(res.status).toBe(202);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.instance.provision");
    expect(row.target_id).toBe("inst-1");
    expect(row.changes.provider).toEqual({ before: null, after: "zeabur" });
    expect(row.changes.status).toEqual({ before: null, after: "provisioning" });

    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("machine-secret-internal-id");
    expect(serialized).not.toContain("deep-link-super-secret-token");
    expect(serialized).not.toContain("machineId");
    expect(serialized).not.toContain("deepLinkToken");
    expect(serialized).not.toContain("internalEndpoint");
  });

  it("portal.instance.start logs status transition only", async () => {
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "member-1", status: "stopped" });
    mockStartInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/start", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.instance.start");
    expect(row.target_id).toBe("inst-1");
    expect(row.changes.status.after).toBe("running");
  });

  it("portal.instance.stop logs status transition only", async () => {
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "member-1", status: "running" });
    mockStopInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/stop", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.instance.stop");
    expect(row.target_id).toBe("inst-1");
    expect(row.changes.status.after).toBe("stopped");
  });

  it("portal.instance.destroy logs status transition only", async () => {
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "member-1", status: "running" });
    mockDestroyInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1", { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.instance.destroy");
    expect(row.target_id).toBe("inst-1");
    expect(row.changes.status.after).toBe("destroyed");
  });

  it("does not write an audit row when provisioning fails before completion (pool exhausted)", async () => {
    mockProvisionInstance.mockRejectedValue(
      new Error("Orchestrator 409 PLACEMENT_POOL_EXHAUSTED"),
    );

    const res = await app.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "zeabur" }),
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("does not write an audit row when the caller does not own the instance (start)", async () => {
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "someone-else", status: "stopped" });

    const res = await app.request("/instances/inst-1/start", { method: "POST" });

    expect(res.status).toBe(404);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });
});
