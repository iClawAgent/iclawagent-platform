/**
 * Health monitor degraded-status tests (Track B).
 *
 * Exercises the real maybeReseedKeyring and getHealthReport from health.ts.
 * Verifies:
 *   (1) Transient seed failure → withRetry succeeds on retry → no degraded written.
 *   (2) Persistent seed failure (all retries exhausted) → byokDegraded: true in getHealthReport.
 *   (3) Status-check failure (non-JSON exec stdout / exec error) → hard-skip, NO seed payload,
 *       classified degraded.
 *   (4) Keyring populated → degraded cleared, no re-seed.
 *   (5) codex_oauth mode → returns early, no status check, no re-seed.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Module mocks (hoisted) ────────────────────────────────────────────────────

const {
  mockFrom,
  mockGetKeyringStatusOnSidecar,
  mockSeedLlmKeyringFromDb,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockGetKeyringStatusOnSidecar: vi.fn(),
  mockSeedLlmKeyringFromDb: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

vi.mock("../services/sidecar-key.js", () => ({
  seedLlmKeyringFromDb: mockSeedLlmKeyringFromDb,
  getKeyringStatusOnSidecar: mockGetKeyringStatusOnSidecar,
  toSidecarKeyTarget: vi.fn((inst: Record<string, unknown>) => ({
    instanceId: inst.id,
    provider: inst.provider ?? "flyio",
    flyMachineId: inst.fly_machine_id,
    zeaburServiceId: inst.zeabur_service_id,
    flyAppName: inst.fly_app_name,
    sidecarAdminToken: inst.sidecar_admin_token,
  })),
}));

// Retry helper uses setTimeout — use fake timers or pass delayMs=0 via the function.
// Since withRetry is called inside health.ts with default args (1000ms), we mock the
// lib/retry module to use delayMs=0 to keep tests fast.
vi.mock("../lib/retry.js", () => ({
  withRetry: async <T>(fn: () => Promise<T>) => {
    // 3 attempts, no real delay — mirrors real logic minus the sleep.
    let lastError: unknown;
    for (let i = 0; i < 3; i++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  },
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeFlyInst(overrides: Record<string, unknown> = {}) {
  return {
    id: "inst-1",
    member_id: "m1",
    status: "running",
    provider: "flyio",
    fly_machine_id: "mach-1",
    fly_app_name: "iclaw-openclaw",
    fly_volume_id: "vol-1",
    sidecar_admin_token: "sat",
    gateway_token: "gt",
    hooks_token: "ht",
    last_health_at: null,
    zeabur_service_id: null,
    zeabur_project_id: null,
    zeabur_environment_id: null,
    ...overrides,
  };
}

function setupMemberConfig(authMode: string, llmProvider = "openrouter") {
  mockFrom.mockImplementation((table: string) => {
    if (table === "instances") {
      return {
        select: () => ({
          in: () => Promise.resolve({ data: [makeFlyInst()] }),
        }),
        update: () => ({ eq: () => Promise.resolve({}) }),
      };
    }
    if (table === "member_configs") {
      return {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({
                data: { llm_auth_mode: authMode, llm_provider: llmProvider },
              }),
          }),
        }),
      };
    }
    return {
      select: () => ({ in: () => Promise.resolve({ data: [] }) }),
    };
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("health.ts — maybeReseedKeyring + getHealthReport (Track B)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("(1) transient seed failure: withRetry succeeds on retry → byokDegraded NOT set", async () => {
    setupMemberConfig("api_key");
    // Status says keyring is empty (trigger re-seed path).
    mockGetKeyringStatusOnSidecar.mockResolvedValue({
      entryCount: 0,
      activeProvider: "openrouter",
      activeHasKey: false,
    });
    // First call fails; second call (retry) succeeds.
    mockSeedLlmKeyringFromDb
      .mockRejectedValueOnce(new Error("transient network error"))
      .mockResolvedValueOnce(true);

    const { maybeReseedKeyring, getHealthReport } = await import("../services/health.js");
    const inst = makeFlyInst() as Parameters<typeof maybeReseedKeyring>[0];

    await maybeReseedKeyring(inst);

    // Seed was called (at least once for retry).
    expect(mockSeedLlmKeyringFromDb).toHaveBeenCalled();

    // getHealthReport reads byokDegradedState — should NOT surface degraded.
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [makeFlyInst()] }),
          }),
        };
      }
      return { select: () => ({ in: () => Promise.resolve({ data: [] }) }) };
    });

    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-1");
    expect(entry?.byokDegraded).toBeFalsy();
  });

  it("(2) persistent seed failure (all retries exhausted) → byokDegraded: true in getHealthReport", async () => {
    setupMemberConfig("api_key");
    mockGetKeyringStatusOnSidecar.mockResolvedValue({
      entryCount: 0,
      activeProvider: "openrouter",
      activeHasKey: false,
    });
    // All 3 attempts fail.
    mockSeedLlmKeyringFromDb.mockRejectedValue(new Error("seed always fails"));

    const { maybeReseedKeyring, getHealthReport } = await import("../services/health.js");
    const inst = makeFlyInst() as Parameters<typeof maybeReseedKeyring>[0];

    await maybeReseedKeyring(inst);

    expect(mockSeedLlmKeyringFromDb).toHaveBeenCalledTimes(3);

    // getHealthReport must surface byokDegraded: true.
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [makeFlyInst()] }),
          }),
        };
      }
      return { select: () => ({ in: () => Promise.resolve({ data: [] }) }) };
    });

    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-1");
    expect(entry?.byokDegraded).toBe(true);
  });

  it("(3) status-check failure → hard-skip, NO seed payload, classified degraded", async () => {
    setupMemberConfig("api_key");
    // Status check throws (exec timeout / non-JSON stdout).
    mockGetKeyringStatusOnSidecar.mockRejectedValue(new Error("exec timeout / non-JSON stdout"));

    const { maybeReseedKeyring, getHealthReport } = await import("../services/health.js");
    const inst = makeFlyInst() as Parameters<typeof maybeReseedKeyring>[0];

    await maybeReseedKeyring(inst);

    // Hard-skip: seed must NOT be called.
    expect(mockSeedLlmKeyringFromDb).not.toHaveBeenCalled();

    // Must be classified degraded.
    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [makeFlyInst()] }),
          }),
        };
      }
      return { select: () => ({ in: () => Promise.resolve({ data: [] }) }) };
    });

    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-1");
    expect(entry?.byokDegraded).toBe(true);
  });

  it("(4) keyring already populated → degraded cleared, no re-seed", async () => {
    setupMemberConfig("api_key");
    mockGetKeyringStatusOnSidecar.mockResolvedValue({
      entryCount: 2,
      activeProvider: "openrouter",
      activeHasKey: true,
    });

    const { maybeReseedKeyring, getHealthReport } = await import("../services/health.js");
    const inst = makeFlyInst() as Parameters<typeof maybeReseedKeyring>[0];

    await maybeReseedKeyring(inst);

    expect(mockSeedLlmKeyringFromDb).not.toHaveBeenCalled();

    mockFrom.mockImplementation((table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: [makeFlyInst()] }),
          }),
        };
      }
      return { select: () => ({ in: () => Promise.resolve({ data: [] }) }) };
    });

    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-1");
    expect(entry?.byokDegraded).toBeFalsy();
  });

  it("(5) codex_oauth mode → returns early, no status check, no re-seed", async () => {
    setupMemberConfig("codex_oauth");

    const { maybeReseedKeyring } = await import("../services/health.js");
    const inst = makeFlyInst() as Parameters<typeof maybeReseedKeyring>[0];

    await maybeReseedKeyring(inst);

    expect(mockGetKeyringStatusOnSidecar).not.toHaveBeenCalled();
    expect(mockSeedLlmKeyringFromDb).not.toHaveBeenCalled();
  });
});
