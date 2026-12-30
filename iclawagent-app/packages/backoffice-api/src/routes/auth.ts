import { Hono } from "hono";
import type { UserRow, BackofficeAuthMeResponse } from "@iclawagent/shared";
import { getSupabase } from "../env.js";

export const authRouter = new Hono();

authRouter.get("/auth/me", async (c) => {
  const admin = c.get("admin");
  const db = getSupabase();

  const { data } = await db
    .from("users")
    .select("*")
    .eq("id", admin.id)
    .single();

  const row = data as unknown as UserRow | null;

  const resp: BackofficeAuthMeResponse = {
    id: admin.id,
    email: admin.email,
    role: admin.role,
    createdAt: row?.created_at ?? "",
  };

  return c.json(resp);
});
