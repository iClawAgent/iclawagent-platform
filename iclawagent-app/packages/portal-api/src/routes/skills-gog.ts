import { Hono } from "hono";
import type {
  OrchestratorInstanceResponse,
  GogSetupRequest,
  GogSetupResponse,
  GogStatusResponse,
  GogOauthStartResponse,
  GogOauthCompleteResponse,
  GogDisconnectResponse,
  GogSidecarEvent,
  MemberSkillConnectionStatus,
  MemberSkillConnectionAuthMode,
} from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { getSupabase } from "../env.js";

export const skillsGogRouter = new Hono();

// ─── Validation helpers ───────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Gog skill: "temporary_access_token" is rejected (D9) — kept in GOG_AUTH_MODES_ALL so old
// clients get auth_mode_not_available (not invalid_auth_mode). "service_account" is out of scope.
const GOG_AUTH_MODES_ALLOWED = ["oauth"] as const;
const GOG_AUTH_MODES_ALL = ["oauth", "service_account", "temporary_access_token"] as const;
const GOG_SERVICES = ["gmail", "calendar", "drive", "contacts", "docs", "sheets"] as const;

function validateGogSetupRequest(body: unknown): GogSetupRequest {
  const b = body as Record<string, unknown>;
  if (!b.accountEmail || typeof b.accountEmail !== "string" || b.accountEmail.length > 320 || !EMAIL_RE.test(b.accountEmail)) {
    throw new Error("invalid_account_email");
  }
  if (!GOG_AUTH_MODES_ALL.includes(b.authMode as any)) {
    throw new Error("invalid_auth_mode");
  }
  // "service_account" is not in scope for this personal/member-owned design.
  if (!GOG_AUTH_MODES_ALLOWED.includes(b.authMode as any)) {
    throw new Error("auth_mode_not_available");
  }
  if (!Array.isArray(b.services) || b.services.length === 0 || !b.services.every((s) => GOG_SERVICES.includes(s as any))) {
    throw new Error("invalid_services");
  }
  if (b.authMode === "oauth") {
    validateOauthClientJsonShape(b.oauthClientJson);
  }
  return b as unknown as GogSetupRequest;
}

