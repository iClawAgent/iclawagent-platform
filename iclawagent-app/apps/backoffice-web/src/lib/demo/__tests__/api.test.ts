import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("../../supabase/client", () => ({ createClient }));

const fetchMock = vi.fn();

async function loadApi(demoMode: string) {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", demoMode);
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.com");
  vi.resetModules();
  return (await import("../../api")).api;
}

beforeEach(() => {
  fetchMock.mockReset();
  createClient.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("api with demo mode on", () => {
  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("answers every GET endpoint from fixtures", async () => {
    const api = await loadApi("1");
    const [member] = (await api.members.list()).members;
    const [instance] = await api.instances.list();
    const [binding] = await api.bots.listBindings();

    const results = await Promise.all([
      api.auth.me(),
      api.members.get(member.id),
      api.instances.get(instance.id),
      api.instances.pairings(),
      api.instances.health(),
      api.bots.getBinding(binding.id),
      api.bots.listDeepLinks(),
      api.analytics.overview(),
      api.auditLogs.backoffice(),
      api.auditLogs.portal({ memberId: member.id }),
      api.auditLogs.memberTimeline(member.id),
      api.waitlist.list(),
      api.zeaburServers.list(),
    ]);
    for (const result of results) expect(result).toBeTruthy();
  });

  it("rejects every write locally", async () => {
    const api = await loadApi("true");
    const writes = [
      api.members.update("x", { status: "disabled" }),
      api.members.updateQuota("x", { dailyLimit: 1 }),
      api.instances.stop("x"),
      api.instances.destroy("x"),
      api.instances.upgrade("x", "image"),
      api.instances.batchUpgrade(["x"], "image"),
      api.bots.revokeBinding("x"),
      api.waitlist.approve(["x"]),
      api.zeaburServers.create({
        code: "x",
        label: "x",
        cloud: "x",
        projectId: "x",
        environmentId: "x",
        maxInstances: 1,
      }),
      api.zeaburServers.patch("x", { status: "draining" }),
      api.zeaburServers.retire("x"),
    ];
    for (const write of writes) {
      await expect(write).rejects.toMatchObject({
        name: "ApiError",
        status: 403,
        code: "demo_disabled",
      });
    }
  });

  it("reports ids and paths that have no fixture", async () => {
    const api = await loadApi("1");
    await expect(api.members.get("missing")).rejects.toMatchObject({
      status: 404,
      code: "demo_no_fixture",
    });
  });

  it("pages and filters the members list", async () => {
    const api = await loadApi("1");
    const first = await api.members.list({ page: 1, limit: 20 });
    const second = await api.members.list({ page: 2, limit: 20 });
    expect(first.members).toHaveLength(20);
    expect(second.members).toHaveLength(first.total - 20);

    const amy = await api.members.list({ email: "AMY@" });
    expect(amy.members.map((m) => m.email)).toEqual(["amy@example.com"]);
    const disabled = await api.members.list({ status: "disabled" });
    expect(disabled.members.every((m) => m.status === "disabled")).toBe(true);
    expect(disabled.total).toBe(1);
  });

  it("filters audit logs and follows the cursor", async () => {
    const api = await loadApi("1");
    const denied = await api.auditLogs.backoffice({ outcome: "denied" });
    expect(denied.items.length).toBeGreaterThan(0);
    expect(denied.items.every((i) => i.outcome === "denied")).toBe(true);

    const june = await api.auditLogs.portal({
      from: "2026-06-01T00:00:00.000Z",
      to: "2026-06-30T23:59:59.000Z",
    });
    expect(june.items.length).toBeGreaterThan(0);
    expect(june.items.every((i) => i.occurredAt.startsWith("2026-06"))).toBe(true);

    const all = await api.auditLogs.backoffice();
    const first = await api.auditLogs.backoffice({ limit: 10 });
    const rest = await api.auditLogs.backoffice({
      limit: 100,
      cursor: first.pageInfo.nextCursor ?? undefined,
    });
    expect([...first.items, ...rest.items]).toEqual(all.items);
    expect(rest.pageInfo.hasMore).toBe(false);
  });

  it("keeps every link between pages resolvable", async () => {
    const api = await loadApi("1");
    const { entries } = await api.waitlist.list({ status: "all", limit: 100 });
    const instances = await api.instances.list();
    for (const { memberId } of [...entries, ...instances]) {
      expect((await api.members.get(memberId)).member.id).toBe(memberId);
    }

    const range = { from: "2026-06-01T00:00:00Z", to: "2026-08-31T00:00:00Z" };
    const portal = await api.auditLogs.portal(range);
    const backoffice = await api.auditLogs.backoffice(range);
    for (const { id } of portal.items) {
      expect((await api.auditLogs.detail("portal", id)).id).toBe(id);
    }
    for (const { id } of backoffice.items) {
      expect((await api.auditLogs.detail("backoffice", id)).id).toBe(id);
    }
  });

  it("keeps fixture counts consistent and free of billing events", async () => {
    const api = await loadApi("1");
    const overview = await api.analytics.overview();
    const members = await api.members.list({ limit: 100 });
    const instances = await api.instances.list();
    const pairings = await api.instances.pairings();
    expect(overview.totalMembers).toBe(members.total);
    expect(pairings.rows.map((r) => r.instanceId)).toEqual(instances.map((i) => i.id));
    expect(new Set(instances.map((i) => i.id)).size).toBe(instances.length);

    const portal = await api.auditLogs.portal({});
    const backoffice = await api.auditLogs.backoffice();
    for (const list of [portal.items, backoffice.items]) {
      const times = list.map((i) => i.occurredAt);
      expect(times).toEqual([...times].sort().reverse());
      expect(JSON.stringify(list)).not.toMatch(/billing|subscription|payment|plan"/);
    }
  });
});

describe("api with demo mode off", () => {
  it("calls the backend with the session token", async () => {
    createClient.mockReturnValue({
      auth: {
        getSession: async () => ({ data: { session: { access_token: "test-token" } } }),
      },
    });
    fetchMock.mockResolvedValue(Response.json({ id: "real" }));
    const api = await loadApi("");

    await expect(api.auth.me()).resolves.toEqual({ id: "real" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://api.example.com/auth/me", {
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer test-token",
      },
    });
  });
});
