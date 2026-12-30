import { Hono } from "hono";
import {
  verifyWebhookSignature,
  parseWebhookEvent,
  priceIdToPlan,
  type PaddleWebhookPayload,
} from "../payment/paddle-adapter.js";
import {
  handlePlanChange,
  handleCancellation,
} from "../services/subscription-manager.js";
import { REDIS_KEYS, PORTAL_ACTIONS, buildChange, type MemberRow } from "@iclawagent/shared";
import { getRedis, getSupabase } from "../env.js";
import { writePortalAudit } from "../services/audit-log.js";

// The global requestContextMiddleware in index.ts (`app.use("*", ...)`) runs
// before this router is mounted, so c.get("requestContext") is populated even
// though this route is unauthenticated (Paddle signature + Redis idempotency
// gate it instead of authMiddleware).
export const webhookRouter = new Hono();

// ─── POST /webhooks/paddle — Paddle webhook receiver ──────────────────────────

webhookRouter.post("/webhooks/paddle", async (c) => {
  const signature = c.req.header("paddle-signature");
  if (!signature) {
    return c.json({ error: "missing_signature" }, 400);
  }

  const rawBody = await c.req.text();

  if (!verifyWebhookSignature(rawBody, signature)) {
    return c.json({ error: "invalid_signature" }, 403);
  }

  const payload: PaddleWebhookPayload = JSON.parse(rawBody);
  const event = parseWebhookEvent(payload);

  // Idempotency: skip duplicate events using Redis
  const redis = getRedis();
  const eventKey = `${REDIS_KEYS.paymentEvent}${event.eventType}:${event.subscriptionId}`;
  const alreadyProcessed = await redis.set(eventKey, "1", { nx: true, ex: 86400 });
  if (!alreadyProcessed) {
    return c.json({ ok: true, skipped: true });
  }

  // Resolve member ID from custom_data or by looking up paddle_customer_id
  let memberId = event.memberId;
  if (!memberId && event.customerId) {
    const db = getSupabase();
    const { data } = await db
      .from("members")
      .select("id")
      .eq("paddle_customer_id", event.customerId)
      .single();
    memberId = (data as { id: string } | null)?.id ?? null;
  }

  if (!memberId) {
    console.warn("[webhook] Cannot resolve member for event:", event);
    return c.json({ ok: false, error: "unknown_member" }, 200);
  }

  const db = getSupabase();
  const { data: beforeMember } = await db
    .from("members")
    .select("plan")
    .eq("id", memberId)
    .single();
  const beforePlan = (beforeMember as Pick<MemberRow, "plan"> | null)?.plan ?? null;

  // Sanitized provider metadata only — never the full Paddle payload.
  const metadata = {
    provider: "paddle",
    eventType: event.eventType,
    upstreamSync: "async",
  };

  try {
    let afterPlan: string | null = beforePlan;
    switch (event.eventType) {
      case "subscription.activated":
      case "subscription.updated":
      case "transaction.completed": {
        const plan = event.priceId ? priceIdToPlan(event.priceId) : null;
        if (!plan) {
          console.warn("[webhook] Unknown price ID:", event.priceId);
          break;
        }
        await handlePlanChange({
          memberId,
          newPlan: plan,
          provider: "paddle",
          paddleCustomerId: event.customerId ?? undefined,
          paddleSubscriptionId: event.subscriptionId ?? undefined,
        });
        afterPlan = plan;
        break;
      }

      case "subscription.canceled": {
        await handleCancellation(memberId);
        afterPlan = "free_trial";
        break;
      }
    }

    // D7 (resolves former Q2): audited only after Redis idempotency
    // acceptance, so duplicate deliveries never write a second state-change
    // row. D11: fire-and-forget downstream quota sync records
    // outcome=success with metadata.upstreamSync='async', not 'partial'.
    await writePortalAudit(
      { type: "payment_provider", memberId: null, email: null },
      memberId,
      {
        action: PORTAL_ACTIONS.SUBSCRIPTION_WEBHOOK_UPDATE,
        outcome: "success",
        targetType: "subscription",
        targetId: memberId,
        changedFields: afterPlan !== beforePlan ? ["plan"] : [],
        changes: afterPlan !== beforePlan ? { plan: buildChange(beforePlan, afterPlan) } : {},
        metadata,
        source: "payment-webhook",
      },
      c.get("requestContext"),
    );
  } catch (err) {
    console.error("[webhook] Processing failed:", err);
    // D7: emit outcome=failure with sanitized metadata; the existing
    // claim-before-process idempotency ordering and `ok:true` ack are
    // preserved unchanged (residual risk: this first delivery is not
    // retried — see ADR-0002 Decision 5).
    await writePortalAudit(
      { type: "payment_provider", memberId: null, email: null },
      memberId,
      {
        action: PORTAL_ACTIONS.SUBSCRIPTION_WEBHOOK_UPDATE,
        outcome: "failure",
        targetType: "subscription",
        targetId: memberId,
        metadata,
        source: "payment-webhook",
      },
      c.get("requestContext"),
    );
  }

  return c.json({ ok: true });
});
