import { Hono, type Context } from "hono";
import { PAIRING_LIMITS } from "@iclawagent/shared";
import type {
  PortalPairingCreateRequest,
  PortalPairingCreateResponse,
  PortalPairingStatusResponse,
  PortalPairingDeviceListResponse,
  PortalPairingDeviceRevokeRequest,
} from "@iclawagent/shared";
import * as orch from "../services/orchestrator-client.js";
import { OrchestratorPairingError } from "../services/orchestrator-client.js";
import { getOwnedInstance, OwnershipError } from "../lib/ownership.js";

export const mobilePairingRouter = new Hono();

class PairingNotRunningError extends Error {
  readonly status = 409;
  constructor() {
    super("instance_not_running");
  }
}

/** Ownership + running-state guard shared by every mobile-pairing route (Edge Case 5b/5c). */
async function requireOwnedRunningInstance(instanceId: string, userId: string): Promise<void> {
  const instance = await getOwnedInstance(instanceId, userId);
  if (instance.status !== "running") {
    throw new PairingNotRunningError();
  }
}

function guardErrorResponse(c: Context, err: unknown) {
  if (err instanceof OwnershipError) return c.json({ error: "not_found" }, 404);
  if (err instanceof PairingNotRunningError) {
    return c.json({ error: { code: "instance_not_running" } }, 409);
  }
  console.error(
    "[portal-api] mobile-pairing ownership/running check failed:",
    err instanceof Error ? err.message : err,
  );
  return c.json({ error: "internal_server_error" }, 500);
}

function pairingErrorStatus(status: number): 403 | 409 | 502 | 503 {
  if (status === 403) return 403;
  if (status === 409) return 409;
  if (status === 503) return 503;
  return 502;
}

function pairingErrorResponse(c: Context, err: unknown) {
  if (err instanceof OrchestratorPairingError) {
    return c.json({ error: { code: err.code } }, pairingErrorStatus(err.status));
  }
  // MANDATORY (Edge Case 11): never log err.message here — a relay failure
  // can wrap a sidecar response body carrying the bootstrapToken.
  console.error("[portal-api] mobile-pairing relay failed");
  return c.json({ error: { code: "pairing_failed" } }, 502);
}

/**
 * FR-2 / AC-2.2 connected-detection diff (P0 central behavior).
 * `baselineNodeIds` is the client-supplied snapshot captured at generate time;
 * `currentNodeIds` is the live (already cli-filtered) device list. Any current
 * id absent from the baseline means a new mobile device connected.
 */
export function pairingConnectedFromDiff(
  baselineNodeIds: readonly string[],
  currentNodeIds: readonly string[],
): boolean {
  const baseline = new Set(baselineNodeIds);
  return currentNodeIds.some((id) => !baseline.has(id));
}

// ---------------------------------------------------------------------------
// Best-effort, in-memory, per-replica rate limiting (NOT the pairing data
// itself — baseline/expiry stay client-held and stateless). If portal-api is
// ever scaled to multiple replicas and this must become authoritative, move
// it to the existing Redis — out of MVP scope.
// ---------------------------------------------------------------------------

const GENERATE_DEBOUNCE_MS = PAIRING_LIMITS.generateDebounceMs;
const STATUS_MIN_INTERVAL_MS = PAIRING_LIMITS.statusMinIntervalMs;

const lastGenerateAt = new Map<string, number>();
const lastStatusAt = new Map<string, number>();

function allowWithMinInterval(store: Map<string, number>, key: string, minIntervalMs: number): boolean {
  const now = Date.now();
  const last = store.get(key);
  if (last !== undefined && now - last < minIntervalMs) {
    return false;
  }
  store.set(key, now);
  return true;
}

// ─── POST /workspace/mobile-pairing/setup-code ───────────────────────────────

