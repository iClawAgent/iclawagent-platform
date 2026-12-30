import type { InfraProvider } from "@iclawagent/shared";
import type { IProvisioner } from "./types.js";
import { FlyProvisioner } from "./fly-provisioner.js";
import { ZeaburProvisioner } from "./zeabur-provisioner.js";

export type { IProvisioner, ProvisionedResource, ExecResult, ProvisionParams } from "./types.js";
export { FlyProvisioner } from "./fly-provisioner.js";
export { ZeaburProvisioner } from "./zeabur-provisioner.js";

export interface ProvisionerOptions {
  flyAppName?: string;
  zeaburProjectId?: string;
  zeaburEnvironmentId?: string;
}

/**
 * Factory: create a provisioner for the given provider.
 *
 * For **provisioning** new instances, pass opts derived from env / server pool:
 *   getProvisioner("zeabur", { zeaburProjectId: pool.projectId, ... })
 *
 * For **lifecycle** operations on existing instances, pass opts from the DB row:
 *   getProvisioner(inst.provider, { flyAppName: inst.fly_app_name, ... })
 */
export function getProvisioner(
  provider: InfraProvider,
  opts: ProvisionerOptions = {},
): IProvisioner {
  switch (provider) {
    case "flyio":
      return new FlyProvisioner(opts.flyAppName);
    case "zeabur":
      return new ZeaburProvisioner(
        opts.zeaburProjectId,
        opts.zeaburEnvironmentId,
      );
    default:
      throw new Error(`Unknown provider: ${provider satisfies never}`);
  }
}
