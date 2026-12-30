/**
 * Integration test: Redis quota atomic operations.
 *
 * Requires a real Redis instance. Set env vars:
 *   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN
 *
 * Run: pnpm test:integration
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { Redis } from "@upstash/redis";
import { REDIS_KEYS } from "@iclawagent/shared";

const TEST_KEY_PREFIX = "__test_quota_";
let redis: Redis;

function quotaKey(memberId: string) {
  return `${REDIS_KEYS.quota}${TEST_KEY_PREFIX}${memberId}`;
}

const SIDECAR_CHECK_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local plan = redis.call('HGET', key, 'plan')
if not plan then return {-1, 0, '', 0, '0'} end
local dailyUsed = tonumber(redis.call('HGET', key, 'dailyUsed') or '0')
local dailyLimit = tonumber(redis.call('HGET', key, 'dailyLimit') or '0')
local trialExpiresAt = tonumber(redis.call('HGET', key, 'trialExpiresAt') or '0')
local resetAt = tonumber(redis.call('HGET', key, 'resetAt') or '0')
if resetAt > 0 and now >= resetAt then
  dailyUsed = 0
  local newReset = now + 86400000
  redis.call('HSET', key, 'dailyUsed', '0', 'resetAt', tostring(newReset))
  resetAt = newReset
end
if plan == 'free_trial' and trialExpiresAt > 0 and now >= trialExpiresAt then
  return {0, 0, plan, 1, tostring(resetAt)}
end
if dailyLimit ~= -1 and dailyUsed >= dailyLimit then
  return {0, 0, plan, 0, tostring(resetAt)}
end
dailyUsed = dailyUsed + 1
redis.call('HSET', key, 'dailyUsed', tostring(dailyUsed))
local remaining = -1
if dailyLimit ~= -1 then remaining = dailyLimit - dailyUsed end
return {1, remaining, plan, 0, tostring(resetAt)}
`;

beforeAll(() => {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    console.warn("Skipping Redis integration tests — env vars not set");
    return;
  }
  redis = new Redis({ url, token });
});

afterAll(async () => {
  if (!redis) return;
  const keys = [quotaKey("integ-1"), quotaKey("integ-2"), quotaKey("integ-3")];
  for (const k of keys) {
    await redis.del(k).catch(() => {});
  }
});

describe.skipIf(!process.env.UPSTASH_REDIS_REST_URL)(
  "Redis quota Lua (real Redis)",
  () => {
    beforeEach(async () => {
      const keys = [
        quotaKey("integ-1"),
        quotaKey("integ-2"),
        quotaKey("integ-3"),
      ];
      for (const k of keys) {
        await redis.del(k);
      }
    });

    it("returns -1 when hash does not exist", async () => {
      const result = (await redis.eval(
        SIDECAR_CHECK_LUA,
        [quotaKey("integ-1")],
        [String(Date.now())],
      )) as number[];

      expect(result[0]).toBe(-1);
    });

    it("increments counter atomically", async () => {
      const key = quotaKey("integ-1");
      await redis.hset(key, {
        plan: "free_trial",
        dailyLimit: "8",
        dailyUsed: "0",
        trialExpiresAt: "0",
        resetAt: String(Date.now() + 86_400_000),
      });

      const r1 = (await redis.eval(
        SIDECAR_CHECK_LUA,
        [key],
        [String(Date.now())],
      )) as number[];
      expect(r1[0]).toBe(1);
      expect(r1[1]).toBe(7);

      const r2 = (await redis.eval(
        SIDECAR_CHECK_LUA,
        [key],
        [String(Date.now())],
      )) as number[];
      expect(r2[0]).toBe(1);
      expect(r2[1]).toBe(6);
    });

    it("denies when daily limit reached", async () => {
      const key = quotaKey("integ-2");
      await redis.hset(key, {
        plan: "free_trial",
        dailyLimit: "2",
        dailyUsed: "2",
        trialExpiresAt: "0",
        resetAt: String(Date.now() + 86_400_000),
      });

      const r = (await redis.eval(
        SIDECAR_CHECK_LUA,
        [key],
        [String(Date.now())],
      )) as number[];
      expect(r[0]).toBe(0);
    });

    it("auto-resets when past resetAt", async () => {
      const key = quotaKey("integ-3");
      await redis.hset(key, {
        plan: "free_trial",
        dailyLimit: "8",
        dailyUsed: "8",
        trialExpiresAt: "0",
        resetAt: String(Date.now() - 1000),
      });

      const r = (await redis.eval(
        SIDECAR_CHECK_LUA,
        [key],
        [String(Date.now())],
      )) as number[];
      expect(r[0]).toBe(1);
      expect(r[1]).toBe(7);
    });
  },
);
