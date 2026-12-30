import { Hono } from "hono";
import type { PortalBackupCreateRequest } from "@iclawagent/shared";
import { PORTAL_ACTIONS, buildChange } from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { getSupabase } from "../env.js";
import { writePortalAudit } from "../services/audit-log.js";

export const backupRouter = new Hono();

async function getMemberInstance(memberId: string) {
  const instances = await orch.listInstances(memberId);
  const running = instances.find((i) => i.status === "running");
  if (!running) throw new Error("no_running_instance");
  return running;
}

async function getMemberPlan(memberId: string): Promise<string> {
  const db = getSupabase();
  const { data, error } = await db
    .from("members")
    .select("plan")
    .eq("id", memberId)
    .single();
  if (error || !data) throw new Error("member_not_found");
  return (data as { plan: string }).plan;
}

// ─── POST /backups — Create backup ───────────────────────────────────────────

backupRouter.post("/backups", async (c) => {
  const user = c.get("user");
  let body: PortalBackupCreateRequest = {};
  try {
    body = await c.req.json<PortalBackupCreateRequest>();
  } catch {
    /* optional body */
  }

  try {
    const instance = await getMemberInstance(user.id);
    const plan = await getMemberPlan(user.id);
    const result = await orch.createBackup(instance.id, user.id, plan, body.label);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.BACKUP_CREATE,
        outcome: "success",
        targetType: "backup",
        targetId: result.id,
        changedFields: ["label", "status"],
        changes: {
          label: buildChange(undefined, result.label ?? null),
          status: buildChange(undefined, result.status),
        },
      },
      c.get("requestContext"),
    );
    return c.json(result, 202);
  } catch (err) {
    const message = err instanceof Error ? err.message : "backup_failed";
    if (message.includes("no_running_instance"))
      return c.json({ error: "no_running_instance" }, 409);
    if (message.includes("quota")) return c.json({ error: message }, 403);
    console.error("[portal-api] Create backup failed:", err);
    return c.json({ error: message }, 500);
  }
});

// ─── GET /backups — List backups ─────────────────────────────────────────────

backupRouter.get("/backups", async (c) => {
  const user = c.get("user");

  try {
    const plan = await getMemberPlan(user.id);
    const instances = await orch.listInstances(user.id);
    const instance = instances.find((i) => i.status !== "destroyed");
    if (!instance)
      return c.json({ backups: [], quota: { used: 0, limit: 0 } });
    const result = await orch.listBackups(instance.id, user.id, plan);
    return c.json(result);
  } catch (err) {
    console.error("[portal-api] List backups failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── GET /backups/:id — Get single backup ────────────────────────────────────

backupRouter.get("/backups/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    const plan = await getMemberPlan(user.id);
    const instances = await orch.listInstances(user.id);
    const instance = instances.find((i) => i.status !== "destroyed");
    if (!instance) return c.json({ error: "not_found" }, 404);
    const backups = await orch.listBackups(instance.id, user.id, plan);
    const backup = backups.backups.find((b) => b.id === id);
    if (!backup) return c.json({ error: "not_found" }, 404);
    return c.json(backup);
  } catch (err) {
    console.error("[portal-api] Get backup failed:", err);
    return c.json({ error: "internal_server_error" }, 500);
  }
});

// ─── DELETE /backups/:id — Delete backup ─────────────────────────────────────

backupRouter.delete("/backups/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    const instances = await orch.listInstances(user.id);
    const instance = instances.find((i) => i.status !== "destroyed");
    if (!instance) return c.json({ error: "not_found" }, 404);
    await orch.deleteBackup(instance.id, id, user.id);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.BACKUP_DELETE,
        outcome: "success",
        targetType: "backup",
        targetId: id,
        changedFields: ["status"],
        changes: { status: buildChange(undefined, "deleting") },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "delete_failed";
    console.error("[portal-api] Delete backup failed:", err);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /backups/:id/restore — Restore from backup ─────────────────────────

backupRouter.post("/backups/:id/restore", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");

  try {
    const instance = await getMemberInstance(user.id);
    const result = await orch.restoreBackup(instance.id, id, user.id);
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.BACKUP_RESTORE,
        outcome: result.ok ? "success" : "failure",
        targetType: "backup",
        targetId: id,
        changedFields: ["restore_status"],
        changes: { restore_status: buildChange(undefined, result.ok ? "restoring" : "failed") },
      },
      c.get("requestContext"),
    );
    return c.json(result, 202);
  } catch (err) {
    const message = err instanceof Error ? err.message : "restore_failed";
    if (message.includes("no_running_instance"))
      return c.json({ error: "no_running_instance" }, 409);
    console.error("[portal-api] Restore backup failed:", err);
    return c.json({ error: message }, 500);
  }
});
