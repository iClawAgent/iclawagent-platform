import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFrom,
  mockRedisSet,
  mockRedisDel,
  mockDestroyInstance,
  mockStopInstance,
  mockGetCodexOAuthStatus,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisSet: vi.fn(),
  mockRedisDel: vi.fn(),
  mockDestroyInstance: vi.fn(),
  mockStopInstance: vi.fn(),
  mockGetCodexOAuthStatus: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    set: mockRedisSet,
    del: mockRedisDel,
  }),
}));

vi.mock("../services/lifecycle.js", () => ({
  destroyInstance: mockDestroyInstance,
  stopInstance: mockStopInstance,
}));

vi.mock("../clients/sidecar.js", () => ({
  getCodexOAuthStatus: mockGetCodexOAuthStatus,
}));

const {
  decideOnboardingCleanupAction,
  runOnboardingCleanupSweep,
} = await import("../services/onboarding-cleanup.js");

function buildInstancesListQuery(data: unknown) {
  return {
    select: () => ({
      neq: () => Promise.resolve({ data }),
    }),
  };
}

function buildSingleQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data }),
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

describe("onboarding cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisSet.mockResolvedValue("OK");
    mockRedisDel.mockResolvedValue(1);
    mockDestroyInstance.mockResolvedValue(undefined);
    mockStopInstance.mockResolvedValue(undefined);
  });

  it("uses stop-only cleanup for incomplete codex users with durable completion", async () => {
    const decision = await decideOnboardingCleanupAction({
      instance: {
        id: "inst-1",
        member_id: "member-1",
        fly_app_name: "iclaw-openclaw",
        fly_machine_id: "fly-1",
        sidecar_admin_token: "sidecar-token",
        status: "running",
        created_at: "2026-03-23T00:00:00Z",
      },
      member: {
        id: "member-1",
        telegram_user_id: null,
        telegram_bot_type: "platform",
      },
      config: {
        llm_provider: "openai",
        llm_auth_mode: "codex_oauth",
        llm_model: "gpt-4o",

      },
      onboardingState: {
        member_id: "member-1",
        status: "in_progress",
        current_step: "telegram",
        llm_provider: "openai",
        llm_auth_mode: "codex_oauth",
        llm_model: "gpt-4o",
        telegram_mode: "platform",
        llm_completed_at: "2026-03-23T00:05:00Z",
        instance_requested_at: "2026-03-23T00:00:00Z",
        instance_ready_at: "2026-03-23T00:02:00Z",
        telegram_linked_at: null,
        completed_at: null,
        cleaned_up_at: null,
        cleanup_action: null,
        cleanup_reason: null,
        created_at: "2026-03-23T00:00:00Z",
        updated_at: "2026-03-23T00:05:00Z",
      },
      now: new Date("2026-03-25T00:00:00Z"),
    });

    expect(decision).toMatchObject({
      action: "stopped",
      reason: "idle_before_telegram",
      llmComplete: true,
    });
  });

  // Regression for INC-2026-05-28 (and INC-2026-05-19): a previously ready
  // workspace whose status transiently flips to "error" must not be classified
  // as stale provisioning, regardless of how old the row is.
  it("skips stale_provisioning when the instance ever became ready", async () => {
    const decision = await decideOnboardingCleanupAction({
      instance: {
        id: "inst-1",
        member_id: "member-1",
        fly_app_name: "iclaw-openclaw",
        fly_machine_id: "fly-1",
        sidecar_admin_token: "sidecar-token",
        status: "error",
        created_at: "2026-04-27T16:48:45Z",
      },
      member: {
        id: "member-1",
        telegram_user_id: 100000001,
        telegram_bot_type: "platform",
      },
      config: {
        llm_provider: "openai",
        llm_auth_mode: "codex_oauth",
        llm_model: "gpt-4o",

      },
      onboardingState: {
        member_id: "member-1",
        status: "in_progress",
        current_step: "llm",
        llm_provider: "openai",
        llm_auth_mode: "codex_oauth",
        llm_model: "gpt-4o",
        telegram_mode: "platform",
        llm_completed_at: "2026-03-25T15:25:12Z",
        instance_requested_at: "2026-04-27T16:48:45Z",
        instance_ready_at: "2026-04-27T16:53:22Z",
        telegram_linked_at: "2026-03-25T15:25:12Z",
        completed_at: "2026-03-25T15:25:12Z",
        cleaned_up_at: null,
        cleanup_action: null,
        cleanup_reason: null,
        created_at: "2026-03-25T15:25:12Z",
        updated_at: "2026-05-27T07:58:59Z",
      },
      now: new Date("2026-05-27T08:08:13Z"),
    });

    expect(decision).toBeNull();
  });

  it("destroys stale provisioning instances and records resumable cleanup state", async () => {
    let insertedOnboardingState: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return buildInstancesListQuery([
          {
            id: "inst-1",
            member_id: "member-1",
            fly_app_name: "iclaw-openclaw",
            fly_machine_id: "fly-1",
            sidecar_admin_token: "sidecar-token",
            status: "provisioning",
            created_at: "2026-03-24T00:00:00Z",
          },
        ]);
      }

      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          llm_provider: "google",
          llm_auth_mode: "platform",
          llm_model: "gemini-2.0-flash",
  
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

    const summary = await runOnboardingCleanupSweep(
      new Date("2026-03-25T00:30:00Z"),
    );

    expect(summary).toMatchObject({
      evaluated: 1,
      destroyed: 1,
      stopped: 0,
    });
    expect(mockDestroyInstance).toHaveBeenCalledWith("inst-1");
    expect(insertedOnboardingState).toMatchObject({
      member_id: "member-1",
      status: "in_progress",
      current_step: "llm",
      cleanup_action: "destroyed",
      cleanup_reason: "stale_provisioning",
      llm_completed_at: null,
    });
  });

  it("records stop-only cleanup for codex-protected incomplete workspaces", async () => {
    let onboardingUpdatePayload: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return buildInstancesListQuery([
          {
            id: "inst-1",
            member_id: "member-1",
            fly_app_name: "iclaw-openclaw",
            fly_machine_id: "fly-1",
            sidecar_admin_token: "sidecar-token",
            status: "running",
            created_at: "2026-03-23T00:00:00Z",
          },
        ]);
      }

      if (table === "members") {
        return buildSingleQuery({
          id: "member-1",
          telegram_user_id: null,
          telegram_bot_type: "platform",
        });
      }

      if (table === "member_configs") {
        return buildSingleQuery({
          llm_provider: "openai",
          llm_auth_mode: "codex_oauth",
          llm_model: "gpt-4o",
  
        });
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          existing: {
            member_id: "member-1",
            status: "in_progress",
            current_step: "telegram",
            llm_provider: "openai",
            llm_auth_mode: "codex_oauth",
            llm_model: "gpt-4o",
            telegram_mode: "platform",
            llm_completed_at: "2026-03-23T00:05:00Z",
            instance_requested_at: "2026-03-23T00:00:00Z",
            instance_ready_at: "2026-03-23T00:02:00Z",
            telegram_linked_at: null,
            completed_at: null,
            cleaned_up_at: null,
            cleanup_action: null,
            cleanup_reason: null,
            created_at: "2026-03-23T00:00:00Z",
            updated_at: "2026-03-23T00:05:00Z",
          },
          onUpdate: (payload) => {
            onboardingUpdatePayload = payload as Record<string, unknown>;
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const summary = await runOnboardingCleanupSweep(
      new Date("2026-03-25T00:30:00Z"),
    );

    expect(summary).toMatchObject({
      evaluated: 1,
      destroyed: 0,
      stopped: 1,
    });
    expect(mockStopInstance).toHaveBeenCalledWith("inst-1");
    expect(mockDestroyInstance).not.toHaveBeenCalled();
    expect(onboardingUpdatePayload).toMatchObject({
      cleanup_action: "stopped",
      cleanup_reason: "idle_before_telegram",
    });
  });
});
