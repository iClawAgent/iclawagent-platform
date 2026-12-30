// Startup env validation for portal-api.
//
// Extracted from index.ts so tests can import and exercise the REAL validation
// logic instead of duplicating the required-vars list and the missing-filter
// (which would silently drift from production). index.ts has import-time side
// effects (it builds the Hono app and starts the server), so it cannot be
// imported from a test; this module has none.

export const PORTAL_API_REQUIRED_ENV = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "ENCRYPTION_MASTER_KEY",
  "ORCHESTRATOR_INTERNAL_URL",
  "ORCHESTRATOR_INTERNAL_TOKEN",
  // D5: GOG OAuth token-exchange invariant — TOKEN_CALLBACK_BASE_URL must equal the same public
  // base in all three services (portal-api, orchestrator, sidecar). SIDECAR_ADMIN_TOKEN is a
  // per-instance sidecar var, not a portal-api startup var.
  "TOKEN_CALLBACK_BASE_URL",
] as const;

/** Pure: returns the required env vars that are missing/empty. No side effects. */
export function missingRequiredEnv(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return PORTAL_API_REQUIRED_ENV.filter((k) => !env[k]);
}

/** Validates required env at startup; logs and exits(1) if any are missing. */
export function validateEnv(): void {
  const missing = missingRequiredEnv();
  if (missing.length > 0) {
    console.error(`[portal-api] FATAL: Missing env vars: ${missing.join(", ")}`);
    process.exit(1);
  }
}
