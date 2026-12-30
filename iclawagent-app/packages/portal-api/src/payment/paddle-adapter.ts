import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnvOrThrow } from "@iclawagent/shared";
import type { MemberPlan, PaddleWebhookEventType } from "@iclawagent/shared";

export interface PaddleCheckoutParams {
  memberId: string;
  email: string;
  plan: "plus" | "pro";
  successUrl?: string;
}

export interface PaddleCheckoutResult {
  transactionId: string;
  checkoutUrl: string;
}

export interface PaddleWebhookPayload {
  event_type: PaddleWebhookEventType;
  data: {
    id: string;
    customer_id?: string;
    subscription_id?: string;
    status?: string;
    custom_data?: { member_id?: string };
    items?: Array<{ price?: { id: string } }>;
  };
}

function getPaddleApiBase(): string {
  return process.env.PADDLE_ENVIRONMENT === "sandbox"
    ? "https://sandbox-api.paddle.com"
    : "https://api.paddle.com";
}

function getPriceId(plan: "plus" | "pro"): string {
  return plan === "plus"
    ? getEnvOrThrow("PADDLE_PRICE_PLUS")
    : getEnvOrThrow("PADDLE_PRICE_PRO");
}

/**
 * Create a Paddle checkout session (Checkout Overlay URL).
 */
export async function createCheckout(
  params: PaddleCheckoutParams,
): Promise<PaddleCheckoutResult> {
  const apiKey = getEnvOrThrow("PADDLE_API_KEY");
  const priceId = getPriceId(params.plan);

  const res = await fetch(`${getPaddleApiBase()}/transactions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      items: [{ price_id: priceId, quantity: 1 }],
      customer_email: params.email,
      custom_data: { member_id: params.memberId },
      checkout: {
        url: params.successUrl,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Paddle API ${res.status}: ${body}`);
  }

  const json = (await res.json()) as {
    data: { id: string; checkout: { url: string } };
  };

  return {
    transactionId: json.data.id,
    checkoutUrl: json.data.checkout.url,
  };
}

const PADDLE_WEBHOOK_TOLERANCE_SEC = 300; // 5 minutes

/**
 * Verify Paddle webhook signature (paddle-signature header).
 * Paddle uses ts=timestamp;h1=hmac_sha256 format.
 * Rejects signatures whose timestamp is outside ±PADDLE_WEBHOOK_TOLERANCE_SEC.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  nowEpochSec?: number,
): boolean {
  const secret = getEnvOrThrow("PADDLE_WEBHOOK_SECRET");

  const parts: Record<string, string> = {};
  for (const pair of signature.split(";")) {
    const [k, v] = pair.split("=");
    if (k && v) parts[k] = v;
  }

  const ts = parts.ts;
  const h1 = parts.h1;
  if (!ts || !h1) return false;

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;

  const now = nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - tsNum) > PADDLE_WEBHOOK_TOLERANCE_SEC) return false;

  const payload = `${ts}:${rawBody}`;
  const expected = createHmac("sha256", secret).update(payload).digest("hex");

  try {
    return timingSafeEqual(Buffer.from(h1), Buffer.from(expected));
  } catch {
    return false;
  }
}

/**
 * Parse Paddle webhook event type and extract member context.
 */
export function parseWebhookEvent(body: PaddleWebhookPayload): {
  eventType: PaddleWebhookEventType;
  memberId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  priceId: string | null;
  status: string | null;
} {
  return {
    eventType: body.event_type,
    memberId: body.data.custom_data?.member_id ?? null,
    customerId: body.data.customer_id ?? null,
    subscriptionId: body.data.subscription_id ?? body.data.id ?? null,
    priceId: body.data.items?.[0]?.price?.id ?? null,
    status: body.data.status ?? null,
  };
}

/**
 * Map a Paddle price ID to our internal MemberPlan.
 */
export function priceIdToPlan(priceId: string): MemberPlan | null {
  const plusPriceId = process.env.PADDLE_PRICE_PLUS;
  const proPriceId = process.env.PADDLE_PRICE_PRO;
  if (priceId === plusPriceId) return "plus";
  if (priceId === proPriceId) return "pro";
  return null;
}
