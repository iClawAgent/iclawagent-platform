import type {
  BotType,
  MemberRow,
  MemberTelegramBotRow,
  PortalTelegramLinkResponse,
  PortalTelegramStatusResponse,
  TelegramLinkTokenRow,
} from "@iclawagent/shared";
import { getSupabase } from "../env.js";

export const PLATFORM_BOT_USERNAME =
  process.env.PLATFORM_BOT_USERNAME ?? "example_shared_bot";

export async function getBotUsernameForMember(
  memberId: string,
  botType: BotType,
): Promise<string | null> {
  if (botType !== "byob") {
    return PLATFORM_BOT_USERNAME;
  }

  const db = getSupabase();
  const { data: byobBot } = await db
    .from("member_telegram_bots")
    .select("bot_username")
    .eq("member_id", memberId)
    .eq("status", "active")
    .limit(1)
    .single();

  return (
    (byobBot as Pick<MemberTelegramBotRow, "bot_username"> | null)
      ?.bot_username ?? null
  );
}

export async function buildPortalTelegramStatusResponse(
  memberId: string,
): Promise<PortalTelegramStatusResponse | null> {
  const db = getSupabase();
  const { data } = await db
    .from("members")
    .select("telegram_user_id, telegram_bot_type")
    .eq("id", memberId)
    .single();

  if (!data) return null;

  const member = data as Pick<
    MemberRow,
    "telegram_user_id" | "telegram_bot_type"
  >;
  const botUsername = await getBotUsernameForMember(
    memberId,
    member.telegram_bot_type,
  );

  return {
    linked: member.telegram_user_id !== null,
    telegramUserId: member.telegram_user_id,
    botType: member.telegram_bot_type,
    botUsername,
  };
}

export async function getLatestTelegramDeepLink(
  memberId: string,
  botType: BotType,
): Promise<PortalTelegramLinkResponse | null> {
  const db = getSupabase();
  const { data } = await db
    .from("telegram_link_tokens")
    .select("token, bot_username, expires_at, created_at")
    .eq("member_id", memberId)
    .eq("bot_type", botType)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const token = data as Pick<
    TelegramLinkTokenRow,
    "token" | "bot_username" | "expires_at"
  > | null;

  if (!token) {
    return null;
  }

  return {
    deepLinkUrl: `https://t.me/${token.bot_username}?start=${token.token}`,
    token: token.token,
    expiresAt: token.expires_at,
  };
}
