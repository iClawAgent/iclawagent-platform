import { Hono } from "hono";
import { getSupabase, getRedis } from "../env.js";

export const healthRouter = new Hono();

healthRouter.get("/healthz", (c) => c.text("ok"));

healthRouter.get("/readyz", async (c) => {
  try {
    const db = getSupabase();
    const { error } = await db.from("instances").select("id").limit(1);
    if (error) throw new Error("supabase_unavailable");

    const redis = getRedis();
    await redis.ping();

    return c.json({ status: "ready" });
  } catch {
    return c.json({ status: "not_ready" }, 503);
  }
});
