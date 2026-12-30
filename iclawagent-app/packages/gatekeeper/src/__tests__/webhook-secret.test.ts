import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockHget } = vi.hoisted(() => ({
  mockHget: vi.fn(),
}));

vi.mock("../clients/redis.js", () => ({
  getRedis: () => ({ hget: mockHget }),
}));

vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "platform-secret-abc");

const { verifyWebhookSecret } = await import(
  "../middleware/webhook-secret.js"
);

describe("verifyWebhookSecret", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns ok:false when header is missing", async () => {
    const r = await verifyWebhookSecret("bot123", undefined);
    expect(r.ok).toBe(false);
  });

  it("returns ok:false when header is empty", async () => {
    const r = await verifyWebhookSecret("bot123", "");
    expect(r.ok).toBe(false);
  });

  it("verifies platform bot with global secret", async () => {
    mockHget.mockResolvedValue(null);
    const r = await verifyWebhookSecret("platformBot", "platform-secret-abc");
    expect(r.ok).toBe(true);
    expect(r.isFullyBound).toBe(true);
  });

  it("rejects wrong platform secret", async () => {
    mockHget.mockResolvedValue(null);
    const r = await verifyWebhookSecret("platformBot", "wrong-secret");
    expect(r.ok).toBe(false);
  });

  it("verifies BYOB bot with per-bot secret from Redis (fully bound)", async () => {
    mockHget.mockImplementation((_key: string, field: string) =>
      field === "webhookSecret"
        ? Promise.resolve("byob-secret-xyz")
        : Promise.resolve("fdaa:0:abc::3"),
    );
    const r = await verifyWebhookSecret("myByobBot", "byob-secret-xyz");
    expect(r.ok).toBe(true);
    expect(r.isFullyBound).toBe(true);
  });

  it("verifies BYOB bot before deep-link binding (not fully bound)", async () => {
    mockHget.mockImplementation((_key: string, field: string) =>
      field === "webhookSecret"
        ? Promise.resolve("byob-secret-xyz")
        : Promise.resolve(null),
    );
    const r = await verifyWebhookSecret("myByobBot", "byob-secret-xyz");
    expect(r.ok).toBe(true);
    expect(r.isFullyBound).toBe(false);
  });

  it("rejects wrong BYOB secret", async () => {
    mockHget.mockImplementation((_key: string, field: string) =>
      field === "webhookSecret"
        ? Promise.resolve("byob-secret-xyz")
        : Promise.resolve(null),
    );
    const r = await verifyWebhookSecret("myByobBot", "wrong");
    expect(r.ok).toBe(false);
  });

  it("falls back to platform secret when Redis fails", async () => {
    mockHget.mockRejectedValue(new Error("Redis down"));
    const r = await verifyWebhookSecret("anyBot", "platform-secret-abc");
    expect(r.ok).toBe(true);
  });

  it("timing-safe: rejects different-length strings", async () => {
    mockHget.mockResolvedValue(null);
    const r = await verifyWebhookSecret("bot", "short");
    expect(r.ok).toBe(false);
  });
});
