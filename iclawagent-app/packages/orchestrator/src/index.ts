import { Hono } from "hono";
import { logger } from "hono/logger";
import { bearerAuth } from "hono/bearer-auth";
import { serve } from "@hono/node-server";
import { SERVICE_PORTS, getEnvOrThrow } from "@iclawagent/shared";
import { healthRouter } from "./routes/health.js";
import { instanceRouter } from "./routes/instances.js";
import { telegramRouter } from "./routes/telegram.js";
import { zeaburServersRouter } from "./routes/zeabur-servers.js";
import { startHealthMonitor } from "./services/health.js";
import { startOnboardingCleanupScheduler } from "./services/onboarding-cleanup.js";
import { bootstrapServerPool } from "./services/server-placement.js";

const app = new Hono();

app.use("*", logger());

// ─── Health endpoints (unauthenticated) ──────────────────────────────────────

app.route("/", healthRouter);

// ─── Authenticated API routes ────────────────────────────────────────────────

const internalToken = getEnvOrThrow("ORCHESTRATOR_INTERNAL_TOKEN");
// D5: fail-fast for GOG OAuth token-exchange invariant (TOKEN_CALLBACK_BASE_URL must equal
// the same public Portal API base in all three services: orchestrator, portal-api, sidecar).
getEnvOrThrow("TOKEN_CALLBACK_BASE_URL");
app.use("/instances/*", bearerAuth({ token: internalToken }));
app.use("/instances", bearerAuth({ token: internalToken }));
app.use("/telegram/*", bearerAuth({ token: internalToken }));
app.use("/zeabur-servers/*", bearerAuth({ token: internalToken }));
app.use("/zeabur-servers", bearerAuth({ token: internalToken }));

app.route("/", instanceRouter);
app.route("/", telegramRouter);
app.route("/", zeaburServersRouter);

// ─── Start server ────────────────────────────────────────────────────────────

const port = Number(process.env.PORT ?? SERVICE_PORTS.orchestrator);

// Bootstrap MUST complete before HTTP server opens
bootstrapServerPool()
  .catch((err) => {
    console.error("[orchestrator] Failed to bootstrap server pool:", err);
    // Continue startup — bootstrap failures are not fatal
  })
  .finally(() => {
    serve({ fetch: app.fetch, port }, () => {
      console.log(`[orchestrator] Listening on port ${port}`);
    });

    startHealthMonitor();
    startOnboardingCleanupScheduler();
  });
