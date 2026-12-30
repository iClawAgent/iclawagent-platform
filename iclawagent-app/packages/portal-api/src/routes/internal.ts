import { Hono } from "hono";
import { startDeviceCode, pollDeviceCode } from "../services/device-code.js";

export const internalRouter = new Hono();

/**
 * Internal endpoints for service-to-service calls (e.g. Gatekeeper → Portal API).
 * Authenticated via INTERNAL_SERVICE_TOKEN in the Authorization header.
 */

// ─── POST /internal/codex-oauth/device-start ────────────────────────────────

internalRouter.post("/internal/codex-oauth/device-start", async (c) => {
  const body = await c.req.json<{ memberId: string }>();
  if (!body.memberId) {
    return c.json({ error: "memberId is required" }, 400);
  }

  try {
    const result = await startDeviceCode(body.memberId);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "device_code_start_failed";
    console.error("[portal-api/internal] Device code start failed:", message);
    return c.json({ error: message }, 502);
  }
});

// ─── GET /internal/codex-oauth/device-poll ──────────────────────────────────

internalRouter.get("/internal/codex-oauth/device-poll", async (c) => {
  const memberId = c.req.query("memberId");
  if (!memberId) {
    return c.json({ error: "memberId query param is required" }, 400);
  }

  try {
    const result = await pollDeviceCode(memberId);
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "device_code_poll_failed";
    console.error("[portal-api/internal] Device code poll failed:", message);
    return c.json({ status: "error", error: message }, 500);
  }
});
