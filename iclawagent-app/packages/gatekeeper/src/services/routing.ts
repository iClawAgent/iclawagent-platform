import type { UserRoute, RedisRouteHash } from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";
import { getSupabase } from "../clients/supabase.js";

const ROUTE_CACHE_TTL_SEC = 300;

export async function resolveRoute(
  botId: string,
  telegramUserId: number,
): Promise<UserRoute | null> {
  const platformKey = `${REDIS_KEYS.routePlatform}${telegramUserId}`;
  const platformRoute = await getRouteFromRedis(platformKey);
  if (platformRoute && platformRoute.botUsername === botId) {
    return platformRoute;
  }

  const byobKey = `${REDIS_KEYS.routeByob}${botId}`;
  const byobRoute = await getRouteFromRedis(byobKey);
  if (byobRoute) {
    return byobRoute;
  }

  return resolveFromSupabase(botId, telegramUserId);
}

export async function hasActiveTelegramBinding(
  telegramUserId: number,
): Promise<boolean> {
  try {
    const { data } = await getSupabase()
      .from("members")
      .select("id")
      .eq("telegram_user_id", telegramUserId)
      .eq("status", "active")
      .maybeSingle();
    return !!data;
  } catch (err) {
    console.error("[gk] Supabase binding lookup error:", err);
    return false;
  }
}

/**
 * Look up a BYOB bot's webhook secret directly from its Redis route hash.
 * Used by webhook-secret verification to avoid full route resolution.
 */
export async function getByobWebhookSecret(
  botUsername: string,
): Promise<string | null> {
  try {
    const key = `${REDIS_KEYS.routeByob}${botUsername}`;
    return await getRedis().hget<string>(key, "webhookSecret");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Redis helpers
// ---------------------------------------------------------------------------

async function getRouteFromRedis(key: string): Promise<UserRoute | null> {
  try {
    const hash = (await getRedis().hgetall(key)) as RedisRouteHash | null;
    if (!hash || !hash.memberId || !hash.openclawEndpoint) return null;
    return toUserRoute(hash);
  } catch (err) {
    console.error("[gk] Redis route lookup error:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Supabase fallback
// ---------------------------------------------------------------------------

interface MemberSubset {
  id: string;
  plan: string;
  telegram_bot_type: string;
}

interface BotSubset {
  member_id: string;
  bot_username: string;
  webhook_secret: string;
}

interface InstanceSubset {
  id: string;
  internal_endpoint: string;
  hooks_token: string;
  provider: string | null;
  public_endpoint: string | null;
}

async function resolveFromSupabase(
  botId: string,
  telegramUserId: number,
): Promise<UserRoute | null> {
  try {
    const supabase = getSupabase();

    const { data: member, error: memberErr } = await supabase
      .from("members")
      .select("id, plan, telegram_bot_type")
      .eq("telegram_user_id", telegramUserId)
      .eq("status", "active")
      .single();

    if (member) {
      return buildPlatformRoute(
        member as unknown as MemberSubset,
        botId,
        telegramUserId,
      );
    }

    const { data: bot } = await supabase
      .from("member_telegram_bots")
      .select("member_id, bot_username, webhook_secret")
      .eq("bot_username", botId)
      .eq("status", "active")
      .single();

    if (!bot) return null;

    const { data: byobMember } = await supabase
      .from("members")
      .select("id, plan")
      .eq("id", (bot as unknown as BotSubset).member_id)
      .eq("status", "active")
      .single();

    if (!byobMember) return null;
    return buildByobRoute(
      byobMember as unknown as { id: string; plan: string },
      bot as unknown as BotSubset,
      telegramUserId,
    );
  } catch (err) {
    console.error("[gk] Supabase route lookup error:", err);
    return null;
  }
}

async function buildPlatformRoute(
  member: MemberSubset,
  botId: string,
  telegramUserId: number,
): Promise<UserRoute | null> {
  const instance = await getActiveInstance(member.id);
  if (!instance) return null;

  const route: UserRoute = {
    memberId: member.id,
    telegramUserId,
    botType: member.telegram_bot_type as UserRoute["botType"],
    botUsername: botId,
    openclawEndpoint: instance.internal_endpoint,
    openclawWebhookSecret: instance.hooks_token,
    webhookSecret: "",
    plan: member.plan as UserRoute["plan"],
    instanceId: instance.id,
    provider: (instance.provider as UserRoute["provider"]) ?? "flyio",
    publicEndpoint: instance.public_endpoint ?? null,
  };
  await cacheRoute(route);
  return route;
}

async function buildByobRoute(
  member: { id: string; plan: string },
  bot: BotSubset,
  telegramUserId: number,
): Promise<UserRoute | null> {
  const instance = await getActiveInstance(member.id);
  if (!instance) return null;

  const route: UserRoute = {
    memberId: member.id,
    telegramUserId,
    botType: "byob",
    botUsername: bot.bot_username,
    openclawEndpoint: instance.internal_endpoint,
    openclawWebhookSecret: instance.hooks_token,
    webhookSecret: bot.webhook_secret,
    plan: member.plan as UserRoute["plan"],
    instanceId: instance.id,
    provider: (instance.provider as UserRoute["provider"]) ?? "flyio",
    publicEndpoint: instance.public_endpoint ?? null,
  };
  await cacheRoute(route);
  return route;
}

async function getActiveInstance(
  memberId: string,
): Promise<InstanceSubset | null> {
  const { data } = await getSupabase()
    .from("instances")
    .select("id, internal_endpoint, hooks_token, provider, public_endpoint")
    .eq("member_id", memberId)
    .in("status", ["running", "stopped", "provisioning"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as unknown as InstanceSubset) ?? null;
}

async function cacheRoute(route: UserRoute): Promise<void> {
  try {
    const redis = getRedis();
    const hash: Record<string, string> = {
      memberId: route.memberId,
      telegramUserId: String(route.telegramUserId),
      botType: route.botType,
      botUsername: route.botUsername,
      openclawEndpoint: route.openclawEndpoint,
      openclawWebhookSecret: route.openclawWebhookSecret,
      webhookSecret: route.webhookSecret,
      plan: route.plan,
      instanceId: route.instanceId,
      provider: route.provider,
      publicEndpoint: route.publicEndpoint ?? "",
    };
    const key =
      route.botType === "byob"
        ? `${REDIS_KEYS.routeByob}${route.botUsername}`
        : `${REDIS_KEYS.routePlatform}${route.telegramUserId}`;

    const p = redis.pipeline();
    p.hset(key, hash);
    // BYOB route keys must NOT expire: the webhookSecret stored in this hash
    // is required for every incoming Telegram webhook verification. Setting a
    // TTL would destroy it and make the bot unresponsive after expiry.
    if (route.botType !== "byob") {
      p.expire(key, ROUTE_CACHE_TTL_SEC);
    }
    await p.exec();
  } catch (err) {
    console.error("[gk] Route cache write error:", err);
  }
}

function toUserRoute(hash: RedisRouteHash): UserRoute {
  return {
    memberId: hash.memberId,
    telegramUserId: Number(hash.telegramUserId),
    botType: hash.botType,
    botUsername: hash.botUsername,
    openclawEndpoint: hash.openclawEndpoint,
    openclawWebhookSecret: hash.openclawWebhookSecret,
    webhookSecret: hash.webhookSecret,
    plan: hash.plan,
    instanceId: hash.instanceId,
    provider: (hash.provider as UserRoute["provider"]) ?? "flyio",
    publicEndpoint: hash.publicEndpoint || null,
  };
}
