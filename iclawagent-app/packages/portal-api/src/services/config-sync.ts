import type { InstanceRow, MemberConfigRow } from "@iclawagent/shared";
import { SERVICE_PORTS, LLM_PROVIDER_BASE_URLS, LLM_PROVIDERS, REDIS_KEYS, resolveModelRef, buildOpenClawProviderConfig, buildCodexOAuthAgentsDefaults } from "@iclawagent/shared";
import { getSupabase, getRedis } from "../env.js";
import * as orch from "./orchestrator-client.js";

const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 2_000;

async function withRetry<T>(
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        const delay = BACKOFF_BASE_MS * attempt;
        console.warn(
          `[config-sync] ${label} attempt ${attempt}/${MAX_RETRIES} failed, retrying in ${delay}ms`,
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

/**
 * Find the member's running instance. Returns null if none exists.
 */
async function findRunningInstance(
  memberId: string,
): Promise<InstanceRow | null> {
  const db = getSupabase();
  const { data } = await db
    .from("instances")
    .select("*")
    .eq("member_id", memberId)
    .eq("status", "running")
    .limit(1)
    .single();

  return (data as unknown as InstanceRow) ?? null;
}

/**
 * Build the OpenClaw config.patch payload that sets the default model.
 * When llmAuthMode is "codex_oauth", the default agent is set to the canonical
 * `openai/<model>` Codex ref + per-model `agentRuntime.id: "codex"` binding
 * (OpenClaw 2026.6.x retired the legacy `openai-codex/*` namespace). Otherwise
 * it routes the requested provider through the sidecar proxy.
 *
 * Uses shared helpers resolveModelRef / buildOpenClawProviderConfig /
 * buildCodexOAuthAgentsDefaults to keep the same prefix-guard, api-mode mapping,
 * and Codex shape as orchestrator provision.ts.
 */
function buildModelPatchPayload(
  provider: string,
  model: string,
  llmAuthMode?: string,
): string {
  const sidecarBase = `http://localhost:${SERVICE_PORTS.sidecar}/v1`;
  const isCodexOAuth = llmAuthMode === "codex_oauth";

  const agentsDefaults = isCodexOAuth
    ? buildCodexOAuthAgentsDefaults()
    : { model: resolveModelRef(provider, model) };

  const providerConfig = buildOpenClawProviderConfig(provider, sidecarBase);

  return JSON.stringify({
    agents: {
      defaults: agentsDefaults,
    },
    models: {
      providers: {
        [provider]: providerConfig,
      },
    },
  });
}

/**
 * Sync LLM model/provider change to the running instance.
 * Updates both the OpenClaw agent config (default model) and the
 * sidecar upstream URL so the proxy routes to the correct provider API.
 */
export async function syncModelChange(memberId: string): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  const db = getSupabase();
  const { data: cfgData } = await db
    .from("member_configs")
    .select("llm_provider, llm_model, llm_auth_mode")
    .eq("member_id", memberId)
    .single();
  const cfg = cfgData as Pick<MemberConfigRow, "llm_provider" | "llm_model" | "llm_auth_mode"> | null;
  if (!cfg) return;

  await withRetry("syncModelChange", () =>
    orch.patchConfig(instance.id, {
      raw: buildModelPatchPayload(cfg.llm_provider, cfg.llm_model, cfg.llm_auth_mode),
    }),
  );
}

/**
 * Sync LLM provider change to the sidecar (upstream URL + auth header mode).
 * In codex_oauth mode the model routes through OpenClaw's native Codex
 * app-server harness (no sidecar routing needed), so we always sync the
 * standard provider to sidecar.
 */
export async function syncProviderChange(
  memberId: string,
  provider: string,
): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  const descriptor = LLM_PROVIDERS[provider];
  const upstreamUrl = descriptor?.baseUrl ?? LLM_PROVIDER_BASE_URLS[provider];
  const apiStyle = descriptor?.apiStyle;
  await withRetry("syncProviderChange", () =>
    orch.setProvider(instance.id, provider, upstreamUrl, apiStyle),
  );
}

