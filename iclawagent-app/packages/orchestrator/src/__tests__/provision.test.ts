import { beforeEach, describe, expect, it, vi } from "vitest";
import { REDIS_KEYS } from "@iclawagent/shared";

const {
  mockFrom,
  mockRedisHset,
  mockRedisGet,
  mockRedisDel,
  mockConfigPatch,
  mockQuotaSync,
  mockRotateKey,
  mockActivateCodexOAuth,
  mockSeedLlmKeyring,
  mockDecrypt,
  mockPatchMemberOnboardingState,
  mockSetProvisionProgress,
  mockVolumeCreate,
  mockMachineCreate,
  mockMachineWaitForState,
  mockMachineExec,
  mockMachineDestroy,
  mockVolumeDestroy,
  mockReservePlacement,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisGet: vi.fn(),
  mockRedisDel: vi.fn(),
  mockConfigPatch: vi.fn(),
  mockQuotaSync: vi.fn(),
  mockRotateKey: vi.fn(),
  mockActivateCodexOAuth: vi.fn(),
  mockSeedLlmKeyring: vi.fn(),
  mockDecrypt: vi.fn(),
  mockPatchMemberOnboardingState: vi.fn(),
  mockSetProvisionProgress: vi.fn(),
  mockVolumeCreate: vi.fn(),
  mockMachineCreate: vi.fn(),
  mockMachineWaitForState: vi.fn(),
  mockMachineExec: vi.fn(),
  mockMachineDestroy: vi.fn(),
  mockVolumeDestroy: vi.fn(),
  mockReservePlacement: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    hset: mockRedisHset,
    get: mockRedisGet,
    del: mockRedisDel,
  }),
  getEnv: (key: string, fallback?: string) => {
    const values: Record<string, string> = {
      OPENCLAW_FLY_APP: "iclaw-openclaw",
      OPENCLAW_IMAGE_REF: "ghcr.io/iclaw/openclaw:test",
      PLATFORM_BOT_USERNAME: "example_shared_bot",
    };

    if (values[key]) {
      return values[key];
    }

    if (fallback !== undefined) {
      return fallback;
    }

    throw new Error(`Unexpected env lookup: ${key}`);
  },
}));

vi.mock("../clients/fly-volumes.js", () => ({
  FlyVolumesClient: class MockFlyVolumesClient {
    create = mockVolumeCreate;
    destroy = mockVolumeDestroy;
  },
}));

vi.mock("../clients/fly-machines.js", () => ({
  FlyMachinesClient: class MockFlyMachinesClient {
    create = mockMachineCreate;
    destroy = mockMachineDestroy;
    waitForState = mockMachineWaitForState;
    exec = mockMachineExec;
  },
}));

vi.mock("../clients/sidecar.js", () => ({
  configPatch: mockConfigPatch,
  quotaSync: mockQuotaSync,
  rotateKey: mockRotateKey,
  activateCodexOAuth: mockActivateCodexOAuth,
  seedLlmKeyring: mockSeedLlmKeyring,
}));

vi.mock("../services/crypto.js", () => ({
  decrypt: mockDecrypt,
}));

vi.mock("../services/member-onboarding-state.js", () => ({
  patchMemberOnboardingState: mockPatchMemberOnboardingState,
}));

vi.mock("../services/provision-progress.js", () => ({
  setProvisionProgress: mockSetProvisionProgress,
}));

vi.mock("../services/server-placement.js", async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    reservePlacement: mockReservePlacement,
  };
});

const { provisionInstance } = await import("../services/provision.js");

function buildInstancesTable(options?: {
  onInsert?: (payload: unknown) => void;
  onUpdate?: (payload: unknown) => void;
}) {
  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null }),
      }),
    }),
    insert: (payload: unknown) => {
      options?.onInsert?.(payload);
      return {
        select: () => ({
          single: () =>
            Promise.resolve({
              data: { id: "inst-1" },
              error: null,
            }),
        }),
      };
    },
    update: (payload: unknown) => {
      options?.onUpdate?.(payload);
      return {
        eq: () => Promise.resolve({ error: null }),
      };
    },
  };
}

