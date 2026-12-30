import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockFrom } = vi.hoisted(() => ({ mockFrom: vi.fn() }));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

const { authRouter } = await import("../routes/auth.js");
const { memberRouter } = await import("../routes/members.js");

const USER = { id: "member-1", email: "member@example.com", user_metadata: {} };

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", USER);
  c.set("requestContext", { requestId: "req-1", sessionId: null, ipAddress: null, userAgent: "vitest" });
  await next();
});
app.route("/", authRouter);
app.route("/", memberRouter);

const EXISTING_MEMBER_ROW = {
  id: "member-1",
  email: "member@example.com",
  display_name: "Existing Member",
  avatar_url: "https://example.com/a.png",
  plan: "free_trial",
  status: "active",
  telegram_user_id: null,
  telegram_bot_type: "platform",
  created_at: "2026-01-01T00:00:00Z",
};

// noop table for member_configs/quotas upserts hit by every /auth/me branch.
const NOOP_TABLE = { upsert: () => Promise.resolve({ error: null }) };

function membersTable(opts: {
  selectResult: { data: unknown; error?: unknown };
  updateResult?: { data: unknown; error?: unknown };
}) {
  return {
    select: () => ({ eq: () => ({ single: () => Promise.resolve(opts.selectResult) }) }),
    update: () => ({
      eq: () => ({ select: () => ({ single: () => Promise.resolve(opts.updateResult ?? opts.selectResult) }) }),
    }),
    upsert: () => Promise.resolve({ error: null }),
  };
}

function waitlistEntriesTable(result: { data: unknown; error?: unknown }) {
  return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve(result) }) }) };
}

describe("FR-3: /auth/me, GET /members/me, PATCH /members/me waitlist consistency", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("flag off: /auth/me returns waitlistEnabled:false, waitlistStatus:none, zero waitlist_entries reads", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "");
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") return membersTable({ selectResult: { data: EXISTING_MEMBER_ROW } });
      if (table === "member_configs" || table === "quotas") return NOOP_TABLE;
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/auth/me");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.waitlistEnabled).toBe(false);
    expect(body.waitlistStatus).toBe("none");
  });

  it("flag on: /auth/me, GET /members/me and PATCH /members/me all agree on the same waitlist status", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockFrom.mockImplementation((table: string) => {
      if (table === "members")
        return membersTable({
          selectResult: { data: EXISTING_MEMBER_ROW },
          updateResult: { data: { ...EXISTING_MEMBER_ROW, display_name: "New Name" } },
        });
      if (table === "member_configs" || table === "quotas") return NOOP_TABLE;
      if (table === "waitlist_entries") return waitlistEntriesTable({ data: { status: "pending" } });
      if (table === "portal_audit_logs") return { insert: () => Promise.resolve({ error: null }) };
      throw new Error(`unexpected table: ${table}`);
    });

    const meRes = await app.request("/auth/me");
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as Record<string, unknown>;
    expect(meBody.waitlistEnabled).toBe(true);
    expect(meBody.waitlistStatus).toBe("pending");

    const getRes = await app.request("/members/me");
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as Record<string, unknown>;
    expect(getBody.waitlistEnabled).toBe(true);
    expect(getBody.waitlistStatus).toBe("pending");
    // Also fixes the missing avatarUrl regression noted in the plan's "Current System" §4.
    expect(getBody.avatarUrl).toBe(EXISTING_MEMBER_ROW.avatar_url);

    const patchRes = await app.request("/members/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "New Name" }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as Record<string, unknown>;
    expect(patchBody.waitlistEnabled).toBe(true);
    expect(patchBody.waitlistStatus).toBe("pending");
  });

  it("E-J / D8: flag on, brand-new member (create branch) -> waitlistEnabled:true, waitlistStatus:none — never the {enabled:false} literal", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    let selectCallCount = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              single: () => {
                selectCallCount += 1;
                // First select (existing-member lookup) -> PGRST116 (no row).
                // Second select (post-create re-fetch) -> the newly created row.
                if (selectCallCount === 1) {
                  return Promise.resolve({ data: null, error: { code: "PGRST116" } });
                }
                return Promise.resolve({ data: EXISTING_MEMBER_ROW });
              },
            }),
          }),
          upsert: () => Promise.resolve({ error: null }),
        };
      }
      if (table === "member_configs" || table === "quotas") return NOOP_TABLE;
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/auth/me");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.waitlistEnabled).toBe(true);
    expect(body.waitlistStatus).toBe("none");
    // The create branch must NOT read waitlist_entries at all (status is
    // definitionally "none" — POST /waitlist is the only writer).
    expect(mockFrom).not.toHaveBeenCalledWith("waitlist_entries");
  });

  it("E-I / D23: flag on, waitlist_entries read errors -> /auth/me still 200 (fail soft, never a 500)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") return membersTable({ selectResult: { data: EXISTING_MEMBER_ROW } });
      if (table === "member_configs" || table === "quotas") return NOOP_TABLE;
      if (table === "waitlist_entries") return waitlistEntriesTable({ data: null, error: { code: "500" } });
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/auth/me");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.waitlistEnabled).toBe(true);
    expect(body.waitlistStatus).toBe("none");
  });

  it("E-I / D23: flag on, waitlist_entries read errors -> GET /members/me still 200 (fail soft)", async () => {
    vi.stubEnv("WAITLIST_ENABLED", "true");
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") return membersTable({ selectResult: { data: EXISTING_MEMBER_ROW } });
      if (table === "waitlist_entries") return waitlistEntriesTable({ data: null, error: { code: "500" } });
      throw new Error(`unexpected table: ${table}`);
    });

    const res = await app.request("/members/me");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.waitlistEnabled).toBe(true);
    expect(body.waitlistStatus).toBe("none");
  });
});