function validateOauthClientJsonShape(clientJson: unknown): void {
  if (!clientJson || typeof clientJson !== "object") {
    throw new Error("oauth_client_json_invalid");
  }
  const obj = clientJson as Record<string, unknown>;
  if ("web" in obj) throw new Error("unsupported_oauth_client_type");
  if ("type" in obj && (obj as any).type === "service_account") throw new Error("unsupported_oauth_client_type");
  const installed = (obj as any).installed as Record<string, unknown> | undefined;
  if (!installed || typeof installed !== "object") throw new Error("oauth_client_json_invalid");
  for (const key of ["client_id", "client_secret", "auth_uri", "token_uri"]) {
    if (!installed[key] || typeof installed[key] !== "string") throw new Error("oauth_client_json_invalid");
  }
  if (!Array.isArray(installed.redirect_uris) || installed.redirect_uris.length === 0) {
    throw new Error("oauth_client_json_invalid");
  }
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

async function resolveRunningInstance(memberId: string): Promise<OrchestratorInstanceResponse> {
  const instances = await orch.listInstances(memberId);
  const running = instances.find((i) => i.status === "running");
  if (!running) throw new NoRunningInstanceError();
  return running;
}

class NoRunningInstanceError extends Error {
  constructor() { super("no_running_instance"); }
}

async function writeGogLogs(
  memberId: string,
  instanceId: string,
  events: GogSidecarEvent[],
): Promise<void> {
  if (!events || events.length === 0) return;
  const db = getSupabase();
  for (const event of events) {
    try {
      await db.from("skill_install_logs").insert({
        member_id: memberId,
        instance_id: instanceId,
        slug: "gog",
        skill_key: "gog",
        action: event.action,
        method: "gog_setup",
        status: event.status,
        message: event.message ?? null,
        error_code: event.errorCode ?? null,
        fallback_detail: null,
      });
    } catch (err) {
      console.error("[portal-api] Failed to write gog install log:", err);
    }
  }
}

/**
 * Upsert a row into member_skill_connections.
 * Portal API uses the service-role Supabase client — bypasses RLS.
 * Never stores tokens, OAuth client secrets, or refresh tokens.
 */
async function upsertGogConnection(
  memberId: string,
  instanceId: string,
  accountEmail: string,
  authMode: MemberSkillConnectionAuthMode,
  status: MemberSkillConnectionStatus,
  temporary: boolean,
): Promise<void> {
  const db = getSupabase();
  try {
    const { error } = await db.from("member_skill_connections").upsert({
      member_id: memberId,
      instance_id: instanceId,
      skill_key: "gog",
      auth_mode: authMode,
      account_email: accountEmail,
      status,
      temporary,
      last_verified_at: status === "connected" ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }, {
      onConflict: "member_id,instance_id,skill_key,account_email",
    });
    if (error) console.error("[portal-api] Failed to upsert gog connection:", error.message);
  } catch (err) {
    console.error("[portal-api] Failed to upsert gog connection:", err);
  }
}

/**
 * Delete the member_skill_connections row on disconnect (hard delete per Section 11.2).
 */
async function deleteGogConnection(
  memberId: string,
  instanceId: string,
  accountEmail: string,
): Promise<void> {
  const db = getSupabase();
  try {
    const { error } = await db
      .from("member_skill_connections")
      .delete()
      .eq("member_id", memberId)
      .eq("instance_id", instanceId)
      .eq("skill_key", "gog")
      .eq("account_email", accountEmail);
    if (error) console.error("[portal-api] Failed to delete gog connection:", error.message);
  } catch (err) {
    console.error("[portal-api] Failed to delete gog connection:", err);
  }
}

function handleNoRunningInstance(err: unknown) {
  if (err instanceof NoRunningInstanceError) {
    return { json: { error: "no_running_instance", message: "Please start your AI instance first" }, status: 409 as const };
  }
  return null;
}

// ─── POST /skills/gog/setup ───────────────────────────────────────────────────

skillsGogRouter.post("/skills/gog/setup", async (c) => {
  const user = c.get("user");
  let req: GogSetupRequest;
  try {
    const body = await c.req.json();
    req = validateGogSetupRequest(body);
  } catch (err) {
    const code = err instanceof Error ? err.message : "invalid_request";
    return c.json({ error: code }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gogSetup(instance.id, req);
    if (result.status === "needs_image_upgrade" && !result.message) {
      result.message = "Setup will be available after your runtime is updated";
    }
    await writeGogLogs(user.id, instance.id, result.events ?? []);

    // Cache connection status — do not store if still failed
    if (result.status === "pending_oauth" || result.status === "connected") {
      // D9: temporary_access_token is rejected at setup; temporary can only be false now.
      await upsertGogConnection(
        user.id,
        instance.id,
        req.accountEmail,
        req.authMode,
        result.status as MemberSkillConnectionStatus,
        false,
      );
    }

    return c.json(result);
  } catch (err) {
    const noInst = handleNoRunningInstance(err);
    if (noInst) return c.json(noInst.json, noInst.status);
    const code = err instanceof Error ? err.message : "gog_setup_failed";
    if (code === "gog_setup_in_progress") return c.json({ error: code }, 409);
    console.error("[portal-api] gog setup failed");
    return c.json({ error: "gog_setup_failed" }, 500);
  }
});

// ─── GET /skills/gog/status ───────────────────────────────────────────────────

skillsGogRouter.get("/skills/gog/status", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gogStatus(instance.id);
    const cached = await readCachedGogConnection(user.id);
    if (!cached) return c.json(result);

    return c.json({
      ...result,
      accountEmail: result.accountEmail ?? cached.account_email,
      authMode: result.authMode ?? cached.auth_mode,
      temporary: result.temporary ?? cached.temporary,
    });
  } catch (err) {
    const noInst = handleNoRunningInstance(err);
    if (noInst) {
      // Fall back to cached connection status when instance is not running
      const cached = await readCachedGogConnection(user.id);
      if (cached) {
        const cachedResponse: GogStatusResponse & { fromCache: true } = {
          installed: false,
          connected: cached.status === "connected",
          accountEmail: cached.account_email,
          authMode: cached.auth_mode as any,
          temporary: cached.temporary,
          fromCache: true,
        };
        return c.json(cachedResponse);
      }
      return c.json(noInst.json, noInst.status);
    }
    console.error("[portal-api] gog status failed");
    return c.json({ error: "gog_status_failed" }, 500);
  }
});

