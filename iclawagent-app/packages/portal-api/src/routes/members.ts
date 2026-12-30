import { Hono } from "hono";
import type {
  MemberRow,
  MemberConfigRow,
  PortalAuthMeResponse,
  PortalMemberUpdateRequest,
  PortalMemberConfigUpdateRequest,
} from "@iclawagent/shared";
import { PORTAL_ACTIONS, buildChange, buildSecretChange } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { syncCodexOAuthTokens, clearCodexOAuthTokens } from "../services/config-sync.js";
import { startDeviceCode, pollDeviceCode } from "../services/device-code.js";
import { buildPortalMemberConfigResponse } from "../services/member-config-state.js";
import { writePortalAudit } from "../services/audit-log.js";
import { handleConfigPatch } from "../services/config-patch.js";
import { toAuthResponse } from "../lib/member-response.js";
import { getWaitlistState } from "../lib/waitlist-gate.js";

export const memberRouter = new Hono();

// ─── GET /members/me ──────────────────────────────────────────────────────────

memberRouter.get("/members/me", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const { data, error } = await db
    .from("members")
    .select("*")
    .eq("id", user.id)
    .single();

  if (error || !data) return c.json({ error: "member_not_found" }, 404);
  const row = data as unknown as MemberRow;

  const waitlist = await getWaitlistState(user.id);
  const response: PortalAuthMeResponse = toAuthResponse(row, waitlist);
  return c.json(response);
});

// ─── PATCH /members/me ────────────────────────────────────────────────────────

memberRouter.patch("/members/me", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<PortalMemberUpdateRequest>();
  const db = getSupabase();

  const update: Record<string, unknown> = {};
  if (body.displayName !== undefined) update.display_name = body.displayName;
  if (body.telegramUserId !== undefined)
    update.telegram_user_id = body.telegramUserId;

  if (Object.keys(update).length === 0) {
    return c.json({ error: "no_fields_to_update" }, 400);
  }

  const { data: before } = await db
    .from("members")
    .select("display_name, telegram_user_id")
    .eq("id", user.id)
    .single();
  const beforeRow = before as Pick<MemberRow, "display_name" | "telegram_user_id"> | null;

  const { data, error } = await db
    .from("members")
    .update(update)
    .eq("id", user.id)
    .select()
    .single();

  if (error) {
    console.error("[portal-api] PATCH /members/me failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const changedFields = Object.keys(update);
  await writePortalAudit(
    { type: "member", memberId: user.id, email: user.email },
    user.id,
    {
      action: PORTAL_ACTIONS.MEMBER_UPDATE_PROFILE,
      outcome: "success",
      targetType: "member",
      targetId: user.id,
      changedFields,
      changes: {
        ...(body.displayName !== undefined
          ? { display_name: buildChange(beforeRow?.display_name ?? null, body.displayName) }
          : {}),
        ...(body.telegramUserId !== undefined
          ? {
              telegram_user_id: buildChange(
                beforeRow?.telegram_user_id ?? null,
                body.telegramUserId,
              ),
            }
          : {}),
      },
    },
    c.get("requestContext"),
  );

  const waitlist = await getWaitlistState(user.id);
  const response: PortalAuthMeResponse = toAuthResponse(data as unknown as MemberRow, waitlist);
  return c.json(response);
});

// ─── GET /members/me/config ───────────────────────────────────────────────────

memberRouter.get("/members/me/config", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const { data, error } = await db
    .from("member_configs")
    .select("*")
    .eq("member_id", user.id)
    .single();

  if (error || !data) return c.json({ error: "config_not_found" }, 404);
  const row = data as unknown as MemberConfigRow;

  const resp = await buildPortalMemberConfigResponse(user.id, row);

  return c.json(resp);
});

// ─── PATCH /members/me/config ─────────────────────────────────────────────────

// ─── POST /members/me/codex-oauth — Forward PKCE code to instance sidecar ──
// @deprecated — Use POST /members/me/codex-oauth/device-start instead.
// Kept for backward compatibility during transition period.

memberRouter.post("/members/me/codex-oauth", async (c) => {
  console.warn("[portal-api] Deprecated PKCE endpoint called: POST /members/me/codex-oauth");
  const user = c.get("user");
  const body = await c.req.json<{
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }>();

  if (!body.code || !body.codeVerifier || !body.redirectUri) {
    return c.json({ error: "code, codeVerifier, and redirectUri are required" }, 400);
  }

  const clientId = process.env.OPENAI_CLIENT_ID;
  if (!clientId) {
    return c.json({ error: "openai_client_id_not_configured" }, 500);
  }

  // Exchange the authorization code for tokens (PKCE public client)
  const tokenRes = await fetch("https://auth.openai.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: clientId,
      code: body.code,
      code_verifier: body.codeVerifier,
      redirect_uri: body.redirectUri,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    console.error("[portal-api] OpenAI token exchange failed:", errText);
    return c.json({ error: "token_exchange_failed" }, 502);
  }

  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  try {
    await syncCodexOAuthTokens(user.id, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "sync_failed";
    return c.json({ error: message }, 502);
  }

  return c.json({ ok: true });
});

// ─── POST /members/me/codex-oauth/device-start — Initiate Device Code flow ──

memberRouter.post("/members/me/codex-oauth/device-start", async (c) => {
  const user = c.get("user");
  try {
    const result = await startDeviceCode(user.id);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "device_code_start_failed";
    console.error("[portal-api] Device code start failed:", message);
    return c.json({ error: message }, 502);
  }
});

// ─── GET /members/me/codex-oauth/device-poll — Poll Device Code status ──────

memberRouter.get("/members/me/codex-oauth/device-poll", async (c) => {
  const user = c.get("user");
  try {
    const result = await pollDeviceCode(user.id);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "device_code_poll_failed";
    console.error("[portal-api] Device code poll failed:", message);
    return c.json({ status: "error", error: message }, 500);
  }
});

// ─── DELETE /members/me/codex-oauth — Disconnect Codex OAuth ────────────────

memberRouter.delete("/members/me/codex-oauth", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const { data: before } = await db
    .from("member_configs")
    .select("llm_auth_mode")
    .eq("member_id", user.id)
    .single();
  const beforeAuthMode = (before as Pick<MemberConfigRow, "llm_auth_mode"> | null)?.llm_auth_mode ?? null;

  clearCodexOAuthTokens(user.id).catch(() => {});

  await db
    .from("member_configs")
    .update({ llm_auth_mode: "platform" })
    .eq("member_id", user.id);

  await writePortalAudit(
    { type: "member", memberId: user.id, email: user.email },
    user.id,
    {
      action: PORTAL_ACTIONS.CODEX_OAUTH_DISCONNECT,
      outcome: "success",
      targetType: "member_config",
      targetId: user.id,
      changedFields: ["llm_auth_mode", "codex_oauth"],
      changes: {
        llm_auth_mode: buildChange(beforeAuthMode, "platform"),
        codex_oauth: buildSecretChange("present", "cleared"),
      },
    },
    c.get("requestContext"),
  );

  return c.json({ ok: true });
});

// ─── PATCH /members/me/config ─────────────────────────────────────────────────
// Business logic lives in services/config-patch.ts (+ config-patch-credentials.ts
// / config-patch-sync.ts / config-patch-audit.ts) — extracted from this handler
// (P1 fix — general-coding-principles.md route-handler-size and 400-line file
// limits). Pure code movement, no behavior change.

memberRouter.patch("/members/me/config", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<PortalMemberConfigUpdateRequest>();
  const outcome = await handleConfigPatch(user, body, c.get("requestContext"));
  return c.json(outcome.body, outcome.status);
});
