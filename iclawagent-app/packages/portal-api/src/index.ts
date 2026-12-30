import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import { serve } from "@hono/node-server";
import { SERVICE_PORTS, SECURITY } from "@iclawagent/shared";
import { getSupabase, getRedis } from "./env.js";
import { authMiddleware } from "./middleware/auth.js";
import { requestContextMiddleware } from "./middleware/request-context.js";
import { rateLimiter } from "./middleware/rate-limit.js";
import { authRouter } from "./routes/auth.js";
import { memberRouter } from "./routes/members.js";
import { instanceRouter } from "./routes/instances.js";
import { checkoutRouter } from "./routes/checkout.js";
import { webhookRouter } from "./routes/webhooks.js";
import { telegramRouter } from "./routes/telegram.js";
import { waitlistRouter } from "./routes/waitlist.js";
import { onboardingRouter } from "./routes/onboarding.js";
import { skillsRouter } from "./routes/skills.js";
import { skillsGogRouter } from "./routes/skills-gog.js";
import { workspaceRouter } from "./routes/workspace.js";
import { mobilePairingRouter } from "./routes/mobile-pairing.js";
import { backupRouter } from "./routes/backups.js";
import { regionsRouter } from "./routes/regions.js";
import { internalRouter } from "./routes/internal.js";
import { internalAuthMiddleware } from "./middleware/internal-auth.js";
import { sidecarRouter } from "./routes/sidecar.js";
import { validateEnv } from "./startup-env.js";
import {
  getWaitlistBackfillVerdict,
  logWaitlistBackfillCheck,
} from "./lib/waitlist-backfill-check.js";

// ---------------------------------------------------------------------------
// Startup validation
// ---------------------------------------------------------------------------

validateEnv();

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const app = new Hono();

app.use("*", logger());

// Security headers
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
});

// Body size limit
app.use("*", bodyLimit({ maxSize: SECURITY.maxBodyBytes }));

// Request-id / request-context — must come before route registration so
// c.var.requestContext is available to every route's audit write. Never logs
// request bodies (design line 843).
app.use("*", requestContextMiddleware);

app.use(
  "*",
  cors({
    origin: [
      "https://www.iclawagent.com",
      "https://iclawagent.com",
      ...(process.env.NODE_ENV !== "production"
        ? ["http://localhost:3000"]
        : []),
    ],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

// Health checks (unauthenticated)
app.get("/healthz", (c) => c.text("ok"));

app.get("/readyz", async (c) => {
  try {
    const db = getSupabase();
    const { error } = await db.from("members").select("id").limit(1);
    if (error) throw new Error("supabase_unavailable");

    const redis = getRedis();
    await redis.ping();
  } catch {
    return c.json({ status: "not_ready" }, 503);
  }

  // Config warning, NOT a readiness failure. A missing waitlist backfill must
  // stay visible, but must never take the service out of rotation — that would
  // escalate a member-facing gate misconfiguration into a full outage.
  const backfill = await getWaitlistBackfillVerdict();
  if (backfill === "missing_backfill") {
    return c.json({ status: "ready", warnings: ["waitlist_backfill_missing"] });
  }
  return c.json({ status: "ready" });
});

// Webhook routes — unauthenticated (protected by Paddle HMAC signature + Redis idempotency)
app.route("/", webhookRouter);

// Sidecar callback routes — no member JWT, no INTERNAL_SERVICE_TOKEN.
// Auth is via Redis-bound X-Sidecar-Admin-Token per token.
app.route("/", sidecarRouter);

// Authenticated routes.
//
// A trailing "/*" mount ALSO matches its own bare path in Hono — "/instances/*"
// covers "/instances". Never pair a "/x/*" mount with a second bare "/x" mount:
// both would match, and every request to the bare path would run the whole
// chain twice (two authMiddleware passes = two Supabase auth.getUser round
// trips, and two rateLimiter passes = two redis.incr calls, halving the
// member's effective 60/min budget). Enforced by mount-shape.test.ts.
//
// Bare mounts with no "/*" sibling — "/checkout" — are correct and stay.
app.use("/auth/*", authMiddleware);
app.use("/members/*", authMiddleware, rateLimiter);
app.use("/instances/*", authMiddleware, rateLimiter);
app.use("/checkout", authMiddleware, rateLimiter);
app.use("/subscription/*", authMiddleware, rateLimiter);
app.use("/telegram/*", authMiddleware, rateLimiter);
app.use("/onboarding/*", authMiddleware, rateLimiter);
app.use("/skills/*", authMiddleware, rateLimiter);
app.use("/workspace/*", authMiddleware, rateLimiter);
app.use("/backups/*", authMiddleware, rateLimiter);
app.use("/portal/*", authMiddleware, rateLimiter);
app.use("/waitlist/*", authMiddleware, rateLimiter);

app.route("/", authRouter);
app.route("/", memberRouter);
app.route("/", instanceRouter);
app.route("/", checkoutRouter);
app.route("/", telegramRouter);
app.route("/", waitlistRouter);
app.route("/", onboardingRouter);
app.route("/", skillsRouter);
app.route("/", skillsGogRouter);
app.route("/", workspaceRouter);
app.route("/", mobilePairingRouter);
app.route("/", backupRouter);
app.route("/", regionsRouter);

// Internal service-to-service routes (Gatekeeper, etc.)
app.use("/internal/*", internalAuthMiddleware);
app.route("/", internalRouter);

// Global error handler — never leak internal details to clients
app.onError((err, c) => {
  console.error("[portal-api] Unhandled error:", err);
  return c.json({ error: "internal_server_error" }, 500);
});

app.notFound((c) => c.json({ error: "not_found" }, 404));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT ?? SERVICE_PORTS.portalApi);

serve({ fetch: app.fetch, port }, () => {
  console.log(`[portal-api] Listening on port ${port}`);
  // Fire-and-forget: surfaces a wrong-order cutover in the boot logs without
  // delaying or failing startup.
  void logWaitlistBackfillCheck();
});
