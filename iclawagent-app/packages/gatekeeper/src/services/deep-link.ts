import type {
  TelegramLinkTokenRow,
  RedisRouteHash,
  MemberRow,
  InstanceRow,
} from "@iclawagent/shared";
import { REDIS_KEYS, buildOrchestratorUrl } from "@iclawagent/shared";
import { createClient } from "@supabase/supabase-js";
import { getEnvOrThrow } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";

export interface DeepLinkResult {
  memberId: string;
  botUsername: string;
  telegramBindOk: boolean;
}

/**
 * Untyped Supabase client for writes — the Database-typed client resolves
 * `.update()` generics to `never` due to compiled-type resolution quirks.
 */
function getDb() {
  return createClient(
    getEnvOrThrow("SUPABASE_URL"),
    getEnvOrThrow("SUPABASE_SERVICE_ROLE_KEY"),
  );
}

/**
 * Process a Telegram deep link `/start {token}`.
 * Validates the token, binds telegramUserId to the member, sets up Redis route,
 * and consumes the token so it cannot be reused.
 */
export async function processDeepLink(
  token: string,
  telegramUserId: number,
): Promise<DeepLinkResult> {
  const db = getDb();

  const { data: linkData, error } = await db
    .from("telegram_link_tokens")
    .select("*")
    .eq("token", token)
    .single();

  if (error || !linkData) {
    throw new Error("invalid_or_consumed");
  }

  const link = linkData as unknown as TelegramLinkTokenRow;

  if (new Date(link.expires_at) < new Date()) {
    await db.from("telegram_link_tokens").delete().eq("token", token);
    throw new Error("token_expired");
  }

  const { data: memberData } = await db
    .from("members")
    .select("telegram_user_id")
    .eq("id", link.member_id)
    .single();

  const existingTgId = (memberData as unknown as Pick<MemberRow, "telegram_user_id"> | null)
    ?.telegram_user_id;

  if (existingTgId && existingTgId !== telegramUserId) {
    throw new Error("already_bound_different_account");
  }

  const { data: clashMember } = await db
    .from("members")
    .select("id, email")
    .eq("telegram_user_id", telegramUserId)
    .neq("id", link.member_id)
    .maybeSingle();
  if (clashMember) {
    throw new Error("telegram_user_already_bound_other_member");
  }

  const { error: updateError } = await db
    .from("members")
    .update({
      telegram_user_id: telegramUserId,
      telegram_bot_type: link.bot_type,
    })
    .eq("id", link.member_id);
  if (updateError) {
    throw new Error("db_update_failed");
  }

  const { data: instData } = await db
    .from("instances")
    .select("id, internal_endpoint, hooks_token, provider, public_endpoint")
    .eq("member_id", link.member_id)
    .in("status", ["running", "stopped", "provisioning"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const instance = instData as unknown as Pick<
    InstanceRow,
    "id" | "internal_endpoint" | "hooks_token" | "provider" | "public_endpoint"
  > | null;

  let telegramBindOk = false;

  if (instance) {
    const { data: planData } = await db
      .from("members")
      .select("plan")
      .eq("id", link.member_id)
      .single();
    const plan = (planData as unknown as Pick<MemberRow, "plan"> | null)?.plan ?? "free_trial";

    const routeRecord: Record<string, string> = {
      memberId: link.member_id,
      telegramUserId: String(telegramUserId),
      botType: link.bot_type,
      botUsername: link.bot_username,
      openclawEndpoint: instance.internal_endpoint,
      openclawWebhookSecret: instance.hooks_token,
      plan,
      instanceId: instance.id,
      provider: instance.provider ?? "flyio",
      publicEndpoint: instance.public_endpoint ?? "",
    };

    // For platform bots the Telegram-facing secret is the global env var;
    // store hooks_token as the route's webhookSecret (only used for
    // Supabase-fallback cache, not for incoming Telegram header verification).
    // For BYOB, Portal already wrote the correct webhookSecret to route:byob:
    // during BYOB setup — omit here so hset merge semantics preserve it.
    if (link.bot_type === "platform") {
      routeRecord.webhookSecret = instance.hooks_token;
    }

    const redis = getRedis();
    const routeKey =
      link.bot_type === "platform"
        ? `${REDIS_KEYS.routePlatform}${telegramUserId}`
        : `${REDIS_KEYS.routeByob}${link.bot_username}`;

    await redis.hset(routeKey, routeRecord);

    const maxRetries = 3;
    const orchToken = getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN");
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(
          buildOrchestratorUrl(`/instances/${instance.id}/telegram-bind`),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${orchToken}`,
            },
            body: JSON.stringify({ telegramUserId }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (res.ok) {
          telegramBindOk = true;
          break;
        }
        const body = await res.text().catch(() => "");
        console.warn(
          `[gk] telegram-bind attempt ${attempt}/${maxRetries}: HTTP ${res.status} ${body}`,
        );
      } catch (err) {
        console.warn(
          `[gk] telegram-bind attempt ${attempt}/${maxRetries} error:`,
          err,
        );
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 2_000 * attempt));
      }
    }

    if (!telegramBindOk) {
      console.error(
        `[gk] telegram-bind FAILED for instance ${instance.id} after ${maxRetries} attempts — dmPolicy may not be updated`,
      );
    }
  }

  await db.from("telegram_link_tokens").delete().eq("token", token);

  return { memberId: link.member_id, botUsername: link.bot_username, telegramBindOk };
}
