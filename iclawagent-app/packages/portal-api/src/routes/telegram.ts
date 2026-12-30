import { Hono } from "hono";
import { randomBytes } from "node:crypto";
import type {
  MemberRow,
  PortalTelegramLinkResponse,
  PortalByobSetupRequest,
  PortalByobSetupResponse,
  MemberTelegramBotRow,
} from "@iclawagent/shared";
import {
  DEEP_LINK_DEFAULTS,
  REDIS_KEYS,
  SECURITY,
  PORTAL_ACTIONS,
  buildChange,
  buildSecretChange,
} from "@iclawagent/shared";
import { getSupabase, getRedis } from "../env.js";
import { encrypt } from "../services/crypto.js";
import { assertWaitlistApproved } from "../lib/waitlist-gate.js";
import { memberGateDenial } from "../lib/member-gate.js";
import {
  getMemberOnboardingState,
  patchMemberOnboardingState,
} from "../services/member-onboarding-state.js";
import {
  buildPortalTelegramStatusResponse,
  PLATFORM_BOT_USERNAME,
} from "../services/telegram-state.js";
import { writePortalAudit } from "../services/audit-log.js";

export const telegramRouter = new Hono();

const GATEKEEPER_WEBHOOK_BASE = process.env.GATEKEEPER_WEBHOOK_BASE ?? "https://gatekeeper.example.com";

// ─── POST /telegram/link — Generate Deep Link token ───────────────────────────

telegramRouter.post("/telegram/link", async (c) => {
  const user = c.get("user");

  // D11: same cost/abuse gate as POST /instances. No hasInstance exemption
  // (D15) — an unapproved member must not bind a Telegram account.
  try {
    await assertWaitlistApproved(user.id);
  } catch (err) {
    const denial = memberGateDenial(err);
    if (denial) return c.json({ error: denial.code }, denial.status);
    throw err;
  }

  const db = getSupabase();

  const token = randomBytes(DEEP_LINK_DEFAULTS.tokenLengthBytes).toString("hex");
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + DEEP_LINK_DEFAULTS.ttlHours);

  // Determine bot username based on member's bot_type
  const { data: member } = await db
    .from("members")
    .select("telegram_bot_type")
    .eq("id", user.id)
    .single();

  const botType = (member as unknown as Pick<MemberRow, "telegram_bot_type"> | null)
    ?.telegram_bot_type ?? "platform";

  let botUsername = PLATFORM_BOT_USERNAME;
  if (botType === "byob") {
    const { data: byobBot } = await db
      .from("member_telegram_bots")
      .select("bot_username")
      .eq("member_id", user.id)
      .eq("status", "active")
      .limit(1)
      .single();

    if (byobBot) {
      botUsername = (byobBot as unknown as Pick<MemberTelegramBotRow, "bot_username">).bot_username;
    }
  }

  // Store link token
  await db.from("telegram_link_tokens").insert({
    token,
    member_id: user.id,
    bot_type: botType,
    bot_username: botUsername,
    expires_at: expiresAt.toISOString(),
  });

  const deepLinkUrl = `https://t.me/${botUsername}?start=${token}`;

  const resp: PortalTelegramLinkResponse = {
    deepLinkUrl,
    token,
    expiresAt: expiresAt.toISOString(),
  };

  const onboardingState = await getMemberOnboardingState(user.id);
  await patchMemberOnboardingState(
    user.id,
    {
      status: onboardingState?.status ?? "in_progress",
      current_step: onboardingState?.current_step ?? "telegram",
      telegram_mode: botType,
    },
    onboardingState,
  );

  // Stable resource identifiers only — never the deep link URL/token itself,
  // which is a bearer secret (design §9.4).
  await writePortalAudit(
    { type: "member", memberId: user.id, email: user.email },
    user.id,
    {
      action: PORTAL_ACTIONS.TELEGRAM_CREATE_LINK_TOKEN,
      outcome: "success",
      targetType: "telegram_link_token",
      targetId: user.id,
      changedFields: ["bot_type", "bot_username", "expires_at"],
      changes: {
        bot_type: buildChange(undefined, botType),
        bot_username: buildChange(undefined, botUsername),
        expires_at: buildChange(undefined, expiresAt.toISOString()),
      },
    },
    c.get("requestContext"),
  );

  return c.json(resp);
});

// ─── GET /telegram/status — Query binding status ──────────────────────────────

telegramRouter.get("/telegram/status", async (c) => {
  const user = c.get("user");
  const resp = await buildPortalTelegramStatusResponse(user.id);
  if (!resp) return c.json({ error: "member_not_found" }, 404);
  return c.json(resp);
});

// ─── POST /telegram/byob — Setup BYOB bot ────────────────────────────────────

