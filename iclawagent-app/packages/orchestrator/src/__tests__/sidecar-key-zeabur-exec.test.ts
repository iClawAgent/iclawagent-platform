import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockExec, mockGetSupabase, mockDecrypt } = vi.hoisted(() => ({
  mockExec: vi.fn(),
  mockGetSupabase: vi.fn(),
  mockDecrypt: vi.fn((enc: string) => `decrypted-${enc}`),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: () => ({ exec: mockExec }),
}));

vi.mock("../env.js", () => ({
  getSupabase: mockGetSupabase,
}));

vi.mock("./crypto.js", () => ({
  decrypt: mockDecrypt,
}));

// Import after mocks are established
const { rotateKeyOnSidecar, seedLlmKeyringOnSidecar, getKeyringStatusOnSidecar } = await import(
  "../services/sidecar-key.js"
);

function zeaburTarget() {
  return {
    instanceId: "inst-z1",
    provider: "zeabur" as const,
    flyMachineId: null,
    zeaburServiceId: "svc-zeabur-1",
    flyAppName: "",
    sidecarAdminToken: "super-secret-token",
    zeaburProjectId: "proj-1",
    zeaburEnvironmentId: "env-1",
  };
}

describe("rotateKeyOnSidecar — Zeabur exec path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExec.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  it("exec command does not contain the raw admin token in argv", async () => {
    await rotateKeyOnSidecar(zeaburTarget(), {
      apiKey: "sk-new-key",
      upstreamUrl: "https://api.openai.com",
    });

    expect(mockExec).toHaveBeenCalledOnce();
    const [, command] = mockExec.mock.calls[0];

    // Must use sh -c form (3-element array)
    expect(command).toHaveLength(3);
    expect(command[0]).toBe("sh");
    expect(command[1]).toBe("-c");

    // The raw token must not appear anywhere in the command string
    expect(command[2]).not.toContain("super-secret-token");

    // Must use the env var reference instead
    expect(command[2]).toContain("$SIDECAR_ADMIN_TOKEN");
  });

  it("exec passes JSON payload via stdin", async () => {
    const payload = { apiKey: "sk-new-key", upstreamUrl: "https://api.openai.com" };
    await rotateKeyOnSidecar(zeaburTarget(), payload);

    const [, , , stdin] = mockExec.mock.calls[0];
    expect(JSON.parse(stdin)).toEqual(payload);
  });

  it("exec targets the correct rotate-key endpoint", async () => {
    await rotateKeyOnSidecar(zeaburTarget(), { apiKey: "sk-new-key" });

    const [, command] = mockExec.mock.calls[0];
    expect(command[2]).toContain("/admin/rotate-key");
  });

  it("throws when exec returns non-zero exit code", async () => {
    mockExec.mockResolvedValue({ exitCode: 1, stdout: "connection refused", stderr: "" });

    await expect(
      rotateKeyOnSidecar(zeaburTarget(), { apiKey: "sk-new-key" }),
    ).rejects.toThrow(/rotate-key exec failed/);
  });

  it("throws when zeaburServiceId is missing", async () => {
    await expect(
      rotateKeyOnSidecar({ ...zeaburTarget(), zeaburServiceId: null }, { apiKey: "sk-new-key" }),
    ).rejects.toThrow(/no zeabur_service_id/);
  });
});

describe("seedLlmKeyringOnSidecar — Zeabur exec path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExec.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  it("exec command does not contain the raw admin token in argv", async () => {
    await seedLlmKeyringOnSidecar(zeaburTarget(), {
      entries: [{ provider: "openai", apiKey: "sk-openai", apiStyle: "openai" }],
      activeProvider: "openai",
    });

    expect(mockExec).toHaveBeenCalledOnce();
    const [, command] = mockExec.mock.calls[0];

    expect(command).toHaveLength(3);
    expect(command[0]).toBe("sh");
    expect(command[1]).toBe("-c");

    // Raw token must not appear in the script string
    expect(command[2]).not.toContain("super-secret-token");

    // Must use the env var reference instead
    expect(command[2]).toContain("$SIDECAR_ADMIN_TOKEN");
  });

  it("exec passes full keyring payload via stdin", async () => {
    const payload = {
      entries: [
        { provider: "openai", apiKey: "sk-openai", apiStyle: "openai" as const },
        { provider: "anthropic", apiKey: "sk-ant", apiStyle: "anthropic" as const },
      ],
      activeProvider: "openai",
    };
    await seedLlmKeyringOnSidecar(zeaburTarget(), payload);

    const [, , , stdin] = mockExec.mock.calls[0];
    const body = JSON.parse(stdin);
    expect(body.entries).toHaveLength(2);
    expect(body.activeProvider).toBe("openai");
  });

  it("exec targets the correct llm-keyring endpoint", async () => {
    await seedLlmKeyringOnSidecar(zeaburTarget(), { entries: [], activeProvider: "openai" });

    const [, command] = mockExec.mock.calls[0];
    expect(command[2]).toContain("/admin/llm-keyring");
  });

  it("throws when exec returns non-zero exit code", async () => {
    mockExec.mockResolvedValue({ exitCode: 1, stdout: "failed", stderr: "" });

    await expect(
      seedLlmKeyringOnSidecar(zeaburTarget(), { entries: [] }),
    ).rejects.toThrow(/llm-keyring seed exec failed/);
  });

  it("throws when zeaburServiceId is missing", async () => {
    await expect(
      seedLlmKeyringOnSidecar({ ...zeaburTarget(), zeaburServiceId: null }, { entries: [] }),
    ).rejects.toThrow(/no zeabur_service_id/);
  });
});

