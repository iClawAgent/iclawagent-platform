import { Hono } from "hono";
import { REDIS_KEYS } from "@iclawagent/shared";
import { getRedis } from "../env.js";

// Lua script: atomically get and delete in one round-trip.
const EXCHANGE_SCRIPT_GOG = `
local val = redis.call('GET', KEYS[1])
if val == false then return nil end
redis.call('DEL', KEYS[1])
return val
`;

interface GogSetupTokenEntry {
  instanceId: string;
  sidecarAdminToken: string;
  payload: unknown;
  expiresAt: number;
}

interface SkillsAdminActionTokenEntry {
  instanceId: string;
  sidecarAdminToken: string;
  method: string;
  path: string;
  payload: unknown;
  expiresAt: number;
}

export const sidecarRouter = new Hono();

// ─── GET /sidecar/skills/bird/setup-token/:token ───────────────────────────
//
// Called by the sidecar (not the member browser) to redeem a one-time bird
// setup token. Auth is via X-Sidecar-Admin-Token which must match the value
// stored in Redis for this token. No member JWT and no INTERNAL_SERVICE_TOKEN
// are required here — the Redis-bound admin token is the only auth.
//
// Atomic exchange via Lua eval: get+delete in one operation so two concurrent
// redeems cannot both succeed.

// Lua script: atomically get and delete in one round-trip.
const EXCHANGE_SCRIPT = `
local val = redis.call('GET', KEYS[1])
if val == false then return nil end
redis.call('DEL', KEYS[1])
return val
`;

interface BirdSetupTokenEntry {
  authToken: string;
  ct0: string;
  instanceId: string;
  sidecarAdminToken: string;
  expiresAt: number;
}

sidecarRouter.get("/sidecar/skills/bird/setup-token/:token", async (c) => {
  const token = c.req.param("token");
  const instanceId = c.req.query("instanceId") ?? "";
  const providedAdminToken = c.req.header("X-Sidecar-Admin-Token") ?? "";

  if (!token || !instanceId || !providedAdminToken) {
    return c.json({ error: "missing_params" }, 400);
  }

  let redis;
  try {
    redis = getRedis();
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  const key = `${REDIS_KEYS.birdSetupToken}${token}`;
  let raw: string | BirdSetupTokenEntry | null;
  try {
    raw = await redis.eval(EXCHANGE_SCRIPT, [key], []) as string | BirdSetupTokenEntry | null;
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  if (!raw) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  let entry: BirdSetupTokenEntry;
  try {
    entry = typeof raw === "string" ? JSON.parse(raw) as BirdSetupTokenEntry : raw;
  } catch {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  // All three conditions must match. Return 401 for any mismatch — never
  // reveal which part failed to avoid oracle attacks.
  if (
    entry.instanceId !== instanceId ||
    entry.sidecarAdminToken !== providedAdminToken ||
    Date.now() > entry.expiresAt
  ) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  return c.json({ authToken: entry.authToken, ct0: entry.ct0 });
});

// ─── GET /sidecar/skills/gog/setup-token/:token ───────────────────────────
//
// Called by the sidecar (not the member browser) to redeem a one-time gog
// setup token. Auth is via Authorization: Bearer <SIDECAR_ADMIN_TOKEN>.
// No member JWT and no INTERNAL_SERVICE_TOKEN required here.
// Atomic exchange: get+delete in one operation so two concurrent redeems cannot both succeed.

sidecarRouter.get("/sidecar/skills/gog/setup-token/:token", async (c) => {
  const token = c.req.param("token");
  const instanceId = c.req.query("instanceId") ?? "";
  const authHeader = c.req.header("Authorization") ?? "";
  const providedAdminToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

  if (!token || !instanceId || !providedAdminToken) {
    return c.json({ error: "missing_params" }, 400);
  }

  let redis;
  try {
    redis = getRedis();
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  const key = `${REDIS_KEYS.gogSetupToken}${token}`;
  let raw: string | GogSetupTokenEntry | null;
  try {
    raw = await redis.eval(EXCHANGE_SCRIPT_GOG, [key], []) as string | GogSetupTokenEntry | null;
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  if (!raw) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  let entry: GogSetupTokenEntry;
  try {
    entry = typeof raw === "string" ? JSON.parse(raw) as GogSetupTokenEntry : raw;
  } catch {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  // All three conditions must match. Return 401 for any mismatch.
  if (
    entry.instanceId !== instanceId ||
    entry.sidecarAdminToken !== providedAdminToken ||
    Date.now() > entry.expiresAt
  ) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  return c.json({ payload: entry.payload });
});

// ─── GET /sidecar/skills/admin-action-token/:token ─────────────────────────
//
// Called by the sidecar to redeem a one-time generic Skills admin action token.
// This keeps the raw sidecar admin token and action payload out of Zeabur
// executeCommand argv. Auth is the sidecar's own X-Sidecar-Admin-Token,
// validated against the Redis-bound token entry.

sidecarRouter.get("/sidecar/skills/admin-action-token/:token", async (c) => {
  const token = c.req.param("token");
  const instanceId = c.req.query("instanceId") ?? "";
  const providedAdminToken = c.req.header("X-Sidecar-Admin-Token") ?? "";

  if (!token || !instanceId || !providedAdminToken) {
    return c.json({ error: "missing_params" }, 400);
  }

  let redis;
  try {
    redis = getRedis();
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  const key = `${REDIS_KEYS.skillsAdminActionToken}${token}`;
  let raw: string | SkillsAdminActionTokenEntry | null;
  try {
    raw = await redis.eval(EXCHANGE_SCRIPT, [key], []) as string | SkillsAdminActionTokenEntry | null;
  } catch {
    return c.json({ error: "service_unavailable" }, 503);
  }

  if (!raw) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  let entry: SkillsAdminActionTokenEntry;
  try {
    entry = typeof raw === "string" ? JSON.parse(raw) as SkillsAdminActionTokenEntry : raw;
  } catch {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  if (
    entry.instanceId !== instanceId ||
    entry.sidecarAdminToken !== providedAdminToken ||
    Date.now() > entry.expiresAt
  ) {
    return c.json({ error: "invalid_or_expired_token" }, 401);
  }

  return c.json({
    method: entry.method,
    path: entry.path,
    payload: entry.payload,
  });
});
