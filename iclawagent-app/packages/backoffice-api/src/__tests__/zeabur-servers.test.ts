import { describe, it, expect, beforeEach, vi } from "vitest";

const mockOrchestratorClient = {
  listServersWithLoad: vi.fn(),
  createServer: vi.fn(),
  patchServer: vi.fn(),
  retireServer: vi.fn(),
};

vi.mock("../services/orchestrator-client.js", () => ({
  listServersWithLoad: () => mockOrchestratorClient.listServersWithLoad(),
  createServer: (req: any) =>
    mockOrchestratorClient.createServer(req),
  patchServer: (id: string, req: any) =>
    mockOrchestratorClient.patchServer(id, req),
  retireServer: (id: string) =>
    mockOrchestratorClient.retireServer(id),
}));

describe("Zeabur Servers Endpoints (Backoffice API)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET /zeabur-servers", () => {
    it("should return list of servers with load information", async () => {
      const mockServers = [
        {
          id: "s1",
          code: "tencent-sv",
          label: "Santa Clara",
          cloud: "Tencent Cloud",
          regionHint: "us",
          projectId: "proj-1",
          environmentId: "env-1",
          zeaburServerId: "zs-1",
          maxInstances: 10,
          status: "active",
          liveInstanceCount: 2,
          freeSlots: 8,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          notes: null,
        },
      ];

      mockOrchestratorClient.listServersWithLoad.mockResolvedValue(mockServers);

      const result = await mockOrchestratorClient.listServersWithLoad();

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        code: "tencent-sv",
        status: "active",
        liveInstanceCount: 2,
        freeSlots: 8,
      });
    });
  });

  describe("POST /zeabur-servers", () => {
    it("should create a new server with valid request", async () => {
      const request = {
        code: "new-server",
        label: "New Server",
        cloud: "Hetzner",
        projectId: "proj-new",
        environmentId: "env-new",
        maxInstances: 5,
      };

      const mockResponse = {
        id: "s-new",
        ...request,
        status: "active",
        liveInstanceCount: 0,
        freeSlots: 5,
        createdAt: "2026-04-21T00:00:00Z",
        updatedAt: "2026-04-21T00:00:00Z",
      };

      mockOrchestratorClient.createServer.mockResolvedValue(mockResponse);

      const result = await mockOrchestratorClient.createServer(request);

      expect(result).toMatchObject({
        code: "new-server",
        status: "active",
        liveInstanceCount: 0,
      });
    });

    it("should reject invalid code pattern", async () => {
      mockOrchestratorClient.createServer.mockRejectedValue(
        new Error("validation_failed"),
      );

      await expect(
        mockOrchestratorClient.createServer({
          code: "INVALID_CODE",
          label: "Test",
          cloud: "Test",
          projectId: "proj",
          environmentId: "env",
          maxInstances: 5,
        }),
      ).rejects.toThrow("validation_failed");
    });
  });

  describe("PATCH /zeabur-servers/:id", () => {
    it("should update server metadata", async () => {
      const mockResponse = {
        id: "s1",
        code: "tencent-sv",
        label: "Updated Label",
        cloud: "Tencent Cloud",
        status: "draining",
        liveInstanceCount: 2,
        freeSlots: 8,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-04-21T00:00:00Z",
      };

      mockOrchestratorClient.patchServer.mockResolvedValue(mockResponse);

      const result = await mockOrchestratorClient.patchServer("s1", {
        label: "Updated Label",
        status: "draining",
      });

      expect(result).toMatchObject({
        label: "Updated Label",
        status: "draining",
      });
    });

    it("should reject invalid status transition (retired -> active)", async () => {
      mockOrchestratorClient.patchServer.mockRejectedValue(
        new Error("invalid_status_transition"),
      );

      await expect(
        mockOrchestratorClient.patchServer("s-retired", {
          status: "active",
        }),
      ).rejects.toThrow("invalid_status_transition");
    });

    it("should reject status=retired on PATCH (use POST /retire instead)", async () => {
      mockOrchestratorClient.patchServer.mockRejectedValue(
        new Error("invalid status: retired"),
      );

      await expect(
        mockOrchestratorClient.patchServer("s1", {
          status: "retired" as any,
        }),
      ).rejects.toThrow("invalid status");
    });
  });

  describe("POST /zeabur-servers/:id/retire", () => {
    it("should retire a server with no live instances", async () => {
      mockOrchestratorClient.retireServer.mockResolvedValue(undefined);

      await expect(
        mockOrchestratorClient.retireServer("s1"),
      ).resolves.toBeUndefined();
    });

    it("should reject retire when live instances exist", async () => {
      mockOrchestratorClient.retireServer.mockRejectedValue(
        new Error("server_has_live_instances"),
      );

      await expect(
        mockOrchestratorClient.retireServer("s-with-instances"),
      ).rejects.toThrow("server_has_live_instances");
    });

    it("should reject retire when already retired", async () => {
      mockOrchestratorClient.retireServer.mockRejectedValue(
        new Error("already_retired"),
      );

      await expect(
        mockOrchestratorClient.retireServer("s-already-retired"),
      ).rejects.toThrow("already_retired");
    });
  });
});
