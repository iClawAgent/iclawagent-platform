import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  LLM_PROVIDERS,
  SERVICE_PORTS,
  REDIS_KEYS,
  QUOTA_DEFAULTS,
  SECURITY,
  RATE_LIMITS,
  DEEP_LINK_DEFAULTS,
  OPENCLAW_DEFAULTS,
  REPLY_PROXY_ALLOWED_METHODS,
  PLAN_QUOTAS,
  FREE_TRIAL_DURATION_DAYS,
  buildInternalEndpoint,
  buildWebhookUrl,
  buildGatewayWsUrl,
  buildSidecarUrl,
  buildOrchestratorUrl,
  getEnvOrThrow,
  getFlyApiHeaders,
  resolveModelRef,
  resolveProviderApiMode,
  buildOpenClawProviderConfig,
  buildCodexOAuthAgentsDefaults,
} from "../index.js";

describe("OPENCLAW_DEFAULTS", () => {
  it("stateDir is the native OpenClaw state root /root/.openclaw", () => {
    expect(OPENCLAW_DEFAULTS.stateDir).toBe("/root/.openclaw");
  });

  it("configPath is /root/.openclaw/openclaw.json", () => {
    expect(OPENCLAW_DEFAULTS.configPath).toBe("/root/.openclaw/openclaw.json");
  });

  it("configPath is consistent with stateDir", () => {
    expect(OPENCLAW_DEFAULTS.configPath).toBe(
      `${OPENCLAW_DEFAULTS.stateDir}/openclaw.json`,
    );
  });

  it("volumeMountPath matches stateDir (volume mounted at native state root)", () => {
    expect(OPENCLAW_DEFAULTS.volumeMountPath).toBe(OPENCLAW_DEFAULTS.stateDir);
  });
});

describe("Codex OAuth model config (OpenClaw 2026.6.x canonical shape)", () => {
  it("codexOAuthDefaultModel is a canonical openai/* ref, not legacy openai-codex/*", () => {
    expect(OPENCLAW_DEFAULTS.codexOAuthDefaultModel).toBe("openai/gpt-5.4");
    expect(OPENCLAW_DEFAULTS.codexOAuthDefaultModel).not.toContain("openai-codex/");
  });

  it("buildCodexOAuthAgentsDefaults binds the model to the native codex runtime", () => {
    const defaults = buildCodexOAuthAgentsDefaults();
    expect(defaults.model).toBe("openai/gpt-5.4");
    expect(defaults.models["openai/gpt-5.4"]).toEqual({
      agentRuntime: { id: "codex" },
    });
  });

  it("buildCodexOAuthAgentsDefaults accepts an explicit model override", () => {
    const defaults = buildCodexOAuthAgentsDefaults("openai/gpt-5.5");
    expect(defaults.model).toBe("openai/gpt-5.5");
    expect(defaults.models["openai/gpt-5.5"].agentRuntime.id).toBe("codex");
  });
});

describe("config constants", () => {
  it("SERVICE_PORTS has correct port assignments", () => {
    expect(SERVICE_PORTS.portalApi).toBe(8080);
    expect(SERVICE_PORTS.orchestrator).toBe(8081);
    expect(SERVICE_PORTS.gatekeeper).toBe(8082);
    expect(SERVICE_PORTS.backofficeApi).toBe(8083);
    expect(SERVICE_PORTS.sidecar).toBe(8080);
  });

  it("REDIS_KEYS has all required prefixes", () => {
    expect(REDIS_KEYS.routePlatform).toBe("route:platform:");
    expect(REDIS_KEYS.routeByob).toBe("route:byob:");
    expect(REDIS_KEYS.quota).toBe("quota:");
    expect(REDIS_KEYS.byobBotToken).toBe("byobtoken:");
    expect(REDIS_KEYS.replyAuth).toBe("replyauth:");
    expect(REDIS_KEYS.pendingCodexTokens).toBe("codex:pending:");
    expect(REDIS_KEYS.instanceProvisionProgress).toBe("provision:progress:");
    expect(REDIS_KEYS.onboardingCleanupLock).toBe(
      "onboarding:cleanup:lock",
    );
  });

  it("QUOTA_DEFAULTS has correct free trial limit", () => {
    expect(QUOTA_DEFAULTS.freeTrialDailyLimit).toBe(8);
    expect(QUOTA_DEFAULTS.plusDailyLimit).toBe(-1);
    expect(QUOTA_DEFAULTS.proDailyLimit).toBe(-1);
  });

  it("SECURITY constants are sane", () => {
    expect(SECURITY.maxBodyBytes).toBe(1_048_576);
    expect(SECURITY.replyProxyMaxBodyBytes).toBe(262_144);
    expect(SECURITY.replyAuthCacheTtlSec).toBeGreaterThan(0);
    expect(SECURITY.byobTokenCacheTtlSec).toBeGreaterThan(0);
  });

  it("RATE_LIMITS are within expected ranges", () => {
    expect(RATE_LIMITS.gatekeeperPerMember.max).toBe(10);
    expect(RATE_LIMITS.gatekeeperGlobal.max).toBe(1000);
    expect(RATE_LIMITS.portalApiPerMember.max).toBe(60);
    expect(RATE_LIMITS.backofficeApiPerAdmin.max).toBe(30);
    expect(RATE_LIMITS.backofficeAuthDenialAudit.max).toBe(5);
  });

  it("REPLY_PROXY_ALLOWED_METHODS contains essential methods", () => {
    expect(REPLY_PROXY_ALLOWED_METHODS.has("sendMessage")).toBe(true);
    expect(REPLY_PROXY_ALLOWED_METHODS.has("sendPhoto")).toBe(true);
    expect(REPLY_PROXY_ALLOWED_METHODS.has("editMessageText")).toBe(true);
    expect(REPLY_PROXY_ALLOWED_METHODS.has("answerCallbackQuery")).toBe(true);
    expect(REPLY_PROXY_ALLOWED_METHODS.has("deleteMessage")).toBe(true);
    expect(REPLY_PROXY_ALLOWED_METHODS.has("INVALID")).toBe(false);
  });

  it("DEEP_LINK_DEFAULTS has valid values", () => {
    expect(DEEP_LINK_DEFAULTS.tokenLengthBytes).toBe(32);
    expect(DEEP_LINK_DEFAULTS.ttlHours).toBe(24);
  });
});

