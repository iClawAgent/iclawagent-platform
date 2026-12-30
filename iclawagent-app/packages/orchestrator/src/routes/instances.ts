import { Hono } from "hono";
import type {
  OrchestratorProvisionRequest,
  OrchestratorConfigPatchRequest,
  OrchestratorQuotaSyncRequest,
  OrchestratorInstanceResponse,
  OrchestratorPairingDeviceRevokeRequest,
  InstanceRow,
  MemberPlan,
  BirdSkillSetupRequest,
  BirdSkillSetupResponse,
} from "@iclawagent/shared";
import { REDIS_KEYS, SERVICE_PORTS, OPENCLAW_DEFAULTS, LLM_PROVIDERS } from "@iclawagent/shared";
import * as backupService from "../services/backup.js";
import * as pairingRelay from "../services/pairing-relay.js";
import { PairingRelayError } from "../services/pairing-relay.js";
import { getSupabase, getRedis } from "../env.js";
import { createBirdSetupToken } from "../lib/bird-token-store.js";
import { createGogSetupToken } from "../lib/gog-token-store.js";
import { createSidecarAdminActionToken } from "../lib/skills-admin-action-token-store.js";
import {
  provisionInstance,
  InstanceAlreadyExistsError,
} from "../services/provision.js";
import { PlacementPoolExhaustedError, UnknownPlacementError } from "../services/server-placement.js";
import {
  stopInstance,
  startInstance,
  destroyInstance,
  upgradeInstance,
} from "../services/lifecycle.js";
import {
  resolveLlmProviderBaseUrl,
  rotateApiKey,
  seedLlmKeyringOnSidecar,
  toSidecarKeyTarget,
} from "../services/sidecar-key.js";
import { getHealthReport } from "../services/health.js";


import { getProvisioner } from "../providers/index.js";
import { SidecarHttpError } from "../lib/sidecar-http-error.js";
import { buildSidecarUrl } from "@iclawagent/shared";
import type {
  WorkspaceFileListResponse,
  WorkspaceFileContentResponse,
  WorkspaceFileWriteResponse,
} from "@iclawagent/shared";

const GENERIC_SKILLS_ADMIN_ACTIONS = new Set([
  "GET /admin/skills/status",
  "POST /admin/skills/install",
  "PATCH /admin/skills/update",
  "POST /admin/skills/dep-install",
  "DELETE /admin/skills/uninstall",
]);
const LLM_KEYRING_MAX_ENTRIES = 32;
const VALID_API_STYLES: ReadonlySet<string> = new Set(Object.values(LLM_PROVIDERS).map((p) => p.apiStyle));

function isGenericSkillsAdminAction(method: string, path: string): boolean {
  return GENERIC_SKILLS_ADMIN_ACTIONS.has(`${method.toUpperCase()} ${path}`);
}

function parseSidecarExecResponse<T>(stdout: string, path: string): T {
  const lines = stdout.trim().split("\n");
  const statusCodeStr = lines.pop() || "0";
  const statusCode = parseInt(statusCodeStr, 10);
  const bodyText = lines.join("\n");

  if (statusCode < 200 || statusCode >= 300) {
    throw new SidecarHttpError(statusCode, `sidecar ${path} failed: ${statusCode} ${bodyText}`);
  }

  if (!bodyText.trim()) return {} as T;
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    return {} as T;
  }
}

async function relaySidecarAdminActionViaToken<T>(
  instance: InstanceRow,
  method: string,
  path: string,
  payload: unknown,
  timeoutMs: number,
): Promise<T> {
  const tokenCallbackBaseUrl = process.env.TOKEN_CALLBACK_BASE_URL ?? "";
  if (!tokenCallbackBaseUrl) {
    throw new Error("TOKEN_CALLBACK_BASE_URL not configured");
  }

  const actionToken = await createSidecarAdminActionToken({
    instanceId: instance.id,
    sidecarAdminToken: instance.sidecar_admin_token,
    method,
    path,
    payload,
  });
  const tokenBody = JSON.stringify({
    token: actionToken,
    instanceId: instance.id,
    tokenCallbackBaseUrl,
  });

  const provisioner = getProvisioner(instance.provider!, {
    flyAppName: instance.fly_app_name,
    zeaburProjectId: instance.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
  });
  const resourceId = instance.zeabur_service_id!;
  const url = `http://localhost:${SERVICE_PORTS.sidecar}/internal/admin-action-by-token`;
  const execTimeout = Math.max(30, Math.ceil(timeoutMs / 1000));
  const result = await provisioner.exec(
    resourceId,
    [
      "curl", "-sS", "-w", "\n%{http_code}",
      "-X", "POST", url,
      "-H", "Content-Type: application/json",
      "--data-binary", "@-",
    ],
    execTimeout,
    tokenBody,
  );

  if (result.exitCode !== 0) {
    throw new Error(`sidecar ${path} via token exec failed (exit ${result.exitCode})`);
  }

  return parseSidecarExecResponse<T>(result.stdout, path);
}

