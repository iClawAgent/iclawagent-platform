import { describe, it, expect, vi, beforeEach } from "vitest";
import { Hono } from "hono";

const { mockRedisGet, mockRedisSet, mockRedisTtl, mockSupabaseFrom, mockFetch } =
  vi.hoisted(() => ({
    mockRedisGet: vi.fn(),
    mockRedisSet: vi.fn(),
    mockRedisTtl: vi.fn(),
    mockSupabaseFrom: vi.fn(),
    mockFetch: vi.fn(),
  }));

vi.mock("../clients/redis.js", () => ({
  getRedis: () => ({
    get: mockRedisGet,
    set: mockRedisSet,
    ttl: mockRedisTtl,
  }),
}));

vi.mock("../clients/supabase.js", () => ({
  getSupabase: () => ({ from: mockSupabaseFrom }),
}));

vi.mock("../services/telegram.js", () => ({
  getPlatformBotToken: () => "platform-token-123",
}));

vi.stubEnv("PLATFORM_BOT_USERNAME", "example_shared_bot");
vi.stubEnv("PLATFORM_BOT_ID", "123456");
vi.stubEnv("ORCHESTRATOR_INTERNAL_TOKEN", "test-token");
vi.stubEnv("ORCHESTRATOR_INTERNAL_URL", "http://orchestrator.test");

const { replyProxyRouter } = await import("../routes/reply-proxy.js");

const app = new Hono();
app.route("/", replyProxyRouter);

function makeRequest(
  botId: string,
  method: string,
  body?: Record<string, unknown>,
  headers?: Record<string, string>,
) {
  return app.request(`/reply/${botId}/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-hooks-token",
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("reply-proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisGet.mockImplementation(async (key: string) => {
      if (key.startsWith("botowner:")) return "1";
      return { memberId: "m1", instanceId: "i1" };
    });
    mockRedisSet.mockResolvedValue(undefined);
    mockRedisTtl.mockResolvedValue(9999);

    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  describe("botId validation", () => {
    it("rejects empty botId", async () => {
      const res = await app.request("/reply/!/sendMessage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer token",
        },
        body: JSON.stringify({ chat_id: 123 }),
      });
      expect(res.status).toBe(400);
    });
  });

  describe("method whitelist", () => {
    it("allows sendMessage", async () => {
      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      expect(res.status).toBe(200);
    });

    it("allows sendPhoto", async () => {
      const res = await makeRequest("example_shared_bot", "sendPhoto", {
        chat_id: 123,
      });
      expect(res.status).toBe(200);
    });

    it("rejects getUpdates (not in whitelist)", async () => {
      const res = await makeRequest("example_shared_bot", "getUpdates");
      expect(res.status).toBe(403);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("method_not_allowed");
    });

    it("rejects setWebhook", async () => {
      const res = await makeRequest("example_shared_bot", "setWebhook");
      expect(res.status).toBe(403);
    });
  });

  describe("authorization", () => {
    it("rejects missing Authorization header", async () => {
      const res = await app.request("/reply/example_shared_bot/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: 123 }),
      });
      expect(res.status).toBe(401);
    });

    it("rejects invalid token format", async () => {
      const res = await app.request("/reply/example_shared_bot/sendMessage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Basic abc",
        },
        body: JSON.stringify({ chat_id: 123 }),
      });
      expect(res.status).toBe(401);
    });
  });

  describe("chat_id validation", () => {
    it("allows valid positive chat_id", async () => {
      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 123456789,
        text: "hi",
      });
      expect(res.status).toBe(200);
    });

    it("rejects chat_id of zero", async () => {
      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 0,
        text: "hi",
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("invalid_chat_id");
    });

    it("rejects absurdly large chat_id", async () => {
      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 9e16,
        text: "hi",
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("chat_id_out_of_range");
    });

    it("allows request without chat_id (some methods don't need it)", async () => {
      const res = await makeRequest(
        "example_shared_bot",
        "answerCallbackQuery",
        { callback_query_id: "abc" },
      );
      expect(res.status).toBe(200);
    });
  });

  describe("body size guard", () => {
    it("rejects oversized Content-Length", async () => {
      const res = await app.request("/reply/example_shared_bot/sendMessage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-hooks-token",
          "Content-Length": "999999",
        },
        body: JSON.stringify({ chat_id: 1 }),
      });
      expect(res.status).toBe(413);
    });
  });

  describe("bot authorization (S-2 fix)", () => {
    function mockBotOwnershipMiss() {
      mockRedisGet.mockImplementation(async (key: string) => {
        if (key.startsWith("botowner:")) return null;
        return { memberId: "m1", instanceId: "i1" };
      });
    }

    function mockSupabaseChain(resolvedData: unknown) {
      const chain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: resolvedData }),
      };
      mockSupabaseFrom.mockReturnValue(chain);
      return chain;
    }

    it("allows platform bot for platform-type member", async () => {
      mockBotOwnershipMiss();
      mockSupabaseChain({ telegram_bot_type: "platform" });

      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      expect(res.status).toBe(200);
    });

    it("rejects platform bot for BYOB-type member", async () => {
      mockBotOwnershipMiss();
      mockSupabaseChain({ telegram_bot_type: "byob" });

      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("bot_not_authorized");
    });

    it("allows BYOB bot that belongs to the member", async () => {
      mockBotOwnershipMiss();
      mockSupabaseChain({ id: "byob-rec-1" });
      mockRedisGet.mockImplementation(async (key: string) => {
        if (key.startsWith("botowner:")) return null;
        if (key.startsWith("byobtoken:")) return "fake-byob-token";
        return { memberId: "m1", instanceId: "i1" };
      });
      
      const res = await makeRequest("myOwnByobBot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      if (res.status !== 200) {
        console.error(await res.text());
      }
      expect(res.status).toBe(200);
    });

    it("rejects BYOB bot that does NOT belong to the member", async () => {
      mockBotOwnershipMiss();
      mockSupabaseChain(null);

      const res = await makeRequest("someoneElseBot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("bot_not_authorized");
    });

    it("uses Redis cache when bot ownership is cached", async () => {
      const res = await makeRequest("example_shared_bot", "sendMessage", {
        chat_id: 123,
        text: "hello",
      });
      expect(res.status).toBe(200);
      expect(mockSupabaseFrom).not.toHaveBeenCalled();
    });
  });
});
