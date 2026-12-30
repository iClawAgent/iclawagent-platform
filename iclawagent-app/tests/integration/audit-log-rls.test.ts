/**
 * Integration test: portal_audit_logs RLS boundary (D15 — resolves handoff Q10).
 *
 * Requires a real Supabase instance (staging) with migration
 * 00015_audit_logs.sql applied. Set env vars:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
 *
 * Run: pnpm test:integration
 *
 * Asserts:
 *   (a) an anon-key (browser-role) INSERT into portal_audit_logs is denied
 *       (no INSERT policy — service-role only).
 *   (b) an authenticated member can SELECT only their own rows, scoped by
 *       member_id_snapshot = auth.uid().
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SKIP = !SUPABASE_URL || !SERVICE_ROLE_KEY || !ANON_KEY;

let serviceClient: SupabaseClient;
let anonClient: SupabaseClient;
let memberClient: SupabaseClient;

const testPassword = `Test-${crypto.randomUUID()}-!`;
let ownMemberId = "";
let otherMemberId = "";
let ownAuditRowId = "";
let otherAuditRowId = "";

beforeAll(async () => {
  if (SKIP) {
    console.warn("Skipping audit-log RLS integration tests — env vars not set");
    return;
  }

  serviceClient = createClient(SUPABASE_URL!, SERVICE_ROLE_KEY!);
  anonClient = createClient(SUPABASE_URL!, ANON_KEY!);

  const email = `audit-rls-${crypto.randomUUID()}@example.com`;
  const { data: created, error: createErr } = await serviceClient.auth.admin.createUser({
    email,
    password: testPassword,
    email_confirm: true,
  });
  if (createErr || !created.user) {
    throw new Error(`Failed to create test auth user: ${createErr?.message}`);
  }
  ownMemberId = created.user.id;
  otherMemberId = crypto.randomUUID();

  await serviceClient.from("members").insert({
    id: ownMemberId,
    email,
    plan: "free_trial",
    status: "active",
    telegram_bot_type: "platform",
  });

  const { data: ownRow } = await serviceClient
    .from("portal_audit_logs")
    .insert({
      actor_type: "member",
      actor_member_id: ownMemberId,
      member_id: ownMemberId,
      member_id_snapshot: ownMemberId,
      action: "portal.member.update_profile",
      category: "member",
      outcome: "success",
      target_type: "member",
      target_id: ownMemberId,
    })
    .select("id")
    .single();
  ownAuditRowId = (ownRow as { id: string } | null)?.id ?? "";

  const { data: otherRow } = await serviceClient
    .from("portal_audit_logs")
    .insert({
      actor_type: "member",
      member_id_snapshot: otherMemberId,
      action: "portal.member.update_profile",
      category: "member",
      outcome: "success",
      target_type: "member",
      target_id: otherMemberId,
    })
    .select("id")
    .single();
  otherAuditRowId = (otherRow as { id: string } | null)?.id ?? "";

  const signInClient = createClient(SUPABASE_URL!, ANON_KEY!);
  const { data: signIn, error: signInErr } = await signInClient.auth.signInWithPassword({
    email,
    password: testPassword,
  });
  if (signInErr || !signIn.session) {
    throw new Error(`Failed to sign in test member: ${signInErr?.message}`);
  }

  memberClient = createClient(SUPABASE_URL!, ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${signIn.session.access_token}` } },
  });
});

afterAll(async () => {
  if (SKIP) return;
  if (ownAuditRowId) await serviceClient.from("portal_audit_logs").delete().eq("id", ownAuditRowId);
  if (otherAuditRowId) await serviceClient.from("portal_audit_logs").delete().eq("id", otherAuditRowId);
  if (ownMemberId) {
    await serviceClient.from("members").delete().eq("id", ownMemberId);
    await serviceClient.auth.admin.deleteUser(ownMemberId);
  }
});

describe.skipIf(SKIP)("portal_audit_logs RLS boundary (real DB)", () => {
  it("denies a browser/anon-role INSERT (no INSERT policy — service-role only)", async () => {
    const { error } = await anonClient.from("portal_audit_logs").insert({
      actor_type: "member",
      member_id_snapshot: otherMemberId,
      action: "portal.member.update_profile",
      category: "member",
      outcome: "success",
      target_type: "member",
      target_id: otherMemberId,
    });

    expect(error).not.toBeNull();
  });

  it("scopes an authenticated member's SELECT to their own member_id_snapshot", async () => {
    const { data, error } = await memberClient.from("portal_audit_logs").select("id, member_id_snapshot");

    expect(error).toBeNull();
    const ids = (data ?? []).map((row: { id: string }) => row.id);
    expect(ids).toContain(ownAuditRowId);
    expect(ids).not.toContain(otherAuditRowId);
    for (const row of (data ?? []) as Array<{ member_id_snapshot: string }>) {
      expect(row.member_id_snapshot).toBe(ownMemberId);
    }
  });
});
