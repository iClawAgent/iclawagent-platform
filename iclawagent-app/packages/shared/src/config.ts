// ============================================================================
// iClawAgent Shared Config — Phase 1
// ============================================================================

import type { InfraProvider, MemberPlan } from "./types.js";

// ----------------------------------------------------------------------------
// Fly.io API
// ----------------------------------------------------------------------------

export const FLY_MACHINES_API_BASE = "https://api.machines.dev/v1";

// ----------------------------------------------------------------------------
// OpenClaw Instance Defaults
// ----------------------------------------------------------------------------

export const OPENCLAW_DEFAULTS = {
  gatewayPort: 18789,
  webhookPort: 8787,
  // Native OpenClaw state root — composite image runs as root.
  // If the runtime user changes from root, update stateDir, configPath, and volumeMountPath together.
  stateDir: "/root/.openclaw",
  configPath: "/root/.openclaw/openclaw.json",
  guestCpuKind: "shared" as const,
  guestCpus: 1,
  guestMemoryMb: 2048,
  volumeSizeGb: 1,
  volumeMountPath: "/root/.openclaw",
  flyAppName: "iclaw-openclaw",
  defaultRegion: "iad",
  // OpenClaw 2026.6.x retired the `openai-codex/*` provider namespace; Codex
  // OAuth now uses a canonical `openai/<model>` ref + per-model codex runtime
  // binding (see buildCodexOAuthAgentsDefaults). Keep this in sync with the
  // sidecar's local CODEX_OAUTH_DEFAULT_MODEL.
  codexOAuthDefaultModel: "openai/gpt-5.4",
} as const;

// ----------------------------------------------------------------------------
// Service Port Assignments (from network-contract.md §3.3)
// ----------------------------------------------------------------------------

export const SERVICE_PORTS = {
  portalApi: 8080,
  orchestrator: 8081,
  gatekeeper: 8082,
  backofficeApi: 8083,
  sidecar: 8080,
} as const;


// ----------------------------------------------------------------------------
// Quota & Trial Defaults
// ----------------------------------------------------------------------------

export const QUOTA_DEFAULTS = {
  freeTrialDailyLimit: 8,
  freeTrialDurationDays: 7,
  plusDailyLimit: -1,
  proDailyLimit: -1,
} as const;

// ----------------------------------------------------------------------------
// Redis Key Prefixes
// ----------------------------------------------------------------------------

export const REDIS_KEYS = {
  routePlatform: "route:platform:",
  routeByob: "route:byob:",
  quota: "quota:",
  memberStatus: "member:status:",
  adminCache: "admin:",
  paymentEvent: "payment:event:",
  byobBotToken: "byobtoken:",
  replyAuth: "replyauth:",
  deviceCodeSession: "devicecode:",
  // Per-member lock + completion marker that serialize device-code polling so
  // concurrent polls cannot both redeem the single-use OpenAI authorization_code
  // (the loser would otherwise return a spurious token_exchange_failed).
  deviceCodeLock: "devicecode:lock:",
  deviceCodeCompleted: "devicecode:done:",
  pendingCodexTokens: "codex:pending:",
  instanceProvisionProgress: "provision:progress:",
  onboardingCleanupLock: "onboarding:cleanup:lock",
  birdSetupToken: "bird:setup:",
  gogSetupToken: "gog:setup-token:",
  skillsAdminActionToken: "skills:admin-action:",
  // Denial-audit write-abuse rate limiter (D8/ADR-0002 Decision 9) — see
  // RATE_LIMITS.backofficeAuthDenialAudit.
  backofficeAuthDenialAudit: "authdenial:backoffice:",
} as const;

// ----------------------------------------------------------------------------
// Security Constants
// ----------------------------------------------------------------------------

export const SECURITY = {
  maxBodyBytes: 1_048_576,
  replyProxyMaxBodyBytes: 262_144,
  replyAuthCacheTtlSec: 3600,
  byobTokenCacheTtlSec: 86400,
  deviceCodeMaxTtlSec: 900,
  // Held only for the duration of one poll's redemption critical section.
  // Must exceed the worst-case poll time (device-token fetch 10s + token
  // exchange 15s + sidecar activation) so a second poll cannot redeem the same
  // single-use code while the winner is still working. Released in `finally`.
  deviceCodePollLockTtlSec: 120,
  // How long the "completed" marker survives so a slower concurrent poll (or a
  // second browser tab) reads the success result instead of racing/expiring.
  deviceCodeCompletedTtlSec: 300,
} as const;

// ----------------------------------------------------------------------------
// LLM Provider Catalogue (single source of truth for all provider metadata)
// ----------------------------------------------------------------------------