describe("seedLlmKeyringOnSidecar — requiredAuth attribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExec.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
  });

  it("passes requiredAuth in stdin payload (not argv)", async () => {
    const payload = {
      entries: [
        {
          provider: "openrouter",
          apiKey: "sk-or-v1-test",
          apiStyle: "openai" as const,
          requiredAuth: { "HTTP-Referer": "https://www.iclawagent.com", "X-Title": "iClawAgent" },
        },
      ],
      activeProvider: "openrouter",
    };
    await seedLlmKeyringOnSidecar(zeaburTarget(), payload);

    const [, command, , stdin] = mockExec.mock.calls[0];
    const body = JSON.parse(stdin);

    // requiredAuth values appear in stdin
    expect(body.entries[0].requiredAuth["HTTP-Referer"]).toBe("https://www.iclawagent.com");
    expect(body.entries[0].requiredAuth["X-Title"]).toBe("iClawAgent");

    // requiredAuth values do NOT appear in argv
    expect(command[2]).not.toContain("iClawAgent");
    expect(command[2]).not.toContain("iclawagent.com");
  });
});

describe("getKeyringStatusOnSidecar — Zeabur exec path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: successful status response
    mockExec.mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({ entryCount: 2, activeProvider: "openai", activeHasKey: true }),
      stderr: "",
    });
  });

  it("exec command does not contain the raw admin token in argv", async () => {
    await getKeyringStatusOnSidecar(zeaburTarget());

    expect(mockExec).toHaveBeenCalledOnce();
    const [, command] = mockExec.mock.calls[0];

    // Must use sh -c form (3-element array)
    expect(command).toHaveLength(3);
    expect(command[0]).toBe("sh");
    expect(command[1]).toBe("-c");

    // The raw token must not appear anywhere in the command string
    expect(command[2]).not.toContain("super-secret-token");

    // Must use the env var reference instead
    expect(command[2]).toContain("$SIDECAR_ADMIN_TOKEN");
  });

  it("exec targets the /admin/llm-keyring/status endpoint", async () => {
    await getKeyringStatusOnSidecar(zeaburTarget());

    const [, command] = mockExec.mock.calls[0];
    expect(command[2]).toContain("/admin/llm-keyring/status");
  });

  it("parses and returns JSON from exec stdout", async () => {
    const result = await getKeyringStatusOnSidecar(zeaburTarget());

    expect(result).toEqual({ entryCount: 2, activeProvider: "openai", activeHasKey: true });
  });

  it("throws when exec returns non-zero exit code", async () => {
    mockExec.mockResolvedValue({ exitCode: 1, stdout: "connection refused", stderr: "" });

    await expect(
      getKeyringStatusOnSidecar(zeaburTarget()),
    ).rejects.toThrow(/llm-keyring\/status exec failed/);
  });

  it("throws when zeaburServiceId is missing", async () => {
    await expect(
      getKeyringStatusOnSidecar({ ...zeaburTarget(), zeaburServiceId: null }),
    ).rejects.toThrow(/no zeabur_service_id/);
  });

  it("exec uses GET (no -X flag, no stdin payload)", async () => {
    await getKeyringStatusOnSidecar(zeaburTarget());

    const call = mockExec.mock.calls[0];
    // exec is called with (serviceId, command, timeout) — no 4th stdin arg
    expect(call).toHaveLength(3);
    const [, command] = call;
    // The script must be a GET (no -X POST or body)
    expect(command[2]).not.toContain("-X POST");
    expect(command[2]).not.toContain("-d @-");
  });
});
