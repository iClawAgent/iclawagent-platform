import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFrom, mockInsert } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockInsert: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

const { writePortalAudit } = await import("../services/audit-log.js");

const requestContext = {
  requestId: "req-1",
  sessionId: null,
  ipAddress: null as null,
  userAgent: "vitest",
};

describe("writePortalAudit", () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockInsert.mockReset();
    mockFrom.mockReturnValue({ insert: mockInsert });
    mockInsert.mockResolvedValue({ error: null });
  });

  it("inserts a row with actor/target/schema defaults", async () => {
    await writePortalAudit(
      { type: "member", memberId: "member-1", email: "member@example.com" },
      "member-1",
      {
        action: "portal.config.update_llm",
        outcome: "success",
        targetType: "member_config",
        targetId: "member-1",
        changedFields: ["llm_provider"],
        changes: { llm_provider: { before: "anthropic", after: "openai" } },
      },
      requestContext,
    );

    expect(mockFrom).toHaveBeenCalledWith("portal_audit_logs");
    const row = mockInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.config.update_llm");
    expect(row.category).toBe("config");
    expect(row.outcome).toBe("success");
    expect(row.actor_type).toBe("member");
    expect(row.actor_member_id).toBe("member-1");
    expect(row.member_id_snapshot).toBe("member-1");
    expect(row.member_email_snapshot).toBe("member@example.com");
    expect(row.schema_version).toBe(1);
    expect(row.source).toBe("portal-api");
    expect(row.request_id).toBe("req-1");
    expect(row.ip_address).toBeNull();
  });

  it("normalizes an empty-string actor email to null (Edge Case 7)", async () => {
    await writePortalAudit(
      { type: "member", memberId: "member-1", email: "" },
      "member-1",
      { action: "portal.member.update_profile", outcome: "success", targetType: "member" },
      requestContext,
    );

    const row = mockInsert.mock.calls[0][0];
    expect(row.actor_email).toBeNull();
    expect(row.member_email_snapshot).toBeNull();
  });

  it("sets actor_member_id null for payment_provider actor", async () => {
    await writePortalAudit(
      { type: "payment_provider", memberId: null, email: null },
      "member-1",
      {
        action: "portal.subscription.webhook_update",
        outcome: "success",
        targetType: "subscription",
        targetId: "member-1",
        source: "payment-webhook",
      },
      requestContext,
    );

    const row = mockInsert.mock.calls[0][0];
    expect(row.actor_type).toBe("payment_provider");
    expect(row.actor_member_id).toBeNull();
    expect(row.source).toBe("payment-webhook");
  });

  it("never emits a substring of runtime/network secrets in the insert payload", async () => {
    await writePortalAudit(
      { type: "member", memberId: "member-1", email: "member@example.com" },
      "member-1",
      {
        action: "portal.telegram.byob_setup",
        outcome: "success",
        targetType: "member_telegram_bot",
        targetId: "member-1",
        changedFields: ["status", "bot_username", "bot_token"],
        changes: {
          status: { before: undefined, after: "active" },
          bot_username: { before: undefined, after: "my_bot" },
          bot_token: { before: "absent", after: "present", redacted: true },
        },
      },
      requestContext,
    );

    const row = mockInsert.mock.calls[0][0];
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("GATEKEEPER_WEBHOOK_BASE");
    expect(serialized).not.toContain("/wh/");
    expect(serialized).not.toContain("webhook_secret");
  });

  it("is fail-open: never throws when the insert rejects", async () => {
    mockInsert.mockRejectedValueOnce(new Error("supabase down"));

    await expect(
      writePortalAudit(
        { type: "member", memberId: "member-1", email: "member@example.com" },
        "member-1",
        { action: "portal.instance.stop", outcome: "success", targetType: "instance", targetId: "inst-1" },
        requestContext,
      ),
    ).resolves.toBeUndefined();
  });

  it("is fail-open: never throws when the insert returns a Supabase error object", async () => {
    mockInsert.mockResolvedValueOnce({ error: { message: "constraint violated" } });

    await expect(
      writePortalAudit(
        { type: "member", memberId: "member-1", email: "member@example.com" },
        "member-1",
        { action: "portal.instance.stop", outcome: "success", targetType: "instance", targetId: "inst-1" },
        requestContext,
      ),
    ).resolves.toBeUndefined();
  });
});
