import type {
  BackofficeBotBindingItem,
  BackofficeDeepLinkItem,
  ByobStatus,
} from "@iclawagent/shared";
import { addHours, memberByName } from "./members";

export const SHARED_BOT_USERNAME = "example_shared_bot";

function binding(
  n: number,
  name: string,
  botUsername: string,
  status: ByobStatus,
): BackofficeBotBindingItem {
  const member = memberByName(name);
  return {
    id: `00000000-0000-4000-c000-00000000000${n}`,
    memberId: member.id,
    memberEmail: member.email,
    botId: 2_000_000_000 + n,
    botUsername,
    webhookUrl: `https://example.com/demo-webhook/${n}`,
    status,
    createdAt: addHours(member.createdAt, 28),
  };
}

export const demoBotBindings: BackofficeBotBindingItem[] = [
  binding(3, "Olga", "example_byob_bot_3", "token_invalid"),
  binding(2, "Iris", "example_byob_bot_2", "active"),
  binding(1, "Ben", "example_byob_bot", "active"),
];

function deepLink(
  n: number,
  name: string,
  createdAt: string,
  expired: boolean,
): BackofficeDeepLinkItem {
  const member = memberByName(name);
  const own = demoBotBindings.find((b) => b.memberId === member.id);
  return {
    id: `00000000-0000-4000-d000-00000000000${n}`,
    token: `demo-link-${n}-not-a-real-token`,
    memberId: member.id,
    botType: member.telegramBotType,
    botUsername: own?.botUsername ?? SHARED_BOT_USERNAME,
    expiresAt: addHours(createdAt, 0.25),
    expired,
    createdAt,
  };
}

export const demoDeepLinks: BackofficeDeepLinkItem[] = [
  deepLink(4, "Xena", "2026-08-28T07:55:00.000Z", false),
  deepLink(3, "Will", "2026-08-13T04:20:00.000Z", true),
  deepLink(2, "Vera", "2026-08-10T02:05:00.000Z", true),
  deepLink(1, "Uma", "2026-08-07T06:40:00.000Z", true),
];
