import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildSidecarUrl } from "@iclawagent/shared";

const originalFetch = globalThis.fetch;

describe("sidecar client", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    mockFetch.mockClear();
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
    vi.resetModules();
  });

  async function loadModule() {
    return import("../clients/sidecar.js");
  }

  it("rotateKey sends POST with correct headers", async () => {
    mockFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const { rotateKey } = await loadModule();

    await rotateKey("machine-1", "admin-token", {
      apiKey: "new-key",
      upstreamUrl: "https://api.openai.com",
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(
      `${buildSidecarUrl("machine-1")}/admin/rotate-key`,
    );
    expect(init.method).toBe("POST");
    expect(init.headers["X-Admin-Token"]).toBe("admin-token");
    expect(JSON.parse(init.body)).toEqual({
      apiKey: "new-key",
      upstreamUrl: "https://api.openai.com",
    });
  });

  it("rotateKey includes provider in body for multi-provider BYOK", async () => {
    mockFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const { rotateKey } = await loadModule();

    await rotateKey("machine-1", "admin-token", {
      apiKey: "sk-ant-key",
      upstreamUrl: "https://api.anthropic.com",
      provider: "anthropic",
      apiStyle: "anthropic",
    });

    const [, init] = mockFetch.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.provider).toBe("anthropic");
    expect(body.apiStyle).toBe("anthropic");
  });

  it("seedLlmKeyring sends POST to /admin/llm-keyring", async () => {
    mockFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const { seedLlmKeyring } = await loadModule();

    const entries = [
      { provider: "openai", apiKey: "sk-openai", apiStyle: "openai" as const },
      { provider: "anthropic", apiKey: "sk-ant", apiStyle: "anthropic" as const },
    ];
    await seedLlmKeyring("machine-1", "admin-token", {
      entries,
      activeProvider: "openai",
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toContain("/admin/llm-keyring");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body);
    expect(body.entries).toHaveLength(2);
    expect(body.activeProvider).toBe("openai");
  });

  it("rotateKey throws on non-ok response", async () => {
    mockFetch.mockResolvedValue(
      new Response("error", { status: 500 }),
    );
    const { rotateKey } = await loadModule();

    await expect(
      rotateKey("m1", "token", { apiKey: "k" }),
    ).rejects.toThrow("sidecar rotate-key failed: 500");
  });

  it("quotaSync sends correct payload", async () => {
    mockFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const { quotaSync } = await loadModule();

    await quotaSync("m1", "token", {
      plan: "plus",
      dailyLimit: -1,
      sidecarDailyLimit: -1,
      trialExpiresAt: null,
    });

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toContain("/admin/quota-sync");
    const body = JSON.parse(init.body);
    expect(body.plan).toBe("plus");
  });

  it("getKeyringStatus returns parsed status on 200", async () => {
    const payload = { entryCount: 2, activeProvider: "anthropic", activeHasKey: true };
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const { getKeyringStatus } = await loadModule();

    const status = await getKeyringStatus("m1", "token");
    expect(status.entryCount).toBe(2);
    expect(status.activeProvider).toBe("anthropic");
    expect(status.activeHasKey).toBe(true);

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toContain("/admin/llm-keyring/status");
    // fetch(url, { headers, signal }) — headers include X-Admin-Token
    expect(init?.headers?.["X-Admin-Token"]).toBe("token");
  });

  it("getKeyringStatus throws on non-ok response", async () => {
    mockFetch.mockResolvedValue(new Response("forbidden", { status: 403 }));
    const { getKeyringStatus } = await loadModule();

    await expect(getKeyringStatus("m1", "token")).rejects.toThrow(
      "sidecar keyring-status failed: 403",
    );
  });

  it("checkSidecarHealth returns healthy on 200", async () => {
    mockFetch.mockResolvedValue(new Response("ok", { status: 200 }));
    const { checkSidecarHealth } = await loadModule();

    const health = await checkSidecarHealth("m1", "token");
    expect(health.status).toBe("healthy");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("checkSidecarHealth returns unhealthy on 500", async () => {
    mockFetch.mockResolvedValue(
      new Response("err", { status: 500 }),
    );
    const { checkSidecarHealth } = await loadModule();

    const health = await checkSidecarHealth("m1", "token");
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("HTTP 500");
  });

  it("checkSidecarHealth returns unhealthy on network error", async () => {
    mockFetch.mockRejectedValue(new Error("connection refused"));
    const { checkSidecarHealth } = await loadModule();

    const health = await checkSidecarHealth("m1", "token");
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("connection refused");
  });
});
