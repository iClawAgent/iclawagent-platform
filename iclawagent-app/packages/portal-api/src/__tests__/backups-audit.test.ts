import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockListInstances,
  mockCreateBackup,
  mockDeleteBackup,
  mockRestoreBackup,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockListInstances: vi.fn(),
  mockCreateBackup: vi.fn(),
  mockDeleteBackup: vi.fn(),
  mockRestoreBackup: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({ single: () => Promise.resolve({ data: { plan: "plus" }, error: null }) }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  listInstances: mockListInstances,
  createBackup: mockCreateBackup,
  deleteBackup: mockDeleteBackup,
  restoreBackup: mockRestoreBackup,
}));

const { backupRouter } = await import("../routes/backups.js");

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
app.route("/", backupRouter);

const runningInstance = { id: "inst-1", status: "running" };

describe("Backup routes — audit coverage (portal.backup.*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockListInstances.mockResolvedValue([runningInstance]);
  });

  it("portal.backup.create logs label + status transition", async () => {
    mockCreateBackup.mockResolvedValue({
      id: "backup-1",
      label: "nightly",
      status: "creating",
    });

    const res = await app.request("/backups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "nightly" }),
    });

    expect(res.status).toBe(202);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.backup.create");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("backup");
    expect(row.target_id).toBe("backup-1");
    expect(row.changes.label).toEqual({ before: null, after: "nightly" });
    expect(row.changes.status).toEqual({ before: null, after: "creating" });
  });

  it("does not write an audit row when create fails (no running instance)", async () => {
    mockListInstances.mockResolvedValue([]);

    const res = await app.request("/backups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("portal.backup.delete logs a 'deleting' status transition", async () => {
    mockDeleteBackup.mockResolvedValue(undefined);

    const res = await app.request("/backups/backup-1", { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.backup.delete");
    expect(row.outcome).toBe("success");
    expect(row.target_type).toBe("backup");
    expect(row.target_id).toBe("backup-1");
    expect(row.changes.status).toEqual({ before: null, after: "deleting" });
  });

  it("portal.backup.restore logs outcome=success when the restore accepts", async () => {
    mockRestoreBackup.mockResolvedValue({ ok: true });

    const res = await app.request("/backups/backup-1/restore", { method: "POST" });

    expect(res.status).toBe(202);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.backup.restore");
    expect(row.outcome).toBe("success");
    expect(row.changes.restore_status).toEqual({ before: null, after: "restoring" });
  });

  it("portal.backup.restore logs outcome=failure when result.ok is false", async () => {
    mockRestoreBackup.mockResolvedValue({ ok: false });

    const res = await app.request("/backups/backup-1/restore", { method: "POST" });

    expect(res.status).toBe(202);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.backup.restore");
    expect(row.outcome).toBe("failure");
    expect(row.changes.restore_status).toEqual({ before: null, after: "failed" });
  });
});
