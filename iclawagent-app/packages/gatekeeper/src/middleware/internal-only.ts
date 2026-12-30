import type { Context, Next } from "hono";

/**
 * Defence-in-depth guard for internal-only routes (Reply Proxy).
 *
 * On Fly.io, requests arriving through the public HTTP proxy carry
 * `Fly-Client-IP` and `X-Forwarded-For` headers. Internal 6PN traffic
 * bypasses the proxy entirely so these headers are absent.
 *
 * Two-layer check:
 *   1. Reject if Fly-Client-IP is present (set by Fly edge proxy)
 *   2. Reject if X-Forwarded-For is present (general reverse-proxy indicator)
 */
export async function internalOnly(
  c: Context,
  next: Next,
): Promise<Response | void> {
  const flyClientIp = c.req.header("fly-client-ip");
  const xForwardedFor = c.req.header("x-forwarded-for");

  if (flyClientIp || xForwardedFor) {
    console.warn(
      `[gk] Blocked external request to internal route: ` +
        `Fly-Client-IP=${flyClientIp ?? "n/a"} ` +
        `XFF=${xForwardedFor ?? "n/a"} ` +
        `path=${c.req.path}`,
    );
    return c.json({ error: "forbidden" }, 403);
  }
  await next();
}
