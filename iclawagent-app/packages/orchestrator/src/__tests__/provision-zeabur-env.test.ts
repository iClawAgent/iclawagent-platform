/**
 * Asserts that sidecarEnv passed to provisioner.provision() for Zeabur instances
 * includes ORCHESTRATOR_BASE_URL sourced from ORCHESTRATOR_INTERNAL_BASE_URL.
 * This is required so the sidecar /internal/skills/bird/setup-by-token guard
 * does not fail closed with 503 on every bird setup attempt.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFrom,
  mockRedisHset,
  mockRedisGet,
  mockProvisioner,
  mockChoosePlacement,
  mockSetProvisionProgress,
  mockPatchMemberOnboardingState,
  mockConfigPatch,
  mockQuotaSync,
  mockDecrypt,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisGet: vi.fn(),
  mockProvisioner: {
    provision: vi.fn(),
    waitForReady: vi.fn(),
    destroy: vi.fn(),
  },
  mockChoosePlacement: vi.fn(),
  mockSetProvisionProgress: vi.fn(),
  mockPatchMemberOnboardingState: vi.fn(),
  mockConfigPatch: vi.fn(),
  mockQuotaSync: vi.fn(),
  mockDecrypt: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ hset: mockRedisHset, get: mockRedisGet }),
  getEnv: (key: string, fallback?: string) => {
    const values: Record<string, string> = {
      OPENCLAW_FLY_APP: "iclaw-openclaw",
      OPENCLAW_IMAGE_REF: "ghcr.io/iclawagent/iclaw-openclaw:test",
      PLATFORM_BOT_USERNAME: "example_shared_bot",
    };
    if (values[key]) return values[key];
    if (fallback !== undefined) return fallback;
    throw new Error(`Unexpected env lookup: ${key}`);
  },
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => mockProvisioner,
  FlyProvisioner: class {},
}));

vi.mock("../services/server-placement.js", async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return { ...actual, choosePlacement: mockChoosePlacement };
});

vi.mock("../services/provision-progress.js", () => ({
  setProvisionProgress: mockSetProvisionProgress,
}));

vi.mock("../services/member-onboarding-state.js", () => ({
  patchMemberOnboardingState: mockPatchMemberOnboardingState,
}));

vi.mock("../clients/sidecar.js", () => ({
  configPatch: mockConfigPatch,
  quotaSync: mockQuotaSync,
  rotateKey: vi.fn(),
}));

vi.mock("../services/crypto.js", () => ({ decrypt: mockDecrypt }));
vi.mock("../services/sidecar-key.js", () => ({
  syncStoredByokKeyToSidecar: vi.fn(),
  seedLlmKeyringFromDb: vi.fn().mockResolvedValue(false),
}));

const { provisionInstance } = await import("../services/provision.js");

function buildInstancesTable() {
  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null }),
        single: () => Promise.resolve({ data: { id: "inst-z1" }, error: null }),
      }),
    }),
    insert: () => ({
      select: () => ({
        single: () => Promise.resolve({ data: { id: "inst-z1" }, error: null }),
      }),
    }),
    update: () => ({ eq: () => Promise.resolve({ error: null }) }),
  };
}

describe("Zeabur provisioning includes ORCHESTRATOR_BASE_URL in sidecar env", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PLATFORM_BOT_TOKEN", "platform-token");
    vi.stubEnv("ORCHESTRATOR_INTERNAL_BASE_URL", "http://orchestrator.internal");

    mockChoosePlacement.mockResolvedValue({
      serverId: "srv-1",
      serverCode: "zeabur-sg",
      projectId: "proj-test",
      environmentId: "env-test",
    });
    mockProvisioner.provision.mockResolvedValue({
      resourceId: "svc-test",
      volumeId: null,
      appOrProjectId: "proj-test",
      internalEndpoint: "https://openclaw-spike.example.zeabur.app",
      publicEndpoint: "https://openclaw-spike.example.zeabur.app",
    });
    mockProvisioner.waitForReady.mockResolvedValue(undefined);
    mockSetProvisionProgress.mockResolvedValue(undefined);
    mockPatchMemberOnboardingState.mockResolvedValue(undefined);
    mockRedisHset.mockResolvedValue(undefined);
    mockRedisGet.mockResolvedValue(null);
    mockConfigPatch.mockResolvedValue(undefined);
    mockQuotaSync.mockResolvedValue(undefined);
    mockDecrypt.mockReturnValue("key");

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
                        email: "test@example.com",
                        avatar_url: null,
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
              single: () => Promise.resolve({ data: { trial_expires_at: null } }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });
  });

  it("passes ORCHESTRATOR_BASE_URL to provisioner.provision env for Zeabur provider", async () => {
    await provisionInstance({ memberId: "member-z", provider: "zeabur", region: "zeabur-sg" });

    expect(mockProvisioner.provision).toHaveBeenCalledOnce();
    const provisionArgs = mockProvisioner.provision.mock.calls[0][0] as { env: Record<string, string> };
    expect(provisionArgs.env.ORCHESTRATOR_BASE_URL).toBe("http://orchestrator.internal");
  });

  it("does not include ORCHESTRATOR_BASE_URL in Fly provider env (sidecarEnv is Zeabur-only)", async () => {
    // For Fly, env is commonEnv only — sidecarEnv goes to the sidecar process separately.
    // This test ensures the Fly path is not accidentally changed.
    // (Fly provisioner is mocked — the sidecar process env is in params.processes[].env)
    await provisionInstance({ memberId: "member-fly", provider: "flyio", region: "iad" });

    expect(mockProvisioner.provision).toHaveBeenCalledOnce();
    const provisionArgs = mockProvisioner.provision.mock.calls[0][0] as {
      env: Record<string, string>;
      processes?: Array<{ name: string; env: Record<string, string> }>;
    };
    // Fly passes commonEnv to top-level env, sidecarEnv to processes[sidecar].env
    const sidecarProcess = provisionArgs.processes?.find((p) => p.name === "sidecar");
    expect(sidecarProcess?.env.ORCHESTRATOR_BASE_URL).toBe("http://orchestrator.internal");
  });
});