async function callSidecarApi<T>(
  instance: InstanceRow,
  method: string,
  path: string,
  payload?: any,
  timeoutMs: number = 10_000,
): Promise<T> {
  if ((instance.provider ?? "flyio") === "flyio") {
    if (!instance.fly_machine_id) throw new Error("Missing fly_machine_id");
    const base = buildSidecarUrl(instance.fly_machine_id, instance.fly_app_name);
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Token": instance.sidecar_admin_token,
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new SidecarHttpError(res.status, `sidecar ${path} failed: ${res.status} ${await res.text()}`);
    if (res.status === 204 || res.headers.get("content-length") === "0") return {} as T;
    return res.json().catch(() => ({})) as Promise<T>;
  } else {
    const provisioner = getProvisioner(instance.provider!, {
      flyAppName: instance.fly_app_name,
      zeaburProjectId: instance.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
    });
    const resourceId = instance.zeabur_service_id!;
    const url = `http://localhost:${SERVICE_PORTS.sidecar}${path}`;
    const execTimeout = Math.max(30, Math.ceil(timeoutMs / 1000));

    if (payload !== undefined || isGenericSkillsAdminAction(method, path)) {
      return relaySidecarAdminActionViaToken<T>(
        instance,
        method.toUpperCase(),
        path,
        payload,
        timeoutMs,
      );
    }
    
    const result = await provisioner.exec(resourceId, [
      "sh", "-c",
      `curl -sS -w '\\n%{http_code}' -X '${method.replace(/'/g, "'\\''")}' '${url.replace(/'/g, "'\\''")}' -H "X-Admin-Token: $SIDECAR_ADMIN_TOKEN"`,
    ], execTimeout);
    if (result.exitCode !== 0) {
      throw new Error(`sidecar ${path} via exec failed (exit ${result.exitCode}): ${result.stdout} ${result.stderr}`);
    }
    
    return parseSidecarExecResponse<T>(result.stdout, path);
  }
}

export const instanceRouter = new Hono();

function requireMachineId(instance: InstanceRow): string {
  if (!instance.fly_machine_id) {
    throw new Error("This operation requires a Fly.io instance (no fly_machine_id)");
  }
  return instance.fly_machine_id;
}

function toResponse(row: InstanceRow): OrchestratorInstanceResponse {
  return {
    id: row.id,
    memberId: row.member_id,
    status: row.status,
    region: row.region,
    provider: row.provider ?? "flyio",
    flyMachineId: row.fly_machine_id,
    imageVersion: row.image_version,
    createdAt: row.created_at,
    lastHealthAt: row.last_health_at,
    zeaburServiceId: row.zeabur_service_id,
  };
}

// ─── POST /instances — Provision ─────────────────────────────────────────────

instanceRouter.post("/instances", async (c) => {
  const body = await c.req.json<OrchestratorProvisionRequest>();
  if (!body.memberId) {
    return c.json({ error: "memberId is required" }, 400);
  }
  try {
    const result = await provisionInstance(body);
    const status = result.status === "provisioning" ? 202 : 201;
    return c.json(result, status);
  } catch (err) {
    if (err instanceof InstanceAlreadyExistsError) {
      return c.json({ error: err.message }, 409);
    }
    if (err instanceof UnknownPlacementError) {
      return c.json({ error: "UNKNOWN_PLACEMENT_CODE", message: err.message }, 400);
    }
    if (err instanceof PlacementPoolExhaustedError) {
      return c.json({ error: "PLACEMENT_POOL_EXHAUSTED", message: err.message }, 409);
    }
    const message = err instanceof Error ? err.message : "provision_failed";
    console.error("[api] Provision failed:", err);
    return c.json({ error: message }, 500);
  }
});

// ─── DELETE /instances/:id — Destroy ─────────────────────────────────────────