describe("PLAN_QUOTAS", () => {
  it("free_trial has daily limit of 8", () => {
    expect(PLAN_QUOTAS.free_trial.dailyLimit).toBe(8);
    expect(PLAN_QUOTAS.free_trial.sidecarDailyLimit).toBe(8);
  });

  it("plus has unlimited (-1) quotas", () => {
    expect(PLAN_QUOTAS.plus.dailyLimit).toBe(-1);
    expect(PLAN_QUOTAS.plus.sidecarDailyLimit).toBe(-1);
  });

  it("pro has unlimited (-1) quotas", () => {
    expect(PLAN_QUOTAS.pro.dailyLimit).toBe(-1);
    expect(PLAN_QUOTAS.pro.sidecarDailyLimit).toBe(-1);
  });

  it("FREE_TRIAL_DURATION_DAYS is 7", () => {
    expect(FREE_TRIAL_DURATION_DAYS).toBe(7);
  });
});

describe("URL builders", () => {
  const machineId = "abc123";
  const appName = "iclaw-openclaw";

  it("buildInternalEndpoint returns correct format", () => {
    expect(buildInternalEndpoint(machineId)).toBe(
      `${machineId}.vm.${appName}.internal`,
    );
  });

  it("buildInternalEndpoint with custom app name", () => {
    expect(buildInternalEndpoint(machineId, "custom-app")).toBe(
      `${machineId}.vm.custom-app.internal`,
    );
  });

  it("buildWebhookUrl includes webhookPort", () => {
    const url = buildWebhookUrl(machineId);
    expect(url).toBe(
      `http://${machineId}.vm.${appName}.internal:${OPENCLAW_DEFAULTS.webhookPort}`,
    );
  });

  it("buildGatewayWsUrl uses ws:// protocol", () => {
    const url = buildGatewayWsUrl(machineId);
    expect(url).toMatch(/^ws:\/\//);
    expect(url).toContain(String(OPENCLAW_DEFAULTS.gatewayPort));
  });

  it("buildSidecarUrl uses sidecar port", () => {
    const url = buildSidecarUrl(machineId);
    expect(url).toBe(
      `http://${machineId}.vm.${appName}.internal:${SERVICE_PORTS.sidecar}`,
    );
  });

  it("buildOrchestratorUrl constructs internal URL", () => {
    process.env.ORCHESTRATOR_INTERNAL_URL = "http://iclaw-orchestrator.internal:8081";
    const url = buildOrchestratorUrl("/instances");
    expect(url).toContain("iclaw-orchestrator.internal");
    expect(url).toContain(String(SERVICE_PORTS.orchestrator));
    expect(url).toMatch(/\/instances$/);
  });
});

describe("getEnvOrThrow", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns env var when set", () => {
    vi.stubEnv("TEST_KEY_ABC", "test-value");
    expect(getEnvOrThrow("TEST_KEY_ABC")).toBe("test-value");
  });

  it("throws when env var is missing", () => {
    delete process.env.NONEXISTENT_KEY_XYZ;
    expect(() => getEnvOrThrow("NONEXISTENT_KEY_XYZ")).toThrow(
      "Missing required environment variable",
    );
  });
});

