import type { FlyMachineConfig } from "@iclawagent/shared";
import {
  OPENCLAW_DEFAULTS,
  SERVICE_PORTS,
  buildInternalEndpoint,
} from "@iclawagent/shared";
import { FlyMachinesClient } from "../clients/fly-machines.js";
import { FlyVolumesClient } from "../clients/fly-volumes.js";
import { getEnv } from "../env.js";
import type {
  IProvisioner,
  ProvisionParams,
  ProvisionedResource,
  ExecResult,
} from "./types.js";

export class FlyProvisioner implements IProvisioner {
  private flyApp: string;
  private machines: FlyMachinesClient;
  private volumes: FlyVolumesClient;

  constructor(flyApp?: string) {
    this.flyApp =
      flyApp ?? getEnv("OPENCLAW_FLY_APP", OPENCLAW_DEFAULTS.flyAppName);
    this.machines = new FlyMachinesClient(this.flyApp);
    this.volumes = new FlyVolumesClient(this.flyApp);
  }

  async provision(params: ProvisionParams): Promise<ProvisionedResource> {
    const vol = await this.volumes.create({
      name: `ocdata_${params.name}`,
      region: params.region,
      size_gb: params.spec?.volumeSizeGb ?? OPENCLAW_DEFAULTS.volumeSizeGb,
      encrypted: true,
    });

    const machineConfig = this.buildMachineConfig(params, vol.id);
    const machine = await this.machines.create({
      name: `oc-${params.name}`,
      region: params.region,
      config: machineConfig,
    });

    return {
      resourceId: machine.id,
      volumeId: vol.id,
      appOrProjectId: this.flyApp,
      internalEndpoint: `${buildInternalEndpoint(machine.id, this.flyApp)}:${SERVICE_PORTS.sidecar}`,
      publicEndpoint: null,
    };
  }

  async waitForReady(resourceId: string, timeoutMs: number): Promise<void> {
    await this.machines.waitForState(resourceId, "started", timeoutMs);
  }

  async exec(
    resourceId: string,
    command: string[],
    timeoutSec: number,
    stdin?: string,
  ): Promise<ExecResult> {
    const execCommand = stdin === undefined
      ? command
      : ["sh", "-c", `cat <<'__ICLAW_STDIN__' | ${command.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ")}
${stdin}
__ICLAW_STDIN__`];
    const result = await this.machines.exec(resourceId, execCommand, timeoutSec);
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exit_code,
    };
  }

  async stop(resourceId: string): Promise<void> {
    await this.machines.stop(resourceId);
  }

  async start(resourceId: string): Promise<void> {
    await this.machines.start(resourceId);
  }

  async destroy(resourceId: string, force = true): Promise<void> {
    await this.machines.destroy(resourceId, force);
  }

  async getStatus(resourceId: string): Promise<string> {
    const machine = await this.machines.get(resourceId);
    return machine.state;
  }

  async updateImage(resourceId: string, imageRef: string): Promise<void> {
    const current = await this.machines.get(resourceId);
    const mergedConfig = { ...current.config, image: imageRef };
    await this.machines.update(resourceId, mergedConfig);
  }

  /** Expose the underlying volumes client for cleanup in lifecycle.ts. */
  getVolumesClient(): FlyVolumesClient {
    return this.volumes;
  }

  /** Expose the underlying machines client for legacy operations. */
  getMachinesClient(): FlyMachinesClient {
    return this.machines;
  }

  private buildMachineConfig(
    params: ProvisionParams,
    volumeId: string,
  ): Partial<FlyMachineConfig> {
    return {
      image: params.imageRef,
      env: params.env,
      mounts: [
        { volume: volumeId, path: OPENCLAW_DEFAULTS.volumeMountPath },
      ],
      services: [],
      processes: params.processes,
      checks: {
        gateway: {
          type: "http" as const,
          port: OPENCLAW_DEFAULTS.gatewayPort,
          path: "/health",
          interval: "30s",
          timeout: "5s",
          grace_period: "15s",
        },
      },
      guest: {
        cpu_kind: params.spec?.cpuKind ?? OPENCLAW_DEFAULTS.guestCpuKind,
        cpus: params.spec?.cpus ?? OPENCLAW_DEFAULTS.guestCpus,
        memory_mb: params.spec?.memoryMb ?? OPENCLAW_DEFAULTS.guestMemoryMb,
      },
      auto_destroy: false,
      restart: { policy: "on-failure" },
    };
  }
}
