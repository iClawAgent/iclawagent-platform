import crypto from "node:crypto";
import type {
  BotType,
  MemberRow,
  InstanceRow,
  MemberTelegramBotRow,
  TelegramLinkTokenRow,
  RedisRouteHash,
} from "@iclawagent/shared";
import { REDIS_KEYS, buildWebhookUrl } from "@iclawagent/shared";
import { getSupabase, getRedis, getEnv } from "../env.js";
import {
  setTelegramWebhook,
  deleteTelegramWebhook,
  getBotInfo,
} from "../clients/telegram.js";

// ─── Deep Link Binding ───────────────────────────────────────────────────────

/**
 * Process a Deep Link /start command from Telegram.
 * Validates the token, binds the member's telegramUserId, and sets up the
 * Redis route so the Gatekeeper can forward messages.
 */
export async function processDeepLink(
  token: string,
  telegramUserId: number,
): Promise<{ memberId: string; botUsername: string }> {
  const db = getSupabase();

  const { data: linkData, error } = await db
    .from("telegram_link_tokens")
    .select("*")
    .eq("token", token)
    .single();

  if (error || !linkData) throw new Error("Invalid or expired deep link token");
  const link = linkData as unknown as TelegramLinkTokenRow;

  if (new Date(link.expires_at) < new Date()) {
    throw new Error("Deep link token expired");
  }

  // Update member's telegram binding
  await db
    .from("members")
    .update({
      telegram_user_id: telegramUserId,
      telegram_bot_type: link.bot_type,
    } as Record<string, unknown>)
    .eq("id", link.member_id);

  // Find the member's active instance
  const { data: instData } = await db
    .from("instances")
    .select("*")
    .eq("member_id", link.member_id)
    .neq("status", "destroyed")
    .single();

  const instance = instData as unknown as InstanceRow | null;

  if (instance) {
    const { data: memberData } = await db
      .from("members")
      .select("plan")
      .eq("id", link.member_id)
      .single();
    const member = memberData as Pick<MemberRow, "plan"> | null;

    const webhookSecret = getEnv("PLATFORM_WEBHOOK_SECRET", "");

    const openclawEndpoint = instance.public_endpoint
      ? instance.public_endpoint
      : instance.fly_machine_id
        ? buildWebhookUrl(instance.fly_machine_id, instance.fly_app_name)
        : instance.internal_endpoint;

    const route: RedisRouteHash = {
      memberId: link.member_id,
      telegramUserId: String(telegramUserId),
      botType: link.bot_type,
      botUsername: link.bot_username,
      openclawEndpoint,
      openclawWebhookSecret: webhookSecret,
      webhookSecret,
      plan: member?.plan ?? "free_trial",
      instanceId: instance.id,
      provider: instance.provider ?? "flyio",
      publicEndpoint: instance.public_endpoint ?? "",
    };

    const redis = getRedis();
    const routeRecord = route as unknown as Record<string, string>;
    if (link.bot_type === "platform") {
      await redis.hset(
        `${REDIS_KEYS.routePlatform}${telegramUserId}`,
        routeRecord,
      );
    } else {
      await redis.hset(
        `${REDIS_KEYS.routeByob}${link.bot_username}`,
        routeRecord,
      );
    }
  }

  // Consume the token
  await db.from("telegram_link_tokens").delete().eq("token", token);

  return { memberId: link.member_id, botUsername: link.bot_username };
}

// ─── BYOB Token Validation ──────────────────────────────────────────────────

/**
 * Validate and register a BYOB (Bring Your Own Bot) token.
 * Verifies the token is valid via Telegram getMe, then stores it.
 */
export async function registerByobBot(
  memberId: string,
  botToken: string,
): Promise<{ botUsername: string; botId: number }> {
  const botInfo = await getBotInfo(botToken);

  const db = getSupabase();

  // Check if this bot is already registered by another member
  const { data: existingData } = await db
    .from("member_telegram_bots")
    .select("member_id")
    .eq("bot_id", botInfo.id)
    .single();
  const existing = existingData as { member_id: string } | null;

  if (existing && existing.member_id !== memberId) {
    throw new Error("This bot is already registered to another member");
  }

  // Set webhook to Gatekeeper with bot-specific secret
  const gatekeeperWebhookBase = getEnv("GATEKEEPER_WEBHOOK_BASE");
  const webhookSecret = crypto.randomUUID();
  const webhookUrl = `${gatekeeperWebhookBase}/wh/${botInfo.username}`;

  await setTelegramWebhook(botToken, webhookUrl, webhookSecret);

  // Store bot token in DB (Phase 1: plaintext; Phase 2: AES-256-GCM)
  await db.from("member_telegram_bots").upsert(
    {
      member_id: memberId,
      bot_id: botInfo.id,
      bot_username: botInfo.username,
      bot_token_enc: botToken,
      webhook_secret: webhookSecret,
      webhook_url: webhookUrl,
      status: "active",
    } as Record<string, unknown>,
    { onConflict: "bot_id" },
  );

  return { botUsername: botInfo.username, botId: botInfo.id };
}

// ─── Remove BYOB Bot ────────────────────────────────────────────────────────

export async function removeByobBot(
  memberId: string,
  botId: number,
): Promise<void> {
  const db = getSupabase();

  const { data: botData } = await db
    .from("member_telegram_bots")
    .select("bot_token_enc, bot_username")
    .eq("member_id", memberId)
    .eq("bot_id", botId)
    .single();

  const bot = botData as Pick<
    MemberTelegramBotRow,
    "bot_token_enc" | "bot_username"
  > | null;
  if (!bot) throw new Error("BYOB bot not found");

  try {
    await deleteTelegramWebhook(bot.bot_token_enc);
  } catch {
    // Continue even if webhook deletion fails
  }

  const redis = getRedis();
  await redis.del(`${REDIS_KEYS.routeByob}${bot.bot_username}`);

  await db
    .from("member_telegram_bots")
    .update({ status: "disconnected" } as Record<string, unknown>)
    .eq("member_id", memberId)
    .eq("bot_id", botId);
}

// ─── Update route in Redis ──────────────────────────────────────────────────

export async function updateRoute(
  _memberId: string,
  botType: BotType,
  routeKey: string,
  updates: Partial<RedisRouteHash>,
): Promise<void> {
  const redis = getRedis();
  const prefix =
    botType === "platform" ? REDIS_KEYS.routePlatform : REDIS_KEYS.routeByob;
  await redis.hset(
    `${prefix}${routeKey}`,
    updates as unknown as Record<string, string>,
  );
}
