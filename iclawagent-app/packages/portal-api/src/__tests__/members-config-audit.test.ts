import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockAuditInsert,
  mockUpsertLlmCredential,
  mockDeleteLlmCredential,
  mockGetLlmCredential,
  mockSyncApiKeyRotation,
} = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockUpsertLlmCredential: vi.fn(),
  mockDeleteLlmCredential: vi.fn(),
  mockGetLlmCredential: vi.fn(),
  mockSyncApiKeyRotation: vi.fn(),
}));

const memberConfigRow = {
  member_id: "member-1",
  llm_provider: "openai",
  llm_auth_mode: "api_key",
  llm_model: "gpt-4o-mini",
  google_oauth_token_enc: null,
  timezone: "Asia/Taipei",
  preferred_language: "zh-TW",
};

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({ single: () => Promise.resolve({ data: memberConfigRow, error: null }) }),
          }),
          upsert: () => ({ eq: () => Promise.resolve({ error: null }) }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

vi.mock("../services/config-sync.js", () => ({
  syncApiKeyRotation: mockSyncApiKeyRotation,
  syncModelChange: vi.fn().mockResolvedValue(undefined),
  syncProviderChange: vi.fn().mockResolvedValue(undefined),
  syncAuthModeChange: vi.fn().mockResolvedValue(undefined),
  syncCodexOAuthTokens: vi.fn(),
  clearCodexOAuthTokens: vi.fn(),
}));

vi.mock("../services/device-code.js", () => ({
  startDeviceCode: vi.fn(),
  pollDeviceCode: vi.fn(),
}));

vi.mock("../services/member-config-state.js", () => ({
  buildPortalMemberConfigResponse: vi.fn().mockResolvedValue({ memberId: "member-1" }),
}));

vi.mock("../services/member-onboarding-state.js", () => ({
  getMemberOnboardingState: vi.fn().mockResolvedValue(null),
  patchMemberOnboardingState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/llm-credentials.js", () => ({
  upsertLlmCredential: mockUpsertLlmCredential,
  deleteLlmCredential: mockDeleteLlmCredential,
  getLlmCredential: mockGetLlmCredential,
  listLlmCredentialStatuses: vi.fn().mockResolvedValue([]),
}));

vi.mock("../services/crypto.js", () => ({
  encrypt: vi.fn((value: string) => value),
  decrypt: vi.fn((value: string) => value),
}));

const { memberRouter } = await import("../routes/members.js");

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
app.route("/", memberRouter);

describe("PATCH /members/me/config — BYOK credential audit (Edge Case 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockUpsertLlmCredential.mockResolvedValue(undefined);
    mockSyncApiKeyRotation.mockResolvedValue(undefined);
  });

  it("emits portal.llm_credential.upsert with a 'present' transition when no prior credential exists", async () => {
    mockGetLlmCredential.mockResolvedValue(null);

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmCredentials: { provider: "openai", apiKey: "sk-new" } }),
    });

    expect(res.status).toBe(200);
    const credentialRow = mockAuditInsert.mock.calls.find(
      (call) => call[0].action === "portal.llm_credential.upsert",
    )?.[0];
    expect(credentialRow).toBeDefined();
    expect(credentialRow.target_type).toBe("member_llm_credential");
    expect(credentialRow.target_id).toBe("openai");
    expect(credentialRow.changes.api_key_enc).toEqual({
      before: "absent",
      after: "present",
      redacted: true,
    });
  });

  it("emits portal.llm_credential.rotate with a 'rotated' transition when a prior credential exists", async () => {
    mockGetLlmCredential.mockResolvedValue({ apiKey: "sk-old" });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmCredentials: { provider: "openai", apiKey: "sk-new" } }),
    });

    expect(res.status).toBe(200);
    const credentialRow = mockAuditInsert.mock.calls.find(
      (call) => call[0].action === "portal.llm_credential.rotate",
    )?.[0];
    expect(credentialRow).toBeDefined();
    expect(credentialRow.changes.api_key_enc).toEqual({
      before: "present",
      after: "rotated",
      redacted: true,
    });
  });

  it("emits outcome=failure for the 409 cannot_delete_active_provider_key branch", async () => {
    mockGetLlmCredential.mockResolvedValue({ apiKey: "sk-old" });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmCredentials: { provider: "openai", apiKey: null } }),
    });

    expect(res.status).toBe(409);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.llm_credential.delete");
    expect(row.outcome).toBe("failure");
    expect(mockDeleteLlmCredential).not.toHaveBeenCalled();
  });

  it("never emits a raw api key value in the audit payload", async () => {
    mockGetLlmCredential.mockResolvedValue(null);

    await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmCredentials: { provider: "openai", apiKey: "sk-super-secret" } }),
    });

    const serialized = JSON.stringify(mockAuditInsert.mock.calls);
    expect(serialized).not.toContain("sk-super-secret");
  });
});
