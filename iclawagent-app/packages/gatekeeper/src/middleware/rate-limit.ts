import type { Context, Next } from "hono";
import { RATE_LIMITS } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";

/**
 * Fixed-window rate limiter backed by Redis Lua.
 *
 * The counter key auto-expires after the window; the Lua script
 * guarantees INCR + PEXPIRE atomicity so no counter leaks on crash.
 */
const RATE_LIMIT_LUA = `
local key      = KEYS[1]
local max      = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])

local current = tonumber(redis.call('GET', key) or '0')
if current >= max then
  return 0
end

local val = redis.call('INCR', key)
if val == 1 then
  redis.call('PEXPIRE', key, windowMs)
end
return 1
`;

/** Hono middleware — global rate limit for all webhook traffic. */
export async function globalRateLimit(
  c: Context,
  next: Next,
): Promise<Response | void> {
  const cfg = RATE_LIMITS.gatekeeperGlobal;
  const ok = await checkRate(
    "rl:gk:global",
    cfg.max,
    cfg.windowSec * 1000,
  );
  if (!ok) {
    return c.json({ error: "rate_limited" }, 429);
  }
  await next();
}

/** Called inside the webhook handler after route resolution. */
export async function memberRateLimit(memberId: string): Promise<boolean> {
  const cfg = RATE_LIMITS.gatekeeperPerMember;
  return checkRate(
    `rl:gk:m:${memberId}`,
    cfg.max,
    cfg.windowSec * 1000,
  );
}

async function checkRate(
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  try {
    const result = (await getRedis().eval(
      RATE_LIMIT_LUA,
      [key],
      [String(max), String(windowMs)],
    )) as number;
    return result === 1;
  } catch {
    return true; // fail open
  }
}
