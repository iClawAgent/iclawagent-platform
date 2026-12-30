import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockAuditInsert, mockRedisSet, mockRedisHset, mockRedisDel, mockDbFrom } = vi.hoisted(() => ({
  mockAuditInsert: vi.fn(),
  mockRedisSet: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisDel: vi.fn(),
  mockDbFrom: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "portal_audit_logs") return { insert: mockAuditInsert };
      return mockDbFrom(table);
    },
  }),
  getRedis: () => ({ set: mockRedisSet, hset: mockRedisHset, del: mockRedisDel }),
}));

vi.mock("../services/crypto.js", () => ({
  encrypt: vi.fn((value: string) => `enc(${value})`),
  decrypt: vi.fn((value: string) => value),
}));

vi.mock("../services/member-onboarding-state.js", () => ({
  getMemberOnboardingState: vi.fn().mockResolvedValue(null),
  patchMemberOnboardingState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/telegram-state.js", () => ({
  buildPortalTelegramStatusResponse: vi.fn(),
  PLATFORM_BOT_USERNAME: "example_shared_bot",
}));

const { telegramRouter } = await import("../routes/telegram.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  c.set("requestContext", {
    requestId: "req-1",
    sessionId: null,
    ipAddress: null,
    userAgent: "vitest",
  });
  await next();
});
app.route("/", telegramRouter);

const BOT_TOKEN = "123456789:AA-Example-Secret-Telegram-Bot-Token";

function mockGetMeAndSetWebhook() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: unknown) => {
    const url = String(input);
    if (url.includes("/getMe")) {
      return new Response(
        JSON.stringify({ ok: true, result: { id: 999, username: "my_custom_bot" } }),
        { status: 200 },
      );
    }
    if (url.includes("/setWebhook")) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    throw new Error(`unexpected fetch call: ${url}`);
  });
}

describe("Telegram routes — audit coverage (portal.telegram.*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditInsert.mockResolvedValue({ error: null });
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { telegram_bot_type: "platform" }, error: null }),
              // assertMemberActive (member-gate.ts) — unconditional status read.
              maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === "telegram_link_tokens") {
        return { insert: () => Promise.resolve({ error: null }) };
      }
      if (table === "member_telegram_bots") {
        return { upsert: () => Promise.resolve({ error: null }) };
      }
      throw new Error(`unexpected table: ${table}`);
    });
  });

  it("portal.telegram.create_link_token never emits the deep link URL or token in the audit payload", async () => {
    const res = await app.request("/telegram/link", { method: "POST" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.telegram.create_link_token");

    const body = (await res.clone().json()) as { token: string; deepLinkUrl: string };
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(body.token);
    expect(serialized).not.toContain(body.deepLinkUrl);
  });

  it("portal.telegram.byob_setup contains no substring of GATEKEEPER_WEBHOOK_BASE, /wh/, webhook_secret, or the bot token", async () => {
    const fetchSpy = mockGetMeAndSetWebhook();
    mockRedisSet.mockResolvedValue("OK");
    mockRedisHset.mockResolvedValue(1);

    const res = await app.request("/telegram/byob", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: BOT_TOKEN }),
    });

    expect(res.status).toBe(201);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.telegram.byob_setup");
    expect(row.outcome).toBe("success");
    expect(row.changes.bot_token).toEqual({ before: "absent", after: "present", redacted: true });

    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("GATEKEEPER_WEBHOOK_BASE");
    expect(serialized).not.toContain("/wh/");
    expect(serialized).not.toContain("webhook_secret");
    expect(serialized).not.toContain(BOT_TOKEN);

    fetchSpy.mockRestore();
  });

  it("portal.telegram.byob_setup records outcome=partial when the Redis reply-proxy cache write fails (Edge Case 8)", async () => {
    const fetchSpy = mockGetMeAndSetWebhook();
    mockRedisSet.mockRejectedValue(new Error("redis down"));

    const res = await app.request("/telegram/byob", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: BOT_TOKEN }),
    });

    expect(res.status).toBe(201);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.outcome).toBe("partial");
    expect(row.metadata).toEqual({ redis_cache: "failed" });

    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(BOT_TOKEN);

    fetchSpy.mockRestore();
  });

  it("portal.telegram.byob_remove logs a status transition only, no token/secret leakage", async () => {
    mockDbFrom.mockImplementation((table: string) => {
      if (table === "member_telegram_bots") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: () =>
                  Promise.resolve({
                    data: { bot_username: "my_custom_bot", status: "active" },
                    error: null,
                  }),
              }),
            }),
          }),
          update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
        };
      }
      if (table === "members") {
        return {
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
          // assertMemberActive (member-gate.ts) — unconditional status read.
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    });
    mockRedisDel.mockResolvedValue(1);

    const res = await app.request("/telegram/byob", { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(mockAuditInsert).toHaveBeenCalledTimes(1);
    const row = mockAuditInsert.mock.calls[0][0];
    expect(row.action).toBe("portal.telegram.byob_remove");
    expect(row.changes).toEqual({ status: { before: "active", after: "disconnected" } });

    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("webhook_secret");
    expect(serialized).not.toContain("/wh/");
  });
});
