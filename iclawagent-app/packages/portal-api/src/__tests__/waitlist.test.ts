import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockUpsertSelect, mockReselect, mockAuditInsert } = vi.hoisted(() => ({
  mockUpsertSelect: vi.fn(),
  mockReselect: vi.fn(),
  mockAuditInsert: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "waitlist_entries") {
        return {
          upsert: () => ({ select: () => mockUpsertSelect() }),
          select: () => ({ eq: () => ({ maybeSingle: () => mockReselect() }) }),
        };
      }
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { waitlistRouter } = await import("../routes/waitlist.js");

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
app.route("/", waitlistRouter);

describe("POST /waitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("FR-1: flag off -> 409 waitlist_disabled, no DB call", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_disabled");
    expect(mockUpsertSelect).not.toHaveBeenCalled();
  });

  it("FR-2: first apply -> 201 pending + audit row inserted", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockUpsertSelect.mockResolvedValue({
      data: [{ member_id: "member-1", status: "pending", applied_at: "2026-07-27T00:00:00Z" }],
      error: null,
    });

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("pending");
    expect(body.appliedAt).toBe("2026-07-27T00:00:00Z");

    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.waitlist.apply");
    expect(row.changes.status).toEqual({ before: null, after: "pending" });
  });

  it("FR-2 / E1: repeat apply (still pending) -> 200 with current status, no new audit row", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockUpsertSelect.mockResolvedValue({ data: [], error: null });
    mockReselect.mockResolvedValue({
      data: { member_id: "member-1", status: "pending", applied_at: "2026-07-27T00:00:00Z" },
      error: null,
    });

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("pending");
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("E-B / D19: approved member re-applies -> 200 approved, approved_at/approved_by unchanged, NO audit row", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockUpsertSelect.mockResolvedValue({ data: [], error: null });
    mockReselect.mockResolvedValue({
      data: {
        member_id: "member-1",
        status: "approved",
        applied_at: "2026-07-27T00:00:00Z",
        approved_at: "2026-07-27T01:00:00Z",
        approved_by: "admin-1",
      },
      error: null,
    });

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("approved");
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("E10: FK violation (23503, no members row) -> 404 member_not_found", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockUpsertSelect.mockResolvedValue({ data: null, error: { code: "23503", message: "fk violation" } });

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("member_not_found");
    expect(mockAuditInsert).not.toHaveBeenCalled();
  });

  it("unexpected DB error -> 500 internal_server_error", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockUpsertSelect.mockResolvedValue({ data: null, error: { code: "XXOOO", message: "boom" } });

    const res = await app.request("/waitlist", { method: "POST" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("internal_server_error");
  });
});
