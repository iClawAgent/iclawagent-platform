import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockFrom,
  mockRedisGet,
  mockGetCodexOAuthStatus,
  mockStartDeviceCode,
  mockPollDeviceCode,
  mockSyncApiKeyRotation,
  mockSyncModelChange,
  mockSyncProviderChange,
  mockSyncAuthModeChange,
  mockSyncCodexOAuthTokens,
  mockClearCodexOAuthTokens,
  mockUpsertLlmCredential,
  mockDeleteLlmCredential,
  mockGetLlmCredential,
  mockListLlmCredentialStatuses,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisGet: vi.fn(),
  mockGetCodexOAuthStatus: vi.fn(),
  mockStartDeviceCode: vi.fn(),
  mockPollDeviceCode: vi.fn(),
  mockSyncApiKeyRotation: vi.fn(),
  mockSyncModelChange: vi.fn(),
  mockSyncProviderChange: vi.fn(),
  mockSyncAuthModeChange: vi.fn(),
  mockSyncCodexOAuthTokens: vi.fn(),
  mockClearCodexOAuthTokens: vi.fn(),
  mockUpsertLlmCredential: vi.fn(),
  mockDeleteLlmCredential: vi.fn(),
  mockGetLlmCredential: vi.fn(),
  mockListLlmCredentialStatuses: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    get: mockRedisGet,
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  getCodexOAuthStatus: mockGetCodexOAuthStatus,
}));

vi.mock("../services/device-code.js", () => ({
  startDeviceCode: mockStartDeviceCode,
  pollDeviceCode: mockPollDeviceCode,
}));

vi.mock("../services/config-sync.js", () => ({
  syncApiKeyRotation: mockSyncApiKeyRotation,
  syncModelChange: mockSyncModelChange,
  syncProviderChange: mockSyncProviderChange,
  syncAuthModeChange: mockSyncAuthModeChange,
  syncCodexOAuthTokens: mockSyncCodexOAuthTokens,
  clearCodexOAuthTokens: mockClearCodexOAuthTokens,
}));

vi.mock("../services/crypto.js", () => ({
  encrypt: vi.fn((value: string) => value),
  decrypt: vi.fn((value: string) => value),
}));

vi.mock("../services/llm-credentials.js", () => ({
  upsertLlmCredential: mockUpsertLlmCredential,
  deleteLlmCredential: mockDeleteLlmCredential,
  getLlmCredential: mockGetLlmCredential,
  listLlmCredentialStatuses: mockListLlmCredentialStatuses,
}));

const { memberRouter } = await import("../routes/members.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  await next();
});
app.route("/", memberRouter);

function buildMemberConfigQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data }),
      }),
    }),
  };
}

function buildMutableMemberConfigQuery(options: {
  data: unknown;
  onUpdate?: (payload: unknown) => void;
}) {
  return {
    update: (payload: unknown) => {
      options.onUpdate?.(payload);
      return {
        eq: () => Promise.resolve({ error: null }),
      };
    },
    upsert: (payload: unknown) => {
      return {
        select: () => ({
          single: () => Promise.resolve({ data: payload }),
        }),
      };
    },
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: options.data }),
      }),
    }),
  };
}

function buildInstancesQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        neq: () => ({
          order: () => ({
            limit: () => ({
              maybeSingle: () => Promise.resolve({ data }),
            }),
          }),
        }),
      }),
    }),
  };
}

function buildOnboardingStateQuery(options?: {
  existing?: unknown;
  onInsert?: (payload: unknown) => void;
  onUpdate?: (payload: unknown) => void;
}) {
  const existing = options?.existing ?? null;

  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: existing }),
      }),
    }),
    insert: (payload: unknown) => {
      options?.onInsert?.(payload);
      return {
        select: () => ({
          single: () => Promise.resolve({ data: payload }),
        }),
      };
    },
    update: (payload: unknown) => {
      options?.onUpdate?.(payload);
      return {
        eq: () => ({
          select: () => ({
            single: () =>
              Promise.resolve({
                data: {
                  ...((existing as Record<string, unknown> | null) ?? {}),
                  ...(payload as Record<string, unknown>),
                },
              }),
          }),
        }),
      };
    },
    upsert: (payload: unknown) => {
      options?.onUpdate?.(payload);
      return {
        select: () => ({
          single: () =>
            Promise.resolve({
              data: {
                ...((existing as Record<string, unknown> | null) ?? {}),
                ...(payload as Record<string, unknown>),
              },
            }),
        }),
      };
    },
  };
}

