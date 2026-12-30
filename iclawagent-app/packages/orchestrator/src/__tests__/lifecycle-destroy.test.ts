import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression tests for INC-2026-05-28: destroyInstance must propagate Zeabur
// deleteService failures and must not flip the DB row to "destroyed" when the
// cloud delete did not succeed. SERVICE_NOT_FOUND remains idempotent.

const {
  mockProvisionerDestroy,
  mockGetProvisioner,
  mockUpdateEq,
  mockInstancesSelect,
  mockMembersSelect,
  mockRedisDel,
} = vi.hoisted(() => ({
  mockProvisionerDestroy: vi.fn(),
  mockGetProvisioner: vi.fn(),
  mockUpdateEq: vi.fn(),
  mockInstancesSelect: vi.fn(),
  mockMembersSelect: vi.fn(),
  mockRedisDel: vi.fn(),
}));

vi.mock("../env.js", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === "instances") {
        return {
          select: () => ({
            eq: () => ({
              single: () => mockInstancesSelect(),
            }),
          }),
          update: () => ({
            eq: (...args: unknown[]) => mockUpdateEq(...args),
          }),
        };
      }
      if (table === "members") {
        return {
          select: () => ({
            eq: () => ({
              single: () => mockMembersSelect(),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
  getRedis: () => ({ del: mockRedisDel }),
  getEnv: vi.fn(),
}));

vi.mock("../clients/fly-machines.js", () => ({ FlyMachinesClient: class {} }));
vi.mock("../clients/fly-volumes.js", () => ({ FlyVolumesClient: class {} }));
vi.mock("../clients/sidecar.js", () => ({}));
vi.mock("../providers/index.js", () => ({
  getProvisioner: (...args: unknown[]) => mockGetProvisioner(...args),
  FlyProvisioner: class {},
}));
vi.mock("../services/sidecar-key.js", () => ({
  syncStoredByokKeyToSidecar: vi.fn(),
  toSidecarKeyTarget: vi.fn(),
}));

const { destroyInstance } = await import("../services/lifecycle.js");

const BASE_INSTANCE = {
  id: "inst-1",
  member_id: "member-1",
  provider: "zeabur",
  status: "error",
  zeabur_service_id: "zeabur-svc-1",
  zeabur_project_id: "proj-1",
  zeabur_environment_id: "env-1",
  fly_app_name: null,
  fly_machine_id: null,
  fly_volume_id: null,
};

describe("destroyInstance (Zeabur)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateEq.mockResolvedValue({ error: null });
    mockMembersSelect.mockResolvedValue({
      data: { telegram_user_id: null, telegram_bot_type: "platform" },
    });
    mockGetProvisioner.mockReturnValue({ destroy: mockProvisionerDestroy });
    mockInstancesSelect.mockResolvedValue({ data: BASE_INSTANCE, error: null });
  });

  it("rethrows and does NOT mark the DB row destroyed when Zeabur deleteService fails", async () => {
    mockProvisionerDestroy.mockRejectedValue(
      new Error("Zeabur API HTTP 502: bad gateway"),
    );

    await expect(destroyInstance("inst-1")).rejects.toThrow(
      /Zeabur deleteService failed/,
    );
    expect(mockUpdateEq).not.toHaveBeenCalled();
  });

  it("treats SERVICE_NOT_FOUND as idempotent success and marks the row destroyed", async () => {
    mockProvisionerDestroy.mockRejectedValue(
      new Error("Zeabur GraphQL: SERVICE_NOT_FOUND"),
    );

    await expect(destroyInstance("inst-1")).resolves.toBeUndefined();
    expect(mockUpdateEq).toHaveBeenCalledTimes(1);
  });

  it("marks the row destroyed on a successful Zeabur deleteService", async () => {
    mockProvisionerDestroy.mockResolvedValue(undefined);

    await expect(destroyInstance("inst-1")).resolves.toBeUndefined();
    expect(mockProvisionerDestroy).toHaveBeenCalledWith("zeabur-svc-1");
    expect(mockUpdateEq).toHaveBeenCalledTimes(1);
  });
});
