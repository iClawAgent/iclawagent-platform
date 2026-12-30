import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const {
  mockFrom,
  mockEncrypt,
  mockRedisDel,
  mockRedisHset,
  mockRedisSet,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockEncrypt: vi.fn((value: string) => value),
  mockRedisDel: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisSet: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({
    del: mockRedisDel,
    hset: mockRedisHset,
    set: mockRedisSet,
  }),
}));

vi.mock("../services/crypto.js", () => ({
  encrypt: mockEncrypt,
}));

const { telegramRouter } = await import("../routes/telegram.js");

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: "member-1", email: "member@example.com" });
  await next();
});
app.route("/", telegramRouter);

/**
 * `maybeSingle` serves `assertMemberActive` (member-gate.ts), which reads
 * `members.status` on every gated route regardless of WAITLIST_ENABLED.
 */
function buildMembersQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data }),
        maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
      }),
    }),
  };
}

function buildByobQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        eq: () => ({
          limit: () => ({
            single: () => Promise.resolve({ data }),
          }),
        }),
      }),
    }),
  };
}

function buildMembersTable(options: {
  selectData: unknown;
  onUpdate?: (payload: unknown) => void;
}) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: options.selectData }),
        // assertMemberActive (member-gate.ts) — unconditional status read.
        maybeSingle: () => Promise.resolve({ data: { status: "active" }, error: null }),
      }),
    }),
    update: (payload: unknown) => {
      options.onUpdate?.(payload);
      return {
        eq: () => Promise.resolve({ error: null }),
      };
    },
  };
}

function buildTelegramLinkTokensTable(options?: {
  onInsert?: (payload: unknown) => void;
}) {
  return {
    insert: (payload: unknown) => {
      options?.onInsert?.(payload);
      return Promise.resolve({ error: null });
    },
  };
}

function buildMutableByobTable(options: {
  data: unknown;
  onUpdate?: (payload: unknown) => void;
}) {
  return {
    select: () => ({
      eq: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: options.data }),
        }),
      }),
    }),
    update: (payload: unknown) => {
      options.onUpdate?.(payload);
      return {
        eq: () => ({
          eq: () => Promise.resolve({ error: null }),
        }),
      };
    },
  };
}

function buildOnboardingStateQuery(options?: {
  existing?: unknown;
  onInsert?: (payload: unknown) => void;
  onUpdate?: (payload: unknown) => void;
}) {
  const existing = options?.existing ?? null;

  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: existing }),
      }),
    }),
    insert: (payload: unknown) => {
      options?.onInsert?.(payload);
      return {
        select: () => ({
          single: () => Promise.resolve({ data: payload }),
        }),
      };
    },
    update: (payload: unknown) => {
      options?.onUpdate?.(payload);
      return {
        eq: () => ({
          select: () => ({
            single: () =>
              Promise.resolve({
                data: {
                  ...((existing as Record<string, unknown> | null) ?? {}),
                  ...(payload as Record<string, unknown>),
                },
              }),
          }),
        }),
      };
    },
  };
}

describe("telegram routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not treat BYOB setup alone as a linked Telegram account", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildMembersQuery({
          telegram_user_id: null,
          telegram_bot_type: "byob",
        });
      }

      if (table === "member_telegram_bots") {
        return buildByobQuery({ bot_username: "custom_helper_bot" });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/telegram/status");

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.linked).toBe(false);
    expect(body.botType).toBe("byob");
    expect(body.botUsername).toBe("custom_helper_bot");
  });

  it("records onboarding telegram progress when generating an official-bot deep link", async () => {
    let insertedLinkToken: Record<string, unknown> | null = null;
    let insertedOnboardingState: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return buildMembersTable({
          selectData: {
            telegram_bot_type: "platform",
          },
        });
      }

      if (table === "telegram_link_tokens") {
        return buildTelegramLinkTokensTable({
          onInsert: (payload) => {
            insertedLinkToken = payload as Record<string, unknown>;
          },
        });
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          onInsert: (payload) => {
            insertedOnboardingState = payload as Record<string, unknown>;
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/telegram/link", {
      method: "POST",
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, string>;
    expect(body.deepLinkUrl).toContain(
      "https://t.me/example_shared_bot?start=",
    );
    expect(insertedLinkToken).toMatchObject({
      member_id: "member-1",
      bot_type: "platform",
      bot_username: "example_shared_bot",
    });
    expect(insertedOnboardingState).toMatchObject({
      member_id: "member-1",
      status: "in_progress",
      current_step: "telegram",
      telegram_mode: "platform",
    });
  });

  it("keeps onboarding in telegram mode when BYOB is removed", async () => {
    let memberUpdatePayload: Record<string, unknown> | null = null;
    let byobUpdatePayload: Record<string, unknown> | null = null;
    let onboardingUpdatePayload: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === "member_telegram_bots") {
        return buildMutableByobTable({
          data: { bot_username: "custom_helper_bot" },
          onUpdate: (payload) => {
            byobUpdatePayload = payload as Record<string, unknown>;
          },
        });
      }

      if (table === "members") {
        return buildMembersTable({
          selectData: {
            telegram_user_id: null,
            telegram_bot_type: "byob",
          },
          onUpdate: (payload) => {
            memberUpdatePayload = payload as Record<string, unknown>;
          },
        });
      }

      if (table === "member_onboarding_states") {
        return buildOnboardingStateQuery({
          existing: {
            member_id: "member-1",
            status: "in_progress",
            current_step: "telegram",
            llm_provider: "google",
            llm_auth_mode: "platform",
            llm_model: "gemini-2.0-flash",
            telegram_mode: "byob",
            llm_completed_at: null,
            instance_requested_at: null,
            instance_ready_at: null,
            telegram_linked_at: null,
            completed_at: null,
            cleaned_up_at: null,
            cleanup_action: null,
            cleanup_reason: null,
            created_at: "2026-03-25T00:00:00Z",
            updated_at: "2026-03-25T00:00:00Z",
          },
          onUpdate: (payload) => {
            onboardingUpdatePayload = payload as Record<string, unknown>;
          },
        });
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/telegram/byob", {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(byobUpdatePayload).toMatchObject({
      status: "disconnected",
    });
    expect(memberUpdatePayload).toMatchObject({
      telegram_bot_type: "platform",
    });
    expect(onboardingUpdatePayload).toMatchObject({
      telegram_mode: "platform",
    });
    expect(mockRedisDel).toHaveBeenCalledWith("byobtoken:custom_helper_bot");
    expect(mockRedisDel).toHaveBeenCalledWith(
      "route:byob:custom_helper_bot",
    );
  });
});
