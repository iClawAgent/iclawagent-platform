import type {
  InstanceProvisionProgress,
  ProvisioningStage,
} from "@iclawagent/shared";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../env.js";

const PROVISION_PROGRESS_TTL_SEC = 24 * 60 * 60;

const STAGE_DEFAULTS: Record<
  ProvisioningStage,
  Pick<
    InstanceProvisionProgress,
    "progressPercent" | "statusMessage" | "etaSec" | "errorCode"
  >
> = {
  queued: {
    progressPercent: 10,
    statusMessage: "Queueing the workspace request.",
    etaSec: 95,
    errorCode: null,
  },
  creating_volume: {
    progressPercent: 18,
    statusMessage: "Allocating workspace storage.",
    etaSec: 90,
    errorCode: null,
  },
  creating_machine: {
    progressPercent: 25,
    statusMessage: "Creating the workspace machine.",
    etaSec: 85,
    errorCode: null,
  },
  creating_service: {
    progressPercent: 25,
    statusMessage: "Creating the workspace service.",
    etaSec: 60,
    errorCode: null,
  },
  waiting_for_machine: {
    progressPercent: 35,
    statusMessage: "Waiting for the workspace machine to start.",
    etaSec: 75,
    errorCode: null,
  },
  patching_config: {
    progressPercent: 65,
    statusMessage: "Applying workspace configuration.",
    etaSec: 45,
    errorCode: null,
  },
  onboarding_openclaw: {
    progressPercent: 82,
    statusMessage: "Starting OpenClaw and finishing first-run setup.",
    etaSec: 25,
    errorCode: null,
  },
  syncing_auth: {
    progressPercent: 92,
    statusMessage: "Syncing authentication and workspace settings.",
    etaSec: 15,
    errorCode: null,
  },
  ready: {
    progressPercent: 100,
    statusMessage: "Workspace ready.",
    etaSec: 0,
    errorCode: null,
  },
  failed: {
    progressPercent: 88,
    statusMessage: "Workspace setup stopped before it finished.",
    etaSec: null,
    errorCode: "provision_failed",
  },
};

interface SetProvisionProgressOptions {
  errorCode?: string | null;
  etaSec?: number | null;
  finishedAt?: string | null;
  progressPercent?: number;
  startedAt: string;
  statusMessage?: string;
}

export async function setProvisionProgress(
  instanceId: string,
  stage: ProvisioningStage,
  options: SetProvisionProgressOptions,
): Promise<void> {
  const defaults = STAGE_DEFAULTS[stage];
  const updatedAt = new Date().toISOString();
  const progress: InstanceProvisionProgress = {
    stage,
    progressPercent:
      options.progressPercent === undefined
        ? defaults.progressPercent
        : Math.max(0, Math.min(100, Math.round(options.progressPercent))),
    statusMessage: options.statusMessage ?? defaults.statusMessage,
    etaSec: options.etaSec === undefined ? defaults.etaSec : options.etaSec,
    errorCode:
      options.errorCode === undefined ? defaults.errorCode : options.errorCode,
    startedAt: options.startedAt,
    finishedAt: options.finishedAt ?? null,
    updatedAt,
  };

  const redis = getRedis();
  await redis.set(
    `${REDIS_KEYS.instanceProvisionProgress}${instanceId}`,
    JSON.stringify(progress),
    { ex: PROVISION_PROGRESS_TTL_SEC },
  );
}
