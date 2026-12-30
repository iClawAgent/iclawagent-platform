import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFrom, mockInsert } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockInsert: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

const { writeBackofficeAudit } = await import("../services/audit-log.js");

const requestContext = {
  requestId: "req-1",
  sessionId: null,
  ipAddress: null as null,
  userAgent: "vitest",
};

describe("writeBackofficeAudit", () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockInsert.mockReset();
    mockFrom.mockReturnValue({ insert: mockInsert });
    mockInsert.mockResolvedValue({ error: null });
  });

  it("inserts an admin-actor row with actor_user_id_snapshot populated", async () => {
    await writeBackofficeAudit(
      { type: "admin", userId: "admin-1", supabaseUserId: null, email: "admin@example.com", role: "admin" },
      {
        action: "backoffice.member.update_status",
        outcome: "success",
        targetType: "member",
        targetId: "member-1",
        targetMemberId: "member-1",
        changedFields: ["status"],
        changes: { status: { before: "active", after: "disabled" } },
      },
      requestContext,
    );

    expect(mockFrom).toHaveBeenCalledWith("backoffice_audit_logs");
    const row = mockInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("admin");
    expect(row.actor_user_id).toBe("admin-1");
    expect(row.actor_user_id_snapshot).toBe("admin-1");
    expect(row.actor_supabase_user_id).toBeNull();
    expect(row.target_member_id).toBe("member-1");
    expect(row.category).toBe("member");
  });

  it("forces actor_user_id/snapshot null for a supabase_user denial row (Edge Case 6, migration CHECK parity)", async () => {
    await writeBackofficeAudit(
      { type: "supabase_user", userId: null, supabaseUserId: "supabase-user-1", email: null, role: null },
      {
        action: "backoffice.auth.denied",
        outcome: "denied",
        targetType: "route",
        target: { method: "PATCH", path: "/members/member-1" },
        metadata: { reason: "forbidden_not_admin" },
      },
      requestContext,
    );

    const row = mockInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("supabase_user");
    expect(row.actor_user_id).toBeNull();
    expect(row.actor_user_id_snapshot).toBeNull();
    expect(row.actor_supabase_user_id).toBe("supabase-user-1");
    expect(row.outcome).toBe("denied");
  });

  it("emits outcome=partial with sanitized sync summary metadata (Edge Case 4)", async () => {
    await writeBackofficeAudit(
      { type: "admin", userId: "admin-1", supabaseUserId: null, email: "admin@example.com", role: "admin" },
      {
        action: "backoffice.quota.override",
        outcome: "partial",
        targetType: "quota",
        targetId: "member-1",
        targetMemberId: "member-1",
        changedFields: ["daily_limit"],
        changes: { daily_limit: { before: 8, after: 100 } },
        metadata: { redisSync: true, instanceSync: false },
      },
      requestContext,
    );

    const row = mockInsert.mock.calls[0][0];
    expect(row.outcome).toBe("partial");
    expect(row.metadata).toEqual({ redisSync: true, instanceSync: false });
  });

  it("is fail-open: never throws when the insert rejects", async () => {
    mockInsert.mockRejectedValueOnce(new Error("supabase down"));

    await expect(
      writeBackofficeAudit(
        { type: "admin", userId: "admin-1", supabaseUserId: null, email: "admin@example.com", role: "admin" },
        { action: "backoffice.instance.force_stop", outcome: "success", targetType: "instance", targetId: "inst-1" },
        requestContext,
      ),
    ).resolves.toBeUndefined();
  });

  it("is fail-open: never throws when the insert returns a Supabase error object", async () => {
    mockInsert.mockResolvedValueOnce({ error: { message: "constraint violated" } });

    await expect(
      writeBackofficeAudit(
        { type: "admin", userId: "admin-1", supabaseUserId: null, email: "admin@example.com", role: "admin" },
        { action: "backoffice.instance.force_stop", outcome: "success", targetType: "instance", targetId: "inst-1" },
        requestContext,
      ),
    ).resolves.toBeUndefined();
  });
});
