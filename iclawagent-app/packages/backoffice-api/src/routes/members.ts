import { Hono } from "hono";
import type {
  MemberRow,
  MemberConfigSafeView,
  QuotaRow,
  BackofficeMemberListItem,
  BackofficeMemberListResponse,
  BackofficeMemberDetailResponse,
  BackofficeMemberUpdateRequest,
  BackofficeQuotaOverrideRequest,
} from "@iclawagent/shared";
import {
  REDIS_KEYS,
  PLAN_QUOTAS,
  buildOrchestratorUrl,
  BACKOFFICE_ACTIONS,
  buildChange,
} from "@iclawagent/shared";
import { getSupabase, getRedis } from "../env.js";
import * as orch from "../services/orchestrator-client.js";
import { writeBackofficeAudit } from "../services/audit-log.js";

export const memberRouter = new Hono();

function toListItem(row: MemberRow): BackofficeMemberListItem {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    plan: row.plan,
    status: row.status,
    telegramUserId: row.telegram_user_id,
    telegramBotType: row.telegram_bot_type,
    createdAt: row.created_at,
  };
}

// ─── GET /members — Search / list with filters + pagination ───────────────────

memberRouter.get("/members", async (c) => {
  const db = getSupabase();
  const page = Math.max(1, Number(c.req.query("page") ?? "1"));
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "20")));
  const offset = (page - 1) * limit;

  const email = c.req.query("email");
  const plan = c.req.query("plan");
  const status = c.req.query("status");

  let query = db.from("members").select("*", { count: "exact" });

  if (email) {
    query = query.ilike("email", `%${email}%`);
  }
  if (plan) {
    query = query.eq("plan", plan);
  }
  if (status) {
    query = query.eq("status", status);
  }

  query = query
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  const { data, count, error } = await query;

  if (error) {
    console.error("[backoffice-api] GET /members failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const rows = (data ?? []) as unknown as MemberRow[];
  const resp: BackofficeMemberListResponse = {
    members: rows.map(toListItem),
    total: count ?? 0,
    page,
    limit,
  };

  return c.json(resp);
});

// ─── GET /members/:id — Member detail with config + quota ─────────────────────

memberRouter.get("/members/:id", async (c) => {
  const id = c.req.param("id");
  const db = getSupabase();

  const { data: memberData, error: memberErr } = await db
    .from("members")
    .select("*")
    .eq("id", id)
    .single();

  if (memberErr || !memberData) {
    return c.json({ error: "member_not_found" }, 404);
  }

  const member = memberData as unknown as MemberRow;

  const [configResult, quotaResult] = await Promise.all([
    db.from("member_configs_safe").select("*").eq("member_id", id).single(),
    db.from("quotas").select("*").eq("member_id", id).single(),
  ]);
  const config = (configResult.data as unknown as MemberConfigSafeView | null) ?? null;
  if (config) {
    const { data: credentialRows, error: credentialErr } = await db
      .from("member_llm_credentials")
      .select("provider, updated_at")
      .eq("member_id", id);
    if (credentialErr) {
      console.error("[backoffice-api] GET /members/:id credentials failed:", credentialErr);
    } else {
      config.llm_byok_providers = ((credentialRows ?? []) as Array<{ provider: string; updated_at: string }>).map((row) => ({
        provider: row.provider,
        status: "set",
        updated_at: row.updated_at,
      }));
    }
  }

  const resp: BackofficeMemberDetailResponse = {
    member: toListItem(member),
    config,
    quota: (quotaResult.data as unknown as QuotaRow) ?? null,
  };

  return c.json(resp);
});

// ─── PATCH /members/:id — Disable/enable account, plan override ───────────────

memberRouter.patch("/members/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<BackofficeMemberUpdateRequest>();
  const db = getSupabase();
  const admin = c.get("admin");
  const requestContext = c.get("requestContext");

  const update: Record<string, unknown> = {};
  if (body.status !== undefined) update.status = body.status;
  if (body.plan !== undefined) update.plan = body.plan;

  if (Object.keys(update).length === 0) {
    return c.json({ error: "no_fields_to_update" }, 400);
  }

  const { data: beforeData } = await db
    .from("members")
    .select("status, plan")
    .eq("id", id)
    .single();
  const before = beforeData as Pick<MemberRow, "status" | "plan"> | null;

  // If plan changes, also update quotas
  if (body.plan) {
    const quotas = PLAN_QUOTAS[body.plan];
    const quotaUpdate: Record<string, unknown> = {
      daily_limit: quotas.dailyLimit,
      sidecar_daily_limit: quotas.sidecarDailyLimit,
    };
    if (body.plan !== "free_trial") {
      quotaUpdate.trial_expires_at = null;
    }
    await db.from("quotas").update(quotaUpdate).eq("member_id", id);

    const redis = getRedis();
    const redisKey = `${REDIS_KEYS.quota}${id}`;
    await redis.hset(redisKey, {
      plan: body.plan,
      dailyLimit: String(quotas.dailyLimit),
      sidecarDailyLimit: String(quotas.sidecarDailyLimit),
    });
  }

  const { data, error } = await db
    .from("members")
    .update(update)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    console.error("[backoffice-api] PATCH /members/:id failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }
  if (!data) return c.json({ error: "member_not_found" }, 404);

  // D10-style separation: one audit event per changed resource, sharing
  // requestContext.requestId.
  if (body.status !== undefined) {
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.MEMBER_UPDATE_STATUS,
        outcome: "success",
        targetType: "member",
        targetId: id,
        targetMemberId: id,
        changedFields: ["status"],
        changes: { status: buildChange(before?.status ?? null, body.status) },
      },
      requestContext,
    );
  }
  if (body.plan !== undefined) {
    const quotas = PLAN_QUOTAS[body.plan];
    await writeBackofficeAudit(
      { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
      {
        action: BACKOFFICE_ACTIONS.MEMBER_OVERRIDE_PLAN,
        outcome: "success",
        targetType: "member",
        targetId: id,
        targetMemberId: id,
        changedFields: ["plan"],
        changes: { plan: buildChange(before?.plan ?? null, body.plan) },
        metadata: {
          dailyLimit: quotas.dailyLimit,
          sidecarDailyLimit: quotas.sidecarDailyLimit,
        },
      },
      requestContext,
    );
  }

  return c.json(toListItem(data as unknown as MemberRow));
});

