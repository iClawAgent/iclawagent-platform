import { Hono } from "hono";
import type {
  BackofficeZeaburServer,
  CreateZeaburServerRequest,
  PatchZeaburServerRequest,
  PortalPlacement,
} from "@iclawagent/shared";
import * as zeaburServersService from "../services/zeabur-servers.js";
import {
  ValidationError,
  DuplicateCodeError,
  NotFoundError,
  InvalidStatusTransitionError,
  ServerHasLiveInstancesError,
  ServerAlreadyRetiredError,
} from "../services/zeabur-servers.js";

export const zeaburServersRouter = new Hono();

// ============================================================================
// Zeabur Servers Management Routes (Internal/Orchestrator)
// ============================================================================

/**
 * GET /zeabur-servers
 * List all Zeabur servers with live load (backoffice + orchestrator internal use).
 */
zeaburServersRouter.get("/zeabur-servers", async (c) => {
  try {
    const servers = await zeaburServersService.listServersWithLoad();
    return c.json(servers);
  } catch (err) {
    console.error("[zeabur-servers] GET /zeabur-servers error:", err);
    return c.json({ error: "Failed to list servers" }, 502);
  }
});

/**
 * POST /zeabur-servers
 * Create a new Zeabur server.
 */
zeaburServersRouter.post("/zeabur-servers", async (c) => {
  try {
    const body = (await c.req.json()) as CreateZeaburServerRequest;
    const server = await zeaburServersService.createServer(body);
    // TODO(audit): emit zeabur_server.created
    console.log(`[zeabur-servers] Created server: ${server.code}`);
    return c.json(server, 201);
  } catch (err: unknown) {
    if (err instanceof DuplicateCodeError) {
      console.log("[zeabur-servers] POST /zeabur-servers duplicate code:", err.message);
      return c.json({ error: "duplicate_code" }, 409);
    }
    if (err instanceof ValidationError) {
      console.log("[zeabur-servers] POST /zeabur-servers validation error:", err.message);
      return c.json(
        { error: "validation_failed", message: err.message },
        400,
      );
    }
    console.error("[zeabur-servers] POST /zeabur-servers error:", err);
    return c.json({ error: "Failed to create server" }, 500);
  }
});

/**
 * PATCH /zeabur-servers/:id
 * Update a Zeabur server (label, cloud, regionHint, maxInstances, status, notes).
 */
zeaburServersRouter.patch("/zeabur-servers/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const body = (await c.req.json()) as PatchZeaburServerRequest;
    const server = await zeaburServersService.patchServer(id, body);
    // TODO(audit): emit zeabur_server.patched
    console.log(`[zeabur-servers] Patched server: ${id}`);
    return c.json(server);
  } catch (err: unknown) {
    if (err instanceof NotFoundError) {
      console.log("[zeabur-servers] PATCH /zeabur-servers/:id not found");
      return c.json({ error: "not_found" }, 404);
    }
    if (err instanceof ValidationError) {
      console.log(
        "[zeabur-servers] PATCH /zeabur-servers/:id validation error:",
        err.message,
      );
      return c.json(
        { error: "validation_failed", message: err.message },
        400,
      );
    }
    if (err instanceof InvalidStatusTransitionError) {
      console.log(
        "[zeabur-servers] PATCH /zeabur-servers/:id invalid transition:",
        err.message,
      );
      return c.json(
        { error: "invalid_status_transition", message: err.message },
        409,
      );
    }
    console.error("[zeabur-servers] PATCH /zeabur-servers/:id error:", err);
    return c.json({ error: "Failed to patch server" }, 500);
  }
});

/**
 * POST /zeabur-servers/:id/retire
 * Retire a Zeabur server (status -> retired). Only succeeds if no live instances.
 */
zeaburServersRouter.post("/zeabur-servers/:id/retire", async (c) => {
  try {
    const id = c.req.param("id");
    await zeaburServersService.retireServer(id);
    // TODO(audit): emit zeabur_server.retired
    console.log(`[zeabur-servers] Retired server: ${id}`);
    return c.json({ ok: true });
  } catch (err: unknown) {
    if (err instanceof NotFoundError) {
      console.log("[zeabur-servers] POST /zeabur-servers/:id/retire not found");
      return c.json({ error: "not_found" }, 404);
    }
    if (err instanceof ServerHasLiveInstancesError) {
      console.log(
        "[zeabur-servers] POST /zeabur-servers/:id/retire has live instances",
      );
      return c.json({ error: "server_has_live_instances" }, 409);
    }
    if (err instanceof ServerAlreadyRetiredError) {
      console.log("[zeabur-servers] POST /zeabur-servers/:id/retire already retired");
      return c.json({ error: "already_retired" }, 409);
    }
    console.error("[zeabur-servers] POST /zeabur-servers/:id/retire error:", err);
    return c.json({ error: "Failed to retire server" }, 500);
  }
});

/**
 * GET /zeabur-servers/portal
 * List portal-visible placements (active + draining, no internals).
 * This is internal-only but consumed by portal-api.
 */
zeaburServersRouter.get("/zeabur-servers/portal", async (c) => {
  try {
    const placements = await zeaburServersService.listPortalPlacements();
    return c.json(placements);
  } catch (err) {
    console.error("[zeabur-servers] GET /zeabur-servers/portal error:", err);
    return c.json({ error: "Failed to list placements" }, 502);
  }
});
