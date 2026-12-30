import type { MemberPlan } from "@iclawagent/shared";
import { PLAN_QUOTAS, REDIS_KEYS } from "@iclawagent/shared";
import { getSupabase, getRedis } from "../env.js";
import { syncQuotaChange } from "./config-sync.js";

interface PlanChangeParams {
  memberId: string;
  newPlan: MemberPlan;
  provider: "paddle" | "newebpay";
  paddleCustomerId?: string;
  paddleSubscriptionId?: string;
  newebpayMerchantOrderNo?: string;
}

/**
 * Handle a plan activation or upgrade/downgrade.
 * Write-through: Supabase → Redis → Orchestrator (Sidecar).
 */
export async function handlePlanChange(params: PlanChangeParams): Promise<void> {
  const db = getSupabase();
  const redis = getRedis();

  const quotas = PLAN_QUOTAS[params.newPlan];

  // 1) Update members table
  const memberUpdate: Record<string, unknown> = {
    plan: params.newPlan,
    subscription_updated_at: new Date().toISOString(),
  };
  if (params.paddleCustomerId) {
    memberUpdate.paddle_customer_id = params.paddleCustomerId;
  }
  if (params.paddleSubscriptionId) {
    memberUpdate.paddle_subscription_id = params.paddleSubscriptionId;
  }
  if (params.newebpayMerchantOrderNo) {
    memberUpdate.newebpay_merchant_order_no = params.newebpayMerchantOrderNo;
  }

  const { error: memberErr } = await db
    .from("members")
    .update(memberUpdate)
    .eq("id", params.memberId);

  if (memberErr) {
    console.error("[subscription] Member update failed:", memberErr);
    throw new Error("member_update_failed");
  }

  // 2) Update quotas table
  const trialExpiresAt = params.newPlan === "free_trial" ? undefined : null;
  const quotaUpdate: Record<string, unknown> = {
    daily_limit: quotas.dailyLimit,
    sidecar_daily_limit: quotas.sidecarDailyLimit,
  };
  if (trialExpiresAt !== undefined) {
    quotaUpdate.trial_expires_at = trialExpiresAt;
  }

  await db.from("quotas").update(quotaUpdate).eq("member_id", params.memberId);

  // 3) Update Redis quota hash
  const redisKey = `${REDIS_KEYS.quota}${params.memberId}`;
  await redis.hset(redisKey, {
    plan: params.newPlan,
    dailyLimit: String(quotas.dailyLimit),
    sidecarDailyLimit: String(quotas.sidecarDailyLimit),
    ...(trialExpiresAt !== undefined
      ? { trialExpiresAt: "" }
      : {}),
  });

  // 4) Sync quota to running instance (Orchestrator → Sidecar)
  syncQuotaChange(
    params.memberId,
    params.newPlan,
    quotas.dailyLimit,
    quotas.sidecarDailyLimit,
    null,
  ).catch(() => {});

  console.log(
    `[subscription] Plan changed: member=${params.memberId} plan=${params.newPlan} provider=${params.provider}`,
  );
}

/**
 * Handle subscription cancellation.
 * Downgrades to free_trial plan with default quotas.
 */
export async function handleCancellation(memberId: string): Promise<void> {
  const db = getSupabase();
  const redis = getRedis();
  const quotas = PLAN_QUOTAS.free_trial;

  // Downgrade plan
  await db.from("members").update({
    plan: "free_trial" as const,
    paddle_subscription_id: null,
    subscription_updated_at: new Date().toISOString(),
  }).eq("id", memberId);

  // Reset quotas to free_trial
  const trialExpires = new Date();
  trialExpires.setDate(trialExpires.getDate() + 7);

  await db.from("quotas").update({
    daily_limit: quotas.dailyLimit,
    sidecar_daily_limit: quotas.sidecarDailyLimit,
    trial_expires_at: trialExpires.toISOString(),
  }).eq("member_id", memberId);

  // Update Redis
  const redisKey = `${REDIS_KEYS.quota}${memberId}`;
  await redis.hset(redisKey, {
    plan: "free_trial",
    dailyLimit: String(quotas.dailyLimit),
    sidecarDailyLimit: String(quotas.sidecarDailyLimit),
    trialExpiresAt: trialExpires.toISOString(),
  });

  syncQuotaChange(
    memberId,
    "free_trial",
    quotas.dailyLimit,
    quotas.sidecarDailyLimit,
    trialExpires.toISOString(),
  ).catch(() => {});

  console.log(`[subscription] Cancelled: member=${memberId}`);
}
