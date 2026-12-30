import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  bootstrapServerPool,
  choosePlacement,
  reservePlacement,
  PlacementPoolExhaustedError,
  UnknownPlacementError,
} from "../services/server-placement.js";
import { InstanceAlreadyExistsError } from "../services/errors.js";

// Mock Supabase client
const mockDb = {
  from: vi.fn(),
  rpc: vi.fn(),
};

vi.mock("../env.js", () => ({
  getSupabase: vi.fn(() => mockDb),
}));

vi.mock("@iclawagent/shared", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as Record<string, unknown>),
    ZEABUR_SERVER_POOL: [
      {
        code: "tencent-sv",
        label: "Santa Clara, CA (US)",
        cloud: "Tencent Cloud",
        projectId: "test-project-sv",
        environmentId: "test-env-sv",
        maxInstances: 1,
      },
      {
        code: "test-empty-project",
        label: "Test Empty Project",
        cloud: "Test Cloud",
        projectId: "",
        environmentId: "test-env",
        maxInstances: 1,
      },
      {
        code: "test-empty-env",
        label: "Test Empty Env",
        cloud: "Test Cloud",
        projectId: "test-project",
        environmentId: "",
        maxInstances: 1,
      },
    ],
  };
});

import { getSupabase } from "../env.js";

