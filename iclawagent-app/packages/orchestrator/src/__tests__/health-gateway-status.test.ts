/**
 * getHealthReport — gatewayRunning axis.
 *
 * Verifies the gateway-process dimension added to the health report is distinct
 * from container/machine liveness:
 *   - container running + gateway up   → gatewayRunning: true
 *   - container running + gateway down → gatewayRunning: false (the bug this fixes)
 *   - probe unreachable / non-JSON     → gatewayRunning: null  ("unknown", not "stopped")
 *   - machine not running              → gateway NOT probed (no extra exec cost)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFrom, mockGetProvisioner } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockGetProvisioner: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({ from: mockFrom }),
}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: mockGetProvisioner,
}));

function makeZeaburInst(overrides: Record<string, unknown> = {}) {
  return {
    id: "inst-z",
    member_id: "m1",
    status: "running",
    provider: "zeabur",
    fly_machine_id: null,
    fly_app_name: "iclaw-openclaw",
    sidecar_admin_token: "sat",
    gateway_token: "gt",
    last_health_at: null,
    zeabur_service_id: "svc-1",
    zeabur_project_id: "proj-1",
    zeabur_environment_id: "env-1",
    ...overrides,
  };
}

function setupInstances(insts: Record<string, unknown>[]) {
  mockFrom.mockImplementation((table: string) => {
    if (table === "instances") {
      return { select: () => ({ in: () => Promise.resolve({ data: insts }) }) };
    }
    return { select: () => ({ in: () => Promise.resolve({ data: [] }) }) };
  });
}

describe("getHealthReport — gatewayRunning axis (zeabur)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gatewayRunning:true when the sidecar probe reports the gateway running", async () => {
    setupInstances([makeZeaburInst()]);
    const exec = vi.fn().mockResolvedValue({
      exitCode: 0,
      // Zeabur exec output uses \r\n line endings.
      stdout: '{"running":true,"pids":[63]}\r\n',
      stderr: "",
    });
    mockGetProvisioner.mockReturnValue({
      getStatus: vi.fn().mockResolvedValue("RUNNING"),
      exec,
    });

    const { getHealthReport } = await import("../services/health.js");
    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-z");

    expect(entry?.healthy).toBe(true);
    expect(entry?.gatewayRunning).toBe(true);
    expect(exec).toHaveBeenCalledWith(
      "svc-1",
      expect.arrayContaining([
        "sh",
        "-c",
        expect.stringContaining("/admin/gateway/status"),
      ]),
      expect.any(Number),
    );
  });

  it("gatewayRunning:false when the container is up but the gateway process is down", async () => {
    setupInstances([makeZeaburInst()]);
    const exec = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: '{"running":false,"pids":[]}',
      stderr: "",
    });
    mockGetProvisioner.mockReturnValue({
      getStatus: vi.fn().mockResolvedValue("RUNNING"),
      exec,
    });

    const { getHealthReport } = await import("../services/health.js");
    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-z");

    expect(entry?.healthy).toBe(true);
    expect(entry?.gatewayRunning).toBe(false);
  });

  it("gatewayRunning:null when the probe exec fails (unknown, not stopped)", async () => {
    setupInstances([makeZeaburInst()]);
    const exec = vi.fn().mockResolvedValue({
      exitCode: 7,
      stdout: "",
      stderr: "curl: (7) Failed to connect",
    });
    mockGetProvisioner.mockReturnValue({
      getStatus: vi.fn().mockResolvedValue("RUNNING"),
      exec,
    });

    const { getHealthReport } = await import("../services/health.js");
    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-z");

    expect(entry?.gatewayRunning).toBeNull();
  });

  it("gatewayRunning:null when probe output is non-JSON (e.g. 401 body)", async () => {
    setupInstances([makeZeaburInst()]);
    const exec = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: "Unauthorized",
      stderr: "",
    });
    mockGetProvisioner.mockReturnValue({
      getStatus: vi.fn().mockResolvedValue("RUNNING"),
      exec,
    });

    const { getHealthReport } = await import("../services/health.js");
    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-z");

    expect(entry?.gatewayRunning).toBeNull();
  });

  it("does NOT probe the gateway when the machine is not running (no extra exec cost)", async () => {
    setupInstances([makeZeaburInst()]);
    const exec = vi.fn();
    mockGetProvisioner.mockReturnValue({
      getStatus: vi.fn().mockResolvedValue("SUSPENDED"),
      exec,
    });

    const { getHealthReport } = await import("../services/health.js");
    const report = await getHealthReport();
    const entry = report.instances.find((e) => e.id === "inst-z");

    expect(entry?.healthy).toBe(false);
    expect(entry?.gatewayRunning).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });
});
