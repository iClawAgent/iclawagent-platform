// Zeabur is the current deployment provider. "Fly" notes below describe the
// legacy Phase 0/1 provider and are kept only to explain field semantics.
import type { ProviderSpec } from "@iclawagent/shared";

// ─── Provisioner Output ──────────────────────────────────────────────────────

export interface ProvisionedResource {
  /** Fly: machine_id / Zeabur: service_id */
  resourceId: string;
  /** Fly: volume_id / Zeabur: null (volume embedded in service) */
  volumeId: string | null;
  /** Fly: app name / Zeabur: project_id */
  appOrProjectId: string;
  /** Fly: "{id}.vm.{app}.internal:8080" / Zeabur: public endpoint URL */
  internalEndpoint: string;
  /** Fly: null / Zeabur: "https://{domain}.zeabur.app" */
  publicEndpoint: string | null;
}

export interface ExecResult {
  stdout: string;
  /** Zeabur does not separate stderr — always "" */
  stderr: string;
  exitCode: number;
}

// ─── Provisioner Input ───────────────────────────────────────────────────────

export interface ProvisionParams {
  name: string;
  region: string;
  imageRef: string;
  env: Record<string, string>;
  spec: ProviderSpec;
  /** Fly multi-process config; ignored by Zeabur. */
  processes?: Array<{
    name: string;
    cmd: string[];
    env: Record<string, string>;
  }>;
  displayName?: string;
  icon?: string;
}

// ─── Provider Interface ──────────────────────────────────────────────────────

export interface IProvisioner {
  /**
   * Create all resources in one call.
   * Fly.io: createVolume → createMachine
   * Zeabur: createPrebuiltService (with volume spec) → addDomain
   */
  provision(params: ProvisionParams): Promise<ProvisionedResource>;

  /** Wait for the resource to become healthy. */
  waitForReady(resourceId: string, timeoutMs: number): Promise<void>;

  /**
   * Execute a remote command inside the running container.
   * When `stdin` is provided the data is piped to the command's stdin.
   * Zeabur does not support real stdin via executeCommand; the provisioner
   * handles it internally (base64 heredoc). Callers must never embed
   * secret values in the command array — pass secrets via stdin instead.
   */
  exec(
    resourceId: string,
    command: string[],
    timeoutSec: number,
    stdin?: string,
  ): Promise<ExecResult>;

  /** Stop / suspend the resource. */
  stop(resourceId: string): Promise<void>;

  /** Start / resume the resource. */
  start(resourceId: string): Promise<void>;

  /** Destroy the resource (Fly: machine only; caller handles volume). */
  destroy(resourceId: string, force?: boolean): Promise<void>;

  /** Query current status string. */
  getStatus(resourceId: string): Promise<string>;

  /** Update the running image. Fly: full machine config update; Zeabur: updateServiceImage. */
  updateImage(resourceId: string, imageRef: string): Promise<void>;
}
