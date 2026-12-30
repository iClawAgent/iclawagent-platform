import type { PortalPairingStatus } from "@iclawagent/shared";

export interface PairingPollDecisionInput {
  /** Server-reported status from the last `GET /workspace/mobile-pairing/status` poll. */
  status: PortalPairingStatus;
  now: number;
  /** Client-held expiry (DEC-1: mirrors the gateway's hardcoded 10-min bootstrapToken TTL). */
  expiresAt: string;
}

export interface PairingPollDecision {
  next: "continue" | "stop";
  display: PortalPairingStatus;
}

/**
 * Pure poll stop-condition for the mobile-pairing status loop (FR-2 / AC-2.4).
 *
 * (a) `now >= expiresAt` stops WITHOUT issuing another request — call this
 *     before each poll tick so an expired code never triggers one more
 *     ~30s Zeabur exec.
 * (b) A terminal server `status` ("connected" | "expired") stops the loop.
 * (c) Otherwise the loop continues waiting.
 *
 * The node-set diff that PRODUCES "connected" vs "waiting" runs server-side
 * in portal-api (`pairingConnectedFromDiff`) — this function only interprets
 * the already-computed status plus the client-held expiry.
 */
export function pairingPollDecision({
  status,
  now,
  expiresAt,
}: PairingPollDecisionInput): PairingPollDecision {
  if (now >= Date.parse(expiresAt)) {
    return { next: "stop", display: "expired" };
  }
  if (status === "connected" || status === "expired") {
    return { next: "stop", display: status };
  }
  return { next: "continue", display: "waiting" };
}

/**
 * Ms remaining before Regenerate is allowed again (AC-3.2). Mirrors
 * portal-api's server-side generate debounce (`PAIRING_LIMITS.generateDebounceMs`)
 * so the button disables during the window instead of surfacing the 429 as a
 * failure. `lastGenerateAt === null` means no code was generated yet.
 */
export function regenerateCooldownMsRemaining(
  lastGenerateAt: number | null,
  now: number,
  debounceMs: number,
): number {
  if (lastGenerateAt === null) return 0;
  return Math.max(0, lastGenerateAt + debounceMs - now);
}
