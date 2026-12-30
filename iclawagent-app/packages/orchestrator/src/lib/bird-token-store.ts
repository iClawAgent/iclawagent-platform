/**
 * Redis-backed one-time token store for bird setup credential relay.
 *
 * Problem: Zeabur executeCommand puts any data in exec argv, which is logged.
 * Solution: Orchestrator stores credentials in Redis keyed by UUID (TTL 300s),
 * passes only the UUID to the sidecar via exec. Sidecar exchanges the UUID
 * (+ its own admin token for auth) over HTTPS to receive credentials without
 * them ever appearing in exec argv.
 *
 * Tokens are single-use (deleted atomically on exchange), expire after 5 minutes,
 * and require the matching sidecarAdminToken to exchange — so a leaked UUID alone
 * is insufficient.
 */

import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../env.js";

interface BirdSetupTokenEntry {
  authToken: string;
  ct0: string;
  instanceId: string;
  sidecarAdminToken: string;
  expiresAt: number;
}

const BIRD_TOKEN_TTL_SEC = 300;

export async function createBirdSetupToken(
  instanceId: string,
  sidecarAdminToken: string,
  authToken: string,
  ct0: string,
): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = Date.now() + BIRD_TOKEN_TTL_SEC * 1000;
  const entry: BirdSetupTokenEntry = { authToken, ct0, instanceId, sidecarAdminToken, expiresAt };
  const redis = getRedis();
  await redis.set(
    `${REDIS_KEYS.birdSetupToken}${token}`,
    JSON.stringify(entry),
    { ex: BIRD_TOKEN_TTL_SEC },
  );
  return token;
}

// Lua script for atomic get+delete (single-use exchange).
// Returns the serialised entry JSON or nil if key doesn't exist.
const EXCHANGE_SCRIPT = `
local val = redis.call('GET', KEYS[1])
if val == false then return nil end
redis.call('DEL', KEYS[1])
return val
`;

export async function exchangeBirdSetupToken(
  token: string,
  instanceId: string,
  sidecarAdminToken: string,
): Promise<{ authToken: string; ct0: string } | null> {
  const redis = getRedis();
  const key = `${REDIS_KEYS.birdSetupToken}${token}`;
  const raw = await redis.eval(EXCHANGE_SCRIPT, [key], []) as string | BirdSetupTokenEntry | null;
  if (!raw) return null;

  let entry: BirdSetupTokenEntry;
  try {
    entry = typeof raw === "string" ? JSON.parse(raw) as BirdSetupTokenEntry : raw;
  } catch {
    return null;
  }

  if (entry.instanceId !== instanceId) return null;
  if (entry.sidecarAdminToken !== sidecarAdminToken) return null;
  if (Date.now() > entry.expiresAt) return null;

  return { authToken: entry.authToken, ct0: entry.ct0 };
}
