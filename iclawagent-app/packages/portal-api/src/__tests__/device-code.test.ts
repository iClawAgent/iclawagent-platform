import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFrom,
  mockRedisGet,
  mockRedisDel,
  mockRedisSet,
  mockSyncCodexOAuthTokens,
  mockSyncModelChange,
  mockGetMemberOnboardingState,
  mockPatchMemberOnboardingState,
  mockResolveCodexOAuthStatus,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisGet: vi.fn(),
  mockRedisDel: vi.fn(),
  mockRedisSet: vi.fn(),
  mockSyncCodexOAuthTokens: vi.fn(),
  mockSyncModelChange: vi.fn(),
  mockGetMemberOnboardingState: vi.fn(),
  mockPatchMemberOnboardingState: vi.fn(),
  mockResolveCodexOAuthStatus: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    get: mockRedisGet,
    del: mockRedisDel,
    set: mockRedisSet,
  }),
}));

vi.mock("../services/config-sync.js", () => ({
  syncCodexOAuthTokens: mockSyncCodexOAuthTokens,
  syncModelChange: mockSyncModelChange,
}));

vi.mock("../services/member-onboarding-state.js", () => ({
  getMemberOnboardingState: mockGetMemberOnboardingState,
  patchMemberOnboardingState: mockPatchMemberOnboardingState,
}));

vi.mock("../services/member-config-state.js", () => ({
  resolveCodexOAuthStatus: mockResolveCodexOAuthStatus,
}));

const { pollDeviceCode } = await import("../services/device-code.js");

const SAMPLE_MEMBER_CONFIG = {
  member_id: "member-1",
  llm_provider: "openai",
  llm_auth_mode: "codex_oauth",
  llm_model: "gpt-4o",
  llm_api_key_enc: null,
  google_oauth_token_enc: null,
  timezone: "Asia/Taipei",
  preferred_language: "en",
};

function buildMemberConfigTable(options?: {
  onUpdate?: (payload: unknown) => void;
  selectData?: unknown;
}) {
  return {
    update: (payload: unknown) => {
      options?.onUpdate?.(payload);
      return {
        eq: () => Promise.resolve({ error: null }),
      };
    },
    select: () => ({
      eq: () => ({
        single: () =>
          Promise.resolve({ data: options?.selectData ?? SAMPLE_MEMBER_CONFIG }),
      }),
    }),
  };
}

function mockDeviceAuthFetches() {
  const fetchMock = vi.mocked(fetch);
  fetchMock
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          authorization_code: "auth-code",
          code_verifier: "code-verifier",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "access-token",
          refresh_token: "refresh-token",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
}

describe("device code completion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENAI_CLIENT_ID", "client-id");
    vi.stubGlobal("fetch", vi.fn());
    mockGetMemberOnboardingState.mockResolvedValue({
      member_id: "member-1",
      status: "in_progress",
      current_step: "llm",
      llm_provider: "openai",
      llm_auth_mode: "codex_oauth",
      llm_model: "gpt-4o",
      telegram_mode: "platform",
      llm_completed_at: null,
      instance_requested_at: "2026-03-25T00:00:00Z",
      instance_ready_at: "2026-03-25T00:01:00Z",
      telegram_linked_at: null,
      completed_at: null,
      cleaned_up_at: null,
      cleanup_action: null,
      cleanup_reason: null,
      created_at: "2026-03-25T00:00:00Z",
      updated_at: "2026-03-25T00:01:00Z",
    });
    mockSyncCodexOAuthTokens.mockResolvedValue(undefined);
    mockSyncModelChange.mockResolvedValue(undefined);
    // Default: poll lock is acquired (SET nx returns "OK").
    mockRedisSet.mockResolvedValue("OK");
    mockRedisGet.mockResolvedValue(
      JSON.stringify({
        deviceAuthId: "device-auth-id",
        userCode: "USER-CODE",
        verificationUrl: "https://auth.openai.com/codex/device",
        interval: 5,
        expiresAt: "2099-03-25T00:10:00Z",
        memberId: "member-1",
      }),
    );
  });

  it("returns completed+connected and advances onboarding when sidecar confirms activation", async () => {
    let updatedConfigPayload: Record<string, unknown> | null = null;

    mockResolveCodexOAuthStatus.mockResolvedValue("connected");
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return buildMemberConfigTable({
          onUpdate: (payload) => {
            updatedConfigPayload = payload as Record<string, unknown>;
          },
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({
      status: "completed",
      codexOAuthStatus: "connected",
    });
    expect(updatedConfigPayload).toMatchObject({
      llm_auth_mode: "codex_oauth",
    });
    expect(mockSyncCodexOAuthTokens).toHaveBeenCalledWith("member-1", {
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600,
    });
    expect(mockSyncModelChange).toHaveBeenCalledWith("member-1");
    expect(mockPatchMemberOnboardingState).toHaveBeenCalledWith(
      "member-1",
      expect.objectContaining({
        status: "in_progress",
        current_step: "telegram",
        llm_auth_mode: "codex_oauth",
        llm_completed_at: expect.any(String),
      }),
      expect.any(Object),
    );
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:member-1");
  });

  it("returns completed+pending without advancing onboarding when sidecar has not confirmed", async () => {
    mockResolveCodexOAuthStatus.mockResolvedValue("pending");
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") return buildMemberConfigTable();
      throw new Error(`Unexpected table: ${table}`);
    });

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({
      status: "completed",
      codexOAuthStatus: "pending",
    });
    expect(mockPatchMemberOnboardingState).not.toHaveBeenCalled();
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:member-1");
  });

  it("returns completed+pending when activation sync fails (deferred) and does not advance onboarding", async () => {
    mockSyncCodexOAuthTokens.mockRejectedValue(new Error("no_running_instance"));
    mockResolveCodexOAuthStatus.mockResolvedValue("pending");
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") return buildMemberConfigTable();
      throw new Error(`Unexpected table: ${table}`);
    });

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({
      status: "completed",
      codexOAuthStatus: "pending",
    });
    expect(mockPatchMemberOnboardingState).not.toHaveBeenCalled();
  });

  it("returns completed+pending and does not advance onboarding when Step 6 Supabase select throws", async () => {
    mockResolveCodexOAuthStatus.mockResolvedValue("pending");

    // Step 4 (update) uses the first mockImplementationOnce call.
    // Step 6 (select) uses the second, which rejects.
    mockFrom
      .mockImplementationOnce((table: string) => {
        if (table === "member_configs") return buildMemberConfigTable();
        throw new Error(`Unexpected table: ${table}`);
      })
      .mockImplementationOnce((_table: string) => ({
        select: () => ({
          eq: () => ({
            single: () => Promise.reject(new Error("db_connection_error")),
          }),
        }),
      }));

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "completed", codexOAuthStatus: "pending" });
    expect(mockPatchMemberOnboardingState).not.toHaveBeenCalled();
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:member-1");
  });

  it("returns completed+pending and does not advance onboarding when resolveCodexOAuthStatus throws", async () => {
    mockResolveCodexOAuthStatus.mockRejectedValue(new Error("orchestrator_unavailable"));
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") return buildMemberConfigTable();
      throw new Error(`Unexpected table: ${table}`);
    });

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "completed", codexOAuthStatus: "pending" });
    expect(mockPatchMemberOnboardingState).not.toHaveBeenCalled();
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:member-1");
  });

  it("deletes the session and returns error when Step 4 auth-mode persist throws (consumed code must not strand the member)", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") {
        return {
          update: () => ({
            eq: () => Promise.reject(new Error("supabase_unavailable")),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "error", error: "config_update_failed" });
    // Session must be cleared so the next poll does not loop on "pending".
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:member-1");
    // A failed activation must NOT persist a "completed" marker.
    expect(mockRedisSet).not.toHaveBeenCalledWith(
      "devicecode:done:member-1",
      expect.anything(),
      expect.anything(),
    );
    expect(mockSyncCodexOAuthTokens).not.toHaveBeenCalled();
  });
});

