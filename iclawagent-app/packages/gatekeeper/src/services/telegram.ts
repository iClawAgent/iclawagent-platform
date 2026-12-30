import { REDIS_KEYS, SECURITY, buildOrchestratorUrl, getEnvOrThrow } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";

const PORTAL_URL =
  process.env.PORTAL_URL ?? "https://www.iclawagent.com";

const PLATFORM_BOT_USERNAME =
  process.env.PLATFORM_BOT_USERNAME ?? "example_shared_bot";

let platformBotToken: string | undefined;

export function initTelegramService(): void {
  platformBotToken = process.env.PLATFORM_BOT_TOKEN;
  if (!platformBotToken) {
    console.warn(
      "[gk] PLATFORM_BOT_TOKEN not set — reply proxy and system messages disabled",
    );
  }
}

export function getPlatformBotToken(): string | undefined {
  return platformBotToken;
}

/**
 * Resolve the bot token to use for system messages.
 * For BYOB bots, looks up the token from Redis (cached during BYOB setup).
 * Falls back to the platform bot token.
 */
export async function resolveMessageBotToken(botId: string): Promise<string | undefined> {
  if (botId === PLATFORM_BOT_USERNAME || botId === process.env.PLATFORM_BOT_ID) {
    return platformBotToken;
  }

  try {
    const cached = await getRedis().get<string>(`${REDIS_KEYS.byobBotToken}${botId}`);
    if (cached) return cached;
  } catch {
    // Redis error — fall through
  }

  try {
    const orchToken = getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN");
    const res = await fetch(
      buildOrchestratorUrl(`/telegram/byob-token/${encodeURIComponent(botId)}`),
      {
        headers: { Authorization: `Bearer ${orchToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (res.ok) {
      const body = (await res.json()) as { token?: string };
      if (body.token) {
        getRedis()
          .set(`${REDIS_KEYS.byobBotToken}${botId}`, body.token, { ex: SECURITY.byobTokenCacheTtlSec })
          .catch(() => {});
        return body.token;
      }
    }
  } catch {
    // Orchestrator unreachable — fall through
  }

  return platformBotToken;
}

export async function sendTelegramMessage(
  chatId: number,
  text: string,
  extra?: Record<string, unknown>,
  botToken?: string,
): Promise<void> {
  const token = botToken ?? platformBotToken;
  if (!token) return;
  try {
    await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          ...extra,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (err) {
    console.error("[gk] Telegram sendMessage error:", err);
  }
}

export async function sendColdStartHint(chatId: number, botToken?: string): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "⏳ 正在啟動中，請稍候…\nStarting up, please wait…",
    undefined,
    botToken,
  );
}

export async function sendTrialExpiredMessage(chatId: number, botToken?: string): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "試用已結束。升級方案以繼續使用！\nYour free trial has ended. Upgrade to continue!",
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "查看方案 View Plans",
              url: `${PORTAL_URL}/pricing`,
            },
          ],
        ],
      },
    },
    botToken,
  );
}

export async function sendQuotaExhaustedMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "今日配額已用完，明日重置。\nDaily quota exhausted. Resets tomorrow.",
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "升級方案 Upgrade",
              url: `${PORTAL_URL}/pricing`,
            },
          ],
        ],
      },
    },
    botToken,
  );
}

export async function sendBindingSuccessMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "✅ 綁定成功！我是你的 AI 助理，有什麼可以幫你的？\nLinked successfully! I'm your AI assistant. How can I help you?",
    undefined,
    botToken,
  );
}

export async function sendBindingPartialMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "✅ 帳號已綁定！機器人設定同步中，若訊息暫時無回應，請稍等片刻再試。\nAccount linked! Bot config is syncing — if replies are delayed, please wait a moment and try again.",
    undefined,
    botToken,
  );
}

export async function sendBindingExpiredMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "此連結已失效，請到 Portal 重新產生連結。\nThis link has expired. Please generate a new one from the Portal.",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "前往 Portal / Go to Portal", url: `${PORTAL_URL}/telegram` }],
        ],
      },
    },
    botToken,
  );
}

export async function sendBindingAlreadyBoundMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "此帳號已綁定其他 Telegram 帳號。請到 Portal 解除綁定後重試。\nThis account is already linked to another Telegram account. Please unlink from the Portal first.",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "前往 Portal / Go to Portal", url: `${PORTAL_URL}/telegram` }],
        ],
      },
    },
    botToken,
  );
}

export async function sendUnboundGuidanceMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "歡迎！請先到 iClawAgent Portal 註冊並取得連結，完成綁定後即可開始對話。\nWelcome! Please sign up at the iClawAgent Portal and get your link to start chatting.",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "前往註冊 / Sign Up", url: PORTAL_URL }],
        ],
      },
    },
    botToken,
  );
}

export async function sendInstanceUnavailableMessage(
  chatId: number,
  botToken?: string,
): Promise<void> {
  await sendTelegramMessage(
    chatId,
    "你的 Telegram 已綁定，但目前找不到可用的 AI Instance。\n請先到 Portal 啟動或重建 Instance，再回來聊天。\n\nYour Telegram is linked, but no AI instance is currently available.\nPlease start or recreate your instance in the Portal, then try again.",
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "前往 Portal / Open Portal",
              url: `${PORTAL_URL}/dashboard`,
            },
          ],
        ],
      },
    },
    botToken,
  );
}
