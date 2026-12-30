export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}

/**
 * Extracts a flat machine-readable error code from an API error response body.
 *
 * Most portal-api routes return `{ error: "some_code" }` (flat string), but a
 * few (e.g. `/workspace/mobile-pairing/*`, per the Error-propagation contract
 * in the mobile-app-binding plan) return `{ error: { code: "some_code" } }`
 * for domain-specific errors relayed from the orchestrator. This helper
 * accepts both shapes so `ApiError.code` is always a flat string that callers
 * can compare with `===`, regardless of which shape the route used.
 *
 * Kept in its own module (no `@/`-aliased imports) so it stays a pure,
 * directly unit-testable function — `api.ts` pulls in `@/lib/supabase/client`,
 * which is out of reach for a plain vitest `.test.ts` in this repo.
 */
export function extractErrorCode(body: unknown): string {
  const error = (body as { error?: unknown } | null | undefined)?.error;
  if (typeof error === "string") return error;
  if (
    error &&
    typeof error === "object" &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return "unknown_error";
}