// ─── PATCH /members/:id/quota — Manual quota override (write-through) ─────────

memberRouter.patch("/members/:id/quota", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<BackofficeQuotaOverrideRequest>();
  const db = getSupabase();
  const admin = c.get("admin");
  const requestContext = c.get("requestContext");

  const quotaUpdate: Record<string, unknown> = {};
  if (body.dailyLimit !== undefined) quotaUpdate.daily_limit = body.dailyLimit;
  if (body.sidecarDailyLimit !== undefined)
    quotaUpdate.sidecar_daily_limit = body.sidecarDailyLimit;
  if (body.trialExpiresAt !== undefined)
    quotaUpdate.trial_expires_at = body.trialExpiresAt;

  if (Object.keys(quotaUpdate).length === 0) {
    return c.json({ error: "no_fields_to_update" }, 400);
  }

  const { data: beforeQuotaData } = await db
    .from("quotas")
    .select("*")
    .eq("member_id", id)
    .single();
  const beforeQuota = beforeQuotaData as unknown as QuotaRow | null;

  // 1) Update Supabase
  const { error: dbErr } = await db
    .from("quotas")
    .update(quotaUpdate)
    .eq("member_id", id);

  if (dbErr) {
    console.error("[backoffice-api] PATCH /members/:id/quota DB failed:", dbErr);
    return c.json({ error: "internal_server_error" }, 500);
  }

  // 2) Update Redis
  // Edge Case 4: this awaited sync path is eligible for outcome=partial
  // (D11) — track success/failure explicitly instead of only warning.
  let redisSynced = true;
  try {
    const redis = getRedis();
    const redisKey = `${REDIS_KEYS.quota}${id}`;
    const redisFields: Record<string, string> = {};
    if (body.dailyLimit !== undefined)
      redisFields.dailyLimit = String(body.dailyLimit);
    if (body.sidecarDailyLimit !== undefined)
      redisFields.sidecarDailyLimit = String(body.sidecarDailyLimit);
    if (body.trialExpiresAt !== undefined)
      redisFields.trialExpiresAt = body.trialExpiresAt ?? "";
    if (Object.keys(redisFields).length > 0) {
      await redis.hset(redisKey, redisFields);
    }
  } catch (err) {
    console.warn("[members] Redis quota sync failed:", err);
    redisSynced = false;
  }

  // 3) Sync to running instance via Orchestrator
  // Same partial-eligible awaited path as Redis above (D11).
  let orchestratorSynced = true;
  try {
    const { data: quotaRow } = await db
      .from("quotas")
      .select("*")
      .eq("member_id", id)
      .single();

    if (quotaRow) {
      const q = quotaRow as unknown as QuotaRow;

      const { data: memberData } = await db
        .from("members")
        .select("plan")
        .eq("id", id)
        .single();

      const instances = await orch.listAllInstances();
      const memberInstance = instances.find((i) => i.memberId === id);

      if (memberInstance) {
        const plan = (memberData as unknown as Pick<MemberRow, "plan"> | null)?.plan ?? "free_trial";
        const orchResponse = await fetch(
          buildOrchestratorUrl(`/instances/${memberInstance.id}/quota`),
          {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${process.env.ORCHESTRATOR_INTERNAL_TOKEN}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              plan,
              dailyLimit: q.daily_limit,
              sidecarDailyLimit: q.sidecar_daily_limit,
              trialExpiresAt: q.trial_expires_at,
            }),
            signal: AbortSignal.timeout(10_000),
          },
        ).catch(() => null);
        orchestratorSynced = orchResponse !== null && orchResponse.ok;
      }
    }
  } catch (err) {
    console.warn("[members] Orchestrator quota sync failed:", err);
    orchestratorSynced = false;
  }

  // Refetch and return updated quota
  const { data: updated } = await db
    .from("quotas")
    .select("*")
    .eq("member_id", id)
    .single();

  await writeBackofficeAudit(
    { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
    {
      action: BACKOFFICE_ACTIONS.QUOTA_OVERRIDE,
      outcome: redisSynced && orchestratorSynced ? "success" : "partial",
      targetType: "quota",
      targetId: id,
      targetMemberId: id,
      changedFields: Object.keys(quotaUpdate),
      changes: {
        ...(body.dailyLimit !== undefined
          ? { daily_limit: buildChange(beforeQuota?.daily_limit ?? null, body.dailyLimit) }
          : {}),
        ...(body.sidecarDailyLimit !== undefined
          ? {
              sidecar_daily_limit: buildChange(
                beforeQuota?.sidecar_daily_limit ?? null,
                body.sidecarDailyLimit,
              ),
            }
          : {}),
        ...(body.trialExpiresAt !== undefined
          ? {
              trial_expires_at: buildChange(
                beforeQuota?.trial_expires_at ?? null,
                body.trialExpiresAt,
              ),
            }
          : {}),
      },
      metadata: { redisSync: redisSynced, instanceSync: orchestratorSynced },
    },
    requestContext,
  );

  return c.json(updated ?? { ok: true });
});
