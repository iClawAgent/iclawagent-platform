/**
 * Integration test: Supabase CRUD for members/instances/quotas.
 *
 * Requires a real Supabase instance (staging). Set env vars:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Run: pnpm test:integration
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let supabase: SupabaseClient;
const testMemberId = crypto.randomUUID();

beforeAll(() => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("Skipping Supabase integration tests — env vars not set");
    return;
  }
  supabase = createClient(url, key);
});

afterAll(async () => {
  if (!supabase) return;
  await supabase.from("quotas").delete().eq("member_id", testMemberId);
  await supabase.from("instances").delete().eq("member_id", testMemberId);
  await supabase.from("member_configs").delete().eq("member_id", testMemberId);
  await supabase.from("members").delete().eq("id", testMemberId);
});

describe.skipIf(!process.env.SUPABASE_URL)("Supabase CRUD (real DB)", () => {
  it("inserts a member", async () => {
    const { data, error } = await supabase
      .from("members")
      .insert({
        id: testMemberId,
        email: `test-${testMemberId}@example.com`,
        display_name: "Test User",
        plan: "free_trial",
        status: "active",
        telegram_bot_type: "platform",
      })
      .select()
      .single();

    expect(error).toBeNull();
    expect(data?.id).toBe(testMemberId);
    expect(data?.plan).toBe("free_trial");
  });

  it("reads the member back", async () => {
    const { data, error } = await supabase
      .from("members")
      .select("*")
      .eq("id", testMemberId)
      .single();

    expect(error).toBeNull();
    expect(data?.email).toContain(testMemberId);
  });

  it("inserts quota for member", async () => {
    const { error } = await supabase.from("quotas").insert({
      member_id: testMemberId,
      daily_limit: 8,
      daily_used: 0,
      sidecar_daily_limit: 8,
      sidecar_daily_used: 0,
      trial_expires_at: null,
      reset_at: new Date(Date.now() + 86_400_000).toISOString(),
    });

    expect(error).toBeNull();
  });

  it("updates member plan", async () => {
    const { data, error } = await supabase
      .from("members")
      .update({ plan: "plus" })
      .eq("id", testMemberId)
      .select()
      .single();

    expect(error).toBeNull();
    expect(data?.plan).toBe("plus");
  });

  it("reads quota for member", async () => {
    const { data, error } = await supabase
      .from("quotas")
      .select("*")
      .eq("member_id", testMemberId)
      .single();

    expect(error).toBeNull();
    expect(data?.daily_limit).toBe(8);
  });

  it("updates quota limits", async () => {
    const { data, error } = await supabase
      .from("quotas")
      .update({ daily_limit: -1, sidecar_daily_limit: -1 })
      .eq("member_id", testMemberId)
      .select()
      .single();

    expect(error).toBeNull();
    expect(data?.daily_limit).toBe(-1);
  });
});
