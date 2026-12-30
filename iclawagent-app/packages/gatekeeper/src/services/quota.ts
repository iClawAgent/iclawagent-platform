import type {
  QuotaCheckResult,
  MemberPlan,
  RedisQuotaHash,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";
import { getSupabase } from "../clients/supabase.js";

/**
 * Lua: atomic check + increment + auto daily reset.
 *
 * KEYS[1] = quota:{memberId}
 * ARGV[1] = current timestamp (ms)
 *
 * Returns array: [allowed(1|0|-1), remaining, plan, trialExpired(0|1), resetAt]
 *   -1 for allowed means the hash does not exist yet (needs hydration).
 */
const CHECK_AND_INCREMENT_LUA = `
local key   = KEYS[1]
local now   = tonumber(ARGV[1])

local plan = redis.call('HGET', key, 'plan')
if not plan then
  return {-1, 0, '', 0, '0'}
end

local dailyUsed      = tonumber(redis.call('HGET', key, 'dailyUsed')      or '0')
local dailyLimit     = tonumber(redis.call('HGET', key, 'dailyLimit')     or '0')
local trialExpiresAt = tonumber(redis.call('HGET', key, 'trialExpiresAt') or '0')
local resetAt        = tonumber(redis.call('HGET', key, 'resetAt')        or '0')

-- Auto daily reset
if resetAt > 0 and now >= resetAt then
  dailyUsed = 0
  local newReset = now + 86400000
  redis.call('HSET', key, 'dailyUsed', '0', 'resetAt', tostring(newReset))
  resetAt = newReset
end

-- Trial expiry (free_trial only)
if plan == 'free_trial' and trialExpiresAt > 0 and now >= trialExpiresAt then
  return {0, 0, plan, 1, tostring(resetAt)}
end

-- Daily limit (-1 = unlimited)
if dailyLimit ~= -1 and dailyUsed >= dailyLimit then
  return {0, 0, plan, 0, tostring(resetAt)}
end

-- Increment
dailyUsed = dailyUsed + 1
redis.call('HSET', key, 'dailyUsed', tostring(dailyUsed))

local remaining = -1
if dailyLimit ~= -1 then
  remaining = dailyLimit - dailyUsed
end

return {1, remaining, plan, 0, tostring(resetAt)}
`;

type LuaResult = [number, number, string, number, string];

export async function checkAndIncrementQuota(
  memberId: string,
  fallbackPlan: MemberPlan,
): Promise<QuotaCheckResult> {
  const result = await evalQuotaLua(memberId);

  if (!result) {
    return { allowed: true, remaining: -1, plan: fallbackPlan };
  }

  if (result[0] === -1) {
    const hydrated = await hydrateQuotaFromSupabase(memberId, fallbackPlan);
    if (hydrated) {
      const retry = await evalQuotaLua(memberId);
      if (!retry || retry[0] === -1) {
        return { allowed: true, remaining: -1, plan: fallbackPlan };
      }
      return toQuotaResult(retry);
    }
    console.warn(`[gk] No quota data for member=${memberId}, allowing`);
    return { allowed: true, remaining: -1, plan: fallbackPlan };
  }

  return toQuotaResult(result);
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

async function evalQuotaLua(memberId: string): Promise<LuaResult | null> {
  try {
    return (await getRedis().eval(
      CHECK_AND_INCREMENT_LUA,
      [`${REDIS_KEYS.quota}${memberId}`],
      [String(Date.now())],
    )) as LuaResult;
  } catch (err) {
    console.error("[gk] Quota Lua eval error:", err);
    return null;
  }
}

function toQuotaResult(r: LuaResult): QuotaCheckResult {
  return {
    allowed: r[0] === 1,
    remaining: r[1],
    plan: r[2] as MemberPlan,
    trialExpired: r[3] === 1,
    resetAt: r[4],
  };
}

interface QuotaSubset {
  daily_limit: number;
  daily_used: number;
  sidecar_daily_limit: number;
  sidecar_daily_used: number;
  trial_expires_at: string | null;
  reset_at: string;
}

async function hydrateQuotaFromSupabase(
  memberId: string,
  fallbackPlan: MemberPlan,
): Promise<boolean> {
  try {
    const supabase = getSupabase();

    const quotaRes = (await supabase
      .from("quotas")
      .select("*")
      .eq("member_id", memberId)
      .single()) as unknown as { data: QuotaSubset | null };

    if (!quotaRes.data) return false;
    const q = quotaRes.data;

    const memberRes = (await supabase
      .from("members")
      .select("plan")
      .eq("id", memberId)
      .single()) as unknown as { data: { plan: string } | null };

    const plan = (memberRes.data?.plan as MemberPlan) ?? fallbackPlan;

    const hash: Record<string, string> = {
      plan,
      dailyLimit: String(q.daily_limit),
      dailyUsed: String(q.daily_used),
      sidecarDailyLimit: String(q.sidecar_daily_limit),
      sidecarDailyUsed: String(q.sidecar_daily_used),
      trialExpiresAt: q.trial_expires_at
        ? String(new Date(q.trial_expires_at).getTime())
        : "0",
      resetAt: String(new Date(q.reset_at).getTime()),
    };

    await getRedis().hset(`${REDIS_KEYS.quota}${memberId}`, hash);
    return true;
  } catch (err) {
    console.error("[gk] Quota hydration error:", err);
    return false;
  }
}