export interface LlmProviderDescriptor {
  id: string;
  label: string;
  baseUrl: string;
  /**
   * Sidecar proxy auth/header mode.
   * - "openai": Authorization: Bearer <key>
   * - "anthropic": x-api-key + anthropic-version headers
   * - "google-generative-ai": x-goog-api-key header
   *
   * Does NOT imply sidecar request/response translation.
   */
  apiStyle: "openai" | "anthropic" | "google-generative-ai";
  defaultModel: string;
  /**
   * true = fully implemented and eligible to be shown in Portal after contract
   * tests pass. false = blocked/hidden from Portal.
   */
  byokSupported: boolean;
  apiKeyPlaceholderHint?: string;
}

export const LLM_PROVIDERS: Record<string, LlmProviderDescriptor> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com",
    apiStyle: "openai",
    defaultModel: "gpt-4o-mini",
    byokSupported: true,
    apiKeyPlaceholderHint: "sk-…",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com",
    apiStyle: "anthropic",
    // Contract tests pass (relay, quota, auth, streaming pass-through, error
    // pass-through). See packages/iclaw-openclaw-proxy/src/__tests__/anthropic-relay.test.ts
    // and portal-api config-sync/members-config tests.
    byokSupported: true,
    defaultModel: "anthropic/claude-sonnet-4-6",
    apiKeyPlaceholderHint: "sk-ant-…",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api",
    apiStyle: "openai",
    defaultModel: "openrouter/auto",
    // Contract tests pass (relay, attribution, empty-key guard).
    // See packages/iclaw-openclaw-proxy/src/__tests__/openrouter-relay.test.ts
    byokSupported: true,
    apiKeyPlaceholderHint: "sk-or-v1-…",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    apiStyle: "openai",
    defaultModel: "deepseek/deepseek-v4-flash",
    // blocked until contract tests pass
    byokSupported: false,
    apiKeyPlaceholderHint: "sk-…",
  },
  google: {
    id: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiStyle: "google-generative-ai",
    // Stored BARE (no "google/" prefix) intentionally — diverges from prefixed peers.
    // resolveModelRef("google", defaultModel) re-prefixes to "google/gemini-3-flash"
    // at the OpenClaw config boundary. Direct readers must pass through resolveModelRef.
    defaultModel: "gemini-3-flash",
    // blocked until contract tests pass
    byokSupported: false,
    apiKeyPlaceholderHint: "AIza…",
  },
};

// Backward compat — many callers reference this map directly. Do not remove.
export const LLM_PROVIDER_BASE_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(LLM_PROVIDERS).map(([k, v]) => [k, v.baseUrl]),
);

// ----------------------------------------------------------------------------
// OpenClaw model-config helpers (shared between portal-api and orchestrator)
// ----------------------------------------------------------------------------

/**
 * Normalise a model string to a canonical `provider/model-id` ref.
 * If the model string already contains a "/" it is returned unchanged
 * (prevents double-prefixing, e.g. "anthropic/claude-sonnet-4-6" stays as-is).
 * Bare ids are prefixed with the given provider (e.g. "gpt-4o" → "openai/gpt-4o").
 */
export function resolveModelRef(provider: string, model: string): string {
  return model.includes("/") ? model : `${provider}/${model}`;
}

/**
 * Build the OpenClaw `agents.defaults` fragment for Codex OAuth (ChatGPT login).
 *
 * OpenClaw 2026.6.x removed the legacy `openai-codex/*` provider namespace
 * (refs now fail at runtime with "Unknown model"). Codex OAuth is expressed as
 * a canonical `openai/<model>` ref plus a per-model `agentRuntime.id: "codex"`
 * binding, which routes the turn through the native Codex app-server harness
 * instead of the OpenAI API-key transport. This matches what `openclaw doctor
 * --fix` produces. The sidecar keeps a parallel local copy of this shape
 * because it cannot import @iclawagent/shared.
 */
export function buildCodexOAuthAgentsDefaults(
  model: string = OPENCLAW_DEFAULTS.codexOAuthDefaultModel,
): { model: string; models: Record<string, { agentRuntime: { id: string } }> } {
  return {
    model,
    models: { [model]: { agentRuntime: { id: "codex" } } },
  };
}

/**
 * Map an LLM provider to the OpenClaw `api` config field value.
 * Returns undefined for OpenAI-style providers that do not need an explicit
 * `api` override (OpenClaw defaults to the OpenAI-compatible path).
 *
 * Mapping is derived from the `apiStyle` field in `LLM_PROVIDERS`:
 *   "anthropic"          → "anthropic-messages"  (native Anthropic Messages API)
 *   "google-generative-ai" → "google-generative-ai" (native Gemini path)
 *   "openai"             → undefined              (OpenAI-compatible default)
 */
