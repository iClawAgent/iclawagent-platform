import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import { serve } from "@hono/node-server";
import { SERVICE_PORTS, SECURITY } from "@iclawagent/shared";
import { getSupabase, getRedis } from "./env.js";
import { adminAuthMiddleware } from "./middleware/admin-auth.js";
import { requestContextMiddleware } from "./middleware/request-context.js";
import { rateLimiter } from "./middleware/rate-limit.js";
import { authRouter } from "./routes/auth.js";
import { memberRouter } from "./routes/members.js";
import { instanceRouter } from "./routes/instances.js";
import { botBindingRouter } from "./routes/bot-bindings.js";
import { analyticsRouter } from "./routes/analytics.js";
import { zeaburServersRouter } from "./routes/zeabur-servers.js";
import { auditLogsRouter } from "./routes/audit-logs.js";
import { waitlistRouter } from "./routes/waitlist.js";

// ---------------------------------------------------------------------------
// Startup validation
// ---------------------------------------------------------------------------

function validateEnv(): void {
  const required = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "ORCHESTRATOR_INTERNAL_URL",
    "ORCHESTRATOR_INTERNAL_TOKEN",
  ];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(
      `[backoffice-api] FATAL: Missing env vars: ${missing.join(", ")}`,
    );
    process.exit(1);
  }
}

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

// Request-id / request-context — must come before route registration
// (including adminAuthMiddleware) so denied-access audit writes and route
// audit writes can both read c.var.requestContext. Never logs request bodies.
app.use("*", requestContextMiddleware);

app.use(
  "*",
  cors({
    origin: [
      "https://bo.iclawagent.com",
      ...(process.env.NODE_ENV !== "production"
        ? ["http://localhost:3000", "http://localhost:3001"]
        : []),
    ],
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

// Health checks (unauthenticated)
app.get("/healthz", (c) => c.text("ok"));

app.get("/readyz", async (c) => {
  try {
    const db = getSupabase();
    const { error } = await db.from("users").select("id").limit(1);
    if (error) throw new Error("supabase_unavailable");

    const redis = getRedis();
    await redis.ping();

    return c.json({ status: "ready" });
  } catch {
    return c.json({ status: "not_ready" }, 503);
  }
});

// All routes require admin auth + rate limiting.
//
// A trailing "/*" mount ALSO matches its own bare path in Hono — "/members/*"
// covers "/members". Never pair a "/x/*" mount with a second bare "/x" mount:
// both would match, and every request to the bare path would run the whole
// chain twice (two adminAuthMiddleware passes = two auth.getUser round trips
// plus two `users` lookups, and two rateLimiter passes = two redis.incr calls,
// halving the effective per-admin budget). Enforced by mount-shape.test.ts.
//
// A bare mount with no "/*" sibling — "/deep-links" — is correct and stays.
app.use("/auth/*", adminAuthMiddleware);
app.use("/members/*", adminAuthMiddleware, rateLimiter);
app.use("/instances/*", adminAuthMiddleware, rateLimiter);
app.use("/bot-bindings/*", adminAuthMiddleware, rateLimiter);
app.use("/deep-links", adminAuthMiddleware, rateLimiter);
app.use("/analytics/*", adminAuthMiddleware, rateLimiter);
app.use("/zeabur-servers/*", adminAuthMiddleware, rateLimiter);
app.use("/waitlist/*", adminAuthMiddleware, rateLimiter);
// Audit reads bypass RLS via the service-role client, so this mount is the
// SOLE access gate for both audit tables. All four /audit-logs endpoints have
// at least one segment after the prefix, so no bare "/audit-logs" mount is
// needed (the bare path is a harmless 404).
app.use("/audit-logs/*", adminAuthMiddleware, rateLimiter);

app.route("/", authRouter);
app.route("/", memberRouter);
app.route("/", instanceRouter);
app.route("/", botBindingRouter);
app.route("/", analyticsRouter);
app.route("/", zeaburServersRouter);
app.route("/", auditLogsRouter);
app.route("/", waitlistRouter);

// Global error handler — never leak internal details to clients
app.onError((err, c) => {
  console.error("[backoffice-api] Unhandled error:", err);
  return c.json({ error: "internal_server_error" }, 500);
});

app.notFound((c) => c.json({ error: "not_found" }, 404));

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT ?? SERVICE_PORTS.backofficeApi);

serve({ fetch: app.fetch, port }, () => {
  console.log(`[backoffice-api] Listening on port ${port}`);
});
