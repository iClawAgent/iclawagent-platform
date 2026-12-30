/**
 * sidecar-key attribution tests (Track A — OpenRouter requiredAuth).
 *
 * Verifies that seedLlmKeyringFromDb builds requiredAuth with the correct
 * precedence: columns → env → platform default; never member display_name.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFrom, mockExec, mockDecrypt } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockExec: vi.fn(),
  mockDecrypt: vi.fn((enc: string) => `decrypted-${enc}`),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

vi.mock("../services/crypto.js", () => ({
  decrypt: mockDecrypt,
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => ({ exec: mockExec }),
}));

const { seedLlmKeyringFromDb } = await import("../services/sidecar-key.js");

function zeaburTarget() {
  return {
    instanceId: "inst-attr-1",
    provider: "zeabur" as const,
    flyMachineId: null,
    zeaburServiceId: "svc-attr-1",
    flyAppName: "",
    sidecarAdminToken: "sat",
    zeaburProjectId: "proj-1",
    zeaburEnvironmentId: "env-1",
  };
}

function mockDbRow(overrides: Record<string, unknown> = {}) {
  return {
    provider: "openrouter",
    api_key_enc: "enc-key",
    base_url: null,
    openrouter_referer: null,
    openrouter_title: null,
    ...overrides,
  };
}

function setupDb(rows: unknown[]) {
  mockFrom.mockReturnValue({
    select: () => ({
      eq: () => Promise.resolve({ data: rows, error: null }),
    }),
  });
}

function captureStdinPayload() {
  expect(mockExec).toHaveBeenCalledOnce();
  const [, , , stdin] = mockExec.mock.calls[0];
  return JSON.parse(stdin) as { entries: Array<{ provider: string; requiredAuth?: Record<string, string> }> };
}

describe("seedLlmKeyringFromDb — OpenRouter requiredAuth attribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.OPENROUTER_HTTP_REFERER;
    delete process.env.OPENROUTER_TITLE;
    mockExec.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  it("uses DB column values when both openrouter_referer and openrouter_title are set", async () => {
    setupDb([
      mockDbRow({
        openrouter_referer: "https://custom.example.com",
        openrouter_title: "CustomApp",
      }),
    ]);

    await seedLlmKeyringFromDb(zeaburTarget(), "member-1", "openrouter");

    const payload = captureStdinPayload();
    const entry = payload.entries[0];
    expect(entry.requiredAuth?.["HTTP-Referer"]).toBe("https://custom.example.com");
    expect(entry.requiredAuth?.["X-Title"]).toBe("CustomApp");
  });

  it("falls back to env vars when DB columns are null", async () => {
    process.env.OPENROUTER_HTTP_REFERER = "https://env.example.com";
    process.env.OPENROUTER_TITLE = "EnvApp";
    setupDb([mockDbRow()]);

    await seedLlmKeyringFromDb(zeaburTarget(), "member-1", "openrouter");

    const payload = captureStdinPayload();
    const entry = payload.entries[0];
    expect(entry.requiredAuth?.["HTTP-Referer"]).toBe("https://env.example.com");
    expect(entry.requiredAuth?.["X-Title"]).toBe("EnvApp");
  });

  it("falls back to platform defaults when DB columns and env are both absent", async () => {
    setupDb([mockDbRow()]);

    await seedLlmKeyringFromDb(zeaburTarget(), "member-1", "openrouter");

    const payload = captureStdinPayload();
    const entry = payload.entries[0];
    expect(entry.requiredAuth?.["HTTP-Referer"]).toBe("https://www.iclawagent.com");
    expect(entry.requiredAuth?.["X-Title"]).toBe("iClawAgent");
  });

  it("NEVER sets X-Title to member display_name: platform default only when no columns or env", async () => {
    setupDb([mockDbRow()]);

    await seedLlmKeyringFromDb(zeaburTarget(), "member-1", "openrouter");

    const payload = captureStdinPayload();
    const entry = payload.entries[0];
    expect(entry.requiredAuth?.["X-Title"]).toBe("iClawAgent");
  });

  it("non-openrouter providers do NOT get requiredAuth", async () => {
    setupDb([
      {
        provider: "anthropic",
        api_key_enc: "enc-ant",
        base_url: null,
        openrouter_referer: null,
        openrouter_title: null,
      },
    ]);

    await seedLlmKeyringFromDb(zeaburTarget(), "member-1", "anthropic");

    const payload = captureStdinPayload();
    const entry = payload.entries[0];
    expect(entry.requiredAuth).toBeUndefined();
  });
});
