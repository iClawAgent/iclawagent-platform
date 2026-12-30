import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../env.js";

interface SidecarAdminActionTokenEntry {
  instanceId: string;
  sidecarAdminToken: string;
  method: string;
  path: string;
  payload: unknown;
  expiresAt: number;
}

const SIDECAR_ADMIN_ACTION_TOKEN_TTL_SEC = 300;

export async function createSidecarAdminActionToken(args: {
  instanceId: string;
  sidecarAdminToken: string;
  method: string;
  path: string;
  payload?: unknown;
}): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = Date.now() + SIDECAR_ADMIN_ACTION_TOKEN_TTL_SEC * 1000;
  const entry: SidecarAdminActionTokenEntry = {
    instanceId: args.instanceId,
    sidecarAdminToken: args.sidecarAdminToken,
    method: args.method,
    path: args.path,
    payload: args.payload ?? null,
    expiresAt,
  };
  const redis = getRedis();
  await redis.set(
    `${REDIS_KEYS.skillsAdminActionToken}${token}`,
    JSON.stringify(entry),
    { ex: SIDECAR_ADMIN_ACTION_TOKEN_TTL_SEC },
  );
  return token;
}

export const createSkillsAdminActionToken = createSidecarAdminActionToken;