async function readCachedGogConnection(memberId: string) {
  const db = getSupabase();
  try {
    const { data } = await db
      .from("member_skill_connections")
      .select("*")
      .eq("member_id", memberId)
      .eq("skill_key", "gog")
      .neq("status", "disconnected")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data ?? null;
  } catch {
    return null;
  }
}

// ─── DELETE /skills/gog/disconnect ───────────────────────────────────────────

skillsGogRouter.delete("/skills/gog/disconnect", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ accountEmail: string }>();
  if (!body.accountEmail) return c.json({ error: "accountEmail is required" }, 400);

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gogDisconnect(instance.id, { accountEmail: body.accountEmail });
    await writeGogLogs(user.id, instance.id, result.events ?? []);
    // Hard delete the cached connection row (Section 11.2 step 5)
    await deleteGogConnection(user.id, instance.id, body.accountEmail);
    return c.json(result);
  } catch (err) {
    const noInst = handleNoRunningInstance(err);
    if (noInst) return c.json(noInst.json, noInst.status);
    console.error("[portal-api] gog disconnect failed");
    return c.json({ error: "gog_disconnect_failed" }, 500);
  }
});

// ─── POST /skills/gog/oauth/start ────────────────────────────────────────────

skillsGogRouter.post("/skills/gog/oauth/start", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ accountEmail: string }>();
  if (!body.accountEmail) return c.json({ error: "accountEmail is required" }, 400);

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gogOauthStart(instance.id, { accountEmail: body.accountEmail });
    await writeGogLogs(user.id, instance.id, result.events ?? []);
    return c.json(result);
  } catch (err) {
    const noInst = handleNoRunningInstance(err);
    if (noInst) return c.json(noInst.json, noInst.status);
    const code = err instanceof Error ? err.message : "gog_oauth_start_failed";
    if (code === "gog_setup_in_progress") return c.json({ error: code }, 409);
    console.error("[portal-api] gog oauth/start failed");
    return c.json({ error: "gog_oauth_start_failed" }, 500);
  }
});

// ─── POST /skills/gog/oauth/complete ─────────────────────────────────────────

skillsGogRouter.post("/skills/gog/oauth/complete", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ accountEmail: string; redirectUrl: string }>();
  if (!body.accountEmail || !body.redirectUrl) {
    return c.json({ error: "accountEmail and redirectUrl are required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gogOauthComplete(instance.id, { accountEmail: body.accountEmail, redirectUrl: body.redirectUrl });
    await writeGogLogs(user.id, instance.id, result.events ?? []);

    // Update cached status to "connected" on success
    if (result.status === "connected") {
      await upsertGogConnection(user.id, instance.id, body.accountEmail, "oauth", "connected", false);
    }

    return c.json(result);
  } catch (err) {
    const noInst = handleNoRunningInstance(err);
    if (noInst) return c.json(noInst.json, noInst.status);
    const code = err instanceof Error ? err.message : "gog_oauth_complete_failed";
    if (code === "gog_setup_in_progress") return c.json({ error: code }, 409);
    console.error("[portal-api] gog oauth/complete failed");
    return c.json({ error: "gog_oauth_complete_failed" }, 500);
  }
});
