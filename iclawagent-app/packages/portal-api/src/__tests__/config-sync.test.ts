import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { REDIS_KEYS } from "@iclawagent/shared";

const {
  mockFrom,
  mockRedisSet,
  mockRedisDel,
  mockPatchConfig,
  mockRotateKey,
  mockSyncQuota,
  mockSetProvider,
  mockActivateCodexOAuth,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRedisSet: vi.fn(),
  mockRedisDel: vi.fn(),
  mockPatchConfig: vi.fn(),
  mockRotateKey: vi.fn(),
  mockSyncQuota: vi.fn(),
  mockSetProvider: vi.fn(),
  mockActivateCodexOAuth: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    set: mockRedisSet,
    del: mockRedisDel,
  }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  patchConfig: mockPatchConfig,
  rotateKey: mockRotateKey,
  syncQuota: mockSyncQuota,
  setProvider: mockSetProvider,
  activateCodexOAuth: mockActivateCodexOAuth,
}));

const {
  syncModelChange,
  syncApiKeyRotation,
  syncProviderChange,
  syncQuotaChange,
  syncCodexOAuthTokens,
} = await import("../services/config-sync.js");

const INSTANCE_ROW = {
  id: "inst-1",
  member_id: "m1",
  status: "running",
  fly_machine_id: "fm1",
  fly_volume_id: "fv1",
  fly_app_name: "iclaw-openclaw",
  region: "nrt",
  internal_endpoint: "fm1.vm.iclaw-openclaw.internal",
  gateway_token: "gt",
  hooks_token: "ht",
  sidecar_admin_token: "sat",
  image_version: "v1",
  created_at: "2024-01-01T00:00:00Z",
  last_health_at: null,
};

function chainedSingle(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        eq: () => ({
          limit: () => ({
            single: () => Promise.resolve({ data }),
          }),
        }),
        single: () => Promise.resolve({ data }),
      }),
    }),
  };
}

function mockRunningInstance(
  instanceId: string = "inst-1",
  memberConfig?: { llm_provider: string; llm_model: string },
) {
  const instanceData = { ...INSTANCE_ROW, id: instanceId };
  const configData = memberConfig ?? {
    llm_provider: "openai",
    llm_model: "gpt-4o",
  };

  mockFrom.mockImplementation((table: string) => {
    if (table === "instances") return chainedSingle(instanceData);
    if (table === "member_configs") return chainedSingle(configData);
    return chainedSingle(null);
  });
}

function mockNoInstance() {
  mockFrom.mockImplementation(() => chainedSingle(null));
}

