import { describe, expect, it, vi, beforeEach } from "vitest";
import { Hono } from "hono";
import { OPENCLAW_CONFIG_REDACTION_PLACEHOLDER } from "../services/openclaw-config-redaction.js";

const { mockConfigRead, mockConfigWrite, mockListInstances } = vi.hoisted(() => ({
  mockConfigRead: vi.fn(),
  mockConfigWrite: vi.fn(),
  mockListInstances: vi.fn(),
}));

vi.mock("../services/orchestrator-client.js", () => ({
  configRead: mockConfigRead,
  configWrite: mockConfigWrite,
  listInstances: mockListInstances,
}));

const { workspaceRouter } = await import("../routes/workspace.js");

const OWNER_ID = "member-1";
const INSTANCE = {
  id: "inst-1",
  memberId: OWNER_ID,
  status: "running" as const,
  region: "iad",
  flyMachineId: "machine-1",
  imageVersion: "test",
  createdAt: "2026-05-03T00:00:00Z",
  lastHealthAt: null,
};
const CURRENT_RAW = JSON.stringify({
  channels: {
    telegram: {
      botToken: "real-telegram-token",
      enabled: true,
    },
  },
});

const app = new Hono();
app.use("*", async (c, next) => {
  c.set("user", { id: OWNER_ID, email: "member@example.com" });
  await next();
});
app.route("/", workspaceRouter);

describe("workspace config route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListInstances.mockResolvedValue([INSTANCE]);
    mockConfigRead.mockResolvedValue({
      content: CURRENT_RAW,
      sizeBytes: CURRENT_RAW.length,
      modifiedAt: "2026-05-03T00:00:00Z",
      tooLarge: false,
    });
    mockConfigWrite.mockResolvedValue({ ok: true });
  });

  it("redacts Telegram botToken before returning openclaw.json", async () => {
    const res = await app.request("/workspace/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      content: string;
      configHash: string;
      redactedPaths: string[];
    };

    expect(body.content).not.toContain("real-telegram-token");
    expect(body.content).toContain(OPENCLAW_CONFIG_REDACTION_PLACEHOLDER);
    expect(body.redactedPaths).toEqual(["/channels/telegram/botToken"]);
    expect(body.configHash).toBeTruthy();
  });

  it("preserves the current token when saving an unchanged placeholder", async () => {
    const readRes = await app.request("/workspace/config");
    const readBody = (await readRes.json()) as {
      content: string;
      configHash: string;
    };

    const saveRes = await app.request("/workspace/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: readBody.content,
        baseConfigHash: readBody.configHash,
      }),
    });

    expect(saveRes.status).toBe(200);
    expect(mockConfigWrite).toHaveBeenCalledOnce();
    const [, written] = mockConfigWrite.mock.calls[0] as [string, string];
    expect(written).toContain("real-telegram-token");
    expect(written).not.toContain(OPENCLAW_CONFIG_REDACTION_PLACEHOLDER);
  });

  it("rejects stale saves without writing", async () => {
    const res = await app.request("/workspace/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: CURRENT_RAW,
        baseConfigHash: "stale",
      }),
    });
    const body = (await res.json()) as { error: string };

    expect(res.status).toBe(409);
    expect(body.error).toBe("config_conflict");
    expect(mockConfigWrite).not.toHaveBeenCalled();
  });

  it("does not return invalid current config content", async () => {
    mockConfigRead.mockResolvedValue({
      content: "{",
      sizeBytes: 1,
      modifiedAt: "2026-05-03T00:00:00Z",
      tooLarge: false,
    });

    const res = await app.request("/workspace/config");
    const body = (await res.json()) as { error: string };

    expect(res.status).toBe(502);
    expect(body.error).toBe("current_config_invalid");
  });
});
