import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockFrom, mockRedisGet, mockGetCodexOAuthStatus } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisGet: vi.fn(),
  mockGetCodexOAuthStatus: vi.fn(),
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

const { onboardingRouter } = await import("../routes/onboarding.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  await next();
});
app.route("/", onboardingRouter);

function buildSingleQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data }),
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

function buildLinkQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        eq: () => ({
          gt: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: () => Promise.resolve({ data }),
              }),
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
  };
}

describe("onboarding state route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCodexOAuthStatus.mockResolvedValue({
      authMode: "codex_oauth",
      connected: false,
    });
  });

  it("returns aggregated onboarding state with deep link and provisioning progress", async () => {
    let insertedOnboardingState: Record<string, unknown> | null = null;
    mockRedisGet.mockResolvedValueOnce(
      JSON.stringify({
        stage: "patching_config",
        progressPercent: 68,
        statusMessage: "Applying workspace configuration.",
        etaSec: 35,
        errorCode: null,
        startedAt: "2026-03-25T00:00:00Z",
        finishedAt: null,
        updatedAt: "2026-03-25T00:00:30Z",
      }),
    );
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: "Maya",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "google",
          llm_auth_mode: "platform",
          llm_model: "gemini-2.0-flash",
          llm_api_key_enc: null,
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery({
          id: "inst-1",
          status: "provisioning",
          region: "iad",
          created_at: "2026-03-25T00:00:00Z",
        });
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery({
          token: "link-token",
          bot_username: "example_shared_bot",
          expires_at: "2026-03-26T00:00:00Z",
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

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("in_progress");
    expect(body.currentStep).toBe("telegram");
    expect(body.llm).toMatchObject({
      complete: true,
      authMode: "platform",
      provider: "google",
    });
    expect(body.telegram).toMatchObject({
      linked: false,
      botType: "platform",
      botUsername: "example_shared_bot",
    });
    expect((body.telegram as { deepLink: { deepLinkUrl: string } }).deepLink.deepLinkUrl)
      .toBe("https://t.me/example_shared_bot?start=link-token");
    expect(body.instance).toMatchObject({
      exists: true,
      status: "provisioning",
      stage: "patching_config",
      progressPercent: 68,
      etaSec: 35,
    });
    expect(body.resume).toMatchObject({
      afterCleanup: false,
      needsWorkspaceRecreate: false,
    });
    expect(insertedOnboardingState).toMatchObject({
      member_id: "member-1",
      status: "in_progress",
      current_step: "telegram",
      llm_completed_at: null,
      instance_requested_at: "2026-03-25T00:00:00Z",
    });
  });

  it("keeps Step 1 incomplete when api_key config exists but no credential in keyring", async () => {
    // With multi-provider BYOK: llmApiKeyStatus derives from member_llm_credentials.
    // If the table has no entry for the active provider, apiKeyStatus is "not_set"
    // and llmComplete is false (no ensure evidence, no durable completion).
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: null,
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "api_key",
          llm_model: "gpt-4o",
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "member_llm_credentials") {
        // No credentials stored — simulates member who selected api_key mode but hasn't saved a key
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }

      if (table === "instances") {
        return buildInstancesQuery(null);
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery(null);
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("in_progress");
    expect(body.currentStep).toBe("llm");
    expect(body.llm).toMatchObject({
      complete: false,
      authMode: "api_key",
      apiKeyStatus: "not_set",
    });
    expect(body.instance).toMatchObject({
      exists: false,
      progressPercent: 0,
    });
    expect(body.resume).toMatchObject({
      afterCleanup: false,
    });
  });

  it("keeps Step 1 active when instance ensure failed before durable completion", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: "Maya",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "google",
          llm_auth_mode: "platform",
          llm_model: "gemini-2.0-flash",
          llm_api_key_enc: null,
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery({
          id: "inst-1",
          status: "error",
          region: "iad",
          created_at: "2026-03-25T00:00:00Z",
        });
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery(null);
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          existing: {
            member_id: "member-1",
            status: "in_progress",
            current_step: "llm",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            telegram_mode: "platform",
            llm_completed_at: null,
            instance_requested_at: "2026-03-25T00:00:00Z",
            instance_ready_at: null,
            telegram_linked_at: null,
            completed_at: null,
            cleaned_up_at: null,
            cleanup_action: null,
            cleanup_reason: null,
            created_at: "2026-03-25T00:00:00Z",
            updated_at: "2026-03-25T00:00:00Z",
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("in_progress");
    expect(body.currentStep).toBe("llm");
    expect(body.llm).toMatchObject({
      complete: false,
      authMode: "platform",
    });
    expect(body.instance).toMatchObject({
      exists: true,
      status: "error",
      errorCode: "provision_failed",
    });
  });

  it("keeps Codex OAuth users on Step 1 until durable connected state exists", async () => {
    mockRedisGet
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: "Maya",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "codex_oauth",
          llm_model: "gpt-4o",
          llm_api_key_enc: null,
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery({
          id: "inst-1",
          status: "running",
          region: "iad",
          created_at: "2026-03-25T00:00:00Z",
        });
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery(null);
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery();
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.currentStep).toBe("llm");
    expect(body.llm).toMatchObject({
      complete: false,
      authMode: "codex_oauth",
      codexOAuthStatus: "pending",
    });
    expect(mockGetCodexOAuthStatus).toHaveBeenCalledWith("inst-1");
  });

  it("keeps Step 1 durably complete after safe cleanup and exposes resume state", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: "Maya",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "google",
          llm_auth_mode: "platform",
          llm_model: "gemini-2.0-flash",
          llm_api_key_enc: null,
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery(null);
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery(null);
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          existing: {
            member_id: "member-1",
            status: "in_progress",
            current_step: "telegram",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            telegram_mode: "platform",
            llm_completed_at: "2026-03-24T00:00:00Z",
            instance_requested_at: "2026-03-24T00:00:00Z",
            instance_ready_at: "2026-03-24T00:01:00Z",
            telegram_linked_at: null,
            completed_at: null,
            cleaned_up_at: "2026-03-25T00:00:00Z",
            cleanup_action: "destroyed",
            cleanup_reason: "idle_before_telegram",
            created_at: "2026-03-24T00:00:00Z",
            updated_at: "2026-03-25T00:00:00Z",
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("in_progress");
    expect(body.currentStep).toBe("telegram");
    expect(body.llm).toMatchObject({
      complete: true,
      authMode: "platform",
    });
    expect(body.instance).toMatchObject({
      exists: false,
      progressPercent: 0,
    });
    expect(body.resume).toMatchObject({
      afterCleanup: true,
      cleanupAction: "destroyed",
      cleanupReason: "idle_before_telegram",
      needsWorkspaceRecreate: true,
    });
  });

  it("does not treat BYOB setup alone as Step 1 completion", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          display_name: "Maya",
          telegram_user_id: null,
          telegram_bot_type: "byob",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          member_id: "member-1",
          llm_provider: "google",
          llm_auth_mode: "platform",
          llm_model: "gemini-2.0-flash",
          llm_api_key_enc: null,
          google_oauth_token_enc: null,
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }

      if (table === "instances") {
        return buildInstancesQuery(null);
      }

      if (table === "member_telegram_bots") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                limit: () => ({
                  single: () =>
                    Promise.resolve({
                      data: { bot_username: "custom_helper_bot" },
                    }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "telegram_link_tokens") {
        return buildLinkQuery(null);
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          existing: {
            member_id: "member-1",
            status: "in_progress",
            current_step: "telegram",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            telegram_mode: "byob",
            llm_completed_at: null,
            instance_requested_at: null,
            instance_ready_at: null,
            telegram_linked_at: null,
            completed_at: null,
            cleaned_up_at: null,
            cleanup_action: null,
            cleanup_reason: null,
            created_at: "2026-03-25T00:00:00Z",
            updated_at: "2026-03-25T00:00:00Z",
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/onboarding/state");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("in_progress");
    expect(body.currentStep).toBe("llm");
    expect(body.llm).toMatchObject({
      complete: false,
      authMode: "platform",
    });
    expect(body.telegram).toMatchObject({
      linked: false,
      botType: "byob",
      botUsername: "custom_helper_bot",
    });
  });
});
