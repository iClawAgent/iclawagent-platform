import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockStopInstance,
  mockDestroyInstance,
  mockUpgradeInstance,
  mockGetInstance,
  mockListAllInstances,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockStopInstance: vi.fn(),
  mockDestroyInstance: vi.fn(),
  mockUpgradeInstance: vi.fn(),
  mockGetInstance: vi.fn(),
  mockListAllInstances: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "backoffice_audit_logs") return { insert: mockAuditInsert };
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  stopInstance: mockStopInstance,
  destroyInstance: mockDestroyInstance,
  upgradeInstance: mockUpgradeInstance,
  getInstance: mockGetInstance,
  listAllInstances: mockListAllInstances,
}));

const { instanceRouter } = await import("../routes/instances.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("admin", { id: "admin-1", email: "admin@example.com", role: "admin" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", instanceRouter);

describe("Instance routes — audit coverage (backoffice.instance.*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "member-1" });
    mockListAllInstances.mockResolvedValue([
      { id: "inst-1", memberId: "member-1" },
      { id: "inst-2", memberId: "member-2" },
    ]);
  });

  it("backoffice.instance.force_stop logs a status transition to 'stopped' with target_member_id (D-timeline)", async () => {
    mockStopInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/stop", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.instance.force_stop");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("instance");
    expect(row.target_id).toBe("inst-1");
    expect(row.target_member_id).toBe("member-1");
    expect(row.changes.status).toEqual({ before: null, after: "stopped" });
  });

  it("backoffice.instance.destroy resolves the member BEFORE destroying and persists target_member_id", async () => {
    mockDestroyInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/destroy", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.instance.destroy");
    expect(row.outcome).toBe("success");
    expect(row.target_id).toBe("inst-1");
    expect(row.target_member_id).toBe("member-1");
    expect(row.changes.status).toEqual({ before: null, after: "destroyed" });
    // Member resolution must happen before the instance is gone.
    expect(mockGetInstance.mock.invocationCallOrder[0]).toBeLessThan(
      mockDestroyInstance.mock.invocationCallOrder[0],
    );
  });

  it("backoffice.instance.upgrade logs the image_version transition with target_member_id", async () => {
    mockUpgradeInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/upgrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageRef: "ghcr.io/iclawagent/openclaw:v2" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.instance.upgrade");
    expect(row.outcome).toBe("success");
    expect(row.target_id).toBe("inst-1");
    expect(row.target_member_id).toBe("member-1");
    expect(row.changes.image_version).toEqual({
      before: null,
      after: "ghcr.io/iclawagent/openclaw:v2",
    });
  });

  it("member resolution failure degrades to target_member_id=null without blocking the operation", async () => {
    mockGetInstance.mockRejectedValue(new Error("Orchestrator 404: not found"));
    mockStopInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/inst-1/stop", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    expect(mockAuditInsert.mock.calls[0][0].target_member_id).toBeNull();
  });

  it("backoffice.instance.batch_upgrade writes one per-item row with target_member_id plus the aggregate row", async () => {
    mockUpgradeInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/batch-upgrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instanceIds: ["inst-1", "inst-2"], imageRef: "v2" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(3);
    const rows = mockAuditInsert.mock.calls.map((call) => call[0]);

    const itemRows = rows.filter((r) => r.target_type === "instance");
    expect(itemRows).toHaveLength(2);
    expect(itemRows.map((r) => [r.target_id, r.target_member_id, r.outcome])).toEqual([
      ["inst-1", "member-1", "success"],
      ["inst-2", "member-2", "success"],
    ]);
    for (const r of itemRows) {
      expect(r.action).toBe("backoffice.instance.batch_upgrade");
    }

    const aggregate = rows.find((r) => r.target_type === "instance_batch");
    expect(aggregate).toBeDefined();
    expect(aggregate.outcome).toBe("success");
    expect(aggregate.target_id).toBeNull();
    expect(aggregate.target_member_id).toBeNull();
    expect(aggregate.metadata.results).toEqual([
      { instanceId: "inst-1", ok: true },
      { instanceId: "inst-2", ok: true },
    ]);
  });

  it("backoffice.instance.batch_upgrade marks failed items outcome=failure and the aggregate outcome=partial", async () => {
    mockUpgradeInstance.mockImplementation((id: string) => {
      if (id === "inst-2") return Promise.reject(new Error("upstream_error"));
      return Promise.resolve({ ok: true });
    });

    const res = await app.request("/instances/batch-upgrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instanceIds: ["inst-1", "inst-2"], imageRef: "v2" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(3);
    const rows = mockAuditInsert.mock.calls.map((call) => call[0]);

    const failedItem = rows.find((r) => r.target_id === "inst-2");
    expect(failedItem.outcome).toBe("failure");
    expect(failedItem.target_member_id).toBe("member-2");

    const aggregate = rows.find((r) => r.target_type === "instance_batch");
    expect(aggregate.outcome).toBe("partial");
    const results = aggregate.metadata.results as Array<{
      instanceId: string;
      ok: boolean;
      error?: string;
    }>;
    expect(results.find((r) => r.instanceId === "inst-1")?.ok).toBe(true);
    expect(results.find((r) => r.instanceId === "inst-2")?.ok).toBe(false);
  });

  it("batch_upgrade with an unknown instance id still writes the per-item row with target_member_id=null", async () => {
    mockListAllInstances.mockResolvedValue([]);
    mockUpgradeInstance.mockResolvedValue({ ok: true });

    const res = await app.request("/instances/batch-upgrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instanceIds: ["inst-x"], imageRef: "v2" }),
    });

    expect(res.status).toBe(200);
    const itemRow = mockAuditInsert.mock.calls
      .map((call) => call[0])
      .find((r) => r.target_type === "instance");
    expect(itemRow.target_id).toBe("inst-x");
    expect(itemRow.target_member_id).toBeNull();
  });
});