describe("member config route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStartDeviceCode.mockResolvedValue({});
    mockPollDeviceCode.mockResolvedValue({ status: "pending" });
    mockSyncApiKeyRotation.mockResolvedValue(undefined);
    mockSyncModelChange.mockResolvedValue(undefined);
    mockSyncProviderChange.mockResolvedValue(undefined);
    mockUpsertLlmCredential.mockResolvedValue(undefined);
    mockDeleteLlmCredential.mockResolvedValue(undefined);
    mockGetLlmCredential.mockResolvedValue(null);
    mockListLlmCredentialStatuses.mockResolvedValue([]);
  });

  it("keeps codex OAuth pending until a connected signal exists", async () => {
    mockRedisGet
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockGetCodexOAuthStatus.mockResolvedValue({
      authMode: "codex_oauth",
      connected: false,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMemberConfigQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "codex_oauth",
          llm_model: "gpt-4o",
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery({
          id: "inst-1",
          status: "running",
          created_at: "2026-03-25T00:00:00Z",
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.llmAuthMode).toBe("codex_oauth");
    expect(body.codexOAuthStatus).toBe("pending");
  });

  it("treats deferred codex tokens as pending (not connected) without a running sidecar confirmation", async () => {
    mockRedisGet.mockResolvedValueOnce(null);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMemberConfigQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "codex_oauth",
          llm_model: "gpt-4o",
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery(null);
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.codexOAuthStatus).toBe("pending");
    expect(mockGetCodexOAuthStatus).not.toHaveBeenCalled();
  });

  it("resolves codex status to connected only when sidecar reports token+auth_mode match", async () => {
    mockRedisGet.mockResolvedValueOnce(null);
    mockGetCodexOAuthStatus.mockResolvedValue({
      authMode: "codex_oauth",
      connected: true,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMemberConfigQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "codex_oauth",
          llm_model: "gpt-4o",
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery({
          id: "inst-1",
          status: "running",
          created_at: "2026-03-25T00:00:00Z",
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.codexOAuthStatus).toBe("connected");
  });

  it("persists onboarding progress after config save without durably completing Step 1", async () => {
    let updatedConfigPayload: Record<string, unknown> | null = null;
    let insertedOnboardingState: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-pro",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
          onUpdate: (payload) => {
            updatedConfigPayload = payload as Record<string, unknown>;
          },
        });
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          onInsert: (payload) => {
            insertedOnboardingState = payload as Record<string, unknown>;
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        llmProvider: "google",
        llmModel: "gemini-2.0-pro",
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.syncStatus).toBe("ok");
    expect(updatedConfigPayload).toMatchObject({
      llm_provider: "google",
      llm_model: "gemini-2.0-pro",
    });
    expect(insertedOnboardingState).toMatchObject({
      member_id: "member-1",
      status: "in_progress",
      current_step: "llm",
      llm_provider: "google",
      llm_auth_mode: "platform",
      llm_model: "gemini-2.0-pro",
      llm_completed_at: null,
    });
    expect(mockSyncProviderChange).toHaveBeenCalledWith("member-1", "google");
    expect(mockSyncModelChange).toHaveBeenCalledWith("member-1");
  });

  it("upserts openai credential, pre-warms sidecar, returns llm_byok_providers with status set", async () => {
    mockListLlmCredentialStatuses.mockResolvedValue([
      { provider: "openai", status: "set", updated_at: "2026-05-30T00:00:00Z" },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gpt-4o-mini",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        llmCredentials: { provider: "openai", apiKey: "sk-openai-test" },
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(mockUpsertLlmCredential).toHaveBeenCalledWith(
      "member-1",
      "openai",
      "sk-openai-test",
      expect.objectContaining({ baseUrl: undefined }),
    );
    // Active provider matches — sidecar pre-warm triggered
    expect(mockSyncApiKeyRotation).toHaveBeenCalled();
    // Response includes llm_byok_providers with openai status set
    expect(Array.isArray(body.llmByokProviders)).toBe(true);
    const providers = body.llmByokProviders as Array<{ provider: string; status: string }>;
    expect(providers.some((p) => p.provider === "openai" && p.status === "set")).toBe(true);
  });

  it("allows anthropic credential upsert (byokSupported: true — contract tests now pass)", async () => {
    // anthropic.byokSupported = true after contract tests in anthropic-relay.test.ts passed.
    mockListLlmCredentialStatuses.mockResolvedValue([
      { provider: "anthropic", status: "set", updated_at: "2026-06-09T00:00:00Z" },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "openai",
            llm_auth_mode: "api_key",
            llm_model: "gpt-4o-mini",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        llmCredentials: { provider: "anthropic", apiKey: "sk-ant-test" },
      }),
    });

    expect(res.status).toBe(200);
    expect(mockUpsertLlmCredential).toHaveBeenCalledWith(
      "member-1",
      "anthropic",
      "sk-ant-test",
      expect.objectContaining({ baseUrl: undefined }),
    );
  });

  it("rejects deepseek credential upsert because byokSupported is false (still blocked)", async () => {
    // deepseek.byokSupported = false — Portal gate blocks upsert until contract tests pass.
    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        llmCredentials: { provider: "deepseek", apiKey: "sk-deepseek-test" },
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("byok_not_supported_for_provider");
    expect(body.provider).toBe("deepseek");
    expect(mockUpsertLlmCredential).not.toHaveBeenCalled();
  });

  it("rejects llmProvider switch to openai when no credential stored", async () => {
    // Tests the missing_byok_for_provider guard using openai (byokSupported: true).
    mockGetLlmCredential.mockResolvedValue(null); // no key for openai
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "openai" }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("missing_byok_for_provider");
    expect(body.provider).toBe("openai");
  });

  it("rejects unknown llmProvider before updating config", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "openai",
            llm_auth_mode: "platform",
            llm_model: "gpt-4o-mini",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
          onUpdate: () => {
            throw new Error("should not update");
          },
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "made-up-provider" }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("unsupported_provider");
    expect(body.provider).toBe("made-up-provider");
    expect(mockGetLlmCredential).not.toHaveBeenCalled();
  });

  it("rejects llmProvider switch to blocked provider (deepseek, byokSupported: false)", async () => {
    mockGetLlmCredential.mockResolvedValue(null);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "deepseek" }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("byok_not_supported_for_provider");
    expect(body.provider).toBe("deepseek");
    expect(mockGetLlmCredential).not.toHaveBeenCalled();
  });

  it("allows llmProvider switch to anthropic when credential exists (byokSupported: true)", async () => {
    mockGetLlmCredential.mockResolvedValue({
      apiKey: "sk-ant-test",
      baseUrl: undefined,
    });
    mockListLlmCredentialStatuses.mockResolvedValue([
      { provider: "anthropic", status: "set", updated_at: "2026-06-09T00:00:00Z" },
    ]);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "openai",
            llm_auth_mode: "api_key",
            llm_model: "gpt-4o-mini",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "anthropic" }),
    });

    expect(res.status).toBe(200);
    expect(mockSyncProviderChange).toHaveBeenCalledWith("member-1", "anthropic");
  });

  it("rejects llmProvider switch to anthropic when no credential stored (missing_byok_for_provider)", async () => {
    mockGetLlmCredential.mockResolvedValue(null);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "openai",
            llm_auth_mode: "api_key",
            llm_model: "gpt-4o-mini",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "anthropic" }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("missing_byok_for_provider");
    expect(body.provider).toBe("anthropic");
    expect(mockSyncProviderChange).not.toHaveBeenCalled();
  });

  it("allows llmProvider switch to google platform flow without BYOK credential", async () => {
    mockGetLlmCredential.mockResolvedValue(null);
    mockListLlmCredentialStatuses.mockResolvedValue([]);
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMutableMemberConfigQuery({
          data: {
            member_id: "member-1",
            llm_provider: "openai",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            google_oauth_token_enc: null,
            timezone: "Asia/Taipei",
            preferred_language: "en",
          },
        });
      }
      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ llmProvider: "google" }),
    });

    expect(res.status).toBe(200);
    expect(mockSyncProviderChange).toHaveBeenCalledWith("member-1", "google");
  });

  it("rejects deleting the active provider key", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: { llm_provider: "openai" } }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
          upsert: () => ({
            select: () => ({
              single: () => Promise.resolve({ data: { llm_provider: "openai" } }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/me/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        llmCredentials: { provider: "openai", apiKey: null },
      }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("cannot_delete_active_provider_key");
  });
});