telegramRouter.post("/telegram/byob", async (c) => {
  const user = c.get("user");

  // D11: an unapproved member must not register a real BYOB webhook + a
  // never-expiring route:byob: Redis key. No hasInstance exemption (D15).
  try {
    await assertWaitlistApproved(user.id);
  } catch (err) {
    const denial = memberGateDenial(err);
    if (denial) return c.json({ error: denial.code }, denial.status);
    throw err;
  }

  const body = await c.req.json<PortalByobSetupRequest>();

  if (!body.botToken) {
    return c.json({ error: "bot_token_required" }, 400);
  }

  // Validate bot token with Telegram getMe
  const meRes = await fetch(
    `https://api.telegram.org/bot${body.botToken}/getMe`,
  );

  if (!meRes.ok) {
    return c.json({ error: "invalid_bot_token" }, 400);
  }

  const meData = (await meRes.json()) as {
    ok: boolean;
    result: { id: number; username: string };
  };

  if (!meData.ok) {
    return c.json({ error: "invalid_bot_token" }, 400);
  }

  const botId = meData.result.id;
  const botUsername = meData.result.username;

  // Generate webhook secret
  const webhookSecret = randomBytes(32).toString("hex");
  const webhookUrl = `${GATEKEEPER_WEBHOOK_BASE}/wh/${botUsername}`;

  // Set webhook on Telegram
  const whRes = await fetch(
    `https://api.telegram.org/bot${body.botToken}/setWebhook`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
      }),
    },
  );

  if (!whRes.ok) {
    return c.json({ error: "webhook_setup_failed" }, 500);
  }

  const db = getSupabase();

  // Encrypt and store bot token
  const botTokenEnc = encrypt(body.botToken, user.id);

  await db.from("member_telegram_bots").upsert(
    {
      member_id: user.id,
      bot_id: botId,
      bot_username: botUsername,
      bot_token_enc: botTokenEnc,
      webhook_secret: webhookSecret,
      webhook_url: webhookUrl,
      status: "active" as const,
    },
    { onConflict: "member_id" },
  );

  // Update member to BYOB mode
  await db.from("members").update({
    telegram_bot_type: "byob" as const,
  }).eq("id", user.id);

  // Cache bot token in Redis for Gatekeeper Reply Proxy
  // (Gatekeeper cannot decrypt bot_token_enc without ENCRYPTION_MASTER_KEY)
  let redisCacheFailed = false;
  try {
    const redis = getRedis();
    await redis.set(
      `${REDIS_KEYS.byobBotToken}${botUsername}`,
      body.botToken,
      { ex: SECURITY.byobTokenCacheTtlSec },
    );

    // Write route:byob: minimal subset so Gatekeeper can verify the webhook
    // secret when the deep-link arrives. Full route fields (openclawEndpoint,
    // openclawWebhookSecret, etc.) are added after deep-link binding succeeds.
    await redis.hset(`${REDIS_KEYS.routeByob}${botUsername}`, {
      webhookSecret,
      memberId: user.id,
      botType: "byob",
      botUsername,
    });
  } catch (err) {
    console.warn("[telegram] Failed to cache BYOB token in Redis:", err);
    redisCacheFailed = true;
  }

  const resp: PortalByobSetupResponse = {
    botUsername,
    webhookUrl,
    status: "active",
  };

  const onboardingState = await getMemberOnboardingState(user.id);
  await patchMemberOnboardingState(
    user.id,
    {
      status: onboardingState?.status ?? "in_progress",
      current_step: onboardingState?.current_step ?? "telegram",
      telegram_mode: "byob",
    },
    onboardingState,
  );

  // Edge Case 8: DB write succeeded (webhook set + row upserted) but the
  // Redis reply-proxy cache may have failed — record outcome=partial in that
  // case. Never the token value, webhook URL, or GATEKEEPER_WEBHOOK_BASE
  // (design §9.4).
  await writePortalAudit(
    { type: "member", memberId: user.id, email: user.email },
    user.id,
    {
      action: PORTAL_ACTIONS.TELEGRAM_BYOB_SETUP,
      outcome: redisCacheFailed ? "partial" : "success",
      targetType: "member_telegram_bot",
      targetId: user.id,
      changedFields: ["status", "bot_username", "bot_token"],
      changes: {
        status: buildChange(undefined, "active"),
        bot_username: buildChange(undefined, botUsername),
        bot_token: buildSecretChange("absent", "present"),
      },
      metadata: redisCacheFailed ? { redis_cache: "failed" } : undefined,
    },
    c.get("requestContext"),
  );

  return c.json(resp, 201);
});

// ─── DELETE /telegram/byob — Remove BYOB bot ─────────────────────────────────

telegramRouter.delete("/telegram/byob", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  // Get the BYOB bot to delete its webhook
  const { data: byobBot } = await db
    .from("member_telegram_bots")
    .select("*")
    .eq("member_id", user.id)
    .eq("status", "active")
    .single();

  if (!byobBot) {
    return c.json({ error: "no_byob_bot" }, 404);
  }

  const bot = byobBot as unknown as Pick<MemberTelegramBotRow, "bot_username">;

  // Mark as disconnected
  await db
    .from("member_telegram_bots")
    .update({ status: "disconnected" as const })
    .eq("member_id", user.id)
    .eq("status", "active");

  // Revert to platform bot
  await db.from("members").update({
    telegram_bot_type: "platform" as const,
  }).eq("id", user.id);

  // Clean up cached BYOB bot token from Redis
  try {
    const redis = getRedis();
    await redis.del(`${REDIS_KEYS.byobBotToken}${bot.bot_username}`);
    await redis.del(`${REDIS_KEYS.routeByob}${bot.bot_username}`);
  } catch (err) {
    console.warn("[telegram] Failed to clean up BYOB Redis keys:", err);
  }

  const onboardingState = await getMemberOnboardingState(user.id);
  await patchMemberOnboardingState(
    user.id,
    {
      status: onboardingState?.status ?? "in_progress",
      current_step: onboardingState?.current_step ?? "telegram",
      telegram_mode: "platform",
    },
    onboardingState,
  );

  await writePortalAudit(
    { type: "member", memberId: user.id, email: user.email },
    user.id,
    {
      action: PORTAL_ACTIONS.TELEGRAM_BYOB_REMOVE,
      outcome: "success",
      targetType: "member_telegram_bot",
      targetId: user.id,
      changedFields: ["status"],
      changes: { status: buildChange("active", "disconnected") },
    },
    c.get("requestContext"),
  );

  return c.json({ ok: true });
});
