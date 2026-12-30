import { describe, it, expect, beforeAll, afterAll } from "vitest";

/**
 * Integration tests for server-placement against a real Supabase test database.
 *
 * These tests require:
 * 1. A Supabase test instance with the zeabur_servers table and view created
 * 2. The migration 00009_zeabur_servers.sql applied
 * 3. Environment variables set: SUPABASE_URL, SUPABASE_ANON_KEY
 *
 * Run these tests with: pnpm vitest run packages/orchestrator/src/__tests__/server-placement.integration.test.ts
 *
 * If no test Supabase is available, set SKIP_INTEGRATION_TESTS=true to skip.
 */

// Skip integration tests by default unless environment is set up
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const SKIP_INTEGRATION_TESTS = process.env.SKIP_INTEGRATION_TESTS === "true" || !supabaseUrl || !supabaseAnonKey;

describe.skipIf(SKIP_INTEGRATION_TESTS)("server-placement integration", () => {
  let db: any;
  let testServerId: string | null = null;

  beforeAll(async () => {
    if (SKIP_INTEGRATION_TESTS) {
      console.log("[integration] Skipping server-placement integration tests (no Supabase configured)");
      return;
    }

    const { createClient } = await import("@supabase/supabase-js");
    db = createClient(supabaseUrl!, supabaseAnonKey!);

    // Clean up any existing test servers
    await db.from("zeabur_servers").delete().ilike("code", "test-%");
  });

  afterAll(async () => {
    if (SKIP_INTEGRATION_TESTS) return;
    // Clean up test data
    if (testServerId) {
      await db.from("zeabur_servers").delete().eq("id", testServerId);
    }
  });

  it("successful provision on single-slot server, then exhaustion on second attempt", async () => {
    // Seed a 1-slot server
    const { data: serverData, error: serverError } = await db
      .from("zeabur_servers")
      .insert({
        code: "test-single-slot",
        label: "Test Single Slot",
        cloud: "Test",
        project_id: "test-proj",
        environment_id: "test-env",
        max_instances: 1,
        status: "active",
      })
      .select("id")
      .single();

    expect(serverError).toBeNull();
    expect(serverData).toBeDefined();
    testServerId = serverData.id;

    // First RPC call should succeed
    const { data: choice1, error: error1 } = await db.rpc(
      "choose_zeabur_placement",
      { preferred_code: "test-single-slot" },
    );

    expect(error1).toBeNull();
    expect(choice1).toBeDefined();
    expect(choice1[0].free_slots).toBe(1);

    // Simulate instance creation (count toward capacity)
    const { error: insertError } = await db
      .from("instances")
      .insert({
        member_id: "member-1",
        provider: "zeabur",
        status: "provisioning",
        region: "test-single-slot",
        zeabur_project_id: "test-proj",
        zeabur_environment_id: "test-env",
        zeabur_service_id: "service-1",
        gateway_token: "token1",
        hooks_token: "token2",
        sidecar_admin_token: "token3",
        image_version: "test:1.0",
        internal_endpoint: "http://localhost:8080",
      });

    expect(insertError).toBeNull();

    // Second RPC call should fail (exhausted)
    const { data: choice2, error: error2 } = await db.rpc(
      "choose_zeabur_placement",
      { preferred_code: "test-single-slot" },
    );

    expect(error2).toBeDefined();
    expect(error2.code).toBe("23502"); // exhaustion error code
  });

  it("provision + destroy + re-provision reclaims the slot", async () => {
    // Seed a 1-slot server
    const { data: serverData, error: serverError } = await db
      .from("zeabur_servers")
      .insert({
        code: "test-destroy-reclaim",
        label: "Test Destroy Reclaim",
        cloud: "Test",
        project_id: "test-proj-2",
        environment_id: "test-env-2",
        max_instances: 1,
        status: "active",
      })
      .select("id")
      .single();

    expect(serverError).toBeNull();
    const serverId = serverData.id;

    // First placement succeeds
    const { data: choice1, error: error1 } = await db.rpc(
      "choose_zeabur_placement",
      { preferred_code: "test-destroy-reclaim" },
    );
    expect(error1).toBeNull();

    // Create instance
    const { data: instData, error: instError } = await db
      .from("instances")
      .insert({
        member_id: "member-2",
        provider: "zeabur",
        status: "provisioning",
        region: "test-destroy-reclaim",
        zeabur_project_id: "test-proj-2",
        zeabur_environment_id: "test-env-2",
        zeabur_service_id: "service-2",
        gateway_token: "token1",
        hooks_token: "token2",
        sidecar_admin_token: "token3",
        image_version: "test:1.0",
        internal_endpoint: "http://localhost:8080",
      })
      .select("id")
      .single();

    expect(instError).toBeNull();
    const instId = instData.id;

    // Destroy the instance (set status to destroyed)
    const { error: destroyError } = await db
      .from("instances")
      .update({ status: "destroyed" })
      .eq("id", instId);

    expect(destroyError).toBeNull();

    // Re-provision should now succeed (destroyed instance doesn't count)
    const { data: choice2, error: error2 } = await db.rpc(
      "choose_zeabur_placement",
      { preferred_code: "test-destroy-reclaim" },
    );

    expect(error2).toBeNull();
    expect(choice2[0].free_slots).toBe(1);

    // Cleanup
    await db.from("zeabur_servers").delete().eq("id", serverId);
  });

  it("concurrent provision attempts: one succeeds, one fails on last slot", async () => {
    // Seed a 1-slot server
    const { data: serverData, error: serverError } = await db
      .from("zeabur_servers")
      .insert({
        code: "test-concurrent",
        label: "Test Concurrent",
        cloud: "Test",
        project_id: "test-proj-3",
        environment_id: "test-env-3",
        max_instances: 1,
        status: "active",
      })
      .select("id")
      .single();

    expect(serverError).toBeNull();
    const serverId = serverData.id;

    // Launch two concurrent placement attempts
    const [result1, result2] = await Promise.allSettled([
      db.rpc("choose_zeabur_placement", { preferred_code: "test-concurrent" }),
      db.rpc("choose_zeabur_placement", { preferred_code: "test-concurrent" }),
    ]);

    // One should succeed, one should fail
    const successes = [result1, result2].filter(
      (r) => r.status === "fulfilled" && !r.value.error,
    );
    const failures = [result1, result2].filter(
      (r) => r.status === "fulfilled" && r.value.error,
    );

    expect(successes.length).toBe(1);
    expect(failures.length).toBe(1);
    expect(failures[0]).toMatchObject({ value: { error: expect.objectContaining({ code: "23502" }) } });

    // Cleanup
    await db.from("zeabur_servers").delete().eq("id", serverId);
  });

  it("capacity test: provisioning, running, stopped, error all count toward live_instance_count", async () => {
    // Seed a 4-slot server
    const { data: serverData, error: serverError } = await db
      .from("zeabur_servers")
      .insert({
        code: "test-capacity",
        label: "Test Capacity",
        cloud: "Test",
        project_id: "test-proj-4",
        environment_id: "test-env-4",
        max_instances: 4,
        status: "active",
      })
      .select("id")
      .single();

    expect(serverError).toBeNull();
    const serverId = serverData.id;

    // Create instances in different states
    const statuses = ["provisioning", "running", "stopped", "error"];
    for (let i = 0; i < statuses.length; i++) {
      const { error } = await db.from("instances").insert({
        member_id: `member-capacity-${i}`,
        provider: "zeabur",
        status: statuses[i],
        region: "test-capacity",
        zeabur_project_id: "test-proj-4",
        zeabur_environment_id: "test-env-4",
        zeabur_service_id: `service-capacity-${i}`,
        gateway_token: "token1",
        hooks_token: "token2",
        sidecar_admin_token: "token3",
        image_version: "test:1.0",
        internal_endpoint: "http://localhost:8080",
      });
      expect(error).toBeNull();
    }

    // Check free_slots from view (should be 0)
    const { data: loadData, error: loadError } = await db
      .from("zeabur_server_load")
      .select("free_slots, live_instance_count")
      .eq("id", serverId)
      .single();

    expect(loadError).toBeNull();
    expect(loadData.live_instance_count).toBe(4);
    expect(loadData.free_slots).toBe(0);

    // Add a destroyed instance (should NOT count)
    const { error: destroyedError } = await db.from("instances").insert({
      member_id: "member-destroyed",
      provider: "zeabur",
      status: "destroyed",
      region: "test-capacity",
      zeabur_project_id: "test-proj-4",
      zeabur_environment_id: "test-env-4",
      zeabur_service_id: "service-destroyed",
      gateway_token: "token1",
      hooks_token: "token2",
      sidecar_admin_token: "token3",
      image_version: "test:1.0",
      internal_endpoint: "http://localhost:8080",
    });

    expect(destroyedError).toBeNull();

    // Check free_slots again (should still be 0, destroyed doesn't count)
    const { data: loadData2 } = await db
      .from("zeabur_server_load")
      .select("free_slots, live_instance_count")
      .eq("id", serverId)
      .single();

    expect(loadData2.live_instance_count).toBe(4);
    expect(loadData2.free_slots).toBe(0);

    // Cleanup
    await db.from("zeabur_servers").delete().eq("id", serverId);
  });
});
