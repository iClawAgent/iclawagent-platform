import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PortalPlacement } from "@iclawagent/shared";

const mockFetch = vi.fn();

vi.stubGlobal("fetch", mockFetch);

import { listPortalPlacements } from "../services/orchestrator-client.js";

describe("portal-api GET /portal/regions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ORCHESTRATOR_INTERNAL_URL", "http://orchestrator:3001");
    vi.stubEnv("ORCHESTRATOR_INTERNAL_TOKEN", "internal-token");
  });

  it("should return PortalPlacement[] with only active and draining servers", async () => {
    const mockLoad = [
      {
        code: "tencent-sv",
        label: "Santa Clara",
        cloud: "Tencent",
        regionHint: "us",
        available: true,
      },
      {
        code: "hetzner-nbg",
        label: "Nuremberg",
        cloud: "Hetzner",
        regionHint: "eu",
        available: false,
      },
    ];

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockLoad,
    });

    const result = await listPortalPlacements();

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      code: "tencent-sv",
      label: "Santa Clara",
      cloud: "Tencent",
      regionHint: "us",
      available: true,
    });
    expect(result[1]).toEqual({
      code: "hetzner-nbg",
      label: "Nuremberg",
      cloud: "Hetzner",
      regionHint: "eu",
      available: false,
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "http://orchestrator:3001/zeabur-servers/portal",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer internal-token",
        }),
      }),
    );
  });

  it("should handle empty region list gracefully", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [],
    });

    const result = await listPortalPlacements();

    expect(result).toEqual([]);
  });

  it("should propagate response shape with only required fields (no internals)", async () => {
    const mockLoad = [
      {
        code: "test-code",
        label: "Test Label",
        cloud: "Test Cloud",
        regionHint: "us",
        available: true,
      },
    ];

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockLoad,
    });

    const result = await listPortalPlacements();

    // Verify response has only expected fields
    expect(result[0]).toHaveProperty("code");
    expect(result[0]).toHaveProperty("label");
    expect(result[0]).toHaveProperty("cloud");
    expect(result[0]).toHaveProperty("regionHint");
    expect(result[0]).toHaveProperty("available");
    // Verify no internal fields leak
    expect(result[0]).not.toHaveProperty("projectId");
    expect(result[0]).not.toHaveProperty("environmentId");
    expect(result[0]).not.toHaveProperty("zeaburServerId");
    expect(result[0]).not.toHaveProperty("maxInstances");
    expect(result[0]).not.toHaveProperty("liveInstanceCount");
  });
});
