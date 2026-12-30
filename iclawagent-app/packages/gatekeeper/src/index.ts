import { Hono } from "hono";
import { logger } from "hono/logger";
import { bodyLimit } from "hono/body-limit";
import { serve } from "@hono/node-server";
import { SERVICE_PORTS, SECURITY } from "@iclawagent/shared";
import { isRedisReady } from "./clients/redis.js";
import { initTelegramService } from "./services/telegram.js";
import { globalRateLimit } from "./middleware/rate-limit.js";
import { internalOnly } from "./middleware/internal-only.js";
import { webhookRouter } from "./routes/webhook.js";
import { replyProxyRouter } from "./routes/reply-proxy.js";
import { startWebhookGuard } from "./services/webhook-guard.js";

// ---------------------------------------------------------------------------
// Startup validation
// ---------------------------------------------------------------------------

function validateEnv(): void {
  const required = [
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "TELEGRAM_WEBHOOK_SECRET",
    "PLATFORM_BOT_TOKEN",
  ];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(
      `[gatekeeper] FATAL: Missing env vars: ${missing.join(", ")}`,
    );
    process.exit(1);
  }
}

validateEnv();
initTelegramService();

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const app = new Hono();
app.use("*", logger());

// Security headers for all responses
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Cache-Control", "no-store");
});

// Global body size limit
app.use("*", bodyLimit({ maxSize: SECURITY.maxBodyBytes }));

// Health checks (unauthenticated)
app.get("/healthz", (c) => c.text("ok"));
app.get("/readyz", async (c) => {
  const redisOk = await isRedisReady();
  if (!redisOk) {
    return c.json({ status: "not_ready", redis: false }, 503);
  }
  return c.json({ status: "ready", redis: true });
});

// Webhook routes — global rate limit
app.use("/wh/*", globalRateLimit);
app.route("/", webhookRouter);

// Reply proxy — 6PN internal only
app.use("/reply/*", internalOnly);
app.route("/", replyProxyRouter);

// Global error handler — no internal details leaked
app.onError((err, c) => {
  console.error("[gatekeeper] Unhandled error:", err);
  return c.json({ error: "internal_server_error" }, 500);
});

app.notFound((c) => c.json({ error: "not_found" }, 404));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT ?? SERVICE_PORTS.gatekeeper);
console.log(`[gatekeeper] Phase 1 starting on port ${port}`);
serve({ fetch: app.fetch, port });

startWebhookGuard();