instanceRouter.delete("/instances/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await destroyInstance(id);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "destroy_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances — List ───────────────────────────────────────────────────

instanceRouter.get("/instances", async (c) => {
  const memberId = c.req.query("memberId");
  const db = getSupabase();

  let query = db
    .from("instances")
    .select("*")
    .neq("status", "destroyed")
    .order("created_at", { ascending: false });

  if (memberId) {
    query = query.eq("member_id", memberId);
  }

  const { data, error } = await query;
  if (error) return c.json({ error: error.message }, 500);

  const rows = (data ?? []) as unknown as InstanceRow[];
  return c.json(rows.map(toResponse));
});

// ─── GET /instances/health — Health aggregate ────────────────────────────────

instanceRouter.get("/instances/health", async (c) => {
  try {
    const report = await getHealthReport();
    return c.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : "health_check_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id — Get single ─────────────────────────────────────────

instanceRouter.get("/instances/:id", async (c) => {
  const id = c.req.param("id");
  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  return c.json(toResponse(data as unknown as InstanceRow));
});

// ─── POST /instances/:id/stop ────────────────────────────────────────────────

instanceRouter.post("/instances/:id/stop", async (c) => {
  const id = c.req.param("id");
  try {
    await stopInstance(id);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "stop_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/start ───────────────────────────────────────────────

instanceRouter.post("/instances/:id/start", async (c) => {
  const id = c.req.param("id");
  try {
    await startInstance(id);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "start_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/telegram-bind — Inject allowFrom after Telegram binding

instanceRouter.post("/instances/:id/telegram-bind", async (c) => {
  const id = c.req.param("id");
  const { telegramUserId } = await c.req.json<{ telegramUserId: number }>();
  if (!telegramUserId) return c.json({ error: "telegramUserId required" }, 400);

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  const patchPayload = {
    channels: {
      telegram: {
        dmPolicy: "allowlist",
        allowFrom: [String(telegramUserId)],
      },
    },
  };

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/config-patch", { raw: JSON.stringify(patchPayload) });
    
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "telegram_bind_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PATCH /instances/:id/config — Config sync via Sidecar relay ─────────────

instanceRouter.patch("/instances/:id/config", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<OrchestratorConfigPatchRequest>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/config-patch", { raw: body.raw ?? JSON.stringify(body) });
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "config_patch_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PATCH /instances/:id/quota — Quota sync to Sidecar ─────────────────────

instanceRouter.patch("/instances/:id/quota", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<OrchestratorQuotaSyncRequest>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/quota-sync", body);
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "quota_sync_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/upgrade — Rolling image upgrade ─────────────────────

instanceRouter.post("/instances/:id/upgrade", async (c) => {
  const id = c.req.param("id");
  const { imageRef } = await c.req.json<{ imageRef: string }>();

  if (!imageRef) return c.json({ error: "imageRef required" }, 400);

  try {
    await upgradeInstance(id, imageRef);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "upgrade_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/rotate-key — Sidecar key rotation ──────────────────

instanceRouter.post("/instances/:id/rotate-key", async (c) => {
  const id = c.req.param("id");
  const { apiKey, upstreamUrl, provider } = await c.req.json<{
    apiKey: string;
    upstreamUrl?: string;
    /** If provided, update the keyring entry for this provider without flipping activeProvider. */
    provider?: string;
  }>();

  if (!apiKey) return c.json({ error: "apiKey required" }, 400);

  try {
    await rotateApiKey(id, apiKey, upstreamUrl, provider);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "rotate_key_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/llm-keyring — Bulk-seed keyring after rebuild ───────

instanceRouter.post("/instances/:id/llm-keyring", async (c) => {
  const id = c.req.param("id");
  const rawBody = await c.req.json<{
    entries: Array<{ provider: string; apiKey: string; baseUrl?: string; apiStyle?: string }>;
    activeProvider?: string;
  }>();

  if (!Array.isArray(rawBody.entries)) {
    return c.json({ error: "entries must be an array" }, 400);
  }

  if (rawBody.entries.length > LLM_KEYRING_MAX_ENTRIES) {
    return c.json({ error: "too_many_entries", max: LLM_KEYRING_MAX_ENTRIES }, 400);
  }

  // Narrow the apiStyle string to the expected union type validated at runtime.
  const body = {
    ...rawBody,
    entries: rawBody.entries.map((e) => ({
      ...e,
      apiStyle: (VALID_API_STYLES.has(e.apiStyle ?? "") ? e.apiStyle : undefined) as
        | "openai" | "anthropic" | "google-generative-ai" | undefined,
    })),
  };

  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await seedLlmKeyringOnSidecar(toSidecarKeyTarget(instance), body);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "llm_keyring_seed_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/auth-mode — Set auth mode on sidecar ────────────────

instanceRouter.post("/instances/:id/auth-mode", async (c) => {
  const id = c.req.param("id");
  const { authMode } = await c.req.json<{ authMode: string }>();
  if (!authMode) return c.json({ error: "authMode required" }, 400);

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/set-auth-mode", { authMode });
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "set_auth_mode_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/set-provider — Set LLM provider on sidecar ──────────

instanceRouter.post("/instances/:id/set-provider", async (c) => {
  const id = c.req.param("id");
  const { provider, apiStyle } = await c.req.json<{
    provider: string;
    upstreamUrl?: string;
    apiStyle?: "openai" | "anthropic" | "google-generative-ai";
  }>();
  if (!provider) return c.json({ error: "provider required" }, 400);
  let upstreamUrl: string;
  let resolvedApiStyle: "openai" | "anthropic" | "google-generative-ai";
  try {
    upstreamUrl = resolveLlmProviderBaseUrl(provider);
    resolvedApiStyle = LLM_PROVIDERS[provider].apiStyle;
  } catch (err) {
    const message = err instanceof Error ? err.message : "unsupported_provider";
    return c.json({ error: message }, 400);
  }

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/set-provider", { provider, upstreamUrl, apiStyle: apiStyle ?? resolvedApiStyle });
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "set_provider_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/activate-codex-oauth — Composite OAuth activation ──

instanceRouter.post("/instances/:id/activate-codex-oauth", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    const redis = getRedis();
    await redis.set(
      `${REDIS_KEYS.pendingCodexTokens}${instance.member_id}`,
      JSON.stringify({ ...body, activateNative: true }),
      { ex: 7 * 24 * 3600 },
    );
    return c.json({ ok: true, deferred: true });
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/activate-codex-oauth", body);
    return c.json({ ok: true });
  } catch (err) {
    const redis = getRedis();
    await redis.set(
      `${REDIS_KEYS.pendingCodexTokens}${instance.member_id}`,
      JSON.stringify({ ...body, activateNative: true }),
      { ex: 7 * 24 * 3600 },
    );
    const message =
      err instanceof Error ? err.message : "activate_codex_oauth_failed";
    console.warn(
      `[instances] Codex OAuth activation failed, deferred to Redis: ${message}`,
    );
    return c.json({ ok: true, deferred: true });
  }
});

// ─── POST /instances/:id/deactivate-codex-oauth — Composite OAuth deactivation

instanceRouter.post("/instances/:id/deactivate-codex-oauth", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/deactivate-codex-oauth");
    
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "deactivate_codex_oauth_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/codex-oauth — Forward OAuth tokens to sidecar ───────

instanceRouter.post("/instances/:id/codex-oauth", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    const redis = getRedis();
    await redis.set(
      `${REDIS_KEYS.pendingCodexTokens}${instance.member_id}`,
      JSON.stringify(body),
      { ex: 7 * 24 * 3600 },
    );
    return c.json({ ok: true, deferred: true });
  }

  try {
    await callSidecarApi<any>(instance, "POST", "/admin/codex-oauth-tokens", body);
    return c.json({ ok: true });
  } catch (err) {
    const redis = getRedis();
    await redis.set(
      `${REDIS_KEYS.pendingCodexTokens}${instance.member_id}`,
      JSON.stringify(body),
      { ex: 7 * 24 * 3600 },
    );
    const message =
      err instanceof Error ? err.message : "codex_oauth_tokens_failed";
    console.warn(`[instances] Codex OAuth token sync failed, deferred to Redis: ${message}`);
    return c.json({ ok: true, deferred: true });
  }
});

// ─── DELETE /instances/:id/codex-oauth — Clear OAuth tokens on sidecar ───────

instanceRouter.delete("/instances/:id/codex-oauth", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    await callSidecarApi<any>(instance, "DELETE", "/admin/codex-oauth-tokens");
    
    return c.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "clear_codex_oauth_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/skills/install — Install skill from ClawHub ─────────

instanceRouter.post("/instances/:id/skills/install", async (c) => {
  const id = c.req.param("id");
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug) return c.json({ error: "slug is required" }, 400);

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "POST", "/admin/skills/install", { slug });
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "skills_install_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/skills/status — Query installed skills status ─────────

instanceRouter.get("/instances/:id/skills/status", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "GET", "/admin/skills/status");
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "skills_status_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PATCH /instances/:id/skills/update — Toggle/configure a skill ───────────

instanceRouter.patch("/instances/:id/skills/update", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    skillKey: string;
    enabled?: boolean;
    apiKey?: string;
    env?: Record<string, string>;
  }>();
  if (!body.skillKey) return c.json({ error: "skillKey is required" }, 400);

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "PATCH", "/admin/skills/update", body);
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "skills_update_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/skills/dep-install — Install skill dependency ───────

instanceRouter.post("/instances/:id/skills/dep-install", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    name: string;
    installId: string;
    timeoutMs?: number;
  }>();
  if (!body.name || !body.installId) {
    return c.json({ error: "name and installId are required" }, 400);
  }

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "POST", "/admin/skills/dep-install", body);
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "skills_dep_install_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/skills/bird/setup — Setup bird skill ──────────────────

/**
 * Bird skill setup relay.
 * Secret-safe transport: writes JSON to temp file, uses curl --data-binary @file.
 * Never embeds secrets in shell argv.
 */
instanceRouter.post("/instances/:id/skills/bird/setup", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<BirdSkillSetupRequest>();

  // Validate required fields
  if (!body.authToken || !body.ct0) {
    return c.json(
      { error: "authToken and ct0 are required" },
      400,
    );
  }
  if (body.authMode !== "cookies") {
    return c.json(
      { error: "Only cookies auth mode is supported in Phase 1" },
      400,
    );
  }

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    // Use secret-safe relay: write payload to temp file, use curl --data-binary @file
    if ((instance.provider ?? "flyio") === "flyio") {
      // For Fly.io, use direct fetch with JSON body
      const result = await callSidecarApi<BirdSkillSetupResponse>(
        instance,
        "POST",
        "/admin/skills/bird/setup",
        body,
        body.timeoutMs ?? 30_000,
      );
      return c.json(result);
    } else {
      // For Zeabur: credentials must NEVER appear in executeCommand argv (logged by Zeabur).
      // Token exchange pattern:
      //   1. Store credentials in Redis (one-time token, UUID, 5-min TTL).
      //   2. Exec to sidecar carries only the non-secret token UUID + instanceId.
      //   3. Sidecar calls back to portal-api /sidecar/skills/bird/setup-token/:token
      //      with its own sidecarAdminToken for auth to receive the actual credentials.
      const tokenCallbackBaseUrl = process.env.TOKEN_CALLBACK_BASE_URL ?? "";
      if (!tokenCallbackBaseUrl) {
        return c.json({ error: "TOKEN_CALLBACK_BASE_URL not configured" }, 500);
      }

      const setupToken = await createBirdSetupToken(id, instance.sidecar_admin_token, body.authToken, body.ct0);
      const tokenBody = JSON.stringify({ token: setupToken, instanceId: id, tokenCallbackBaseUrl });

      const provisioner = getProvisioner(instance.provider!, {
        flyAppName: instance.fly_app_name,
        zeaburProjectId: instance.zeabur_project_id ?? undefined,
        zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
      });
      const resourceId = instance.zeabur_service_id!;
      // /internal/ path has no adminAuth middleware — the token exchange is self-authenticating.
      // The sidecar admin token must NEVER appear in exec argv (logged by Zeabur).
      const url = `http://localhost:${SERVICE_PORTS.sidecar}/internal/skills/bird/setup-by-token`;
      const timeoutMs = body.timeoutMs ?? 30_000;
      const execTimeout = Math.max(30, Math.ceil(timeoutMs / 1000));

      // tokenBody contains only a UUID + instanceId + portal-api callback URL — no credentials,
      // no sidecar admin token. The sidecar authenticates the token exchange by calling
      // back to portal-api with its own SIDECAR_ADMIN_TOKEN from its container env.
      const curlCommand = [
        "curl", "-sS", "-w", "\n%{http_code}",
        "-X", "POST", url,
        "-H", "Content-Type: application/json",
        "--data-binary", "@-",
      ];
      const result = await provisioner.exec(resourceId, curlCommand, execTimeout, tokenBody);

      if (result.exitCode !== 0) {
        throw new Error("bird_setup_exec_failed");
      }

      const lines = result.stdout.trim().split("\n");
      const statusCodeStr = lines.pop() || "0";
      const statusCode = parseInt(statusCodeStr, 10);
      const bodyText = lines.join("\n");

      if (statusCode < 200 || statusCode >= 300) {
        throw new Error(`bird_setup_sidecar_error:${statusCode}`);
      }

      if (!bodyText.trim()) {
        return c.json({ error: "empty_response" }, 500);
      }

      try {
        return c.json(JSON.parse(bodyText) as BirdSkillSetupResponse);
      } catch {
        return c.json({ error: "invalid_response" }, 500);
      }
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : "bird_setup_failed";
    // Log the structured code only — never log body text from sidecar responses
    console.error("[orchestrator] bird setup failed:", code);
    return c.json({ error: "bird_setup_failed" }, 500);
  }
});

// ─── Gog skill relay routes ───────────────────────────────────────────────────
// All routes follow the same pattern: load instance, require running, relay.
// Secret-bearing routes use token exchange on Zeabur to avoid logging secrets in exec argv.

async function loadRunningInstance(id: string): Promise<InstanceRow | null> {
  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return null;
  const instance = data as unknown as InstanceRow;
  return instance.status === "running" ? instance : null;
}

/**
 * Relay a secret-bearing gog action to the sidecar.
 * On Fly.io: direct fetch (no exec logging concern).
 * On Zeabur: token exchange — store payload in Redis, exec with UUID only,
 * sidecar calls back to portal-api to retrieve payload.
 */
async function relayGogSecretAction<T>(
  instance: InstanceRow,
  sidecarPath: string,
  internalPath: string,
  body: unknown,
  timeoutMs: number,
): Promise<T> {
  if ((instance.provider ?? "flyio") === "flyio") {
    return callSidecarApi<T>(instance, "POST", sidecarPath, body, timeoutMs);
  }

  // Zeabur: token exchange pattern — secrets never appear in exec argv.
  const tokenCallbackBaseUrl = process.env.TOKEN_CALLBACK_BASE_URL ?? "";
  if (!tokenCallbackBaseUrl) {
    throw new Error("TOKEN_CALLBACK_BASE_URL not configured");
  }

  const setupToken = await createGogSetupToken(instance.id, instance.sidecar_admin_token, body);
  const tokenBody = JSON.stringify({ token: setupToken, instanceId: instance.id, tokenCallbackBaseUrl });

  const provisioner = getProvisioner(instance.provider!, {
    flyAppName: instance.fly_app_name,
    zeaburProjectId: instance.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
  });
  const resourceId = instance.zeabur_service_id!;
  const url = `http://localhost:${SERVICE_PORTS.sidecar}${internalPath}`;
  const execTimeout = Math.max(30, Math.ceil(timeoutMs / 1000));

  // tokenBody contains only a UUID + instanceId + portal-api callback URL — no secrets.
  const curlCommand = [
    "curl", "-sS", "-w", "\n%{http_code}",
    "-X", "POST", url,
    "-H", "Content-Type: application/json",
    "--data-binary", "@-",
  ];
  const result = await provisioner.exec(resourceId, curlCommand, execTimeout, tokenBody);

  if (result.exitCode !== 0) {
    throw new Error(`gog_exec_failed: ${internalPath}`);
  }

  const lines = result.stdout.trim().split("\n");
  const statusCodeStr = lines.pop() || "0";
  const statusCode = parseInt(statusCodeStr, 10);
  const bodyText = lines.join("\n");

  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`gog_sidecar_error:${statusCode}`);
  }

  if (!bodyText.trim()) return {} as T;
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    return {} as T;
  }
}

/**
 * Relay a non-secret gog action to the sidecar.
 * Zeabur still receives the sidecar admin token through exec stdin so secrets
 * do not appear in logged argv, but no Redis token exchange is needed.
 */
async function relayGogNonSecretAction<T>(
  instance: InstanceRow,
  method: string,
  sidecarPath: string,
  body: unknown,
  timeoutMs: number,
): Promise<T> {
  if ((instance.provider ?? "flyio") === "flyio") {
    return callSidecarApi<T>(instance, method, sidecarPath, body, timeoutMs);
  }

  const provisioner = getProvisioner(instance.provider!, {
    flyAppName: instance.fly_app_name,
    zeaburProjectId: instance.zeabur_project_id ?? undefined,
    zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
  });
  const resourceId = instance.zeabur_service_id!;
  const url = `http://localhost:${SERVICE_PORTS.sidecar}${sidecarPath}`;
  const execTimeout = Math.max(30, Math.ceil(timeoutMs / 1000));
  const stdin = `${instance.sidecar_admin_token}\n${JSON.stringify(body ?? {})}`;
  const curlCommand = [
    "sh",
    "-c",
    "tmp=\"$(mktemp)\"; cat > \"$tmp\"; token=\"$(sed -n '1p' \"$tmp\")\"; tail -n +2 \"$tmp\" | curl -sS -w \"\\n%{http_code}\" -X \"$1\" \"$2\" -H \"Content-Type: application/json\" -H \"X-Admin-Token: $token\" --data-binary @-; status=$?; rm -f \"$tmp\"; exit \"$status\"",
    "sh",
    method,
    url,
  ];
  const result = await provisioner.exec(resourceId, curlCommand, execTimeout, stdin);

  if (result.exitCode !== 0) {
    throw new Error(`gog_exec_failed: ${sidecarPath}`);
  }

  const lines = result.stdout.trim().split("\n");
  const statusCodeStr = lines.pop() || "0";
  const statusCode = parseInt(statusCodeStr, 10);
  const bodyText = lines.join("\n");

  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`gog_sidecar_error:${statusCode}`);
  }

  if (!bodyText.trim()) return {} as T;
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    return {} as T;
  }
}

instanceRouter.post("/instances/:id/skills/gog/setup", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const instance = await loadRunningInstance(id);
  if (!instance) return c.json({ error: "instance_not_running" }, 409);
  try {
    const result = await relayGogSecretAction<any>(
      instance,
      "/admin/skills/gog/setup",
      "/internal/skills/gog/setup-by-token",
      body,
      120_000,
    );
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "gog_setup_failed";
    console.error("[orchestrator] gog setup failed:", code);
    return c.json({ error: "gog_setup_failed" }, 500);
  }
});

instanceRouter.get("/instances/:id/skills/gog/status", async (c) => {
  const id = c.req.param("id");
  const instance = await loadRunningInstance(id);
  if (!instance) return c.json({ error: "instance_not_running" }, 409);
  try {
    // GET status has no secret body — safe for both providers.
    const result = await callSidecarApi<any>(instance, "GET", "/admin/skills/gog/status");
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "gog_status_failed";
    return c.json({ error: code }, 500);
  }
});

instanceRouter.delete("/instances/:id/skills/gog/disconnect", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const instance = await loadRunningInstance(id);
  if (!instance) return c.json({ error: "instance_not_running" }, 409);
  try {
    const result = await relayGogNonSecretAction<any>(
      instance,
      "DELETE",
      "/admin/skills/gog/disconnect",
      body,
      30_000,
    );
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "gog_disconnect_failed";
    return c.json({ error: code }, 500);
  }
});

instanceRouter.post("/instances/:id/skills/gog/oauth/start", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const instance = await loadRunningInstance(id);
  if (!instance) return c.json({ error: "instance_not_running" }, 409);
  try {
    const result = await relayGogSecretAction<any>(
      instance,
      "/admin/skills/gog/oauth/start",
      "/internal/skills/gog/oauth-start-by-token",
      body,
      30_000,
    );
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "gog_oauth_start_failed";
    return c.json({ error: code }, 500);
  }
});

instanceRouter.post("/instances/:id/skills/gog/oauth/complete", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const instance = await loadRunningInstance(id);
  if (!instance) return c.json({ error: "instance_not_running" }, 409);
  try {
    const result = await relayGogSecretAction<any>(
      instance,
      "/admin/skills/gog/oauth/complete",
      "/internal/skills/gog/oauth-complete-by-token",
      body,
      60_000,
    );
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "gog_oauth_complete_failed";
    return c.json({ error: code }, 500);
  }
});

// ─── DELETE /instances/:id/skills/uninstall — Remove skill content ───────────

instanceRouter.delete("/instances/:id/skills/uninstall", async (c) => {
  const id = c.req.param("id");
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug) return c.json({ error: "slug is required" }, 400);

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "DELETE", "/admin/skills/uninstall", { slug });
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "skills_uninstall_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/workspace/files — List workspace files ────────────────

instanceRouter.get("/instances/:id/workspace/files", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<WorkspaceFileListResponse>(instance, "GET", "/admin/workspace/files");
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "workspace_files_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/workspace/files/:filename — Read workspace file ──────

instanceRouter.get("/instances/:id/workspace/files/:filename", async (c) => {
  const id = c.req.param("id");
  const filename = c.req.param("filename");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<WorkspaceFileContentResponse>(instance, "GET", `/admin/workspace/files/${encodeURIComponent(filename)}`);
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "workspace_file_read_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PUT /instances/:id/workspace/files/:filename — Write workspace file ─────

instanceRouter.put("/instances/:id/workspace/files/:filename", async (c) => {
  const id = c.req.param("id");
  const filename = c.req.param("filename");
  const { content } = await c.req.json<{ content: string }>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<WorkspaceFileWriteResponse>(instance, "PUT", `/admin/workspace/files/${encodeURIComponent(filename)}`, { content });
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "workspace_file_write_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/workspace/skills/:slug — Read skill SKILL.md ─────────

instanceRouter.get("/instances/:id/workspace/skills/:slug", async (c) => {
  const id = c.req.param("id");
  const slug = c.req.param("slug");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<WorkspaceFileContentResponse>(instance, "GET", `/admin/workspace/skills/${encodeURIComponent(slug)}`);
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "workspace_skill_read_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PUT /instances/:id/workspace/skills/:slug — Write skill SKILL.md ────────

instanceRouter.put("/instances/:id/workspace/skills/:slug", async (c) => {
  const id = c.req.param("id");
  const slug = c.req.param("slug");
  const { content } = await c.req.json<{ content: string }>();

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<WorkspaceFileWriteResponse>(instance, "PUT", `/admin/workspace/skills/${encodeURIComponent(slug)}`, { content });
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "workspace_skill_write_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/gateway/restart — SIGUSR1 in-process restart ────────

instanceRouter.post("/instances/:id/gateway/restart", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "POST", "/admin/gateway/restart");
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "gateway_restart_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/gateway/status — Gateway process status ───────────────

instanceRouter.get("/instances/:id/gateway/status", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "GET", "/admin/gateway/status");
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "gateway_status_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/config-raw — Read openclaw.json ──────────────────────

instanceRouter.get("/instances/:id/config-raw", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "GET", "/admin/config");
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "config_read_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── PUT /instances/:id/config-raw — Write openclaw.json ─────────────────────

instanceRouter.put("/instances/:id/config-raw", async (c) => {
  const id = c.req.param("id");
  const { content } = await c.req.json<{ content: string }>();

  if (content === undefined || content === null) {
    return c.json({ error: "content is required" }, 400);
  }

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await callSidecarApi<any>(instance, "PUT", "/admin/config", { content });
    return c.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "config_write_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/codex-oauth/status — Query sidecar OAuth status ──────

instanceRouter.get("/instances/:id/codex-oauth/status", async (c) => {
  const id = c.req.param("id");

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    if ((instance.provider ?? "flyio") === "flyio") {
      const status = await callSidecarApi<any>(instance, "GET", "/admin/codex-oauth-status");
      return c.json(status);
    } else {
      const { getProvisioner } = await import("../providers/index.js");
      const provisioner = getProvisioner(instance.provider!, {
        flyAppName: instance.fly_app_name,
        zeaburProjectId: instance.zeabur_project_id ?? undefined,
        zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
      });
      const resourceId = instance.zeabur_service_id!;
      const adminToken = instance.sidecar_admin_token;
      const url = `http://localhost:${SERVICE_PORTS.sidecar}/admin/codex-oauth-status`;
      const shellScript = `curl -sf -X GET '${url}' -H 'Content-Type: application/json' -H 'X-Admin-Token: ${adminToken}'`;
      const result = await provisioner.exec(resourceId, ["sh", "-c", shellScript], 30);
      if (result.exitCode !== 0) {
        throw new Error(`sidecar codex-oauth-status via exec failed (exit ${result.exitCode}): ${result.stdout}`);
      }
      return c.json(JSON.parse(result.stdout));
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "codex_oauth_status_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/telegram-webhook — Forward webhook via exec (Zeabur only)
// TODO(Zeabur Migration): Temporary workaround for Zeabur port limitations.
// Zeabur only exposes one port (18789), so Gatekeeper cannot directly hit the Telegram webhook port (8080).
// This route uses `provisioner.exec` to run `curl` inside the container to deliver the webhook.
// Remove this once Gatekeeper and Orchestrator are running in the same Zeabur private network.

instanceRouter.post("/instances/:id/telegram-webhook", async (c) => {
  const id = c.req.param("id");
  const payload = await c.req.json();
  const secret = c.req.header("x-telegram-bot-api-secret-token");

  if (!secret) {
    return c.json({ error: "Missing secret" }, 401);
  }

  const db = getSupabase();
  const { data, error } = await db
    .from("instances")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  if ((instance.provider ?? "flyio") === "flyio") {
    return c.json({ error: "Use direct webhook URL for Fly.io" }, 400);
  }

  try {
    const { getProvisioner } = await import("../providers/index.js");
    const provisioner = getProvisioner(instance.provider!, {
      flyAppName: instance.fly_app_name,
      zeaburProjectId: instance.zeabur_project_id ?? undefined,
      zeaburEnvironmentId: instance.zeabur_environment_id ?? undefined,
    });

    const resourceId = instance.zeabur_service_id!;
    const b64 = Buffer.from(JSON.stringify(payload)).toString("base64");
    const shellScript = `echo '${b64}' | base64 -d | curl -sf -X POST 'http://localhost:${OPENCLAW_DEFAULTS.webhookPort}/telegram-webhook' -H 'Content-Type: application/json' -H 'X-Telegram-Bot-Api-Secret-Token: ${secret}' -d @-`;
    
    const result = await provisioner.exec(resourceId, ["sh", "-c", shellScript], 30);
    
    if (result.exitCode !== 0) {
      throw new Error(`webhook exec failed (exit ${result.exitCode}): ${result.stdout}`);
    }

    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "webhook_exec_failed";
    console.error(`[instances] telegram-webhook exec failed for ${id}:`, message);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/backup — Create backup ─────────────────────────────

instanceRouter.post("/instances/:id/backup", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ memberId: string; plan: MemberPlan; label?: string }>().catch(() => ({} as any));

  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await backupService.createBackup(instance, body.memberId, body.plan, body.label, callSidecarApi);
    return c.json(result, 202);
  } catch (err) {
    const message = err instanceof Error ? err.message : "backup_failed";
    if (message.includes("quota")) return c.json({ error: message }, 403);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /instances/:id/restore — Restore from backup ──────────────────────

instanceRouter.post("/instances/:id/restore", async (c) => {
  const id = c.req.param("id");
  const { backupId, memberId } = await c.req.json<{ backupId: string; memberId: string }>();

  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return c.json({ error: "not_found" }, 404);
  const instance = data as unknown as InstanceRow;

  if (instance.status !== "running") {
    return c.json({ error: "instance_not_running" }, 409);
  }

  try {
    const result = await backupService.restoreBackup(instance, backupId, memberId, callSidecarApi);
    return c.json(result, 202);
  } catch (err) {
    const message = err instanceof Error ? err.message : "restore_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── GET /instances/:id/backups — List backups ──────────────────────────────

instanceRouter.get("/instances/:id/backups", async (c) => {
  const memberId = c.req.query("memberId");
  const plan = c.req.query("plan") as MemberPlan | undefined;
  if (!memberId || !plan) return c.json({ error: "memberId and plan required" }, 400);

  try {
    const result = await backupService.listBackups(memberId, plan);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "list_backups_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── DELETE /instances/:id/backups/:backupId — Delete backup ────────────────

instanceRouter.delete("/instances/:id/backups/:backupId", async (c) => {
  const backupId = c.req.param("backupId");
  const memberId = c.req.query("memberId");
  if (!memberId) return c.json({ error: "memberId required" }, 400);

  try {
    await backupService.deleteBackup(backupId, memberId);
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "delete_backup_failed";
    return c.json({ error: message }, 500);
  }
});

// ─── Mobile App Pairing relay routes (MAB-0001) ──────────────────────────────
// Thin handlers only — business logic lives in services/pairing-relay.ts.
// Never log err.message here: a relay-level failure can wrap a sidecar
// response body that (on the setup-code path) carries the bootstrapToken
// (Edge Case 11) — only the structured PairingRelayError.code is safe to log.

async function loadInstanceRow(id: string): Promise<InstanceRow | null> {
  const db = getSupabase();
  const { data, error } = await db.from("instances").select("*").eq("id", id).single();
  if (error || !data) return null;
  return data as unknown as InstanceRow;
}

function mapPairingRelayError(err: unknown): { code: string; status: 403 | 409 | 502 | 503 } {
  if (err instanceof PairingRelayError) {
    return { code: err.code, status: err.status };
  }
  return { code: "pairing_failed", status: 502 };
}

instanceRouter.post("/instances/:id/pairing/setup-code", async (c) => {
  const id = c.req.param("id");
  const instance = await loadInstanceRow(id);
  if (!instance) return c.json({ error: "not_found" }, 404);

  try {
    const result = await pairingRelay.generateSetupCode(instance, callSidecarApi);
    return c.json(result);
  } catch (err) {
    const { code, status } = mapPairingRelayError(err);
    console.error("[orchestrator] pairing setup-code failed:", code);
    return c.json({ error: { code } }, status);
  }
});

instanceRouter.get("/instances/:id/pairing/devices", async (c) => {
  const id = c.req.param("id");
  const instance = await loadInstanceRow(id);
  if (!instance) return c.json({ error: "not_found" }, 404);

  try {
    const result = await pairingRelay.listDevices(instance, callSidecarApi);
    return c.json(result);
  } catch (err) {
    const { code, status } = mapPairingRelayError(err);
    console.error("[orchestrator] pairing devices list failed:", code);
    return c.json({ error: { code } }, status);
  }
});

instanceRouter.post("/instances/:id/pairing/revoke", async (c) => {
  const id = c.req.param("id");
  const { deviceId } = await c.req.json<OrchestratorPairingDeviceRevokeRequest>();
  if (!deviceId) return c.json({ error: "deviceId is required" }, 400);

  const instance = await loadInstanceRow(id);
  if (!instance) return c.json({ error: "not_found" }, 404);

  try {
    const result = await pairingRelay.revokeDevice(instance, callSidecarApi, deviceId);
    return c.json(result);
  } catch (err) {
    const { code, status } = mapPairingRelayError(err);
    console.error("[orchestrator] pairing revoke failed:", code);
    return c.json({ error: { code } }, status);
  }
});
