import { Hono } from "hono";
import type {
  MemberTelegramBotRow,
  MemberRow,
  TelegramLinkTokenRow,
  BackofficeBotBindingItem,
  BackofficeDeepLinkItem,
} from "@iclawagent/shared";
import { BACKOFFICE_ACTIONS, buildChange } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { writeBackofficeAudit } from "../services/audit-log.js";

export const botBindingRouter = new Hono();

// ─── GET /bot-bindings — List all BYOB bot bindings ───────────────────────────

botBindingRouter.get("/bot-bindings", async (c) => {
  const db = getSupabase();

  const { data: bots, error } = await db
    .from("member_telegram_bots")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[backoffice-api] GET /bot-bindings failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const rows = (bots ?? []) as unknown as MemberTelegramBotRow[];
  const memberIds = [...new Set(rows.map((r) => r.member_id))];

  let memberMap = new Map<string, string>();
  if (memberIds.length > 0) {
    const { data: members } = await db
      .from("members")
      .select("id, email")
      .in("id", memberIds);

    for (const m of (members ?? []) as unknown as Pick<MemberRow, "id" | "email">[]) {
      memberMap.set(m.id, m.email);
    }
  }

  const items: BackofficeBotBindingItem[] = rows.map((r) => ({
    id: r.id,
    memberId: r.member_id,
    memberEmail: memberMap.get(r.member_id) ?? "",
    botId: r.bot_id,
    botUsername: r.bot_username,
    webhookUrl: r.webhook_url,
    status: r.status,
    createdAt: r.created_at,
  }));

  return c.json(items);
});

// ─── GET /bot-bindings/:id — Single binding detail ────────────────────────────

botBindingRouter.get("/bot-bindings/:id", async (c) => {
  const id = c.req.param("id");
  const db = getSupabase();

  const { data, error } = await db
    .from("member_telegram_bots")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return c.json({ error: "binding_not_found" }, 404);
  const row = data as unknown as MemberTelegramBotRow;

  const { data: member } = await db
    .from("members")
    .select("email")
    .eq("id", row.member_id)
    .single();

  const item: BackofficeBotBindingItem = {
    id: row.id,
    memberId: row.member_id,
    memberEmail: (member as unknown as Pick<MemberRow, "email"> | null)?.email ?? "",
    botId: row.bot_id,
    botUsername: row.bot_username,
    webhookUrl: row.webhook_url,
    status: row.status,
    createdAt: row.created_at,
  };

  return c.json(item);
});

// ─── POST /bot-bindings/:id/revoke — Revoke a BYOB binding ───────────────────

botBindingRouter.post("/bot-bindings/:id/revoke", async (c) => {
  const id = c.req.param("id");
  const db = getSupabase();
  const admin = c.get("admin");

  const { data: existing } = await db
    .from("member_telegram_bots")
    .select("member_id, status")
    .eq("id", id)
    .single();

  if (!existing) return c.json({ error: "binding_not_found" }, 404);
  const row = existing as unknown as Pick<MemberTelegramBotRow, "member_id" | "status">;

  if (row.status === "disconnected") {
    return c.json({ error: "already_revoked" }, 400);
  }

  const { error } = await db
    .from("member_telegram_bots")
    .update({ status: "disconnected" as const })
    .eq("id", id);

  if (error) {
    console.error("[backoffice-api] Revoke bot binding failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  await db
    .from("members")
    .update({ telegram_bot_type: "platform" as const })
    .eq("id", row.member_id);

  // Edge Case 9: this route does NOT clear the Redis byobBotToken/routeByob
  // cache that the portal DELETE /telegram/byob flow does — metadata must
  // not imply reply-proxy cache invalidation occurred.
  await writeBackofficeAudit(
    { type: "admin", userId: admin.id, supabaseUserId: null, email: admin.email, role: admin.role },
    {
      action: BACKOFFICE_ACTIONS.BOT_BINDING_REVOKE,
      outcome: "success",
      targetType: "bot_binding",
      targetId: id,
      targetMemberId: row.member_id,
      changedFields: ["status", "telegram_bot_type"],
      changes: {
        status: buildChange(row.status, "disconnected"),
        telegram_bot_type: buildChange("byob", "platform"),
      },
    },
    c.get("requestContext"),
  );

  return c.json({ ok: true });
});

// ─── GET /deep-links — Deep Link token overview ──────────────────────────────

botBindingRouter.get("/deep-links", async (c) => {
  const db = getSupabase();

  const { data, error } = await db
    .from("telegram_link_tokens")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    console.error("[backoffice-api] GET /deep-links failed:", error);
    return c.json({ error: "internal_server_error" }, 500);
  }

  const now = new Date();
  const items: BackofficeDeepLinkItem[] =
    ((data ?? []) as unknown as TelegramLinkTokenRow[]).map((r) => ({
      id: r.id,
      token: r.token,
      memberId: r.member_id,
      botType: r.bot_type,
      botUsername: r.bot_username,
      expiresAt: r.expires_at,
      expired: new Date(r.expires_at) < now,
      createdAt: r.created_at,
    }));

  return c.json(items);
});
