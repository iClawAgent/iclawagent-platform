import { Hono } from "hono";
import type { OrchestratorInstanceResponse } from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import {
  OpenclawConfigRedactionError,
  redactOpenclawConfigContent,
  restoreOpenclawConfigForSave,
} from "../services/openclaw-config-redaction.js";

export const workspaceRouter = new Hono();

class NoRunningInstanceError extends Error {
  constructor() {
    super("no_running_instance");
  }
}

class OrchestratorConfigError extends Error {
  constructor(
    public code: "instance_not_running" | "config_read_failed" | "config_write_failed",
    public status: 409 | 502,
  ) {
    super(code);
  }
}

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

const FILENAME_RE = /^[A-Za-z0-9_-]+\.md$/;
const SLUG_RE = /^[A-Za-z0-9_-]+$/;

function mapConfigReadError(err: unknown): OrchestratorConfigError {
  if (err instanceof Error && err.message.includes("instance_not_running")) {
    return new OrchestratorConfigError("instance_not_running", 409);
  }
  return new OrchestratorConfigError("config_read_failed", 502);
}

function mapConfigWriteError(err: unknown): OrchestratorConfigError {
  if (err instanceof Error && err.message.includes("instance_not_running")) {
    return new OrchestratorConfigError("instance_not_running", 409);
  }
  return new OrchestratorConfigError("config_write_failed", 502);
}

// ─── GET /workspace/files — List workspace files ─────────────────────────────

workspaceRouter.get("/workspace/files", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.workspaceFiles(instance.id);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_files_failed";
    console.error("[portal-api] Workspace files failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── GET /workspace/files/:filename — Read workspace file ────────────────────

workspaceRouter.get("/workspace/files/:filename", async (c) => {
  const user = c.get("user");
  const filename = c.req.param("filename");

  if (!FILENAME_RE.test(filename)) {
    return c.json({ error: "invalid_filename" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.workspaceFileRead(instance.id, filename);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_file_read_failed";
    console.error("[portal-api] Workspace file read failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── PUT /workspace/files/:filename — Write workspace file ───────────────────

workspaceRouter.put("/workspace/files/:filename", async (c) => {
  const user = c.get("user");
  const filename = c.req.param("filename");

  if (!FILENAME_RE.test(filename)) {
    return c.json({ error: "invalid_filename" }, 400);
  }

  const { content } = await c.req.json<{ content: string }>();
  if (content === undefined || content === null) {
    return c.json({ error: "content is required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.workspaceFileWrite(instance.id, filename, content);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_file_write_failed";
    console.error("[portal-api] Workspace file write failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── GET /workspace/skills/:slug — Read skill SKILL.md ────────────────────────

workspaceRouter.get("/workspace/skills/:slug", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  if (!SLUG_RE.test(slug)) {
    return c.json({ error: "invalid_slug" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.workspaceSkillRead(instance.id, slug);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_skill_read_failed";
    console.error("[portal-api] Workspace skill read failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── PUT /workspace/skills/:slug — Write skill SKILL.md ──────────────────────

workspaceRouter.put("/workspace/skills/:slug", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  if (!SLUG_RE.test(slug)) {
    return c.json({ error: "invalid_slug" }, 400);
  }

  const { content } = await c.req.json<{ content: string }>();
  if (content === undefined || content === null) {
    return c.json({ error: "content is required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.workspaceSkillWrite(instance.id, slug, content);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_skill_write_failed";
    console.error("[portal-api] Workspace skill write failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── POST /workspace/reload — Gateway SIGUSR1 restart ────────────────────────

workspaceRouter.post("/workspace/reload", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gatewayRestart(instance.id);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "workspace_reload_failed";
    console.error("[portal-api] Workspace reload failed:", message);
    return c.json({ error: message }, 500);
  }
});

// ─── GET /workspace/config — Read openclaw.json ──────────────────────────────

workspaceRouter.get("/workspace/config", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.configRead(instance.id);
    if (result.content === null) {
      return c.json(result);
    }

    const redacted = redactOpenclawConfigContent(result.content);
    return c.json({ ...result, ...redacted });
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    if (err instanceof OpenclawConfigRedactionError) {
      return c.json({ error: err.code }, err.status);
    }
    const mapped = mapConfigReadError(err);
    console.error("[portal-api] Config read failed:", mapped.code);
    return c.json({ error: mapped.code }, mapped.status);
  }
});

// ─── PUT /workspace/config — Write openclaw.json ─────────────────────────────

workspaceRouter.put("/workspace/config", async (c) => {
  const user = c.get("user");
  const { content, baseConfigHash } = await c.req.json<{
    content: string;
    baseConfigHash?: string;
  }>();
  if (content === undefined || content === null) {
    return c.json({ error: "content is required" }, 400);
  }

  try {
    const instance = await resolveRunningInstance(user.id);
    const current = await orch.configRead(instance.id);
    if (current.content === null) {
      return c.json({ error: "config_too_large" }, 400);
    }

    const restored = restoreOpenclawConfigForSave({
      submittedContent: content,
      currentRawContent: current.content,
      baseConfigHash,
    });
    const result = await orch.configWrite(instance.id, restored.content);
    return c.json({ ...result, configHash: restored.configHash });
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    if (err instanceof OpenclawConfigRedactionError) {
      return c.json({ error: err.code }, err.status);
    }
    const mapped = mapConfigWriteError(err);
    console.error("[portal-api] Config write failed:", mapped.code);
    return c.json({ error: mapped.code }, mapped.status);
  }
});

// ─── GET /workspace/gateway-status — Gateway process status ──────────────────

workspaceRouter.get("/workspace/gateway-status", async (c) => {
  const user = c.get("user");
  try {
    const instance = await resolveRunningInstance(user.id);
    const result = await orch.gatewayStatusCheck(instance.id);
    return c.json(result);
  } catch (err) {
    if (err instanceof NoRunningInstanceError) {
      return c.json(
        { error: "no_running_instance", message: "Please start your AI instance first" },
        409,
      );
    }
    const message = err instanceof Error ? err.message : "gateway_status_failed";
    console.error("[portal-api] Gateway status failed:", message);
    return c.json({ error: message }, 500);
  }
});
