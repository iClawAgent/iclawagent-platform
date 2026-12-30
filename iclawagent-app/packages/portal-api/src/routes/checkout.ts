import { Hono } from "hono";
import type {
  MemberRow,
  PortalCheckoutRequest,
  PortalCheckoutResponse,
  PortalSubscriptionResponse,
} from "@iclawagent/shared";
import { PORTAL_ACTIONS, buildChange } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { detectRegion, resolveProvider } from "../payment/router.js";
import { createCheckout } from "../payment/paddle-adapter.js";
import { handleCancellation } from "../services/subscription-manager.js";
import { writePortalAudit } from "../services/audit-log.js";

export const checkoutRouter = new Hono();

// ─── POST /checkout — Create checkout session ─────────────────────────────────

checkoutRouter.post("/checkout", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<PortalCheckoutRequest>();

  if (body.plan !== "plus" && body.plan !== "pro") {
    return c.json({ error: "invalid_plan" }, 400);
  }

  const clientIp = c.req.header("X-Forwarded-For")?.split(",")[0]?.trim();
  const region = detectRegion(clientIp);
  const provider = resolveProvider(region, body.provider);

  if (provider === "newebpay") {
    return c.json({ error: "newebpay_not_implemented" }, 501);
  }

  try {
    const result = await createCheckout({
      memberId: user.id,
      email: user.email,
      plan: body.plan,
    });

    const resp: PortalCheckoutResponse = {
      provider: "paddle",
      checkoutUrl: result.checkoutUrl,
      transactionId: result.transactionId,
    };

    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.CHECKOUT_START,
        outcome: "success",
        targetType: "subscription",
        targetId: user.id,
        changedFields: ["plan"],
        changes: { plan: buildChange(undefined, body.plan) },
        metadata: { provider: "paddle" },
      },
      c.get("requestContext"),
    );

    return c.json(resp);
  } catch (err) {
    console.error("[portal-api] Checkout failed:", err);
    return c.json({ error: "checkout_failed" }, 500);
  }
});

// ─── GET /subscription — Query current subscription ───────────────────────────

checkoutRouter.get("/subscription", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const { data, error } = await db
    .from("members")
    .select("*")
    .eq("id", user.id)
    .single();

  if (error || !data) {
    return c.json({ error: "member_not_found" }, 404);
  }

  const member = data as unknown as MemberRow;

  let status: PortalSubscriptionResponse["status"] = "none";
  let provider: PortalSubscriptionResponse["provider"] = null;

  if (member.plan !== "free_trial") {
    status = "active";
    provider = member.paddle_subscription_id
      ? "paddle"
      : member.newebpay_merchant_order_no
        ? "newebpay"
        : null;
  }

  const resp: PortalSubscriptionResponse = {
    plan: member.plan,
    provider,
    paddleSubscriptionId: member.paddle_subscription_id,
    status,
  };

  return c.json(resp);
});

// ─── POST /subscription/cancel — Cancel subscription ──────────────────────────

checkoutRouter.post("/subscription/cancel", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const { data } = await db
    .from("members")
    .select("plan, paddle_subscription_id")
    .eq("id", user.id)
    .single();

  if (!data) return c.json({ error: "member_not_found" }, 404);

  const member = data as unknown as Pick<
    MemberRow,
    "plan" | "paddle_subscription_id"
  >;

  if (member.plan === "free_trial") {
    return c.json({ error: "no_active_subscription" }, 400);
  }

  // Cancel at Paddle if applicable
  if (member.paddle_subscription_id) {
    try {
      const apiKey = process.env.PADDLE_API_KEY;
      const base = process.env.PADDLE_ENVIRONMENT === "sandbox"
        ? "https://sandbox-api.paddle.com"
        : "https://api.paddle.com";

      await fetch(
        `${base}/subscriptions/${member.paddle_subscription_id}/cancel`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ effective_from: "next_billing_period" }),
        },
      );
    } catch (err) {
      console.error("[portal-api] Paddle cancel failed:", err);
    }
  }

  // Downgrade immediately (Paddle webhook will also fire, but we proactively update)
  try {
    await handleCancellation(user.id);
    return c.json({ ok: true });
  } catch (err) {
    console.error("[portal-api] Cancel subscription failed:", err);
    return c.json({ error: "cancel_failed" }, 500);
  }
});
