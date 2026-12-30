import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
  getRedis: () => ({ hset: vi.fn() }),
}));

function singleQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data, error: null }),
      }),
    }),
  };
}

function listQuery(data: unknown) {
  return {
    select: () => ({
      eq: () => Promise.resolve({ data, error: null }),
    }),
  };
}

describe("GET /members/:id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enriches member config with computed BYOK provider statuses", async () => {
    const { memberRouter } = await import("../routes/members.js");
    const app = new Hono();
    app.route("/", memberRouter);

    mockFrom.mockImplementation((table: string) => {
      if (table === "members") {
        return singleQuery({
          id: "member-1",
          email: "member@example.com",
          display_name: "Member",
          plan: "pro",
          status: "active",
          telegram_user_id: "123",
          telegram_bot_type: "byob",
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      if (table === "member_configs_safe") {
        return singleQuery({
          member_id: "member-1",
          llm_provider: "openai",
          llm_auth_mode: "byok",
          llm_model: "gpt-4o-mini",
          timezone: "Asia/Taipei",
          preferred_language: "en",
        });
      }
      if (table === "quotas") {
        return singleQuery({
          member_id: "member-1",
          daily_limit: 100,
          sidecar_daily_limit: 100,
        });
      }
      if (table === "member_llm_credentials") {
        return listQuery([
          { provider: "openai", updated_at: "2026-06-01T00:00:00Z" },
          { provider: "anthropic", updated_at: "2026-06-02T00:00:00Z" },
        ]);
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const res = await app.request("/members/member-1");

    expect(res.status).toBe(200);
    const body = await res.json() as { config: { llm_byok_providers: unknown[] } };
    expect(body.config.llm_byok_providers).toEqual([
      { provider: "openai", status: "set", updated_at: "2026-06-01T00:00:00Z" },
      { provider: "anthropic", status: "set", updated_at: "2026-06-02T00:00:00Z" },
    ]);
  });
});
