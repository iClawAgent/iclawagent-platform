import type {
  InstanceRow,
  OrchestratorPairingSetupCodeResponse,
  OrchestratorPairingDeviceListResponse,
  OrchestratorPairingDeviceRevokeResponse,
  PairingDevice,
  PairingErrorCode,
} from "@iclawagent/shared";
import { SidecarHttpError } from "../lib/sidecar-http-error.js";

type CallSidecarFn = (
  instance: InstanceRow,
  method: string,
  path: string,
  payload?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

/**
 * Domain error for the mobile-pairing relay. `status` carries the HTTP status
 * the orchestrator route should respond with — see the Error-propagation
 * contract in the handoff plan.
 */
export class PairingRelayError extends Error {
  readonly code: PairingErrorCode;
  readonly status: 403 | 409 | 502 | 503;
  constructor(code: PairingErrorCode, status: 403 | 409 | 502 | 503, cause?: unknown) {
    super(code);
    this.name = "PairingRelayError";
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause as Error;
  }
}

// Above the sidecar's own CMD_TIMEOUT_MS (35s) so the orchestrator does not
// give up on the relay before the sidecar's in-container gateway CLI call does.
const PAIRING_RELAY_TIMEOUT_MS = 40_000;

function requireRunning(instance: InstanceRow): void {
  if (instance.status !== "running") {
    throw new PairingRelayError("instance_not_running", 409);
  }
}

/**
 * Derive the wss:// URL the phone dials from `instances.public_endpoint`.
 * DEC-3: port is intentionally dropped — Zeabur exposes only 443 publicly, so
 * the phone always connects on the implicit default port. Legacy Fly rows
 * (public_endpoint NULL) and any non-Zeabur provider are rejected here too
 * (Edge Case 2).
 */
export function derivePublicWssUrl(instance: InstanceRow): string {
  if ((instance.provider ?? "flyio") !== "zeabur" || !instance.public_endpoint) {
    throw new PairingRelayError("public_endpoint_missing", 409);
  }
  let url: URL;
  try {
    url = new URL(instance.public_endpoint);
  } catch (err) {
    throw new PairingRelayError("public_endpoint_missing", 409, err);
  }
  if (url.protocol !== "https:") {
    throw new PairingRelayError("public_endpoint_missing", 409);
  }
  return `wss://${url.hostname}`;
}

interface PairingEnvelope {
  ok?: boolean;
  code?: PairingErrorCode;
  [key: string]: unknown;
}

/**
 * Relay a `/admin/pairing/*` call through the existing sidecar relay and
 * unwrap its `{ ok, ... }` envelope. Never logs the raw response body or the
 * raw relay-failure message (Edge Case 11 — the response can carry the
 * bootstrapToken on Zeabur's exec stdout path).
 */
async function relay<T>(
  instance: InstanceRow,
  callSidecar: CallSidecarFn,
  method: string,
  path: string,
  payload: unknown,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await callSidecar(instance, method, path, payload, PAIRING_RELAY_TIMEOUT_MS);
  } catch (err) {
    // The sidecar answering with a non-2xx means the container IS up — an
    // HTTP-level fault (e.g. admin-token drift) must not be misdiagnosed as
    // "start your instance".
    if (err instanceof SidecarHttpError) {
      throw new PairingRelayError("pairing_failed", 502, err);
    }
    // A transport/exec failure on a row still marked "running" most likely
    // means the container/gateway is actually down — status can be stale (Edge 5b).
    throw new PairingRelayError("instance_not_running", 503, err);
  }

  const envelope = raw as PairingEnvelope;
  if (envelope?.ok === false) {
    const code = envelope.code ?? "pairing_failed";
    const status = code === "cli_device_protected" ? 403 : 502;
    throw new PairingRelayError(code, status);
  }
  return raw as T;
}

export async function generateSetupCode(
  instance: InstanceRow,
  callSidecar: CallSidecarFn,
): Promise<OrchestratorPairingSetupCodeResponse> {
  requireRunning(instance);
  const publicWssUrl = derivePublicWssUrl(instance);
  const result = await relay<{ setupCode: string; expiresAt: string; baselineNodeIds: string[] }>(
    instance,
    callSidecar,
    "POST",
    "/admin/pairing/setup-code",
    { publicWssUrl },
  );
  return {
    setupCode: result.setupCode,
    expiresAt: result.expiresAt,
    baselineNodeIds: result.baselineNodeIds,
  };
}

export async function listDevices(
  instance: InstanceRow,
  callSidecar: CallSidecarFn,
): Promise<OrchestratorPairingDeviceListResponse> {
  requireRunning(instance);
  // Same pairable precondition as generateSetupCode (Edge Case 2): pairing is
  // Zeabur-only; legacy Fly rows must fail consistently on every endpoint
  // instead of falling into the dead Fly fetch branch.
  derivePublicWssUrl(instance);
  const result = await relay<{ devices: PairingDevice[] }>(
    instance,
    callSidecar,
    "GET",
    "/admin/pairing/devices",
    undefined,
  );
  return { devices: result.devices };
}

export async function revokeDevice(
  instance: InstanceRow,
  callSidecar: CallSidecarFn,
  deviceId: string,
): Promise<OrchestratorPairingDeviceRevokeResponse> {
  requireRunning(instance);
  // Same pairable precondition as generateSetupCode (Edge Case 2).
  derivePublicWssUrl(instance);
  await relay<Record<string, never>>(
    instance,
    callSidecar,
    "POST",
    "/admin/pairing/revoke",
    { deviceId },
  );
  return { ok: true };
}
