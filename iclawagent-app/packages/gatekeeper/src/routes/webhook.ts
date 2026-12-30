import { buildOrchestratorUrl, getEnvOrThrow } from "@iclawagent/shared";
import { Hono } from "hono";
import {
  resolveRoute,
  hasActiveTelegramBinding,
} from "../services/routing.js";
import { checkAndIncrementQuota } from "../services/quota.js";
import { verifyWebhookSecret } from "../middleware/webhook-secret.js";
import { memberRateLimit } from "../middleware/rate-limit.js";
import { processDeepLink } from "../services/deep-link.js";
import { OPENCLAW_DEFAULTS } from "@iclawagent/shared";
import {
  resolveMessageBotToken,
  sendColdStartHint,
  sendTrialExpiredMessage,
  sendQuotaExhaustedMessage,
  sendBindingSuccessMessage,
  sendBindingPartialMessage,
  sendBindingExpiredMessage,
  sendBindingAlreadyBoundMessage,
  sendUnboundGuidanceMessage,
  sendInstanceUnavailableMessage,
} from "../services/telegram.js";
import { handleConnectOpenAI } from "../services/device-code-telegram.js";

export const webhookRouter = new Hono();

// ---------------------------------------------------------------------------
// Telegram update shape (only the fields we inspect)
// ---------------------------------------------------------------------------

interface TelegramUpdate {
  update_id: number;
  message?: { from?: { id: number; first_name?: string }; chat?: { id: number }; text?: string };
  callback_query?: {
    from?: { id: number; first_name?: string };
    message?: { chat?: { id: number } };
    data?: string;
  };
}

// ---------------------------------------------------------------------------
// POST /wh/:botId  —  Telegram webhook entry point
// ---------------------------------------------------------------------------