mobilePairingRouter.post("/workspace/mobile-pairing/setup-code", async (c) => {
  const user = c.get("user");
  let body: Partial<PortalPairingCreateRequest> = {};
  try {
    body = await c.req.json<PortalPairingCreateRequest>();
  } catch {
    // handled by the instanceId check below
  }
  const instanceId = body.instanceId;
  if (!instanceId) return c.json({ error: "instanceId is required" }, 400);

  try {
    await requireOwnedRunningInstance(instanceId, user.id);
  } catch (err) {
    return guardErrorResponse(c, err);
  }

  if (!allowWithMinInterval(lastGenerateAt, `${user.id}:${instanceId}`, GENERATE_DEBOUNCE_MS)) {
    return c.json({ error: "rate_limited" }, 429);
  }

  try {
    const result = await orch.pairingSetupCode(instanceId);
    const response: PortalPairingCreateResponse = {
      instanceId,
      setupCode: result.setupCode,
      expiresAt: result.expiresAt,
      baselineNodeIds: result.baselineNodeIds,
    };
    return c.json(response);
  } catch (err) {
    return pairingErrorResponse(c, err);
  }
});

// ─── GET /workspace/mobile-pairing/status ────────────────────────────────────

mobilePairingRouter.get("/workspace/mobile-pairing/status", async (c) => {
  const user = c.get("user");
  const instanceId = c.req.query("instanceId");
  const expiresAt = c.req.query("expiresAt");
  const baselineParam = c.req.query("baselineNodeIds") ?? "";
  if (!instanceId || !expiresAt) {
    return c.json({ error: "instanceId and expiresAt are required" }, 400);
  }
  const baselineNodeIds = baselineParam.split(",").filter(Boolean);

  try {
    await requireOwnedRunningInstance(instanceId, user.id);
  } catch (err) {
    return guardErrorResponse(c, err);
  }

  // DEC-6 / AC-2.4: stateless expiry short-circuit — no gateway call needed.
  if (Date.now() >= Date.parse(expiresAt)) {
    const response: PortalPairingStatusResponse = { status: "expired" };
    return c.json(response);
  }

  if (!allowWithMinInterval(lastStatusAt, `${user.id}:${instanceId}`, STATUS_MIN_INTERVAL_MS)) {
    return c.json({ error: "rate_limited" }, 429);
  }

  try {
    const { devices } = await orch.pairingDevices(instanceId);
    const currentNodeIds = devices.map((d) => d.id);
    const connected = pairingConnectedFromDiff(baselineNodeIds, currentNodeIds);
    const response: PortalPairingStatusResponse = { status: connected ? "connected" : "waiting" };
    return c.json(response);
  } catch (err) {
    return pairingErrorResponse(c, err);
  }
});

// ─── GET /workspace/mobile-pairing/devices ───────────────────────────────────

mobilePairingRouter.get("/workspace/mobile-pairing/devices", async (c) => {
  const user = c.get("user");
  const instanceId = c.req.query("instanceId");
  if (!instanceId) return c.json({ error: "instanceId is required" }, 400);

  try {
    await requireOwnedRunningInstance(instanceId, user.id);
  } catch (err) {
    return guardErrorResponse(c, err);
  }

  try {
    const result = await orch.pairingDevices(instanceId);
    const response: PortalPairingDeviceListResponse = { devices: result.devices };
    return c.json(response);
  } catch (err) {
    return pairingErrorResponse(c, err);
  }
});

// ─── POST /workspace/mobile-pairing/revoke ───────────────────────────────────

mobilePairingRouter.post("/workspace/mobile-pairing/revoke", async (c) => {
  const user = c.get("user");
  let body: Partial<PortalPairingDeviceRevokeRequest> = {};
  try {
    body = await c.req.json<PortalPairingDeviceRevokeRequest>();
  } catch {
    // handled by the field checks below
  }
  const { instanceId, deviceId } = body;
  if (!instanceId || !deviceId) {
    return c.json({ error: "instanceId and deviceId are required" }, 400);
  }

  try {
    await requireOwnedRunningInstance(instanceId, user.id);
  } catch (err) {
    return guardErrorResponse(c, err);
  }

  try {
    const result = await orch.pairingRevoke(instanceId, deviceId);
    return c.json(result);
  } catch (err) {
    return pairingErrorResponse(c, err);
  }
});
