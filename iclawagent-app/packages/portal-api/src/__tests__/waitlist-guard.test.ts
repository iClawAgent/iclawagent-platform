import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockFrom,
  mockProvisionInstance,
  mockListPortalPlacements,
  mockGetInstance,
  mockStartInstance,
  mockRedisSet,
  mockRedisHset,
  mockRedisDel,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockProvisionInstance: vi.fn(),
  mockListPortalPlacements: vi.fn(),
  mockGetInstance: vi.fn(),
  mockStartInstance: vi.fn(),
  mockRedisSet: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisDel: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ set: mockRedisSet, hset: mockRedisHset, del: mockRedisDel }),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  provisionInstance: mockProvisionInstance,
  listPortalPlacements: mockListPortalPlacements,
  getInstance: mockGetInstance,
  stopInstance: vi.fn(),
  startInstance: mockStartInstance,
  destroyInstance: vi.fn(),
}));

const { instanceRouter } = await import("../routes/instances.js");
const { telegramRouter } = await import("../routes/telegram.js");
const { assertWaitlistApproved, getWaitlistState, isWaitlistEnabled } = await import(
  "../lib/waitlist-gate.js"
);
const { assertMemberActive, MemberGateError } = await import("../lib/member-gate.js");

// ── DB stub builder ─────────────────────────────────────────────────────────
// `mockFrom` routes per-table. `members`/`waitlist_entries` return maybeSingle
// results; anything unrecognised throws (audit writes are fail-open, so a
// thrown error there is harmless and matches instances-audit.test.ts's idiom).

function wireDb(opts: {
  memberStatus?: "active" | "disabled" | null;
  entryStatus?: "pending" | "approved" | null;
  memberError?: unknown;
  entryError?: unknown;
}) {
  mockFrom.mockImplementation((table: string) => {
    if (table === "members") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve(
                opts.memberError
                  ? { data: null, error: opts.memberError }
                  : { data: opts.memberStatus ? { status: opts.memberStatus } : null, error: null },
              ),
          }),
        }),
      };
    }
    if (table === "waitlist_entries") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve(
                opts.entryError
                  ? { data: null, error: opts.entryError }
                  : { data: opts.entryStatus ? { status: opts.entryStatus } : null, error: null },
              ),
          }),
        }),
      };
    }
    throw new Error(`unexpected table: ${table}`);
  });
}

const instanceApp = new Hono();
instanceApp.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", { requestId: "req-1", sessionId: null, ipAddress: null, userAgent: "vitest" });
  await next();
});
instanceApp.route("/", instanceRouter);

const telegramApp = new Hono();
telegramApp.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", { requestId: "req-1", sessionId: null, ipAddress: null, userAgent: "vitest" });
  await next();
});
telegramApp.route("/", telegramRouter);

describe("isWaitlistEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is false when unset", () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    expect(isWaitlistEnabled()).toBe(false);
  });

  it("is false for any non-'true' value", () => {
    vi.stubEnv("WAITLIST_ENABLED", "TRUE");
    expect(isWaitlistEnabled()).toBe(false);
  });

  it("is true only for the literal string 'true'", () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    expect(isWaitlistEnabled()).toBe(true);
  });
});

