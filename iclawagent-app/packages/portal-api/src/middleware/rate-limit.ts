import { createMiddleware } from "hono/factory";
import { getRedis } from "../env.js";
import { RATE_LIMITS, REDIS_KEYS } from "@iclawagent/shared";

const { max, windowSec } = RATE_LIMITS.portalApiPerMember;

/**
 * Per-member sliding-window rate limiter backed by Redis.
 * Falls back to allowing the request if Redis is unreachable.
 */
export const rateLimiter = createMiddleware(async (c, next) => {
  const user = c.get("user");
  if (!user) {
    await next();
    return;
  }

  try {
    const redis = getRedis();
    const key = `${REDIS_KEYS.adminCache}ratelimit:portal:${user.id}`;
    const current = await redis.incr(key);

    if (current === 1) {
      await redis.expire(key, windowSec);
    }

    c.header("X-RateLimit-Limit", String(max));
    c.header("X-RateLimit-Remaining", String(Math.max(0, max - current)));

    if (current > max) {
      return c.json({ error: "rate_limit_exceeded" }, 429);
    }
  } catch (err) {
    console.warn("[rate-limit] Redis error, allowing request:", err);
  }

  await next();
});
