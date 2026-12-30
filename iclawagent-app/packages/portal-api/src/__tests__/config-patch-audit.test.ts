import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockWritePortalAudit } = vi.hoisted(() => ({
  mockWritePortalAudit: vi.fn(),
}));

vi.mock("../services/audit-log.js", () => ({
  writePortalAudit: mockWritePortalAudit,
}));

const { emitConfigPatchAuditEvents } = await import("../services/config-patch-audit.js");

const actor = { type: "member" as const, memberId: "member-1", email: "member@example.com" };
const requestContext = {
  requestId: "req-1",
  sessionId: null,
  ipAddress: null,
  userAgent: "vitest",
};

const baseParams = {
  actor,
  memberId: "member-1",
  requestContext,
  syncResults: [],
  credentialAuditEvent: null,
  googleExistedBefore: false,
};

describe("emitConfigPatchAuditEvents — CONFIG_UPDATE_LLM branch (P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWritePortalAudit.mockResolvedValue(undefined);
  });

  it("emits portal.config.update_llm when llmProvider/llmAuthMode/llmModel change", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { llmProvider: "openai", llmAuthMode: "api_key", llmModel: "gpt-4o-mini" },
      beforeConfig: {
        llm_provider: "anthropic",
        llm_auth_mode: "oauth",
        llm_model: "claude-3",
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
    });

    expect(mockWritePortalAudit).toHaveBeenCalledTimes(1);
    const [actorArg, memberIdArg, input, ctxArg] = mockWritePortalAudit.mock.calls[0];
    expect(actorArg).toBe(actor);
    expect(memberIdArg).toBe("member-1");
    expect(input.action).toBe("portal.config.update_llm");
    expect(input.outcome).toBe("success");
    expect(input.targetType).toBe("member_config");
    expect(input.changedFields).toEqual(["llm_provider", "llm_auth_mode", "llm_model"]);
    expect(input.changes.llm_provider).toEqual({ before: "anthropic", after: "openai" });
    expect(input.changes.llm_auth_mode).toEqual({ before: "oauth", after: "api_key" });
    expect(input.changes.llm_model).toEqual({ before: "claude-3", after: "gpt-4o-mini" });
    expect(ctxArg).toBe(requestContext);
  });

  it("D11: colors outcome=success with metadata.upstreamSync='async', never partial, for fire-and-forget sync", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { llmProvider: "openai" },
      beforeConfig: { llm_provider: "anthropic", llm_auth_mode: "api_key", llm_model: "m", timezone: "t", preferred_language: "l" },
      syncResults: [{ op: "providerChange", ok: true }],
    });

    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.outcome).toBe("success");
    expect(input.metadata).toEqual({ upstreamSync: "async", syncOps: [{ op: "providerChange", ok: true }] });
  });

  it("does not emit portal.config.update_llm when no llm fields change", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { timezone: "UTC" },
      beforeConfig: { llm_provider: "anthropic", llm_auth_mode: "api_key", llm_model: "m", timezone: "t", preferred_language: "l" },
    });

    const actions = mockWritePortalAudit.mock.calls.map((call) => call[2].action);
    expect(actions).not.toContain("portal.config.update_llm");
  });

  it("uses null for a missing beforeConfig row (new member, no prior config)", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { llmModel: "gpt-4o-mini" },
      beforeConfig: null,
    });

    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.changes.llm_model).toEqual({ before: null, after: "gpt-4o-mini" });
  });
});

describe("emitConfigPatchAuditEvents — CONFIG_UPDATE_PREFERENCES branch (P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWritePortalAudit.mockResolvedValue(undefined);
  });

  it("emits portal.config.update_preferences when timezone/preferredLanguage change", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { timezone: "UTC", preferredLanguage: "en" },
      beforeConfig: {
        llm_provider: "anthropic",
        llm_auth_mode: "api_key",
        llm_model: "m",
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
    });

    expect(mockWritePortalAudit).toHaveBeenCalledTimes(1);
    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.action).toBe("portal.config.update_preferences");
    expect(input.outcome).toBe("success");
    expect(input.changedFields).toEqual(["timezone", "preferred_language"]);
    expect(input.changes.timezone).toEqual({ before: "Asia/Taipei", after: "UTC" });
    expect(input.changes.preferred_language).toEqual({ before: "zh-TW", after: "en" });
  });

  it("does not emit portal.config.update_preferences when no preference fields change", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { llmModel: "gpt-4o-mini" },
      beforeConfig: {
        llm_provider: "anthropic",
        llm_auth_mode: "api_key",
        llm_model: "m",
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
    });

    const actions = mockWritePortalAudit.mock.calls.map((call) => call[2].action);
    expect(actions).not.toContain("portal.config.update_preferences");
  });
});