describe("device code concurrent-poll serialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENAI_CLIENT_ID", "client-id");
    vi.stubGlobal("fetch", vi.fn());
    mockSyncCodexOAuthTokens.mockResolvedValue(undefined);
    mockSyncModelChange.mockResolvedValue(undefined);
  });

  it("returns pending without redeeming when another poll holds the lock", async () => {
    mockRedisSet.mockResolvedValue(null); // lock NOT acquired
    mockRedisGet.mockResolvedValue(null); // no completion marker yet

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "pending" });
    // Loser must not touch the single-use code or the session.
    expect(fetch).not.toHaveBeenCalled();
    expect(mockRedisDel).not.toHaveBeenCalled();
  });

  it("returns the winner's completed result when locked out but a marker exists", async () => {
    mockRedisSet.mockResolvedValue(null); // lock NOT acquired
    mockRedisGet.mockResolvedValue(
      JSON.stringify({ status: "completed", codexOAuthStatus: "connected" }),
    );

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "completed", codexOAuthStatus: "connected" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns completed (not expired) when the session is gone but a marker exists", async () => {
    mockRedisSet.mockResolvedValue("OK"); // lock acquired
    // First get: session lookup -> gone. Second get: completion marker -> present.
    mockRedisGet
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        JSON.stringify({ status: "completed", codexOAuthStatus: "connected" }),
      );

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "completed", codexOAuthStatus: "connected" });
    expect(fetch).not.toHaveBeenCalled();
    // Lock released even on the early-return path.
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:lock:member-1");
  });

  it("releases the poll lock after a successful redemption", async () => {
    mockRedisSet.mockResolvedValue("OK");
    mockResolveCodexOAuthStatus.mockResolvedValue("connected");
    mockGetMemberOnboardingState.mockResolvedValue({
      member_id: "member-1",
      status: "in_progress",
      current_step: "llm",
      llm_completed_at: null,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_configs") return buildMemberConfigTable();
      throw new Error(`Unexpected table: ${table}`);
    });
    mockRedisGet.mockResolvedValue(
      JSON.stringify({
        deviceAuthId: "device-auth-id",
        userCode: "USER-CODE",
        verificationUrl: "https://auth.openai.com/codex/device",
        interval: 5,
        expiresAt: "2099-03-25T00:10:00Z",
        memberId: "member-1",
      }),
    );
    mockDeviceAuthFetches();

    const result = await pollDeviceCode("member-1");

    expect(result).toEqual({ status: "completed", codexOAuthStatus: "connected" });
    // Completion marker persisted for slower concurrent polls...
    expect(mockRedisSet).toHaveBeenCalledWith(
      "devicecode:done:member-1",
      expect.any(String),
      expect.objectContaining({ ex: expect.any(Number) }),
    );
    // ...and the lock is released.
    expect(mockRedisDel).toHaveBeenCalledWith("devicecode:lock:member-1");
  });
});
