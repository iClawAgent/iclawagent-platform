import { Hono } from "hono";
import type { PortalPlacement } from "@iclawagent/shared";
import * as orchestratorClient from "../services/orchestrator-client.js";

export const regionsRouter = new Hono();

/**
 * GET /portal/regions
 * List available regions for member workspace provisioning.
 * Consumes the orchestrator's /zeabur-servers/portal endpoint.
 * Returns portal-visible placements (active + draining).
 */
regionsRouter.get("/portal/regions", async (c) => {
  try {
    const placements = await orchestratorClient.listPortalPlacements();
    return c.json(placements);
  } catch (err) {
    console.error("[regions] GET /portal/regions error:", err);
    return c.json({ error: "Failed to list regions" }, 502);
  }
});