webhookRouter.post("/wh/:botId", async (c) => {
  const botId = c.req.param("botId");

  // 1. Webhook secret verification
  const secretHeader = c.req.header("x-telegram-bot-api-secret-token");
  const secretResult = await verifyWebhookSecret(botId, secretHeader);
  if (!secretResult.ok) {
    console.warn(`[gk] Invalid webhook secret for bot ${botId}`);
    return c.json({ ok: true }, 403);
  }

  // 2. Parse update
  const update = (await c.req.json()) as TelegramUpdate;
  const telegramUserId = extractUserId(update);
  if (!telegramUserId) {
    return c.json({ ok: true });
  }

  const chatId = extractChatId(update);

  // Resolve the correct bot token for system messages (BYOB vs platform)
  const msgBotToken = await resolveMessageBotToken(botId);

  // 3. Deep Link interception — must happen before route resolution
  //    because the member's telegram_user_id is not yet set.
  const deepLinkToken = extractDeepLinkToken(update);
  if (deepLinkToken) {
    try {
      const result = await processDeepLink(deepLinkToken, telegramUserId);
      console.log(
        `[gk] Deep link bound: member=${result.memberId} tg=${telegramUserId} telegramBindOk=${result.telegramBindOk}`,
      );
      if (chatId) {
        if (result.telegramBindOk) {
          void sendBindingSuccessMessage(chatId, msgBotToken);
        } else {
          void sendBindingPartialMessage(chatId, msgBotToken);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown";
      console.warn(`[gk] Deep link failed: ${msg} tg=${telegramUserId}`);
      if (chatId) {
        if (msg === "already_bound_different_account" || msg === "telegram_user_already_bound_other_member") {
          void sendBindingAlreadyBoundMessage(chatId, msgBotToken);
        } else if (msg === "db_update_failed") {
          void sendBindingExpiredMessage(chatId, msgBotToken);
        } else {
          void sendBindingExpiredMessage(chatId, msgBotToken);
        }
      }
    }
    return c.json({ ok: true });
  }

  // 4. Route resolution (Redis → Supabase fallback)
  const route = await resolveRoute(botId, telegramUserId);
  if (!route) {
    console.warn(`[gk] No route: bot=${botId} user=${telegramUserId}`);
    if (chatId) {
      const hasBinding = await hasActiveTelegramBinding(telegramUserId);
      if (hasBinding) {
        void sendInstanceUnavailableMessage(chatId, msgBotToken);
      } else {
        void sendUnboundGuidanceMessage(chatId, msgBotToken);
      }
    }
    return c.json({ ok: true });
  }

  // 5. Per-member rate limit
  if (!(await memberRateLimit(route.memberId))) {
    console.log(`[gk] Rate limited: member=${route.memberId}`);
    return c.json({ ok: true }, 429);
  }

  // 6. Atomic quota check + increment
  const quota = await checkAndIncrementQuota(route.memberId, route.plan);
  if (!quota.allowed) {
    if (chatId) {
      if (quota.trialExpired) {
        void sendTrialExpiredMessage(chatId, msgBotToken);
      } else {
        void sendQuotaExhaustedMessage(chatId, msgBotToken);
      }
    }
    return c.json({ ok: true });
  }

  // 6.5. Intercept /connect_openai — device code flow handled by Gatekeeper
  if (
    update.message?.text?.trim() === "/connect_openai" &&
    chatId
  ) {
    handleConnectOpenAI(chatId, route.memberId, msgBotToken).catch((err) =>
      console.error("[gk] connect_openai handler error:", err),
    );
    return c.json({ ok: true });
  }

  // 7. Forward to OpenClaw instance
  let targetUrl: string;
  let body: string;
  let headers: Record<string, string>;

  if (route.provider === "zeabur") {
    // TODO(Zeabur Migration): Temporary workaround for Zeabur port limitations.
    // On Zeabur, the webhook port (8080) is not exposed publicly, so we must forward
    // the payload via Orchestrator's exec API to reach the internal port.
    // Once the entire backend (Gatekeeper/Orchestrator) is migrated to Zeabur's private network,
    // Gatekeeper can reach the internal port directly, and this exec workaround should be removed.
    targetUrl = buildOrchestratorUrl(`/instances/${route.instanceId}/telegram-webhook`);
    body = JSON.stringify(update);
    headers = {
      "Content-Type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": route.openclawWebhookSecret,
      Authorization: `Bearer ${getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN")}`,
    };
  } else {
    // On Fly.io, we send to the Sidecar's /telegram-webhook (which proxies to OpenClaw's native Telegram extension).
    targetUrl = ensureTelegramWebhookUrl(route.openclawEndpoint);
    body = JSON.stringify(update);
    headers = {
      "Content-Type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": route.openclawWebhookSecret,
    };
  }

  let res = await tryForward(targetUrl, headers, body, 58_000);

  // 8. Cold start: hint → wake → retry
  // Treat 502/503 from sidecar as gateway-not-ready (same as unreachable).
  // 502 = sidecar up but OpenClaw gateway process not ready yet.
  if (!res || res.status === 502 || res.status === 503) {
    if (chatId) void sendColdStartHint(chatId, msgBotToken);
    res = await wakeAndRetry(
      targetUrl,
      headers,
      body,
      route.openclawEndpoint,
      route.publicEndpoint,
      route.provider,
    );
  }

  if (res && !res.ok) {
    console.error(`[gk] Forward error: ${res.status}`);
  } else if (!res) {
    console.error("[gk] Forward failed: unreachable after retries");
  }

  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractUserId(u: TelegramUpdate): number | undefined {
  return u.message?.from?.id ?? u.callback_query?.from?.id;
}

function extractChatId(u: TelegramUpdate): number | undefined {
  return u.message?.chat?.id ?? u.callback_query?.message?.chat?.id;
}

/**
 * If the message is `/start {payload}`, return the payload (deep link token).
 * A bare `/start` (no payload) returns undefined — treated as a normal message.
 */
function extractDeepLinkToken(u: TelegramUpdate): string | undefined {
  const text = u.message?.text;
  if (!text?.startsWith("/start ")) return undefined;
  const token = text.slice(7).trim();
  return token.length > 0 ? token : undefined;
}

async function tryForward(
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs = 10_000,
): Promise<Response | null> {
  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }
}

async function wakeAndRetry(
  targetUrl: string,
  headers: Record<string, string>,
  body: string,
  internalEndpoint: string,
  publicEndpoint?: string | null,
  provider?: string,
): Promise<Response | null> {
  // Zeabur Dedicated Server: no auto-stop, so just retry without wake
  if (provider === "zeabur") {
    const delays = [3_000, 5_000, 10_000];
    for (let i = 0; i < delays.length; i++) {
      await new Promise((r) => setTimeout(r, delays[i]));
      const res = await tryForward(targetUrl, headers, body);
      if (res) return res;
    }
    return null;
  }

  // Fly.io: try to wake machine via public URL first
  const publicUrl = derivePublicHealthUrl(internalEndpoint);
  if (publicUrl) {
    console.log(`[gk] Waking machine via ${publicUrl}`);
    try {
      await fetch(publicUrl, { signal: AbortSignal.timeout(55_000) });
    } catch {
      // Machine may still be starting
    }
  }

  const delays = [3_000, 5_000, 10_000];
  for (let i = 0; i < delays.length; i++) {
    await new Promise((r) => setTimeout(r, delays[i]));
    const res = await tryForward(targetUrl, headers, body);
    if (res) return res;
  }
  return null;
}

/**
 * Build the forward URL from the stored endpoint.
 * Fly.io: http://{machineId}.vm.{app}.internal:8080/telegram-webhook
 * Zeabur: endpoint already includes https:// scheme
 */
function ensureTelegramWebhookUrl(endpoint: string): string {
  if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) {
    return `${endpoint}/telegram-webhook`;
  }
  return `http://${endpoint}/telegram-webhook`;
}

function derivePublicHealthUrl(endpoint: string): string | null {
  const m = endpoint.match(/\.vm\.([^.]+)\.internal/);
  return m ? `https://${m[1]}.fly.dev/health` : null;
}