describe("server-placement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getSupabase as any).mockReturnValue(mockDb);
  });

  describe("bootstrapServerPool", () => {
    it("should call seed_zeabur_server RPC for valid pool entries", async () => {
      mockDb.rpc.mockResolvedValue({ data: null, error: null });

      await bootstrapServerPool();

      // Expect 1 RPC call for the valid entry (tencent-sv)
      expect(mockDb.rpc).toHaveBeenCalledTimes(1);
      expect(mockDb.rpc).toHaveBeenCalledWith("seed_zeabur_server", {
        p_code: "tencent-sv",
        p_label: "Santa Clara, CA (US)",
        p_cloud: "Tencent Cloud",
        p_project_id: "test-project-sv",
        p_environment_id: "test-env-sv",
        p_max_instances: 1,
      });
    });

    it("should skip entries with empty projectId", async () => {
      const upsertMock = vi.fn().mockResolvedValue({ data: {}, error: null });
      const selectMock = vi.fn().mockReturnValue(upsertMock);
      mockDb.from.mockReturnValue({ upsert: selectMock });

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      await bootstrapServerPool();

      // Should warn about the empty-project entry
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("test-empty-project"),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("missing projectId/environmentId"),
      );

      // Should warn about the empty-env entry
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("test-empty-env"),
      );

      warnSpy.mockRestore();
    });

    it("should handle RPC seed errors gracefully", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "DB error" },
      });

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await bootstrapServerPool();

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to upsert server tencent-sv"),
        expect.any(Object),
      );

      errorSpy.mockRestore();
    });
  });

  describe("choosePlacement", () => {
    it("should return placement result from successful RPC call", async () => {
      const rpcResponse = {
        id: "server-id-1",
        code: "tencent-sv",
        project_id: "test-project-sv",
        environment_id: "test-env-sv",
        status: "active",
        free_slots: 1,
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await choosePlacement({ preferredCode: "tencent-sv" });

      expect(result).toEqual({
        serverId: "server-id-1",
        serverCode: "tencent-sv",
        projectId: "test-project-sv",
        environmentId: "test-env-sv",
      });
    });

    it("should throw PlacementPoolExhaustedError when RPC raises exhaustion error", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Placement pool exhausted for: tencent-sv", code: "23502" },
      });

      await expect(
        choosePlacement({ preferredCode: "tencent-sv" }),
      ).rejects.toThrow(PlacementPoolExhaustedError);
    });

    it("should throw PlacementPoolExhaustedError when server status is not active", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Server not active: draining", code: "23502" },
      });

      await expect(
        choosePlacement({ preferredCode: "tencent-sv" }),
      ).rejects.toThrow(PlacementPoolExhaustedError);
    });

    it("should throw UnknownPlacementError when server code not found", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Server code not found: nonexistent", code: "P0002" },
      });

      await expect(
        choosePlacement({ preferredCode: "nonexistent" }),
      ).rejects.toThrow(UnknownPlacementError);
    });

    it("should throw UnknownPlacementError when the RPC indicates unknown code", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Server code not found: invalid-code", code: "P0002" },
      });

      await expect(
        choosePlacement({ preferredCode: "invalid-code" }),
      ).rejects.toThrow(UnknownPlacementError);
    });
  });

  describe("choosePlacement RPC-success paths", () => {
    it("should succeed with RPC returning server with free slots", async () => {
      const rpcResponse = {
        id: "server-id-2",
        code: "alibaba-sg",
        project_id: "alibaba-proj",
        environment_id: "alibaba-env",
        status: "active",
        free_slots: 5,
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await choosePlacement({ preferredCode: "alibaba-sg" });

      expect(result).toEqual({
        serverId: "server-id-2",
        serverCode: "alibaba-sg",
        projectId: "alibaba-proj",
        environmentId: "alibaba-env",
      });
    });

    it("should throw PlacementPoolExhaustedError when RPC explicitly raises exhaustion", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Placement pool exhausted for: alibaba-sg", code: "23502" },
      });

      await expect(
        choosePlacement({ preferredCode: "alibaba-sg" }),
      ).rejects.toThrow(PlacementPoolExhaustedError);
    });
  });

  describe("Phase 2: reservePlacement", () => {
    it("returns reservation result from successful RPC call (with preferredCode)", async () => {
      const rpcResponse = {
        instance_id: "inst-1",
        server_id: "server-id-1",
        server_code: "tencent-sv",
        project_id: "test-project-sv",
        environment_id: "test-env-sv",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        preferredCode: "tencent-sv",
      });

      expect(result).toEqual({
        instanceId: "inst-1",
        serverId: "server-id-1",
        serverCode: "tencent-sv",
        projectId: "test-project-sv",
        environmentId: "test-env-sv",
      });
    });

    it("returns reservation result without preferredCode (auto-balance)", async () => {
      const rpcResponse = {
        instance_id: "inst-2",
        server_id: "server-id-2",
        server_code: "hetzner-nbg",
        project_id: "proj-2",
        environment_id: "env-2",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({ memberId: "member-2" });

      expect(result.instanceId).toBe("inst-2");
      expect(result.serverCode).toBe("hetzner-nbg");
      expect(mockDb.rpc).toHaveBeenCalledWith(
        "reserve_zeabur_placement",
        expect.objectContaining({ p_preferred_code: null }),
      );
    });

    it("throws PlacementPoolExhaustedError when allowFallback=false and preferred is full", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "Preferred server exhausted: tencent-sv", code: "23502" },
      });

      await expect(
        reservePlacement({
          memberId: "member-1",
          preferredCode: "tencent-sv",
          allowFallback: false,
        }),
      ).rejects.toThrow(PlacementPoolExhaustedError);
    });

    it("throws InstanceAlreadyExistsError when RPC returns 23505 (uq_instances_member)", async () => {
      // Simulate the unique constraint violation from the INSERT inside reserve_zeabur_placement.
      // This happens when the member already has a non-destroyed instances row.
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "uq_instances_member"',
        },
      });

      await expect(
        reservePlacement({ memberId: "member-1" }),
      ).rejects.toThrow(InstanceAlreadyExistsError);
    });

    it("throws InstanceAlreadyExistsError when message contains uq_instances_member (no code)", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: {
          code: "PGRST",
          message: 'violates unique constraint "uq_instances_member"',
        },
      });

      await expect(
        reservePlacement({ memberId: "member-1" }),
      ).rejects.toThrow(InstanceAlreadyExistsError);
    });
  });

  describe("PlacementPoolExhaustedError", () => {
    it("should have code property set to PLACEMENT_POOL_EXHAUSTED", () => {
      const err = new PlacementPoolExhaustedError("tencent-sv");
      expect(err.code).toBe("PLACEMENT_POOL_EXHAUSTED");
    });

    it("should include server code in error message", () => {
      const err = new PlacementPoolExhaustedError("tencent-sv");
      expect(err.message).toContain("tencent-sv");
    });
  });

  describe("UnknownPlacementError", () => {
    it("should have code property set to UNKNOWN_PLACEMENT_CODE", () => {
      const err = new UnknownPlacementError("nonexistent");
      expect(err.code).toBe("UNKNOWN_PLACEMENT_CODE");
    });

    it("should include server code in error message", () => {
      const err = new UnknownPlacementError("invalid-code");
      expect(err.message).toContain("invalid-code");
    });
  });
});
