/**
 * PaymentRouter — Region-based payment provider routing.
 * Detects user region and routes to Paddle (global) or NewebPay (Taiwan).
 * Phase 1: Only Paddle is fully implemented; NewebPay is a stub.
 */

export type PaymentProvider = "paddle" | "newebpay";
export type PaymentRegion = "TW" | "GLOBAL";

/**
 * Detect region from client IP (X-Forwarded-For) or account locale.
 * In Phase 1, we do a simple check; Phase 2 will use a GeoIP database.
 */
export function detectRegion(
  ip: string | undefined,
  accountLocale?: string,
): PaymentRegion {
  // Account-level locale takes precedence
  if (accountLocale === "TW" || accountLocale === "zh-TW") return "TW";

  // Simple IP-based heuristic for demo; production should use GeoIP
  // Taiwan IP ranges are not trivially enumerable, so we rely on
  // the Fly-Region header or X-Country header if set by CDN/proxy
  return "GLOBAL";
}

/**
 * Resolve the payment provider based on detected region.
 * Allows manual override by the user (hybrid routing strategy).
 */
export function resolveProvider(
  region: PaymentRegion,
  userOverride?: PaymentProvider,
): PaymentProvider {
  if (userOverride) return userOverride;
  return region === "TW" ? "newebpay" : "paddle";
}
