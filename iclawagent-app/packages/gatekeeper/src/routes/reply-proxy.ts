import { Hono } from "hono";
import {
  REDIS_KEYS,
  SECURITY,
  REPLY_PROXY_ALLOWED_METHODS,
  buildOrchestratorUrl,
  getEnvOrThrow,
} from "@iclawagent/shared";
import { getRedis } from "../clients/redis.js";
import { getSupabase } from "../clients/supabase.js";
import { getPlatformBotToken } from "../services/telegram.js";

export const replyProxyRouter = new Hono();

const PLATFORM_BOT_USERNAME =
  process.env.PLATFORM_BOT_USERNAME ?? "example_shared_bot";

interface ReplyAuth {
  memberId: string;
  instanceId: string;
}

// ---------------------------------------------------------------------------
// POST /reply/:botId/:method
//
// OpenClaw Machine → (6PN) → Gatekeeper → Telegram Bot API
// Authorization: Bearer {hooks_token}
// Body: standard Telegram API payload (chat_id, text, …)
// ---------------------------------------------------------------------------

replyProxyRouter.post("/reply/:botId/:method", async (c) => {
  const { botId, method } = c.req.param();

  // 1. botId format validation
  if (!botId || botId.length > 64 || !/^[\w]+$/.test(botId)) {
    return c.json({ ok: false, error: "invalid_bot_id" }, 400);
  }

  // 2. Method whitelist
  if (!REPLY_PROXY_ALLOWED_METHODS.has(method)) {
    return c.json({ ok: false, error: "method_not_allowed" }, 403);
  }

  // 3. Body size guard (Content-Length pre-check)
  const contentLength = Number(c.req.header("content-length") ?? "0");
  if (contentLength > SECURITY.replyProxyMaxBodyBytes) {
    return c.json({ ok: false, error: "payload_too_large" }, 413);
  }

  // 4. Verify hooks_token → resolve member/instance
  const authHeader = c.req.header("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ ok: false, error: "unauthorized" }, 401);
  }
  const hooksToken = authHeader.slice(7);

  const auth = await verifyHooksToken(hooksToken);
  if (!auth) {
    return c.json({ ok: false, error: "invalid_token" }, 401);
  }

  // 4.5. Verify the bot belongs to the authenticated member
  const botAuthorized = await verifyBotOwnership(auth.memberId, botId);
  if (!botAuthorized) {
    return c.json({ ok: false, error: "bot_not_authorized" }, 403);
  }

  // 5. Resolve bot token (platform vs BYOB)
  const botToken = await resolveBotToken(botId);
  if (!botToken) {
    return c.json({ ok: false, error: "bot_token_unavailable" }, 500);
  }

  // 6. Parse and validate body
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json" }, 400);
  }

  // 7. chat_id validation: must be a finite number if present
  if (body.chat_id !== undefined) {
    const chatId = Number(body.chat_id);
    if (!Number.isFinite(chatId) || chatId === 0) {
      return c.json({ ok: false, error: "invalid_chat_id" }, 400);
    }
    // Scope check: chat_id must be positive (user/group DMs) within safe range
    if (Math.abs(chatId) > 1e15) {
      return c.json({ ok: false, error: "chat_id_out_of_range" }, 400);
    }
  }

  // 8. Forward to Telegram Bot API
  try {
    const telegramUrl = `https://api.telegram.org/bot${botToken}/${method}`;
    const res = await fetch(telegramUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const result = await res.json();
    return new Response(JSON.stringify(result), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  } catch (err) {
    console.error("[gk] Reply proxy forward error:", err);
    return c.json({ ok: false, error: "telegram_api_error" }, 502);
  }
});

// ---------------------------------------------------------------------------
// Bot token resolution: platform bot (env) vs BYOB bot (Redis → Supabase)
// ---------------------------------------------------------------------------

async function resolveBotToken(botId: string): Promise<string | null> {
  if (botId === PLATFORM_BOT_USERNAME || botId === process.env.PLATFORM_BOT_ID) {
    return getPlatformBotToken() ?? null;
  }
  return resolveByobBotToken(botId);
}

const BYOB_TTL_REFRESH_THRESHOLD_SEC = 3600;

async function resolveByobBotToken(botUsername: string): Promise<string | null> {
  const cacheKey = `${REDIS_KEYS.byobBotToken}${botUsername}`;
  const redis = getRedis();

  try {
    const cached = await redis.get<string>(cacheKey);
    if (cached) {
      // Proactive refresh: if TTL is below threshold, background-refresh
      const ttl = await redis.ttl(cacheKey);
      if (ttl >= 0 && ttl < BYOB_TTL_REFRESH_THRESHOLD_SEC) {
        refreshByobTokenFromOrchestrator(botUsername).catch((err) =>
          console.warn("[gk] BYOB token background refresh failed:", err),
        );
      }
      return cached;
    }
  } catch {
    // Redis error — fall through to Orchestrator
  }

  return refreshByobTokenFromOrchestrator(botUsername);
}

async function refreshByobTokenFromOrchestrator(
  botUsername: string,
): Promise<string | null> {
  try {
    const orchToken = getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN");
    const res = await fetch(
      buildOrchestratorUrl(`/telegram/byob-token/${encodeURIComponent(botUsername)}`),
      {
        headers: { Authorization: `Bearer ${orchToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return null;

    const body = (await res.json()) as { token?: string };
    if (!body.token) return null;

    // Re-cache with full TTL
    try {
      await getRedis().set(
        `${REDIS_KEYS.byobBotToken}${botUsername}`,
        body.token,
        { ex: SECURITY.byobTokenCacheTtlSec },
      );
    } catch {
      // Cache write failure is non-fatal
    }
    return body.token;
  } catch (err) {
    console.error("[gk] BYOB token refresh from Orchestrator failed:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// hooks_token verification (Redis cache → Supabase fallback)
// ---------------------------------------------------------------------------

async function verifyHooksToken(
  token: string,
): Promise<ReplyAuth | null> {
  const cacheKey = `${REDIS_KEYS.replyAuth}${token}`;

  try {
    const cached = await getRedis().get<ReplyAuth>(cacheKey);
    if (cached) return cached;
  } catch {
    // Redis error — fall through
  }

  try {
    const { data } = await getSupabase()
      .from("instances")
      .select("id, member_id")
      .eq("hooks_token", token)
      .in("status", ["running", "stopped", "provisioning"])
      .single();

    if (!data) return null;

    const row = data as unknown as { id: string; member_id: string };
    const auth: ReplyAuth = {
      memberId: row.member_id,
      instanceId: row.id,
    };

    getRedis()
      .set(cacheKey, auth, { ex: SECURITY.replyAuthCacheTtlSec })
      .catch(() => {});

    return auth;
  } catch (err) {
    console.error("[gk] Reply token verification error:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Bot ownership verification — ensures botId belongs to the authenticated member
// ---------------------------------------------------------------------------

const BOT_OWNER_CACHE_PREFIX = "botowner:";

async function verifyBotOwnership(
  memberId: string,
  botId: string,
): Promise<boolean> {
  const cacheKey = `${BOT_OWNER_CACHE_PREFIX}${memberId}:${botId}`;

  try {
    const cached = await getRedis().get<string>(cacheKey);
    if (cached === "1") return true;
  } catch {
    // Redis error — fall through
  }

  let owned = false;

  try {
    if (
      botId === PLATFORM_BOT_USERNAME ||
      botId === process.env.PLATFORM_BOT_ID
    ) {
      const { data } = await getSupabase()
        .from("members")
        .select("telegram_bot_type")
        .eq("id", memberId)
        .single();
      const row = data as unknown as { telegram_bot_type: string } | null;
      owned = row?.telegram_bot_type === "platform";
    } else {
      const { data } = await getSupabase()
        .from("member_telegram_bots")
        .select("id")
        .eq("member_id", memberId)
        .eq("bot_username", botId)
        .eq("status", "active")
        .single();
      owned = !!data;
    }
  } catch (err) {
    console.error("[gk] Bot ownership check error:", err);
    return false;
  }

  if (owned) {
    getRedis()
      .set(cacheKey, "1", { ex: SECURITY.replyAuthCacheTtlSec })
      .catch(() => {});
  }

  return owned;
}