describe("assertWaitlistApproved — matrix", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("flag off + active -> resolves after checking members ONLY (never waitlist_entries)", async () => {
    // Supersedes the original "zero from() calls" expectation. The member-status
    // check is now unconditional by design, so the flag-off path costs exactly
    // one query — and must still never read waitlist_entries.
    vi.stubEnv("WAITLIST_ENABLED", "");
    wireDb({ memberStatus: "active" });
    await expect(assertWaitlistApproved("member-1")).resolves.toBeUndefined();
    expect(mockFrom).toHaveBeenCalledTimes(1);
    expect(mockFrom).toHaveBeenCalledWith("members");
  });

  it("UC1/UC4: flag OFF + disabled member -> still 403 member_disabled", async () => {
    // The whole point of the member-gate split. Retiring the waitlist must not
    // silently retire the billing control that stops a disabled member from
    // provisioning.
    vi.stubEnv("WAITLIST_ENABLED", "");
    wireDb({ memberStatus: "disabled" });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 403,
      code: "member_disabled",
    });
  });

  it("flag on, active + approved -> resolves", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "approved" });
    await expect(assertWaitlistApproved("member-1")).resolves.toBeUndefined();
  });

  it("flag on, active + pending -> WaitlistError(403, waitlist_not_approved)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 403,
      code: "waitlist_not_approved",
    });
  });

  it("flag on, active + no row -> WaitlistError(403, waitlist_not_approved)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: null });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 403,
      code: "waitlist_not_approved",
    });
  });

  it("D12: flag on, disabled member -> WaitlistError(403, member_disabled), never queries waitlist_entries", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "disabled", entryStatus: "approved" });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 403,
      code: "member_disabled",
    });
    expect(mockFrom).toHaveBeenCalledWith("members");
    expect(mockFrom).not.toHaveBeenCalledWith("waitlist_entries");
  });

  it("E-C / D3: members read errors while flag on -> WaitlistError(503, waitlist_check_unavailable)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberError: { code: "500", message: "db down" } });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 503,
      code: "waitlist_check_unavailable",
    });
  });

  it("E-C / D3: waitlist_entries read errors while flag on -> WaitlistError(503, waitlist_check_unavailable)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryError: { code: "500", message: "db down" } });
    await expect(assertWaitlistApproved("member-1")).rejects.toMatchObject({
      status: 503,
      code: "waitlist_check_unavailable",
    });
  });

  it("rejections are instances of MemberGateError", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    await expect(assertWaitlistApproved("member-1")).rejects.toBeInstanceOf(MemberGateError);
  });
});

describe("assertMemberActive — flag-independent by construction", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  // Every case runs the flag BOTH ways and asserts the same outcome. That
  // equivalence is the invariant member-gate.ts exists to hold: retiring the
  // waitlist must not change what this function does.
  for (const flag of ["", "true"]) {
    const label = flag === "true" ? "flag on" : "flag off";

    it(`${label}: active member resolves`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberStatus: "active" });
      await expect(assertMemberActive("member-1")).resolves.toBeUndefined();
    });

    it(`${label}: disabled member -> 403 member_disabled`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberStatus: "disabled" });
      await expect(assertMemberActive("member-1")).rejects.toMatchObject({
        status: 403,
        code: "member_disabled",
      });
    });

    it(`${label}: DB error -> 503, fails closed`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberError: { code: "500", message: "db down" } });
      await expect(assertMemberActive("member-1")).rejects.toMatchObject({
        status: 503,
        code: "waitlist_check_unavailable",
      });
    });

    it(`${label}: never reads waitlist_entries`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberStatus: "active", entryStatus: "approved" });
      await assertMemberActive("member-1");
      expect(mockFrom).not.toHaveBeenCalledWith("waitlist_entries");
    });
  }

  it("missing members row is treated as disabled, not as a pass", async () => {
    wireDb({ memberStatus: null });
    await expect(assertMemberActive("member-1")).rejects.toMatchObject({
      status: 403,
      code: "member_disabled",
    });
  });
});

describe("getWaitlistState — D23 fail-soft", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("flag off -> { enabled: false, status: none }, zero DB I/O", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    await expect(getWaitlistState("member-1")).resolves.toEqual({ enabled: false, status: "none" });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("flag on, row found -> reports its status", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ entryStatus: "pending" });
    await expect(getWaitlistState("member-1")).resolves.toEqual({ enabled: true, status: "pending" });
  });

  it("flag on, no row -> none", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ entryStatus: null });
    await expect(getWaitlistState("member-1")).resolves.toEqual({ enabled: true, status: "none" });
  });

  it("E-I / D23: DB error -> fails SOFT to { enabled: true, status: none }, never throws", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ entryError: { code: "500", message: "db down" } });
    await expect(getWaitlistState("member-1")).resolves.toEqual({ enabled: true, status: "none" });
  });
});