export function resolveProviderApiMode(provider: string): string | undefined {
  const style = LLM_PROVIDERS[provider]?.apiStyle;
  if (style === "anthropic") return "anthropic-messages";
  if (style === "google-generative-ai") return "google-generative-ai";
  return undefined;
}

/**
 * Build the OpenClaw provider config block for a given provider.
 * The returned object is suitable for use in `models.providers[provider]`.
 *
 * @param provider - LLM provider id (e.g. "anthropic", "openai", "google")
 * @param sidecarBaseUrl - localhost sidecar proxy base URL (e.g. "http://localhost:8080/v1")
 */
export function buildOpenClawProviderConfig(
  provider: string,
  sidecarBaseUrl: string,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    baseUrl: sidecarBaseUrl,
    apiKey: "proxy-managed",
    models: [] as string[],
    // INC-2026-03-22: OpenClaw must allow the localhost sidecar proxy.
    request: { allowPrivateNetwork: true },
  };
  const apiMode = resolveProviderApiMode(provider);
  if (apiMode !== undefined) {
    config.api = apiMode;
  }
  return config;
}

export const OPENAI_AUTH = {
  issuer: "https://auth.openai.com",
  deviceCodePath: "/api/accounts/deviceauth/usercode",
  deviceTokenPath: "/api/accounts/deviceauth/token",
  tokenExchangePath: "/oauth/token",
  verificationPath: "/codex/device",
  deviceCallbackUri: "https://auth.openai.com/deviceauth/callback",
  defaultInterval: 5,
  scope: "openid profile email offline_access model.request api.model.read api.responses.write",
} as const;

export const REPLY_PROXY_ALLOWED_METHODS = new Set([
  "sendMessage",
  "sendPhoto",
  "sendDocument",
  "editMessageText",
  "answerCallbackQuery",
  "sendChatAction",
  "sendVoice",
  "sendVideo",
  "sendSticker",
  "deleteMessage",
]) as ReadonlySet<string>;

// ----------------------------------------------------------------------------
// Rate Limiting Defaults
// ----------------------------------------------------------------------------

export const RATE_LIMITS = {
  gatekeeperPerMember: { max: 10, windowSec: 60 },
  gatekeeperGlobal: { max: 1000, windowSec: 60 },
  portalApiPerMember: { max: 60, windowSec: 60 },
  portalApiWebhook: { max: 100, windowSec: 60 },
  backofficeApiPerAdmin: { max: 30, windowSec: 60 },
  backupPerMember: { max: 3, windowSec: 3600 },
  restorePerMember: { max: 1, windowSec: 3600 },
  // Bounds the supabase_user-denied audit write itself (D8/ADR-0002 Decision
  // 9). `rateLimiter` in backoffice-api only runs via `next()` AFTER
  // `adminAuthMiddleware` succeeds and is keyed on `admin.id` (which is unset
  // on every denial branch), so it structurally cannot throttle the denial
  // path. This limiter is applied directly inside the denial-audit write
  // site, keyed by the authenticated (but non-admin) Supabase user id.
  backofficeAuthDenialAudit: { max: 5, windowSec: 60 },
} as const;

// ----------------------------------------------------------------------------
// Mobile Pairing (MAB-0001)
// ----------------------------------------------------------------------------

/**
 * Server-enforced minimum intervals for the mobile-pairing endpoints
 * (portal-api). `generateDebounceMs` is also mirrored client-side by
 * portal-web to disable Regenerate during the window instead of surfacing
 * the 429 as a failure.
 */
export const PAIRING_LIMITS = {
  generateDebounceMs: 15_000,
  statusMinIntervalMs: 10_000,
} as const;

// ----------------------------------------------------------------------------
// Deep Link Token Settings
// ----------------------------------------------------------------------------

export const DEEP_LINK_DEFAULTS = {
  tokenLengthBytes: 32,
  ttlHours: 24,
} as const;

// ----------------------------------------------------------------------------
// Utility Functions
// ----------------------------------------------------------------------------

