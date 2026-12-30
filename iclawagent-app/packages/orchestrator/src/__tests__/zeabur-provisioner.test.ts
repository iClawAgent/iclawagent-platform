import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock external dependencies before importing the provisioner
vi.mock("@iclawagent/shared", async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    getEnvOrThrow: (key: string) => {
      const values: Record<string, string> = {
        ZEABUR_API_TOKEN: "test-token",
        ZEABUR_PROJECT_ID: "proj-test",
        ZEABUR_ENVIRONMENT_ID: "env-test",
      };
      if (values[key]) return values[key];
      throw new Error(`Missing env: ${key}`);
    },
  };
});

// Mock global fetch for GraphQL calls
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { ZeaburProvisioner } from "../providers/zeabur-provisioner.js";
import { OPENCLAW_STATE_ROOT_PREP_SNIPPET, OPENCLAW_GATEWAY_BOOTSTRAP_CMD } from "../lib/bootstrap-cmd.js";

function makeGqlResponse(data: Record<string, unknown>) {
  return {
    ok: true,
    json: () => Promise.resolve({ data }),
    text: () => Promise.resolve(""),
  };
}

describe("ZeaburProvisioner — buildServiceSchema command", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("runs state-root prep before starting the sidecar", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-1", name: "openclaw-test" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "test",
      displayName: "Test",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: { OPENCLAW_STATE_DIR: "/root/.openclaw", OPENCLAW_CONFIG_PATH: "/root/.openclaw/openclaw.json" },
      spec: {},
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const schema = createBody.variables.s;
    const args: string[] = schema.source.args;
    expect(args).toHaveLength(1);
    const script = args[0];

    // State-root prep must appear before sidecar start
    const prepIdx = script.indexOf("STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}");
    const sidecarIdx = script.indexOf("setsid /usr/local/bin/bun run");
    const gatewayIdx = script.indexOf("node openclaw.mjs gateway");

    expect(prepIdx).toBeGreaterThanOrEqual(0);
    expect(sidecarIdx).toBeGreaterThanOrEqual(0);
    expect(gatewayIdx).toBeGreaterThanOrEqual(0);

    expect(prepIdx).toBeLessThan(sidecarIdx);
    expect(sidecarIdx).toBeLessThan(gatewayIdx);
  });

  it("exposes persisted bird binary before the sidecar and gateway start", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-bird", name: "openclaw-bird" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "bird",
      displayName: "Bird",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: {},
      spec: {},
    });

    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const script: string = createBody.variables.s.source.args[0];
    const birdIdx = script.indexOf('ln -sfn "$STATE/.iclaw/bin/bird" /usr/local/bin/bird');
    const gogIdx = script.indexOf('ln -sfn "$STATE/.iclaw/bin/gog" /usr/local/bin/gog');
    const sidecarIdx = script.indexOf("setsid /usr/local/bin/bun run");
    const gatewayIdx = script.indexOf("node openclaw.mjs gateway");

    expect(birdIdx).toBeGreaterThanOrEqual(0);
    expect(gogIdx).toBeGreaterThanOrEqual(0);
    expect(birdIdx).toBeLessThan(sidecarIdx);
    expect(birdIdx).toBeLessThan(gatewayIdx);
    expect(gogIdx).toBeLessThan(sidecarIdx);
    expect(gogIdx).toBeLessThan(gatewayIdx);
  });

  it("uses OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2] as the gateway portion", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-2", name: "openclaw-test2" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "test2",
      displayName: "Test2",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: {},
      spec: {},
    });

    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const script: string = createBody.variables.s.source.args[0];
    // The gateway bootstrap portion from OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2] must be present
    expect(script).toContain(OPENCLAW_GATEWAY_BOOTSTRAP_CMD[2]);
  });

  it("mounts the persistent volume at the native state root /root/.openclaw", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-vol", name: "openclaw-vol" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "vol",
      displayName: "Vol",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: {},
      spec: {},
    });

    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const schema = createBody.variables.s;
    const volumes: Array<{ id: string; dir: string }> = schema.volumes ?? [];
    expect(volumes.length).toBeGreaterThan(0);
    // Volume must be mounted at the native state root, not /data
    expect(volumes[0].dir).toBe("/root/.openclaw");
  });

  it("does NOT contain $HOME/.openclaw symlink creation in generated args", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-sym", name: "openclaw-sym" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "sym",
      displayName: "Sym",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: {},
      spec: {},
    });

    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const script: string = createBody.variables.s.source.args[0];
    // Phase 2: symlink creation removed — volume is mounted directly at native state root
    expect(script).not.toContain("HOME_OPENCLAW");
    expect(script).not.toContain('ln -sfn "$STATE" "$HOME');
  });

  it("does NOT contain unconditional rm -rf ~/.openclaw in generated args", async () => {
    mockFetch
      .mockResolvedValueOnce(
        makeGqlResponse({ createPrebuiltService: { _id: "svc-3", name: "openclaw-test3" } }),
      )
      .mockResolvedValueOnce(
        makeGqlResponse({ addDomain: { domain: "openclaw-spike.example.zeabur.app" } }),
      );

    const provisioner = new ZeaburProvisioner("proj-test", "env-test");
    await provisioner.provision({
      name: "test3",
      displayName: "Test3",
      region: "tencent-sv",
      imageRef: "ghcr.io/iclawagent/iclaw-openclaw:test",
      env: {},
      spec: {},
    });

    const createBody = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    const script: string = createBody.variables.s.source.args[0];
    expect(script).not.toContain("rm -rf ~/.openclaw");
  });
});
