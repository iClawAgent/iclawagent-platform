import type { PortalTelegramStatusResponse } from "@iclawagent/shared";
import { DEMO_TELEGRAM_USER_ID } from "./member";

export const demoTelegramStatus: PortalTelegramStatusResponse = {
  linked: true,
  telegramUserId: DEMO_TELEGRAM_USER_ID,
  botType: "platform",
  botUsername: "example_shared_bot",
};
