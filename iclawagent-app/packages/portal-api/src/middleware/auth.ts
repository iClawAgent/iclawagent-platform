import { createMiddleware } from "hono/factory";
import { getSupabase } from "../env.js";

export interface AuthUser {
  id: string;
  email: string;
  user_metadata?: {
    avatar_url?: string;
    full_name?: string;
    name?: string;
    picture?: string;
  };
}

declare module "hono" {
  interface ContextVariableMap {
    user: AuthUser;
  }
}

/**
 * Supabase Auth JWT verification middleware.
 * Extracts the Bearer token from Authorization header,
 * verifies it against Supabase Auth, and sets `c.var.user`.
 */
export const authMiddleware = createMiddleware(async (c, next) => {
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
    error,
  } = await db.auth.getUser(token);

  if (error || !user) {
    return c.json({ error: "invalid_token" }, 401);
  }

  c.set("user", {
    id: user.id,
    email: user.email ?? "",
    user_metadata: user.user_metadata,
  });
  await next();
});