/**
 * Rotate the LLM API key on the running instance's sidecar (zero downtime).
 * Pass `provider` to update the keyring entry for a specific provider without
 * flipping activeProvider. Omit to fall back to the current active provider
 * (backward-compat behavior).
 */
export async function syncApiKeyRotation(
  memberId: string,
  apiKey: string,
  upstreamUrl?: string,
  provider?: string,
): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  await withRetry("syncApiKeyRotation", () =>
    orch.rotateKey(instance.id, apiKey, upstreamUrl, provider),
  );
}

/**
 * Sync skill enablement change (no restart needed).
 */
export async function syncSkillUpdate(memberId: string): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  try {
    await orch.patchConfig(instance.id, {
      raw: JSON.stringify({}),
    });
  } catch (err) {
    console.warn("[config-sync] Skill update sync failed:", err);
  }
}

/**
 * Sync auth mode change to the running instance via Orchestrator.
 * When switching away from codex_oauth, also deactivates native OpenClaw auth
 * (restores sidecar proxy config and clears auth-profiles.json).
 */
export async function syncAuthModeChange(
  memberId: string,
  authMode: string,
): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  if (authMode !== "codex_oauth") {
    try {
      await orch.deactivateCodexOAuth(instance.id);
    } catch (err) {
      console.warn("[config-sync] Codex OAuth deactivation during auth mode switch (non-fatal):", err);
    }
  }

  await withRetry("syncAuthModeChange", () =>
    orch.setAuthMode(instance.id, authMode),
  );
}

/**
 * Activate Codex OAuth on the running instance via Orchestrator.
 * Writes auth-profiles.json + config-patches provider to use OpenClaw native auth.
 * Stores tokens in Redis only until runtime activation succeeds. OpenAI refresh
 * tokens are single-use after OpenClaw rotates them, so a successful activation
 * must consume the pending record instead of leaving a stale replay source.
 */
export async function syncCodexOAuthTokens(
  memberId: string,
  tokens: { accessToken: string; refreshToken: string; expiresIn: number },
): Promise<void> {
  const redis = getRedis();
  const pendingKey = `${REDIS_KEYS.pendingCodexTokens}${memberId}`;
  await redis.set(
    pendingKey,
    JSON.stringify({ ...tokens, activateNative: true }),
    { ex: 7 * 24 * 3600 },
  );

  const instance = await findRunningInstance(memberId);
  if (!instance) {
    console.log("[config-sync] No running instance; codex tokens stored in Redis for deferred sync");
    return;
  }

  await withRetry("syncCodexOAuthTokens", async () => {
    await orch.activateCodexOAuth(instance.id, tokens);
    await redis.del(pendingKey);
  });
}

/**
 * Deactivate Codex OAuth on the running instance via Orchestrator.
 * Restores sidecar proxy config and clears auth-profiles.json.
 * Also removes the Redis pending token so a future re-provision does not
 * accidentally re-activate with stale credentials.
 */
export async function clearCodexOAuthTokens(
  memberId: string,
): Promise<void> {
  const redis = getRedis();
  const pendingKey = `${REDIS_KEYS.pendingCodexTokens}${memberId}`;
  await redis.del(pendingKey);

  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  try {
    await orch.deactivateCodexOAuth(instance.id);
  } catch (err) {
    console.warn("[config-sync] Deactivate codex oauth failed:", err);
  }
}

/**
 * Sync quota changes after subscription update.
 */
export async function syncQuotaChange(
  memberId: string,
  plan: string,
  dailyLimit: number,
  sidecarDailyLimit: number,
  trialExpiresAt: string | null,
): Promise<void> {
  const instance = await findRunningInstance(memberId);
  if (!instance) return;

  try {
    await orch.syncQuota(instance.id, {
      plan: plan as "free_trial" | "plus" | "pro",
      dailyLimit,
      sidecarDailyLimit,
      trialExpiresAt,
    });
  } catch (err) {
    console.warn("[config-sync] Quota sync failed:", err);
  }
}
