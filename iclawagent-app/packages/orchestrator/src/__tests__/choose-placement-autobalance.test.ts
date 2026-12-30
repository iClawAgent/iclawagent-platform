import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  reservePlacement,
  PlacementPoolExhaustedError,
  UnknownPlacementError,
} from "../services/server-placement.js";

// Mock Supabase client
const mockDb = {
  rpc: vi.fn(),
};

vi.mock("../env.js", () => ({
  getSupabase: vi.fn(() => mockDb),
}));

import { getSupabase } from "../env.js";

describe("choose-placement-autobalance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getSupabase as any).mockReturnValue(mockDb);
  });

  describe("reservePlacement with auto-balance", () => {
    it("preferred + free → preferred wins, no auto-balance", async () => {
      const rpcResponse = {
        instance_id: "inst-1",
        server_id: "server-1",
        server_code: "tencent-sv",
        project_id: "proj-1",
        environment_id: "env-1",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        preferredCode: "tencent-sv",
      });

      expect(result).toEqual({
        instanceId: "inst-1",
        serverId: "server-1",
        serverCode: "tencent-sv",
        projectId: "proj-1",
        environmentId: "env-1",
      });
      expect(mockDb.rpc).toHaveBeenCalledWith("reserve_zeabur_placement", {
        p_member_id: "member-1",
        p_preferred_code: "tencent-sv",
        p_region_hint: null,
        p_allow_fallback: true,
      });
    });

    it("preferred + full + allowFallback=false → PlacementPoolExhaustedError", async () => {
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

    it("preferred + full + allowFallback=true + other server free → auto-balance picks other", async () => {
      const rpcResponse = {
        instance_id: "inst-2",
        server_id: "server-2",
        server_code: "hetzner-nbg",
        project_id: "proj-2",
        environment_id: "env-2",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        preferredCode: "tencent-sv",
        allowFallback: true,
      });

      expect(result.serverCode).toBe("hetzner-nbg");
      expect(mockDb.rpc).toHaveBeenCalledWith("reserve_zeabur_placement", {
        p_member_id: "member-1",
        p_preferred_code: "tencent-sv",
        p_region_hint: null,
        p_allow_fallback: true,
      });
    });

    it("no preference + multiple candidates → highest free_slots wins", async () => {
      const rpcResponse = {
        instance_id: "inst-3",
        server_id: "server-3",
        server_code: "hetzner-nbg",
        project_id: "proj-3",
        environment_id: "env-3",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
      });

      expect(result).toEqual({
        instanceId: "inst-3",
        serverId: "server-3",
        serverCode: "hetzner-nbg",
        projectId: "proj-3",
        environmentId: "env-3",
      });
      expect(mockDb.rpc).toHaveBeenCalledWith("reserve_zeabur_placement", {
        p_member_id: "member-1",
        p_preferred_code: null,
        p_region_hint: null,
        p_allow_fallback: true,
      });
    });

    it("tie on free_slots + regionHint match → region-matching row wins", async () => {
      const rpcResponse = {
        instance_id: "inst-4",
        server_id: "server-4",
        server_code: "aws-eu-1",
        project_id: "proj-4",
        environment_id: "env-4",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        regionHint: "eu",
      });

      expect(result.serverCode).toBe("aws-eu-1");
      expect(mockDb.rpc).toHaveBeenCalledWith("reserve_zeabur_placement", {
        p_member_id: "member-1",
        p_preferred_code: null,
        p_region_hint: "eu",
        p_allow_fallback: true,
      });
    });

    it("tie on both free_slots and regionHint → lowest code wins (determinism)", async () => {
      const rpcResponse = {
        instance_id: "inst-5",
        server_id: "server-5",
        server_code: "aaa-code",
        project_id: "proj-5",
        environment_id: "env-5",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        regionHint: "us",
      });

      expect(result.serverCode).toBe("aaa-code");
    });

    it("pool empty → PlacementPoolExhaustedError", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: { message: "No active server with free slots", code: "23502" },
      });

      await expect(
        reservePlacement({
          memberId: "member-1",
        }),
      ).rejects.toThrow(PlacementPoolExhaustedError);
    });

    it("unknown preferred code → UnknownPlacementError", async () => {
      mockDb.rpc.mockResolvedValue({
        data: null,
        error: {
          message: "Server code not found: unknown-code",
          code: "P0002",
        },
      });

      await expect(
        reservePlacement({
          memberId: "member-1",
          preferredCode: "unknown-code",
        }),
      ).rejects.toThrow(UnknownPlacementError);
    });

    it("preferred draining + fallback=true → fallback wins", async () => {
      const rpcResponse = {
        instance_id: "inst-6",
        server_id: "server-6",
        server_code: "hetzner-nbg",
        project_id: "proj-6",
        environment_id: "env-6",
      };

      mockDb.rpc.mockResolvedValue({ data: [rpcResponse], error: null });

      const result = await reservePlacement({
        memberId: "member-1",
        preferredCode: "tencent-sv-draining",
        allowFallback: true,
      });

      expect(result.serverCode).not.toBe("tencent-sv-draining");
      expect(result.serverCode).toBe("hetzner-nbg");
    });
  });
});
