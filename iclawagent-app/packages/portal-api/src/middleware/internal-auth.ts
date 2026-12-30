import { createMiddleware } from "hono/factory";

/**
 * Middleware to authenticate internal service-to-service calls
 * using a shared INTERNAL_SERVICE_TOKEN.
 */
export const internalAuthMiddleware = createMiddleware(async (c, next) => {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  if (!token) {
    return c.json({ error: "internal_auth_not_configured" }, 503);
  }

  const authHeader = c.req.header("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ error: "unauthorized" }, 401);
  }

  const provided = authHeader.slice(7);
  if (provided !== token) {
    return c.json({ error: "forbidden" }, 403);
  }

  await next();
});
