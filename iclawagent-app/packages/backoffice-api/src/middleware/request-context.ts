import { randomUUID } from "node:crypto";
import { createMiddleware } from "hono/factory";

/**
 * Per-request correlation context used by the audit writer (and available for
 * general observability). Net-new middleware — no request-id/IP normalization
 * existed before this (handoff plan "Current System").
 *
 * D13: `ipAddress` is always `null` in Phase 1. The connecting IP on Zeabur is
 * a proxy hop, so a raw `x-forwarded-for` value is spoofable; a vetted
 * trusted-proxy hop-count normalization policy is a follow-up, not implemented
 * here. This middleware MUST NEVER log request bodies.
 */
export interface RequestContext {
  requestId: string;
  sessionId: string | null;
  ipAddress: null;
  userAgent: string | null;
}

declare module "hono" {
  interface ContextVariableMap {
    requestContext: RequestContext;
  }
}

export const requestContextMiddleware = createMiddleware(async (c, next) => {
  const incoming = c.req.header("x-request-id");
  const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : randomUUID();
  const sessionId = c.req.header("x-session-id") ?? null;
  const userAgent = c.req.header("user-agent") ?? null;

  c.set("requestContext", {
    requestId,
    sessionId,
    ipAddress: null,
    userAgent,
  });
  c.header("x-request-id", requestId);
  await next();
});