describe("provision onboarding lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PLATFORM_BOT_TOKEN", "platform-token");
    mockRedisGet.mockResolvedValue(null);
    mockPatchMemberOnboardingState.mockResolvedValue(null);
    mockSetProvisionProgress.mockResolvedValue(undefined);
    mockConfigPatch.mockResolvedValue(undefined);
    mockQuotaSync.mockResolvedValue(undefined);
    mockRotateKey.mockResolvedValue(undefined);
    mockActivateCodexOAuth.mockResolvedValue(undefined);
    mockSeedLlmKeyring.mockResolvedValue(undefined);
    mockDecrypt.mockReturnValue("real-byok-key");
    mockVolumeCreate.mockResolvedValue({
      id: "vol-1",
      name: "ocdata_member-1",
      state: "created",
      size_gb: 1,
      region: "iad",
      attached_machine_id: null,
      created_at: "2026-03-25T00:00:00Z",
    });
    mockMachineCreate.mockResolvedValue({
      id: "fly-1",
      name: "oc-member-1",
      state: "created",
      region: "iad",
      instance_id: "inst-fly",
      private_ip: "fdaa::1",
      config: {
        image: "ghcr.io/iclaw/openclaw:test",
        env: {},
        mounts: [],
        guest: {
          cpu_kind: "shared",
          cpus: 1,
          memory_mb: 2048,
        },
        auto_destroy: false,
        restart: { policy: "on-failure" },
      },
      created_at: "2026-03-25T00:00:00Z",
      updated_at: "2026-03-25T00:00:00Z",
    });
    mockMachineWaitForState.mockResolvedValue({
      id: "fly-1",
      state: "started",
    });
    mockMachineExec.mockResolvedValue({
      stdout: "",
      stderr: "",
      exit_code: 0,
    });
  });

  it("writes onboarding state when provision starts and when the workspace becomes ready", async () => {
    let insertedInstancePayload: Record<string, unknown> | null = null;
    let updatedInstancePayload: Record<string, unknown> | null = null;
    let insertedLinkPayload: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return buildInstancesTable({
          onInsert: (payload) => {
            insertedInstancePayload = payload as Record<string, unknown>;
          },
          onUpdate: (payload) => {
            updatedInstancePayload = payload as Record<string, unknown>;
          },
        });
      }

      if (table === "telegram_link_tokens") {
        return {
          insert: (payload: unknown) => {
            insertedLinkPayload = payload as Record<string, unknown>;
            return Promise.resolve({ error: null });
          },
          delete: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "platform",
                    llm_provider: "google",
                    llm_model: "gemini-2.0-flash",
                    llm_api_key_enc: null,
                  },
                }),
            }),
          }),
        };
      }

      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : {
                        telegram_user_id: null,
                        telegram_bot_type: "platform",
                      },
                }),
            }),
          }),
        };
      }

      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: { trial_expires_at: null },
                }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const result = await provisionInstance({
      memberId: "member-1",
      region: "iad",
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result).toMatchObject({
      instanceId: "inst-1",
      status: "provisioning",
    });
    expect(insertedLinkPayload).toMatchObject({
      member_id: "member-1",
      bot_type: "platform",
      bot_username: "example_shared_bot",
    });
    expect(insertedInstancePayload).toMatchObject({
      member_id: "member-1",
      fly_machine_id: "fly-1",
      fly_volume_id: "vol-1",
      status: "provisioning",
      region: "iad",
    });
    expect(mockPatchMemberOnboardingState).toHaveBeenNthCalledWith(
      1,
      "member-1",
      expect.objectContaining({
        status: "in_progress",
        current_step: "telegram",
        llm_provider: "google",
        llm_auth_mode: "platform",
        llm_model: "gemini-2.0-flash",
        telegram_mode: "platform",
        instance_requested_at: expect.any(String),
        cleaned_up_at: null,
        cleanup_action: null,
        cleanup_reason: null,
      }),
    );
    expect(mockPatchMemberOnboardingState).toHaveBeenNthCalledWith(
      2,
      "member-1",
      expect.objectContaining({
        status: "in_progress",
        current_step: "telegram",
        llm_provider: "google",
        llm_auth_mode: "platform",
        llm_model: "gemini-2.0-flash",
        telegram_mode: "platform",
        instance_ready_at: expect.any(String),
        llm_completed_at: expect.any(String),
        cleaned_up_at: null,
        cleanup_action: null,
        cleanup_reason: null,
      }),
    );
    expect(updatedInstancePayload).toMatchObject({
      status: "running",
    });
    expect(mockSetProvisionProgress.mock.calls.map((call) => call[1])).toEqual([
      "creating_volume",
      "waiting_for_machine",
      "patching_config",
      "onboarding_openclaw",
      "syncing_auth",
      "ready",
    ]);
  });

  it("syncs a stored BYOK key into the sidecar during provisioning", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") return buildInstancesTable();

      if (table === "telegram_link_tokens") {
        return {
          insert: () => Promise.resolve({ error: null }),
          delete: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "api_key",
                    llm_provider: "anthropic",
                    llm_model: "claude-sonnet-4-20250514",
                  },
                }),
            }),
          }),
        };
      }

      if (table === "member_llm_credentials") {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  {
                    provider: "anthropic",
                    api_key_enc: "encrypted-byok-key",
                    base_url: "https://api.anthropic.com",
                  },
                ],
                error: null,
              }),
          }),
        };
      }

      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : {
                        telegram_user_id: null,
                        telegram_bot_type: "platform",
                      },
                }),
            }),
          }),
        };
      }

      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: { trial_expires_at: null },
                }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    await provisionInstance({
      memberId: "member-1",
      region: "iad",
    });

    await vi.waitFor(() => expect(mockSeedLlmKeyring).toHaveBeenCalled());

    expect(mockDecrypt).toHaveBeenCalledWith("encrypted-byok-key", "member-1");
    expect(mockSeedLlmKeyring).toHaveBeenCalledWith(
      "fly-1",
      expect.any(String),
      expect.objectContaining({
        entries: expect.arrayContaining([
          expect.objectContaining({
            provider: "anthropic",
            apiKey: "real-byok-key",
          }),
        ]),
        activeProvider: "anthropic",
      }),
      "iclaw-openclaw",
    );
    expect(mockPatchMemberOnboardingState).toHaveBeenLastCalledWith(
      "member-1",
      expect.objectContaining({
        llm_auth_mode: "api_key",
        llm_completed_at: expect.any(String),
      }),
    );
  });

  it("consumes pending Codex OAuth tokens after successful activation during provisioning", async () => {
    mockRedisGet.mockResolvedValue(
      JSON.stringify({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresIn: 3600,
        activateNative: true,
      }),
    );

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") return buildInstancesTable();

      if (table === "telegram_link_tokens") {
        return {
          insert: () => Promise.resolve({ error: null }),
          delete: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        };
      }

      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "codex_oauth",
                    llm_provider: "openai",
                    llm_model: "gpt-5.4",
                  },
                }),
            }),
          }),
        };
      }

      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : {
                        telegram_user_id: null,
                        telegram_bot_type: "platform",
                      },
                }),
            }),
          }),
        };
      }

      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: { trial_expires_at: null },
                }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    await provisionInstance({
      memberId: "member-1",
      region: "iad",
    });

    await vi.waitFor(() => expect(mockActivateCodexOAuth).toHaveBeenCalled());

    expect(mockActivateCodexOAuth).toHaveBeenCalledWith(
      "fly-1",
      expect.any(String),
      {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresIn: 3600,
      },
      "iclaw-openclaw",
    );
    expect(mockRedisDel).toHaveBeenCalledWith(
      `${REDIS_KEYS.pendingCodexTokens}member-1`,
    );
  });

  it("propagates PlacementPoolExhaustedError and does not insert instance row when Zeabur reservePlacement fails", async () => {
    const { PlacementPoolExhaustedError } = await import(
      "../services/server-placement.js"
    );

    mockReservePlacement.mockRejectedValue(
      new PlacementPoolExhaustedError("zeabur-full"),
    );

    await expect(
      provisionInstance({
        memberId: "member-zeabur",
        provider: "zeabur",
        region: "zeabur-full",
      }),
    ).rejects.toThrow("Zeabur placement pool exhausted");

    // Verify no instance was inserted (reserved row should not exist)
    expect(mockFrom).not.toHaveBeenCalledWith(
      expect.objectContaining({ table: "instances" }),
    );
  });

  it("deletes reserved instance row when a step inside the try fails after reservation (rollback on pre-infra failure)", async () => {
    // Arrange: reservePlacement succeeds. getProvisioner (the very next step
    // inside the try) throws because ZEABUR_API_TOKEN is not set in this test env.
    // This is the scenario described in the P1 issue: any throw between
    // reservePlacement and the first infra step must trigger rollback.
    const deletedIds: string[] = [];

    mockReservePlacement.mockResolvedValue({
      instanceId: "inst-reserved-1",
      serverId: "server-1",
      serverCode: "tencent-sv",
      projectId: "proj-1",
      environmentId: "env-1",
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          delete: () => ({
            eq: (_col: string, id: string) => {
              deletedIds.push(id);
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await expect(
      provisionInstance({
        memberId: "member-zeabur",
        provider: "zeabur",
      }),
    ).rejects.toThrow(); // any throw triggers rollback

    // Rollback must have deleted the reserved row regardless of which step threw
    expect(deletedIds).toContain("inst-reserved-1");
  });

  it("includes OPENCLAW_CONFIG_PATH in commonEnv passed to Fly.io provisioner", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") return buildInstancesTable();
      if (table === "telegram_link_tokens") {
        return {
          insert: () => Promise.resolve({ error: null }),
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "platform",
                    llm_provider: "openai",
                    llm_model: "gpt-4o",
                    llm_api_key_enc: null,
                  },
                }),
            }),
          }),
        };
      }
      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : { telegram_user_id: null, telegram_bot_type: "platform" },
                }),
            }),
          }),
        };
      }
      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { trial_expires_at: null } }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await provisionInstance({ memberId: "member-1", region: "iad" });

    expect(mockMachineCreate).toHaveBeenCalled();
    const createCall = mockMachineCreate.mock.calls[0][0] as { config: { env: Record<string, string>; processes?: Array<{ name: string; cmd: string[] }> } };
    // commonEnv must contain both state-dir env vars pointing to native state root
    expect(createCall.config.env.OPENCLAW_STATE_DIR).toBe("/root/.openclaw");
    expect(createCall.config.env.OPENCLAW_CONFIG_PATH).toBe("/root/.openclaw/openclaw.json");
    // Fly sidecar process must run state-root prep before exec bun
    const processes = createCall.config.processes ?? [];
    const sidecarProcess = processes.find((p) => p.name === "sidecar");
    expect(sidecarProcess).toBeDefined();
    expect(sidecarProcess!.cmd[0]).toBe("sh");
    expect(sidecarProcess!.cmd[1]).toBe("-lc");
    const sidecarScript = sidecarProcess!.cmd[2];
    expect(sidecarScript).toContain("STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}");
    const prepIdx = sidecarScript.indexOf("STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}");
    const bunIdx = sidecarScript.indexOf("exec /usr/local/bin/bun");
    expect(prepIdx).toBeLessThan(bunIdx);
  });

  it("returns 409 InstanceAlreadyExistsError on unique constraint violation for Fly.io", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: { id: "inst-existing", status: "running" },
                }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    await expect(
      provisionInstance({
        memberId: "member-1",
        provider: "flyio",
      }),
    ).rejects.toThrow("instance_already_exists");
  });

  it("configPatch payload for anthropic member includes api:anthropic-messages and non-double-prefixed model", async () => {
    // Provision an anthropic BYOK member using a model ref that is already prefixed.
    // Verifies: (1) api:"anthropic-messages" is set, (2) model is NOT double-prefixed.
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") return buildInstancesTable();
      if (table === "telegram_link_tokens") {
        return {
          insert: () => Promise.resolve({ error: null }),
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "api_key",
                    llm_provider: "anthropic",
                    llm_model: "anthropic/claude-sonnet-4-6", // already prefixed
                  },
                }),
            }),
          }),
        };
      }
      if (table === "member_llm_credentials") {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  {
                    provider: "anthropic",
                    api_key_enc: "enc-key",
                    base_url: "https://api.anthropic.com",
                  },
                ],
                error: null,
              }),
          }),
        };
      }
      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : { telegram_user_id: null, telegram_bot_type: "platform" },
                }),
            }),
          }),
        };
      }
      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { trial_expires_at: null } }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await provisionInstance({ memberId: "member-1", region: "iad" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockConfigPatch).toHaveBeenCalled();
    const patchArg = mockConfigPatch.mock.calls[0];
    // configPatch(machineId, adminToken, { raw }) — raw is the JSON payload
    const rawArg = patchArg[2]?.raw ?? patchArg[1]?.raw;
    const payload = JSON.parse(typeof rawArg === "string" ? rawArg : "{}");

    // D-C: Anthropic must use native Messages API via api:"anthropic-messages"
    expect(payload.models.providers.anthropic.api).toBe("anthropic-messages");
    // prefix-guard: already-prefixed model must not become "anthropic/anthropic/…"
    expect(payload.agents.defaults.model).toBe("anthropic/claude-sonnet-4-6");
  });

  it("configPatch payload for google member includes api:google-generative-ai and non-double-prefixed model", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") return buildInstancesTable();
      if (table === "telegram_link_tokens") {
        return {
          insert: () => Promise.resolve({ error: null }),
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === "member_configs") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    llm_auth_mode: "api_key",
                    llm_provider: "google",
                    llm_model: "google/gemini-2.5-flash", // already prefixed
                  },
                }),
            }),
          }),
        };
      }
      if (table === "member_llm_credentials") {
        return {
          select: () => ({
            eq: () =>
              Promise.resolve({
                data: [
                  {
                    provider: "google",
                    api_key_enc: "enc-google-key",
                    base_url: "https://generativelanguage.googleapis.com/v1beta",
                  },
                ],
                error: null,
              }),
          }),
        };
      }
      if (table === "members") {
        return {
          select: (columns: string) => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: columns.includes("plan")
                    ? { plan: "free_trial" }
                    : { telegram_user_id: null, telegram_bot_type: "platform" },
                }),
            }),
          }),
        };
      }
      if (table === "quotas") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { trial_expires_at: null } }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await provisionInstance({ memberId: "member-1", region: "iad" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockConfigPatch).toHaveBeenCalled();
    const patchArg = mockConfigPatch.mock.calls[0];
    const rawArg = patchArg[2]?.raw ?? patchArg[1]?.raw;
    const payload = JSON.parse(typeof rawArg === "string" ? rawArg : "{}");

    // D-C: Google must use native Gemini path via api:"google-generative-ai"
    expect(payload.models.providers.google.api).toBe("google-generative-ai");
    // prefix-guard: already-prefixed model must not double-prefix
    expect(payload.agents.defaults.model).toBe("google/gemini-2.5-flash");
  });
});
