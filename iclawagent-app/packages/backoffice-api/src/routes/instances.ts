import { Hono } from "hono";
import type {
  BackofficePairingListResponse,
  BackofficePairingRow,
  MemberRow,
  MemberTelegramBotRow,
} from "@iclawagent/shared";
import { BACKOFFICE_ACTIONS, buildChange } from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { getSupabase } from "../env.js";
import { writeBackofficeAudit } from "../services/audit-log.js";

export const instanceRouter = new Hono();
const PLATFORM_BOT_USERNAME =
  process.env.PLATFORM_BOT_USERNAME ?? "example_shared_bot";

type PairingMember = Pick<
  MemberRow,
  | "id"
  | "email"
  | "display_name"
  | "status"
  | "plan"
  | "telegram_user_id"
  | "telegram_bot_type"
>;
type PairingByobBot = Pick<MemberTelegramBotRow, "member_id" | "bot_username">;

/**
 * D-timeline (backoffice-audit-log-read handoff): admin instance actions must
 * carry target_member_id so they appear on the member's merged audit
 * timeline. Resolution is best-effort — a lookup failure degrades the audit
 * row to targetMemberId=null, never blocks the admin operation.
 */
async function resolveInstanceMemberId(instanceId: string): Promise<string | null> {
  try {
    const instance = await orch.getInstance(instanceId);
    return instance.memberId ?? null;
  } catch (err) {
    console.warn(
      `[backoffice-api] Could not resolve member for instance ${instanceId} (audit targetMemberId=null):`,
      err,
    );
    return null;
  }
}

// ─── GET /instances — List all instances ──────────────────────────────────────