describe("config-sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("syncModelChange", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("calls patchConfig with model payload when instance is running", async () => {
      mockRunningInstance("inst-42", {
        llm_provider: "anthropic",
        llm_model: "claude-sonnet-4-20250514",
      });
      mockPatchConfig.mockResolvedValue({ ok: true });

      await syncModelChange("m1");

      expect(mockPatchConfig).toHaveBeenCalledWith("inst-42", {
        raw: expect.stringContaining("anthropic/claude-sonnet-4-20250514"),
      });
      const payload = JSON.parse(
        mockPatchConfig.mock.calls[0][1].raw as string,
      );
      expect(payload.agents.defaults.model).toBe(
        "anthropic/claude-sonnet-4-20250514",
      );
      expect(payload.models.providers.anthropic.apiKey).toBe("proxy-managed");
      expect(
        payload.models.providers.anthropic.request.allowPrivateNetwork,
      ).toBe(true);
      // D-C: Anthropic must use api: "anthropic-messages" so OpenClaw emits
      // native POST /v1/messages; no sidecar translation.
      expect(payload.models.providers.anthropic.api).toBe("anthropic-messages");
    });

    it("calls patchConfig with google-generative-ai api for google provider", async () => {
      mockRunningInstance("inst-43", {
        llm_provider: "google",
        llm_model: "google/gemini-2.5-flash",
      });
      mockPatchConfig.mockResolvedValue({ ok: true });

      await syncModelChange("m1");

      expect(mockPatchConfig).toHaveBeenCalledWith("inst-43", {
        raw: expect.stringContaining("google/gemini-2.5-flash"),
      });
      const payload = JSON.parse(
        mockPatchConfig.mock.calls[0][1].raw as string,
      );
      expect(payload.agents.defaults.model).toBe("google/gemini-2.5-flash");
      expect(payload.models.providers.google.apiKey).toBe("proxy-managed");
      expect(payload.models.providers.google.request.allowPrivateNetwork).toBe(true);
      // D-C: Google must use api: "google-generative-ai" so OpenClaw uses its
      // native Gemini streamGenerateContent path; sidecar injects x-goog-api-key.
      expect(payload.models.providers.google.api).toBe("google-generative-ai");
    });

    it("anthropic model ref anthropic/claude-sonnet-4-6 uses api: anthropic-messages and canonical model", async () => {
      mockRunningInstance("inst-42b", {
        llm_provider: "anthropic",
        llm_model: "anthropic/claude-sonnet-4-6",
      });
      mockPatchConfig.mockResolvedValue({ ok: true });

      await syncModelChange("m1");

      const payload = JSON.parse(mockPatchConfig.mock.calls[0][1].raw as string);
      // Canonical model ref is used as-is (already includes provider prefix)
      expect(payload.agents.defaults.model).toBe("anthropic/claude-sonnet-4-6");
      expect(payload.models.providers.anthropic.api).toBe("anthropic-messages");
    });

    it("does nothing when no running instance", async () => {
      mockNoInstance();
      await syncModelChange("m1");
      expect(mockPatchConfig).not.toHaveBeenCalled();
    });

    it("retries 3 times and throws on orchestrator error", async () => {
      mockRunningInstance();
      mockPatchConfig.mockRejectedValue(new Error("network error"));

      const promise = syncModelChange("m1");
      const errPromise = expect(promise).rejects.toThrow("network error");
      await vi.runAllTimersAsync();
      await errPromise;
      expect(mockPatchConfig).toHaveBeenCalledTimes(3);
    });
  });

  describe("syncProviderChange", () => {
    it("calls setProvider with upstream URL and apiStyle", async () => {
      mockRunningInstance("inst-55");
      mockSetProvider.mockResolvedValue({ ok: true });

      await syncProviderChange("m1", "anthropic");

      expect(mockSetProvider).toHaveBeenCalledWith(
        "inst-55",
        "anthropic",
        "https://api.anthropic.com",
        "anthropic",
      );
    });

    it("does nothing when no running instance", async () => {
      mockNoInstance();
      await syncProviderChange("m1", "openai");
      expect(mockSetProvider).not.toHaveBeenCalled();
    });
  });

  describe("syncApiKeyRotation", () => {
    it("calls rotateKey with correct params", async () => {
      mockRunningInstance("inst-77");
      mockRotateKey.mockResolvedValue({ ok: true });

      await syncApiKeyRotation("m1", "new-key", "https://api.openai.com");

      expect(mockRotateKey).toHaveBeenCalledWith(
        "inst-77",
        "new-key",
        "https://api.openai.com",
        undefined,
      );
    });

    it("passes provider to rotateKey for multi-provider BYOK", async () => {
      mockRunningInstance("inst-77");
      mockRotateKey.mockResolvedValue({ ok: true });

      await syncApiKeyRotation("m1", "sk-ant-key", "https://api.anthropic.com", "anthropic");

      expect(mockRotateKey).toHaveBeenCalledWith(
        "inst-77",
        "sk-ant-key",
        "https://api.anthropic.com",
        "anthropic",
      );
    });

    it("does nothing when no running instance", async () => {
      mockNoInstance();
      await syncApiKeyRotation("m1", "key");
      expect(mockRotateKey).not.toHaveBeenCalled();
    });
  });

  describe("syncQuotaChange", () => {
    it("calls syncQuota with correct params", async () => {
      mockRunningInstance("inst-99");
      mockSyncQuota.mockResolvedValue({ ok: true });

      await syncQuotaChange("m1", "plus", -1, -1, null);

      expect(mockSyncQuota).toHaveBeenCalledWith("inst-99", {
        plan: "plus",
        dailyLimit: -1,
        sidecarDailyLimit: -1,
        trialExpiresAt: null,
      });
    });
  });

  describe("syncCodexOAuthTokens", () => {
    beforeEach(() => {
      mockRedisSet.mockResolvedValue(undefined);
      mockRedisDel.mockResolvedValue(undefined);
      mockActivateCodexOAuth.mockResolvedValue({ ok: true });
    });

    it("keeps pending tokens when no running instance exists", async () => {
      mockNoInstance();

      await syncCodexOAuthTokens("member-1", {
        accessToken: "access",
        refreshToken: "refresh",
        expiresIn: 3600,
      });

      expect(mockRedisSet).toHaveBeenCalledWith(
        `${REDIS_KEYS.pendingCodexTokens}member-1`,
        JSON.stringify({
          accessToken: "access",
          refreshToken: "refresh",
          expiresIn: 3600,
          activateNative: true,
        }),
        { ex: 7 * 24 * 3600 },
      );
      expect(mockActivateCodexOAuth).not.toHaveBeenCalled();
      expect(mockRedisDel).not.toHaveBeenCalled();
    });

    it("consumes pending tokens after successful runtime activation", async () => {
      mockRunningInstance("inst-1");

      const tokens = {
        accessToken: "access",
        refreshToken: "refresh",
        expiresIn: 3600,
      };
      await syncCodexOAuthTokens("member-1", tokens);

      expect(mockActivateCodexOAuth).toHaveBeenCalledWith("inst-1", tokens);
      expect(mockRedisDel).toHaveBeenCalledWith(
        `${REDIS_KEYS.pendingCodexTokens}member-1`,
      );
    });
  });
});
