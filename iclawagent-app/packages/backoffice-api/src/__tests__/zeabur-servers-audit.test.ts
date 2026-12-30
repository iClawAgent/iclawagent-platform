import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockListZeaburServers,
  mockCreateZeaburServer,
  mockPatchZeaburServer,
  mockRetireZeaburServer,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockListZeaburServers: vi.fn(),
  mockCreateZeaburServer: vi.fn(),
  mockPatchZeaburServer: vi.fn(),
  mockRetireZeaburServer: vi.fn(),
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
  listZeaburServers: mockListZeaburServers,
  createZeaburServer: mockCreateZeaburServer,
  patchZeaburServer: mockPatchZeaburServer,
  retireZeaburServer: mockRetireZeaburServer,
}));

const { zeaburServersRouter } = await import("../routes/zeabur-servers.js");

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
app.route("/", zeaburServersRouter);

describe("Zeabur server routes — audit coverage (backoffice.zeabur_server.*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  it("backoffice.zeabur_server.create logs post-state fields only, no internal orchestrator env/token", async () => {
    mockCreateZeaburServer.mockResolvedValue({
      id: "server-1",
      code: "us-east-2",
      regionHint: "us-east",
      maxInstances: 50,
      status: "active",
    });

    const res = await app.request("/zeabur-servers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "us-east-2", regionHint: "us-east", maxInstances: 50 }),
    });

    expect(res.status).toBe(201);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.zeabur_server.create");
    expect(row.target_id).toBe("server-1");
    // P1 buildChange(undefined) normalization: `before` is present-as-null,
    // not silently dropped by JSON.stringify (Supabase-js insert serialization).
    expect(row.changes).toEqual({
      code: { before: null, after: "us-east-2" },
      region: { before: null, after: "us-east" },
      capacity: { before: null, after: 50 },
      status: { before: null, after: "active" },
    });

    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("ORCHESTRATOR_INTERNAL_TOKEN");
    expect(serialized).not.toContain("Bearer");
  });

  it("backoffice.zeabur_server.update logs post-state fields only (including labels)", async () => {
    mockPatchZeaburServer.mockResolvedValue({
      id: "server-1",
      code: "us-east-2",
      regionHint: "us-east",
      maxInstances: 75,
      status: "draining",
      notes: "capacity bump",
    });

    const res = await app.request("/zeabur-servers/server-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxInstances: 75, status: "draining" }),
    });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.zeabur_server.update");
    expect(row.target_id).toBe("server-1");
    expect(row.changes.capacity).toEqual({ before: null, after: 75 });
    expect(row.changes.status).toEqual({ before: null, after: "draining" });
    expect(row.changes.labels).toEqual({ before: null, after: "capacity bump" });
  });

  it("backoffice.zeabur_server.retire logs status + retired_at only", async () => {
    mockRetireZeaburServer.mockResolvedValue({ ok: true });

    const res = await app.request("/zeabur-servers/server-1/retire", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("backoffice.zeabur_server.retire");
    expect(row.target_id).toBe("server-1");
    expect(row.changedFields ?? row.changed_fields).toBeDefined();
    expect(row.changes.status).toEqual({ before: null, after: "retired" });
    expect(typeof row.changes.retired_at.after).toBe("string");
  });

  it("does not write an audit row when the orchestrator call fails (duplicate code)", async () => {
    mockCreateZeaburServer.mockRejectedValue(new Error("409 duplicate_code"));

    const res = await app.request("/zeabur-servers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "us-east-2" }),
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });
});
