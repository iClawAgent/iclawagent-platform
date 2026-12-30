import { Hono } from "hono";
import type {
  OrchestratorInstanceResponse,
  SkillInstallLogEntry,
  BirdSkillSetupRequest,
  BirdSkillSetupResponse,
} from "@iclawagent/shared";
import {
  PORTAL_ACTIONS,
  buildChange,
  buildSecretChange,
  classifySkillEnvKey,
} from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { getSupabase } from "../env.js";
import { writePortalAudit } from "../services/audit-log.js";

export const skillsRouter = new Hono();

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SLUG_MAX_LEN = 128;

async function resolveRunningInstance(
  memberId: string,
): Promise<OrchestratorInstanceResponse> {
  const instances = await orch.listInstances(memberId);
  const running = instances.find((i) => i.status === "running");
  if (!running) {
    throw new NoRunningInstanceError();
  }
  return running;
}

class NoRunningInstanceError extends Error {
  constructor() {
    super("no_running_instance");
  }
}

async function writeInstallLog(
  entry: SkillInstallLogEntry,
): Promise<void> {
  try {
    const db = getSupabase();
    await db.from("skill_install_logs").insert({
      member_id: entry.memberId,
      instance_id: entry.instanceId,
      slug: entry.slug,
      skill_key: entry.skillKey ?? null,
      action: entry.action,
      method: entry.method,
      fallback_detail: entry.fallbackDetail ?? null,
      status: entry.status,
      message: entry.message ?? null,
      error_code: entry.errorCode ?? null,
    });
  } catch (err) {
    console.error("[portal-api] Failed to write install log:", err);
  }
}

// ─── POST /skills/install — Content install from ClawHub ──────────────────────

skillsRouter.post("/skills/install", async (c) => {
  const user = c.get("user");
  const { slug } = await c.req.json<{ slug: string }>();

  if (!slug || !SLUG_RE.test(slug) || slug.length > SLUG_MAX_LEN) {
    return c.json({ error: "invalid_slug" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsInstall(instance.id, slug);
    await writeInstallLog({
      memberId: user.id,
      instanceId: instance.id,
      slug,
      action: "content_install",
      method: "cli_install",
      status: "success",
      message: result.message,
    });
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.SKILL_INSTALL,
        outcome: "success",
        targetType: "skill",
        targetId: slug,
        changedFields: ["slug", "install_status"],
        changes: {
          slug: buildChange(undefined, slug),
          install_status: buildChange(undefined, "installed"),
        },
      },
      c.get("requestContext"),
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "install_failed";
    console.error("[portal-api] Skills install failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── GET /skills/status — Query skills status via Gateway RPC ─────────────────

skillsRouter.get("/skills/status", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsStatus(instance.id);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "status_failed";
    console.error("[portal-api] Skills status failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── PATCH /skills/update — Toggle or configure a skill ───────────────────────

skillsRouter.patch("/skills/update", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    skillKey: string;
    enabled?: boolean;
    apiKey?: string;
    env?: Record<string, string>;
  }>();
  if (!body.skillKey) {
    return c.json({ error: "skillKey is required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsUpdate(instance.id, body);

    const changedFields: string[] = [];
    const changes: Record<string, ReturnType<typeof buildChange>> = {};
    if (body.enabled !== undefined) {
      changedFields.push("enabled");
      changes.enabled = buildChange(undefined, body.enabled);
    }
    if (body.apiKey !== undefined) {
      changedFields.push("skill_secret.apiKey");
      changes["skill_secret.apiKey"] = buildSecretChange("present", "rotated");
    }
    for (const key of Object.keys(body.env ?? {})) {
      const field = `skill_env.${key}`;
      changedFields.push(field);
      changes[field] =
        classifySkillEnvKey(key) === "plain"
          ? buildChange(undefined, body.env?.[key])
          : buildSecretChange("present", "rotated");
    }

    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.SKILL_UPDATE,
        outcome: "success",
        targetType: "skill",
        targetId: body.skillKey,
        changedFields,
        changes,
      },
      c.get("requestContext"),
    );

    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "update_failed";
    console.error("[portal-api] Skills update failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /skills/dep-install — Install skill dependency ──────────────────────

skillsRouter.post("/skills/dep-install", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    name: string;
    installId: string;
    timeoutMs?: number;
  }>();
  if (!body.name || !body.installId) {
    return c.json({ error: "name and installId are required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsDepInstall(instance.id, body);
    await writeInstallLog({
      memberId: user.id,
      instanceId: instance.id,
      slug: body.name,
      action: "dep_install",
      method: result.method,
      status: result.ok ? "success" : "failed",
      message: result.message,
      fallbackDetail: result.fallbackDetail,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "dep_install_failed";
    console.error("[portal-api] Skills dep-install failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── DELETE /skills/uninstall — Remove skill content ──────────────────────────

skillsRouter.delete("/skills/uninstall", async (c) => {
  const user = c.get("user");
  const { slug } = await c.req.json<{ slug: string }>();
  if (!slug || !SLUG_RE.test(slug) || slug.length > SLUG_MAX_LEN) {
    return c.json({ error: "invalid_slug" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsUninstall(instance.id, slug);
    await writeInstallLog({
      memberId: user.id,
      instanceId: instance.id,
      slug,
      action: "content_remove",
      method: "cli_install",
      status: "success",
      message: result.message,
    });
    await writePortalAudit(
      { type: "member", memberId: user.id, email: user.email },
      user.id,
      {
        action: PORTAL_ACTIONS.SKILL_UNINSTALL,
        outcome: "success",
        targetType: "skill",
        targetId: slug,
        changedFields: ["slug"],
        changes: { slug: buildChange(slug, undefined) },
      },
      c.get("requestContext"),
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "uninstall_failed";
    console.error("[portal-api] Skills uninstall failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /skills/bird/setup — Setup bird skill with credentials ───────────────

skillsRouter.post("/skills/bird/setup", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<BirdSkillSetupRequest>();

  // Validate auth mode and required credentials
  if (!body.authMode || body.authMode !== "cookies") {
    return c.json(
      { error: "Only cookies auth mode is supported" },
      400,
    );
  }
  if (!body.authToken) {
    return c.json(
      { error: "authToken is required" },
      400,
    );
  }
  if (!body.ct0) {
    return c.json(
      { error: "ct0 is required" },
      400,
    );
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.skillsBirdSetup(instance.id, body);
    await writeInstallLog({
      memberId: user.id,
      instanceId: instance.id,
      slug: "bird",
      skillKey: "bird",
      action: "setup",
      method: "bird_cookies",
      status: result.ok ? "success" : "failed",
      message: result.verification.message,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    console.error("[portal-api] Bird setup failed");
    return c.json({ error: "bird_setup_failed" }, 500);
  }
});