instanceRouter.get("/instances", async (c) => {
  try {
    const instances = await orch.listAllInstances();
    return c.json(instances);
  } catch (err) {
    console.error("[backoffice-api] List instances failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── GET /instances/health — Aggregated health report ─────────────────────────

instanceRouter.get("/instances/health", async (c) => {
  try {
    const report = await orch.getHealthReport();
    return c.json(report);
  } catch (err) {
    console.error("[backoffice-api] Health report failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── GET /instances/pairings — Member/Telegram/Instance/Fly mapping ───────────

instanceRouter.get("/instances/pairings", async (c) => {
  try {
    const instances = await orch.listAllInstances();
    if (instances.length === 0) {
      const resp: BackofficePairingListResponse = { rows: [] };
      return c.json(resp);
    }

    const memberIds = [...new Set(instances.map((i) => i.memberId))];
    const db = getSupabase();

    const [memberResult, byobResult] = await Promise.all([
      db
        .from("members")
        .select(
          "id, email, display_name, status, plan, telegram_user_id, telegram_bot_type",
        )
        .in("id", memberIds),
      db
        .from("member_telegram_bots")
        .select("member_id, bot_username")
        .eq("status", "active")
        .in("member_id", memberIds),
    ]);

    if (memberResult.error) {
      console.error(
        "[backoffice-api] Pairings members lookup failed:",
        memberResult.error,
      );
      return c.json({ error: "internal_server_error" }, 500);
    }
    if (byobResult.error) {
      console.error(
        "[backoffice-api] Pairings BYOB lookup failed:",
        byobResult.error,
      );
      return c.json({ error: "internal_server_error" }, 500);
    }

    const members = (memberResult.data ?? []) as unknown as PairingMember[];
    const byobBots = (byobResult.data ?? []) as unknown as PairingByobBot[];
    const memberMap = new Map<string, PairingMember>();
    const byobMap = new Map<string, PairingByobBot>();

    for (const m of members) {
      memberMap.set(m.id, m);
    }
    for (const b of byobBots) {
      byobMap.set(b.member_id, b);
    }

    const rows: BackofficePairingRow[] = instances.map((inst) => {
      const member = memberMap.get(inst.memberId) ?? null;
      const byob = byobMap.get(inst.memberId) ?? null;
      const botUsername =
        member === null
          ? null
          : member.telegram_bot_type === "byob"
            ? byob?.bot_username ?? null
            : PLATFORM_BOT_USERNAME;

      return {
        instanceId: inst.id,
        instanceCode: inst.id.slice(0, 8),
        instanceStatus: inst.status,
        region: inst.region,
        provider: inst.provider,
        flyMachineId: inst.flyMachineId,
        imageVersion: inst.imageVersion,
        createdAt: inst.createdAt,
        memberId: inst.memberId,
        memberEmail: member?.email ?? null,
        memberDisplayName: member?.display_name ?? null,
        memberStatus: member?.status ?? null,
        plan: member?.plan ?? null,
        telegramUserId: member?.telegram_user_id ?? null,
        telegramBotType: member?.telegram_bot_type ?? null,
        botUsername,
        zeaburServiceId: inst.zeaburServiceId,
      };
    });

    const resp: BackofficePairingListResponse = { rows };
    return c.json(resp);
  } catch (err) {
    console.error("[backoffice-api] Pairings list failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── GET /instances/:id — Single instance detail ──────────────────────────────

instanceRouter.get("/instances/:id", async (c) => {
  const id = c.req.param("id");
  try {
    const instance = await orch.getInstance(id);
    return c.json(instance);
  } catch (err) {
    const is404 = err instanceof Error && err.message.includes("404");
    console.error("[backoffice-api] Get instance failed:", err);
    return c.json({ error: is404 ? "not_found" : "upstream_error" }, is404 ? 404 : 502);
  }
});

// ─── POST /instances/:id/stop — Force stop ────────────────────────────────────

instanceRouter.post("/instances/:id/stop", async (c) => {
  const id = c.req.param("id");
  const admin = c.get("admin");
  try {
    const targetMemberId = await resolveInstanceMemberId(id);
    await orch.stopInstance(id);
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.INSTANCE_FORCE_STOP,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        targetMemberId,
        changedFields: ["status"],
        changes: { status: buildChange(undefined, "stopped") },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    console.error("[backoffice-api] Stop instance failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── POST /instances/:id/destroy — Force destroy ─────────────────────────────

instanceRouter.post("/instances/:id/destroy", async (c) => {
  const id = c.req.param("id");
  const admin = c.get("admin");
  try {
    // Resolve BEFORE the destroy — afterwards the instance no longer exists.
    const targetMemberId = await resolveInstanceMemberId(id);
    await orch.destroyInstance(id);
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.INSTANCE_DESTROY,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        targetMemberId,
        changedFields: ["status"],
        changes: { status: buildChange(undefined, "destroyed") },
      },
      c.get("requestContext"),
    );
    return c.json({ ok: true });
  } catch (err) {
    console.error("[backoffice-api] Destroy instance failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── POST /instances/:id/upgrade — Rolling image upgrade ─────────────────────

instanceRouter.post("/instances/:id/upgrade", async (c) => {
  const id = c.req.param("id");
  const admin = c.get("admin");
  const { imageRef } = await c.req.json<{ imageRef: string }>();
  if (!imageRef) return c.json({ error: "imageRef required" }, 400);
  try {
    const targetMemberId = await resolveInstanceMemberId(id);
    const result = await orch.upgradeInstance(id, imageRef);
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.INSTANCE_UPGRADE,
        outcome: "success",
        targetType: "instance",
        targetId: id,
        targetMemberId,
        changedFields: ["image_version"],
        changes: { image_version: buildChange(undefined, imageRef) },
      },
      c.get("requestContext"),
    );
    return c.json(result);
  } catch (err) {
    console.error("[backoffice-api] Upgrade instance failed:", err);
    return c.json({ error: "upstream_error" }, 502);
  }
});

// ─── POST /instances/batch-upgrade — Batch rolling image upgrade ─────────────

instanceRouter.post("/instances/batch-upgrade", async (c) => {
  const admin = c.get("admin");
  const { instanceIds, imageRef } = await c.req.json<{
    instanceIds: string[];
    imageRef: string;
  }>();
  if (!imageRef || !instanceIds?.length)
    return c.json({ error: "imageRef and instanceIds required" }, 400);

  // D-timeline: resolve instance -> member up front (one listing call) so
  // each per-item audit row can carry targetMemberId. Best-effort only.
  const memberIdByInstance = new Map<string, string | null>();
  try {
    for (const instance of await orch.listAllInstances()) {
      memberIdByInstance.set(instance.id, instance.memberId ?? null);
    }
  } catch (err) {
    console.warn(
      "[backoffice-api] Batch upgrade: instance listing failed (audit targetMemberId=null):",
      err,
    );
  }

  const results: Array<{ instanceId: string; ok: boolean; error?: string }> =
    [];
  for (const instanceId of instanceIds) {
    try {
      await orch.upgradeInstance(instanceId, imageRef);
      results.push({ instanceId, ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : "upgrade_failed";
      console.error(
        `[backoffice-api] Batch upgrade failed for ${instanceId}:`,
        err,
      );
      results.push({ instanceId, ok: false, error: message });
    }
  }

  const actor = {
    type: "admin",
    userId: admin.id,
    supabaseUserId: null,
    email: admin.email,
    role: admin.role,
  } as const;
  const requestContext = c.get("requestContext");

  // One row per instance (member-timeline visibility, D-timeline) ...
  for (const result of results) {
    await writeBackofficeAudit(
      actor,
      {
        action: BACKOFFICE_ACTIONS.INSTANCE_BATCH_UPGRADE,
        outcome: result.ok ? "success" : "failure",
        targetType: "instance",
        targetId: result.instanceId,
        targetMemberId: memberIdByInstance.get(result.instanceId) ?? null,
        changedFields: ["image_version"],
        changes: { image_version: buildChange(undefined, imageRef) },
      },
      requestContext,
    );
  }

  // ... plus the aggregate summary row (no single member; targetMemberId omitted).
  const anyFailed = results.some((r) => !r.ok);
  await writeBackofficeAudit(
    actor,
    {
      action: BACKOFFICE_ACTIONS.INSTANCE_BATCH_UPGRADE,
      outcome: anyFailed ? "partial" : "success",
      targetType: "instance_batch",
      targetId: null,
      changedFields: ["image_version"],
      changes: { image_version: buildChange(undefined, imageRef) },
      metadata: { results },
    },
    requestContext,
  );

  return c.json({ results });
});
