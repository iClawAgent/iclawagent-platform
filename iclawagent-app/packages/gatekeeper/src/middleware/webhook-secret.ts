import crypto from "node:crypto";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";

const PLATFORM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";

export interface VerifySecretResult {
  ok: boolean;
  /** true when the route hash contains openclawEndpoint (deep-link completed) */
  isFullyBound?: boolean;
}

/**
 * Verify the X-Telegram-Bot-Api-Secret-Token header.
 *
 * - For BYOB bots: the per-bot secret stored in the Redis route hash.
 *   Also reports whether the route is fully bound (has openclawEndpoint).
 * - For platform bots (or if BYOB lookup misses): the global secret.
 */
export async function verifyWebhookSecret(
  botId: string,
  headerValue: string | undefined,
): Promise<VerifySecretResult> {
  if (!headerValue) return { ok: false };

  // BYOB: per-bot secret from route:byob:{botId}
  try {
    const key = `${REDIS_KEYS.routeByob}${botId}`;
    const redis = getRedis();
    const [byobSecret, endpoint] = await Promise.all([
      redis.hget<string>(key, "webhookSecret"),
      redis.hget<string>(key, "openclawEndpoint"),
    ]);
    if (byobSecret) {
      const ok = safeEqual(headerValue, byobSecret);
      return { ok, isFullyBound: ok ? !!endpoint : undefined };
    }
  } catch {
    // Redis unavailable — fall through to platform secret
  }

  // Platform: global env secret
  if (!PLATFORM_WEBHOOK_SECRET) return { ok: false };
  return {
    ok: safeEqual(headerValue, PLATFORM_WEBHOOK_SECRET),
    isFullyBound: true,
  };
}

function safeEqual(a: string, b: string): boolean {
  try {
    return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}
