import { describe, it, expect, vi } from "vitest";

// patchLegacySidecarCommand depends only on bootstrap-cmd constants — mock
// nothing else; import the helpers we need for assertions.
vi.mock("../env.js", () => ({
  getSupabase: vi.fn(),
  getRedis: vi.fn(),
  getEnv: vi.fn(),
}));

vi.mock("../clients/fly-machines.js", () => ({
  FlyMachinesClient: class {},
}));

vi.mock("../clients/fly-volumes.js", () => ({
  FlyVolumesClient: class {},
}));

vi.mock("../clients/sidecar.js", () => ({}));

vi.mock("../providers/index.js", () => ({
  getProvisioner: vi.fn(),
  FlyProvisioner: class {},
}));

vi.mock("../services/sidecar-key.js", () => ({
  syncStoredByokKeyToSidecar: vi.fn(),
  toSidecarKeyTarget: vi.fn(),
}));

const { patchLegacySidecarCommand } = await import("../services/lifecycle.js");
import { FLY_SIDECAR_CMD, OPENCLAW_GATEWAY_BOOTSTRAP_CMD } from "../lib/bootstrap-cmd.js";

const LEGACY_BARE_CMD = [
  "/usr/local/bin/bun",
  "run",
  "/opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts",
];

const MEMBER_ID = "member-test";

describe("patchLegacySidecarCommand", () => {
  describe("sidecar process", () => {
    it("rewrites legacy bare-bun command to FLY_SIDECAR_CMD on start path", () => {
      const processes = [
        {
          name: "openclaw",
          cmd: [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD],
        },
        {
          name: "sidecar",
          cmd: [...LEGACY_BARE_CMD],
          env: { SIDECAR_ADMIN_TOKEN: "tok", MEMBER_ID: MEMBER_ID, LLM_API_KEY: "proxy-managed" },
        },
      ];

      const { patched, processes: next } = patchLegacySidecarCommand(processes, { memberId: MEMBER_ID });

      expect(patched).toBe(true);
      const sidecar = next.find((p) => p.name === "sidecar")!;
      expect(sidecar.cmd).toEqual([...FLY_SIDECAR_CMD]);
      // sh -lc wrapper must include state-root prep before exec bun
      const script = sidecar.cmd![2] as string;
      expect(script).toContain("STATE=${OPENCLAW_STATE_DIR:-/data}");
      const prepIdx = script.indexOf("STATE=${OPENCLAW_STATE_DIR:-/data}");
      const bunIdx = script.indexOf("exec /usr/local/bin/bun");
      expect(prepIdx).toBeLessThan(bunIdx);
    });

    it("rewrites legacy bare-bun command to FLY_SIDECAR_CMD on upgrade path (env already present)", () => {
      // Simulate an upgrade: the machine already has some env values set
      const processes = [
        {
          name: "openclaw",
          cmd: [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD],
        },
        {
          name: "sidecar",
          cmd: [...LEGACY_BARE_CMD],
          env: {
            SIDECAR_ADMIN_TOKEN: "tok",
            MEMBER_ID: MEMBER_ID,
            LLM_API_KEY: "proxy-managed",
            EXTRA_ENV: "preserved",
          },
        },
      ];

      const { patched, processes: next } = patchLegacySidecarCommand(processes, { memberId: MEMBER_ID });

      expect(patched).toBe(true);
      const sidecar = next.find((p) => p.name === "sidecar")!;
      expect(sidecar.cmd).toEqual([...FLY_SIDECAR_CMD]);
      // Pre-existing env is preserved
      expect(sidecar.env).toMatchObject({ EXTRA_ENV: "preserved" });
    });

    it("is idempotent when sidecar cmd already equals FLY_SIDECAR_CMD and env is complete", () => {
      const processes = [
        {
          name: "openclaw",
          cmd: [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD],
        },
        {
          name: "sidecar",
          cmd: [...FLY_SIDECAR_CMD],
          env: { SIDECAR_ADMIN_TOKEN: "tok", MEMBER_ID: MEMBER_ID, LLM_API_KEY: "proxy-managed" },
        },
      ];

      const { patched, processes: next } = patchLegacySidecarCommand(processes, { memberId: MEMBER_ID });

      expect(patched).toBe(false);
      // Command must be unchanged
      expect(next.find((p) => p.name === "sidecar")!.cmd).toEqual([...FLY_SIDECAR_CMD]);
    });

    it("patches env (adds MEMBER_ID) even when cmd is already FLY_SIDECAR_CMD", () => {
      const processes = [
        {
          name: "openclaw",
          cmd: [...OPENCLAW_GATEWAY_BOOTSTRAP_CMD],
        },
        {
          name: "sidecar",
          cmd: [...FLY_SIDECAR_CMD],
          // MEMBER_ID missing — should be injected
          env: { SIDECAR_ADMIN_TOKEN: "tok", LLM_API_KEY: "proxy-managed" },
        },
      ];

      const { patched, processes: next } = patchLegacySidecarCommand(processes, { memberId: MEMBER_ID });

      expect(patched).toBe(true);
      const sidecar = next.find((p) => p.name === "sidecar")!;
      expect(sidecar.env).toMatchObject({ MEMBER_ID });
      // Command is still FLY_SIDECAR_CMD, not reverted
      expect(sidecar.cmd).toEqual([...FLY_SIDECAR_CMD]);
    });
  });
});
