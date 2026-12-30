import { Hono } from "hono";
import type {
  CreateZeaburServerRequest,
  PatchZeaburServerRequest,
} from "@iclawagent/shared";
import { BACKOFFICE_ACTIONS, buildChange } from "@iclawagent/shared";
import * as orchestratorClient from "../services/orchestrator-client.js";
import { writeBackofficeAudit } from "../services/audit-log.js";

export const zeaburServersRouter = new Hono();

/**
 * GET /zeabur-servers
 * List all Zeabur servers with live load.
 */
zeaburServersRouter.get("/zeabur-servers", async (c) => {
  try {
    const servers = await orchestratorClient.listZeaburServers();
    return c.json(servers);
  } catch (err) {
    console.error("[backoffice] GET /zeabur-servers error:", err);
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
    const server = await orchestratorClient.createZeaburServer(body);
    console.log(`[backoffice] Created server: ${server.code}`);

    const admin = c.get("admin");
    // Backoffice holds no local prior server state — post-state + metadata
    // only (design "log post-state + metadata only").
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.ZEABUR_SERVER_CREATE,
        outcome: "success",
        targetType: "zeabur_server",
        targetId: server.id,
        changedFields: ["code", "region", "capacity", "status"],
        changes: {
          code: buildChange(undefined, server.code),
          region: buildChange(undefined, server.regionHint),
          capacity: buildChange(undefined, server.maxInstances),
          status: buildChange(undefined, server.status),
        },
      },
      c.get("requestContext"),
    );

    return c.json(server, 201);
  } catch (err: unknown) {
    const errStr = err instanceof Error ? err.message : String(err);
    if (errStr.includes("409") && errStr.includes("duplicate_code")) {
      console.log("[backoffice] POST /zeabur-servers duplicate code");
      return c.json({ error: "duplicate_code" }, 409);
    }
    if (errStr.includes("400")) {
      console.log("[backoffice] POST /zeabur-servers validation error:", errStr);
      return c.json({ error: "validation_failed" }, 400);
    }
    if (errStr.includes("422")) {
      console.log("[backoffice] POST /zeabur-servers invalid project/env");
      return c.json({ error: "invalid_project_environment" }, 422);
    }
    console.error("[backoffice] POST /zeabur-servers error:", err);
    return c.json({ error: "Failed to create server" }, 500);
  }
});

/**
 * PATCH /zeabur-servers/:id
 * Update a Zeabur server.
 */
zeaburServersRouter.patch("/zeabur-servers/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const body = (await c.req.json()) as PatchZeaburServerRequest;
    const server = await orchestratorClient.patchZeaburServer(id, body);
    console.log(`[backoffice] Patched server: ${id}`);

    const admin = c.get("admin");
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.ZEABUR_SERVER_UPDATE,
        outcome: "success",
        targetType: "zeabur_server",
        targetId: id,
        changedFields: ["code", "region", "capacity", "status", "labels"],
        changes: {
          code: buildChange(undefined, server.code),
          region: buildChange(undefined, server.regionHint),
          capacity: buildChange(undefined, server.maxInstances),
          status: buildChange(undefined, server.status),
          labels: buildChange(undefined, server.notes ?? null),
        },
      },
      c.get("requestContext"),
    );

    return c.json(server);
  } catch (err: unknown) {
    const errStr = err instanceof Error ? err.message : String(err);
    if (errStr.includes("404")) {
      console.log("[backoffice] PATCH /zeabur-servers/:id not found");
      return c.json({ error: "not_found" }, 404);
    }
    if (errStr.includes("409")) {
      console.log("[backoffice] PATCH /zeabur-servers/:id conflict");
      return c.json({ error: "invalid_status_transition" }, 409);
    }
    console.error("[backoffice] PATCH /zeabur-servers/:id error:", err);
    return c.json({ error: "Failed to patch server" }, 500);
  }
});

/**
 * POST /zeabur-servers/:id/retire
 * Retire a Zeabur server.
 */
zeaburServersRouter.post("/zeabur-servers/:id/retire", async (c) => {
  try {
    const id = c.req.param("id");
    await orchestratorClient.retireZeaburServer(id);
    console.log(`[backoffice] Retired server: ${id}`);

    const admin = c.get("admin");
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.ZEABUR_SERVER_RETIRE,
        outcome: "success",
        targetType: "zeabur_server",
        targetId: id,
        changedFields: ["status", "retired_at"],
        changes: {
          status: buildChange(undefined, "retired"),
          retired_at: buildChange(undefined, new Date().toISOString()),
        },
      },
      c.get("requestContext"),
    );

    return c.json({ ok: true });
  } catch (err: unknown) {
    const errStr = err instanceof Error ? err.message : String(err);
    if (errStr.includes("404")) {
      console.log("[backoffice] POST /zeabur-servers/:id/retire not found");
      return c.json({ error: "not_found" }, 404);
    }
    if (errStr.includes("409") && errStr.includes("live_instances")) {
      console.log("[backoffice] POST /zeabur-servers/:id/retire has live instances");
      return c.json({ error: "server_has_live_instances" }, 409);
    }
    if (errStr.includes("409") && errStr.includes("already_retired")) {
      console.log("[backoffice] POST /zeabur-servers/:id/retire already retired");
      return c.json({ error: "already_retired" }, 409);
    }
    console.error("[backoffice] POST /zeabur-servers/:id/retire error:", err);
    return c.json({ error: "Failed to retire server" }, 500);
  }
});