describe("emitConfigPatchAuditEvents — GOOGLE_CONNECT/GOOGLE_DISCONNECT branch (D9, P1 gap fix)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWritePortalAudit.mockResolvedValue(undefined);
  });

  it("emits portal.google.connect with an absent->present secret_state transition", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { googleOAuthToken: "raw-google-oauth-token-value" },
      beforeConfig: null,
      googleExistedBefore: false,
    });

    expect(mockWritePortalAudit).toHaveBeenCalledTimes(1);
    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.action).toBe("portal.google.connect");
    expect(input.outcome).toBe("success");
    expect(input.targetType).toBe("member_config");
    expect(input.changedFields).toEqual(["google_oauth_token_enc"]);
    expect(input.changes.google_oauth_token_enc).toEqual({
      before: "absent",
      after: "present",
      redacted: true,
    });
    // Never emit the raw token value anywhere in the payload.
    expect(JSON.stringify(input)).not.toContain("raw-google-oauth-token-value");
  });

  it("emits portal.google.connect with a rotated transition when a token already existed", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { googleOAuthToken: "new-token" },
      beforeConfig: null,
      googleExistedBefore: true,
    });

    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.action).toBe("portal.google.connect");
    expect(input.changes.google_oauth_token_enc).toEqual({
      before: "present",
      after: "rotated",
      redacted: true,
    });
  });

  it("emits portal.google.disconnect with a cleared transition when the token is set to null", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { googleOAuthToken: null },
      beforeConfig: null,
      googleExistedBefore: true,
    });

    expect(mockWritePortalAudit).toHaveBeenCalledTimes(1);
    const input = mockWritePortalAudit.mock.calls[0][2];
    expect(input.action).toBe("portal.google.disconnect");
    expect(input.changes.google_oauth_token_enc).toEqual({
      before: "present",
      after: "cleared",
      redacted: true,
    });
  });

  it("does not emit a google audit event when googleOAuthToken is not in the request body", async () => {
    await emitConfigPatchAuditEvents({
      ...baseParams,
      body: { llmModel: "gpt-4o-mini" },
      beforeConfig: null,
    });

    const actions = mockWritePortalAudit.mock.calls.map((call) => call[2].action);
    expect(actions).not.toContain("portal.google.connect");
    expect(actions).not.toContain("portal.google.disconnect");
  });
});

describe("emitConfigPatchAuditEvents — D10: one event per changed resource, same request_id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWritePortalAudit.mockResolvedValue(undefined);
  });

  it("emits 4 separate correlated rows when config + preferences + credential + google all change in one request", async () => {
    await emitConfigPatchAuditEvents({
      actor,
      memberId: "member-1",
      requestContext,
      body: {
        llmProvider: "openai",
        timezone: "UTC",
        googleOAuthToken: "raw-token",
      },
      beforeConfig: {
        llm_provider: "anthropic",
        llm_auth_mode: "api_key",
        llm_model: "m",
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
      syncResults: [],
      credentialAuditEvent: {
        action: "portal.llm_credential.upsert",
        outcome: "success",
        provider: "openai",
        changedFields: ["api_key_enc"],
        changes: { api_key_enc: { before: "absent", after: "present", redacted: true } },
      },
      googleExistedBefore: false,
    });

    expect(mockWritePortalAudit).toHaveBeenCalledTimes(4);
    const actions = mockWritePortalAudit.mock.calls.map((call) => call[2].action);
    expect(actions).toEqual([
      "portal.config.update_llm",
      "portal.config.update_preferences",
      "portal.llm_credential.upsert",
      "portal.google.connect",
    ]);
    // Every emitted row shares the same request_id-carrying requestContext
    // for correlation (D10) — no composite events.
    for (const call of mockWritePortalAudit.mock.calls) {
      expect(call[3]).toBe(requestContext);
    }
  });
});
