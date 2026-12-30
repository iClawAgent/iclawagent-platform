import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import { BACKOFFICE_ACTIONS, RATE_LIMITS, REDIS_KEYS, type UserRow } from "@iclawagent/shared";
import { getSupabase, getRedis } from "../env.js";
import { writeBackofficeAudit } from "../services/audit-log.js";
import type { RequestContext } from "./request-context.js";

export interface AdminUser {
  id: string;
  email: string;
  role: "admin";
}

declare module "hono" {
  interface ContextVariableMap {
    admin: AdminUser;
  }
}

// D8/Decision 9 (resolves former Q3): supabase_user-denied auditing is
// gated by a small hardcoded allowlist of high-risk method+path-prefix
// surfaces, not a per-route risk map. Keep this list short and deliberate.
const HIGH_RISK_DENIAL_SURFACES: ReadonlyArray<{ method: string; pathPrefix: string }> = [
  { method: "PATCH", pathPrefix: "/members/" },
  { method: "POST", pathPrefix: "/bot-bindings/" },
  { method: "POST", pathPrefix: "/instances/" },
  { method: "DELETE", pathPrefix: "/instances/" },
  { method: "POST", pathPrefix: "/zeabur-servers" },
  { method: "PATCH", pathPrefix: "/zeabur-servers/" },
  { method: "POST", pathPrefix: "/waitlist" },
];

function isHighRiskDenialSurface(method: string, path: string): boolean {
  return HIGH_RISK_DENIAL_SURFACES.some(
    (s) => s.method === method && path.startsWith(s.pathPrefix),
  );
}

const { max: DENIAL_AUDIT_MAX, windowSec: DENIAL_AUDIT_WINDOW_SEC } =
  RATE_LIMITS.backofficeAuthDenialAudit;

/**
 * Bound the denial-audit write itself, keyed by the authenticated (but
 * non-admin) Supabase user id. This is the actual write-abuse control for
 * `auditSupabaseUserDenial` — `rateLimiter` in `index.ts` only runs via
 * `next()` AFTER `adminAuthMiddleware` succeeds (never on a 403 branch) and
 * is keyed on `admin.id` (always unset on denial), so it cannot throttle
 * this path. Fail-open on Redis errors, matching `rateLimiter`'s existing
 * convention (a Redis outage does not block auth); the residual risk during
 * a Redis outage is documented in ADR-0002.
 */
async function isDenialAuditRateLimited(supabaseUserId: string): Promise<boolean> {
  try {
    const redis = getRedis();
    const key = `${REDIS_KEYS.backofficeAuthDenialAudit}${supabaseUserId}`;
    const current = await redis.incr(key);
    if (current === 1) {
      await redis.expire(key, DENIAL_AUDIT_WINDOW_SEC);
    }
    return current > DENIAL_AUDIT_MAX;
  } catch (err) {
    console.warn("[admin-auth] Denial-audit rate-limit check failed, allowing write:", err);
    return false;
  }
}

/**
 * Capture a denied Backoffice access attempt as a security event. Fail-open:
 * the writer never throws, so an audit hiccup can never alter the 403
 * response body (no resource-existence disclosure). Write-abuse protection
 * is self-contained here (`isDenialAuditRateLimited`), not delegated to the
 * route-level `rateLimiter`, which cannot see denied requests.
 */
async function auditSupabaseUserDenial(
  c: Context,
  supabaseUserId: string,
  email: string | null,
): Promise<void> {
  if (!isHighRiskDenialSurface(c.req.method, c.req.path)) return;
  const requestContext = c.get("requestContext") as RequestContext | undefined;
  if (!requestContext) return;
  if (await isDenialAuditRateLimited(supabaseUserId)) return;

  await writeBackofficeAudit(
    { type: "supabase_user", userId: null, supabaseUserId, email, role: null },
    {
      action: BACKOFFICE_ACTIONS.AUTH_DENIED,
      outcome: "denied",
      targetType: "route",
      target: { method: c.req.method, path: c.req.path },
      metadata: { reason: "forbidden_not_admin" },
    },
    requestContext,
  );
}

/**
 * Admin auth middleware: verifies Supabase Auth JWT, then checks
 * that the authenticated user exists in the `users` table with role = 'admin'.
 */
export const adminAuthMiddleware = createMiddleware(async (c, next) => {
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return c.json({ error: "missing_authorization" }, 401);
  }

  const token = header.slice(7);
  if (!token) {
    return c.json({ error: "missing_token" }, 401);
  }

  const db = getSupabase();
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser(token);

  if (authError || !user) {
    return c.json({ error: "invalid_token" }, 401);
  }

  const { data: adminRow, error: dbError } = await db
    .from("users")
    .select("*")
    .eq("id", user.id)
    .single();

  if (dbError || !adminRow) {
    // Branch A: authenticated Supabase user with no `users` row at all.
    await auditSupabaseUserDenial(c, user.id, user.email ?? null);
    return c.json({ error: "forbidden_not_admin" }, 403);
  }

  const row = adminRow as unknown as UserRow;
  if (row.role !== "admin") {
    // Branch B: `users` row exists but role != admin. Still audited as
    // actor_type=supabase_user (never actor_type=admin) — the CHECK
    // constraint requires actor_user_id IS NULL for supabase_user rows.
    await auditSupabaseUserDenial(c, user.id, row.email ?? user.email ?? null);
    return c.json({ error: "forbidden_not_admin" }, 403);
  }

  c.set("admin", { id: row.id, email: row.email, role: row.role });
  await next();
});