describe("getFlyApiHeaders", () => {
  it("returns Bearer auth header with provided token", () => {
    const headers = getFlyApiHeaders("my-token");
    expect(headers.Authorization).toBe("Bearer my-token");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("falls back to FLY_API_TOKEN env", () => {
    vi.stubEnv("FLY_API_TOKEN", "env-token");
    const headers = getFlyApiHeaders();
    expect(headers.Authorization).toBe("Bearer env-token");
    vi.unstubAllEnvs();
  });

  it("throws when no token available", () => {
    delete process.env.FLY_API_TOKEN;
    expect(() => getFlyApiHeaders()).toThrow("Missing FLY_API_TOKEN");
  });
});

describe("resolveModelRef", () => {
  it("returns already-prefixed model string unchanged (no double-prefix)", () => {
    expect(resolveModelRef("anthropic", "anthropic/claude-sonnet-4-6")).toBe(
      "anthropic/claude-sonnet-4-6",
    );
  });

  it("prefixes bare model id with provider", () => {
    expect(resolveModelRef("anthropic", "claude-sonnet-4-20250514")).toBe(
      "anthropic/claude-sonnet-4-20250514",
    );
  });

  it("prefixes bare openai model id with provider", () => {
    expect(resolveModelRef("openai", "gpt-4o-mini")).toBe("openai/gpt-4o-mini");
  });

  it("returns already-prefixed google model unchanged", () => {
    expect(resolveModelRef("google", "google/gemini-2.5-flash")).toBe(
      "google/gemini-2.5-flash",
    );
  });
});

describe("resolveProviderApiMode", () => {
  it("returns anthropic-messages for anthropic provider", () => {
    expect(resolveProviderApiMode("anthropic")).toBe("anthropic-messages");
  });

  it("returns google-generative-ai for google provider", () => {
    expect(resolveProviderApiMode("google")).toBe("google-generative-ai");
  });

  it("returns undefined for openai provider (no api field override needed)", () => {
    expect(resolveProviderApiMode("openai")).toBeUndefined();
  });

  it("returns undefined for openrouter provider (openai-style)", () => {
    expect(resolveProviderApiMode("openrouter")).toBeUndefined();
  });

  it("returns undefined for deepseek provider (openai-style)", () => {
    expect(resolveProviderApiMode("deepseek")).toBeUndefined();
  });

  it("returns undefined for unknown provider", () => {
    expect(resolveProviderApiMode("unknown-provider")).toBeUndefined();
  });
});

describe("LLM_PROVIDERS catalogue descriptors (Track C + A flip)", () => {
  it("deepseek defaultModel is deepseek/deepseek-v4-flash", () => {
    expect(LLM_PROVIDERS.deepseek.defaultModel).toBe("deepseek/deepseek-v4-flash");
  });

  it("google defaultModel is bare gemini-3-flash (no google/ prefix)", () => {
    expect(LLM_PROVIDERS.google.defaultModel).toBe("gemini-3-flash");
    expect(LLM_PROVIDERS.google.defaultModel).not.toContain("/");
  });

  it("resolveModelRef(google, google.defaultModel) re-prefixes to google/gemini-3-flash (no double prefix)", () => {
    expect(resolveModelRef("google", LLM_PROVIDERS.google.defaultModel)).toBe("google/gemini-3-flash");
  });

  it("openrouter byokSupported is true (OpenRouter flip gate passed)", () => {
    expect(LLM_PROVIDERS.openrouter.byokSupported).toBe(true);
  });

  it("deepseek byokSupported remains false (staggered rollout)", () => {
    expect(LLM_PROVIDERS.deepseek.byokSupported).toBe(false);
  });

  it("google byokSupported remains false (staggered rollout)", () => {
    expect(LLM_PROVIDERS.google.byokSupported).toBe(false);
  });
});

describe("buildOpenClawProviderConfig", () => {
  const sidecarBase = "http://localhost:8080/v1";

  it("anthropic config includes api: anthropic-messages", () => {
    const cfg = buildOpenClawProviderConfig("anthropic", sidecarBase);
    expect(cfg.api).toBe("anthropic-messages");
    expect(cfg.baseUrl).toBe(sidecarBase);
    expect(cfg.apiKey).toBe("proxy-managed");
    expect((cfg.request as Record<string, unknown>).allowPrivateNetwork).toBe(true);
  });

  it("google config includes api: google-generative-ai", () => {
    const cfg = buildOpenClawProviderConfig("google", sidecarBase);
    expect(cfg.api).toBe("google-generative-ai");
    expect(cfg.baseUrl).toBe(sidecarBase);
  });

  it("openai config has no api field (uses OpenClaw default)", () => {
    const cfg = buildOpenClawProviderConfig("openai", sidecarBase);
    expect(cfg.api).toBeUndefined();
    expect(cfg.baseUrl).toBe(sidecarBase);
    expect(cfg.apiKey).toBe("proxy-managed");
  });

  it("openrouter config has no api field (openai-style pass-through)", () => {
    const cfg = buildOpenClawProviderConfig("openrouter", sidecarBase);
    expect(cfg.api).toBeUndefined();
  });
});