export function getEnvOrThrow(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export function getFlyApiHeaders(token?: string): Record<string, string> {
  const t = token ?? process.env.FLY_API_TOKEN;
  if (!t) throw new Error("Missing FLY_API_TOKEN");
  return {
    Authorization: `Bearer ${t}`,
    "Content-Type": "application/json",
  };
}

export function buildInternalEndpoint(
  machineId: string,
  appName: string = OPENCLAW_DEFAULTS.flyAppName,
): string {
  return `${machineId}.vm.${appName}.internal`;
}

export function buildWebhookUrl(
  machineId: string,
  appName: string = OPENCLAW_DEFAULTS.flyAppName,
): string {
  return `http://${buildInternalEndpoint(machineId, appName)}:${OPENCLAW_DEFAULTS.webhookPort}`;
}

export function buildGatewayWsUrl(
  machineId: string,
  appName: string = OPENCLAW_DEFAULTS.flyAppName,
): string {
  return `ws://${buildInternalEndpoint(machineId, appName)}:${OPENCLAW_DEFAULTS.gatewayPort}`;
}

export function buildSidecarUrl(
  machineId: string,
  appName: string = OPENCLAW_DEFAULTS.flyAppName,
): string {
  return `http://${buildInternalEndpoint(machineId, appName)}:${SERVICE_PORTS.sidecar}`;
}

export function buildOrchestratorUrl(path: string): string {
  const baseUrl = getEnvOrThrow("ORCHESTRATOR_INTERNAL_URL");
  // Ensure no double slashes if path starts with '/'
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  // Remove trailing slash from baseUrl if present
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return `${normalizedBase}${normalizedPath}`;
}

// ----------------------------------------------------------------------------
// Zeabur Defaults
// ----------------------------------------------------------------------------

export const ZEABUR_DEFAULTS = {
  graphqlEndpoint: "https://api.zeabur.com/graphql",
  defaultRegion: "tencent-sv",
  // Derived from OPENCLAW_DEFAULTS to prevent silent divergence.
  volumeMountPath: OPENCLAW_DEFAULTS.volumeMountPath,
  gatewayPort: 18789,
  sidecarPort: 8787,
} as const;

/**
 * Zeabur Server Pool — 團隊已購買的 Dedicated Server 清單。
 *
 * Dedicated Server 是「預購」模式，不能透過 API 動態選 region。
 * Portal Web 的 Region Selector 實際上是選擇哪台已購的 Server / Project。
 * 每台 Server 對應一個 Zeabur Project + Environment。
 */
export const ZEABUR_SERVER_POOL: Array<{
  code: string;
  label: string;
  cloud: string;
  projectId: string;
  environmentId: string;
  maxInstances: number;
}> = [
  {
    code: "tencent-sv",
    label: "Santa Clara, CA (US)",
    cloud: "Tencent Cloud",
    projectId: process.env.ZEABUR_PROJECT_ID_SV ?? "",
    environmentId: process.env.ZEABUR_ENVIRONMENT_ID_SV ?? "",
    maxInstances: 3,
  },
];

export const PROVIDER_REGIONS: Record<
  InfraProvider,
  Array<{ code: string; label: string; cloud: string }>
> = {
  flyio: [
    { code: "iad", label: "Washington DC", cloud: "Fly.io" },
    { code: "nrt", label: "Tokyo", cloud: "Fly.io" },
    { code: "sin", label: "Singapore", cloud: "Fly.io" },
    { code: "ams", label: "Amsterdam", cloud: "Fly.io" },
    { code: "ewr", label: "New Jersey", cloud: "Fly.io" },
  ],
  // Phase 2: Portal consumes /portal/regions endpoint instead; this entry
  // is retained for internal fallback compatibility only.
  zeabur: ZEABUR_SERVER_POOL.map((s) => ({
    code: s.code,
    label: s.label,
    cloud: s.cloud,
  })),
};

// ----------------------------------------------------------------------------
// Backup & Restore Defaults
// ----------------------------------------------------------------------------

export const BACKUP_DEFAULTS = {
  maxBackupSizeBytes: 200 * 1024 * 1024,
  presignedUrlTtlSec: 900,
  r2Bucket: "iclawagent-backups",
  r2KeyPrefix: "backups/",
  excludeDirs: ["cache", "completions", "debug-proxy"],
} as const;

export const BACKUP_QUOTAS: Record<
  MemberPlan,
  {
    maxBackups: number;
    maxSizePerBackupBytes: number;
    maxTotalStorageBytes: number;
    autoExpireDays: number | null;
  }
> = {
  free_trial: {
    maxBackups: 1,
    maxSizePerBackupBytes: 50 * 1024 * 1024,
    maxTotalStorageBytes: 50 * 1024 * 1024,
    autoExpireDays: 30,
  },
  plus: {
    maxBackups: 3,
    maxSizePerBackupBytes: 200 * 1024 * 1024,
    maxTotalStorageBytes: 600 * 1024 * 1024,
    autoExpireDays: 90,
  },
  pro: {
    maxBackups: 10,
    maxSizePerBackupBytes: 200 * 1024 * 1024,
    maxTotalStorageBytes: 2 * 1024 * 1024 * 1024,
    autoExpireDays: null,
  },
} as const;
