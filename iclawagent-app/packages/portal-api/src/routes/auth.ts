import { Hono } from "hono";
import type { MemberRow } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { toAuthResponse } from "../lib/member-response.js";
import { getWaitlistState, isWaitlistEnabled } from "../lib/waitlist-gate.js";

export const authRouter = new Hono();

authRouter.get("/auth/me", async (c) => {
  const user = c.get("user");
  const db = getSupabase();

  const displayName =
    user.user_metadata?.full_name ?? user.user_metadata?.name ?? null;
  const avatarUrl =
    user.user_metadata?.avatar_url ?? user.user_metadata?.picture ?? null;

  const { data, error } = await db
    .from("members")
    .select("*")
    .eq("id", user.id)
    .single();

  if (data) {
    // Backfill display_name or avatar_url if missing in DB but present in user_metadata
    const needsNameBackfill = !data.display_name && displayName;
    const needsAvatarBackfill = !data.avatar_url && avatarUrl;

    if (needsNameBackfill || needsAvatarBackfill) {
      const updates: Partial<MemberRow> = {};
      if (needsNameBackfill) updates.display_name = displayName;
      if (needsAvatarBackfill) updates.avatar_url = avatarUrl;

      const { data: updatedMember, error: updateErr } = await db
        .from("members")
        .update(updates)
        .eq("id", user.id)
        .select()
        .single();

      if (!updateErr && updatedMember) {
        Object.assign(data, updatedMember);
      }
    }

    // Ensure member_configs row exists even for pre-existing members
    // (handles cases where members was created without a matching config).
    await db.from("member_configs").upsert(
      {
        member_id: user.id,
        llm_provider: "google",
        llm_auth_mode: "platform",
        llm_model: "gemini-2.0-flash",
        google_oauth_token_enc: null,
        timezone: "Asia/Taipei",
        preferred_language: "zh-TW",
      },
      { onConflict: "member_id", ignoreDuplicates: true },
    );

    await db.from("quotas").upsert(
      {
        member_id: user.id,
        daily_limit: 8,
        daily_used: 0,
        sidecar_daily_limit: 8,
        sidecar_daily_used: 0,
        trial_expires_at: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        reset_at: new Date().toISOString(),
      },
      { onConflict: "member_id", ignoreDuplicates: true },
    );

    const waitlist = await getWaitlistState(user.id);
    return c.json(toAuthResponse(data as unknown as MemberRow, waitlist));
  }

  if (error && error.code !== "PGRST116") {
    return c.json({ error: "member_not_found" }, 404);
  }

  // Member row doesn't exist — auto-provision on first login.
  // Use upsert + ignoreDuplicates (ON CONFLICT DO NOTHING) to handle
  // concurrent first-login requests safely.
  const trialExpires = new Date();
  trialExpires.setDate(trialExpires.getDate() + 7);
  const now = new Date().toISOString();

  await db.from("members").upsert(
    {
      id: user.id,
      email: user.email,
      display_name: displayName,
      avatar_url: avatarUrl,
      plan: "free_trial" as const,
      status: "active" as const,
      paddle_customer_id: null,
      paddle_subscription_id: null,
      newebpay_merchant_order_no: null,
      telegram_user_id: null,
      telegram_bot_type: "platform" as const,
      subscription_updated_at: null,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );

  await db.from("member_configs").upsert(
    {
      member_id: user.id,
      llm_provider: "google",
      llm_auth_mode: "platform",
      llm_model: "gemini-2.0-flash",
      google_oauth_token_enc: null,
      timezone: "Asia/Taipei",
      preferred_language: "zh-TW",
    },
    { onConflict: "member_id", ignoreDuplicates: true },
  );

  await db.from("quotas").upsert(
    {
      member_id: user.id,
      daily_limit: 8,
      daily_used: 0,
      sidecar_daily_limit: 8,
      sidecar_daily_used: 0,
      trial_expires_at: trialExpires.toISOString(),
      reset_at: now,
    },
    { onConflict: "member_id", ignoreDuplicates: true },
  );

  // Re-fetch the member (may have been created by a racing request)
  const { data: member, error: fetchErr } = await db
    .from("members")
    .select("*")
    .eq("id", user.id)
    .single();

  if (fetchErr || !member) {
    return c.json({ error: "member_creation_failed" }, 500);
  }

  // D8/E-J: the member row was created microseconds ago and POST /waitlist
  // is the only writer, so status is definitionally "none" — but `enabled`
  // MUST still be computed. Never `{ enabled: false, status: "none" }`: with
  // the flag on that literal would make resolveWaitlistGate return "open"
  // and drop every brand-new signup into the onboarding wizard instead of
  // the waitlist gate.
  return c.json(
    toAuthResponse(member as unknown as MemberRow, {
      enabled: isWaitlistEnabled(),
      status: "none",
    }),
  );
});