describe("POST /instances — waitlist guard integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProvisionInstance.mockResolvedValue({
      instanceId: "inst-1",
      status: "provisioning",
      internalEndpoint: "http://[fdaa::1]:3000",
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("flag off + active -> passes through, provisionInstance called", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    // wireDb is now required even on the flag-off path: the member-status check
    // is unconditional, so an unwired `members` table would 503 here.
    wireDb({ memberStatus: "active" });
    const res = await instanceApp.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(202);
    expect(mockProvisionInstance).toHaveBeenCalledTimes(1);
  });

  it("flag on, approved -> passes through, provisionInstance called", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "approved" });
    const res = await instanceApp.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(202);
    expect(mockProvisionInstance).toHaveBeenCalledTimes(1);
  });

  it("flag on, pending -> 403 waitlist_not_approved, provisionInstance NOT called", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    const res = await instanceApp.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_not_approved");
    expect(mockProvisionInstance).not.toHaveBeenCalled();
    expect(mockListPortalPlacements).not.toHaveBeenCalled();
  });

  it("D12: flag on, disabled member -> 403 member_disabled, provisionInstance NOT called", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "disabled", entryStatus: "approved" });
    const res = await instanceApp.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("member_disabled");
    expect(mockProvisionInstance).not.toHaveBeenCalled();
  });

  it("E-C: flag on, DB error -> 503 waitlist_check_unavailable, not a 500", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberError: { code: "500", message: "db down" } });
    const res = await instanceApp.request("/instances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_check_unavailable");
    expect(mockProvisionInstance).not.toHaveBeenCalled();
  });
});

describe("POST /instances/:id/start — member gate (UC3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInstance.mockResolvedValue({ id: "inst-1", memberId: "member-1", status: "stopped" });
    mockStartInstance.mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  // Starting a stopped container resumes billing, so it needs the same gate as
  // creating one. This route previously had none — not even with the flag on.
  for (const flag of ["", "true"]) {
    const label = flag === "true" ? "flag on" : "flag off";

    it(`${label}: disabled member -> 403 member_disabled, startInstance NOT called`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberStatus: "disabled" });
      const res = await instanceApp.request("/instances/inst-1/start", { method: "POST" });
      expect(res.status).toBe(403);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("member_disabled");
      expect(mockStartInstance).not.toHaveBeenCalled();
      // Denied before the orchestrator is touched at all.
      expect(mockGetInstance).not.toHaveBeenCalled();
    });

    it(`${label}: active member -> starts normally`, async () => {
      vi.stubEnv("WAITLIST_ENABLED", flag);
      wireDb({ memberStatus: "active" });
      const res = await instanceApp.request("/instances/inst-1/start", { method: "POST" });
      expect(res.status).toBe(200);
      expect(mockStartInstance).toHaveBeenCalledWith("inst-1");
    });
  }

  it("uses assertMemberActive, NOT the waitlist gate: a pending member can still restart", async () => {
    // Approval governs creating a workspace. Someone who already owns an
    // instance must not be locked out of restarting it by a waitlist rule.
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    const res = await instanceApp.request("/instances/inst-1/start", { method: "POST" });
    expect(res.status).toBe(200);
    expect(mockStartInstance).toHaveBeenCalledWith("inst-1");
    expect(mockFrom).not.toHaveBeenCalledWith("waitlist_entries");
  });

  it("DB error -> 503, not swallowed into the route's generic 500", async () => {
    wireDb({ memberError: { code: "500", message: "db down" } });
    const res = await instanceApp.request("/instances/inst-1/start", { method: "POST" });
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_check_unavailable");
    expect(mockStartInstance).not.toHaveBeenCalled();
  });
});

describe("D11: Telegram guard integration", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("flag on, pending -> 403 waitlist_not_approved on POST /telegram/link", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    const res = await telegramApp.request("/telegram/link", { method: "POST" });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_not_approved");
  });

  it("flag on, pending -> 403 waitlist_not_approved on POST /telegram/byob (before body/token validation)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "active", entryStatus: "pending" });
    const res = await telegramApp.request("/telegram/byob", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: "should-never-be-checked" }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("waitlist_not_approved");
  });

  it("D12: flag on, disabled member -> 403 member_disabled on POST /telegram/link", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    wireDb({ memberStatus: "disabled", entryStatus: "approved" });
    const res = await telegramApp.request("/telegram/link", { method: "POST" });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("member_disabled");
  });

  it("DELETE /telegram/byob is never gated — reaches normal 404 (no bot), not 403", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockFrom.mockImplementation((table: string) => {
      if (table === "member_telegram_bots") {
        return { select: () => ({ eq: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }) }) };
      }
      throw new Error(`unexpected table: ${table}`);
    });
    const res = await telegramApp.request("/telegram/byob", { method: "DELETE" });
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("no_byob_bot");
  });
});
