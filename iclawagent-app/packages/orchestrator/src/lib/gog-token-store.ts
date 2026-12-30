/**
 * Redis-backed one-time token store for gog skill setup credential relay.
 *
 * Problem: Zeabur executeCommand puts any data in exec argv, which is logged.
 * Solution: Orchestrator stores the secret payload in Redis keyed by UUID (TTL 300s),
 * passes only the UUID to the sidecar via exec. Sidecar exchanges the UUID
 * (+ its own admin token for auth) over HTTPS to receive the payload without
 * secrets ever appearing in exec argv.
 *
 * Tokens are single-use (deleted atomically on exchange), expire after 5 minutes,
 * and the matching sidecarAdminToken is required — so a leaked UUID alone is
 * insufficient.
 */

import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../env.js";

interface GogSetupTokenEntry {
  instanceId: string;
  sidecarAdminToken: string;
  payload: unknown;
  expiresAt: number;
}

const GOG_TOKEN_TTL_SEC = 300;

export async function createGogSetupToken(
  instanceId: string,
  sidecarAdminToken: string,
  payload: unknown,
): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = Date.now() + GOG_TOKEN_TTL_SEC * 1000;
  const entry: GogSetupTokenEntry = { instanceId, sidecarAdminToken, payload, expiresAt };
  const redis = getRedis();
  await redis.set(
    `${REDIS_KEYS.gogSetupToken}${token}`,
    JSON.stringify(entry),
    { ex: GOG_TOKEN_TTL_SEC },
  );
  return token;
}

// Lua script for atomic get+delete (single-use exchange).
const EXCHANGE_SCRIPT = `
local val = redis.call('GET', KEYS[1])
if val == false then return nil end
redis.call('DEL', KEYS[1])
return val
`;

export async function consumeGogSetupToken(
  token: string,
): Promise<{ instanceId: string; sidecarAdminToken: string; payload: unknown } | null> {
  const redis = getRedis();
  const key = `${REDIS_KEYS.gogSetupToken}${token}`;
  const raw = await redis.eval(EXCHANGE_SCRIPT, [key], []) as string | GogSetupTokenEntry | null;
  if (!raw) return null;

  let entry: GogSetupTokenEntry;
  try {
    entry = typeof raw === "string" ? JSON.parse(raw) as GogSetupTokenEntry : raw;
  } catch {
    return null;
  }

  if (Date.now() > entry.expiresAt) return null;

  return { instanceId: entry.instanceId, sidecarAdminToken: entry.sidecarAdminToken, payload: entry.payload };
}
