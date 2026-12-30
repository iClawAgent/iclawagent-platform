import { Hono } from "hono";
import { getSupabase } from "../env.js";
import { decrypt } from "../services/crypto.js";

export const telegramRouter = new Hono();

interface ByobBotRow {
  member_id: string;
  bot_token_enc: string;
}

/**
 * GET /telegram/byob-token/:botUsername
 *
 * Internal API (6PN only, bearer-auth protected) — returns the decrypted
 * BYOB bot token so the Gatekeeper can refresh its Redis cache when the
 * TTL expires without needing the ENCRYPTION_MASTER_KEY itself.
 */
telegramRouter.get("/telegram/byob-token/:botUsername", async (c) => {
  const botUsername = c.req.param("botUsername");

  const { data, error } = await getSupabase()
    .from("member_telegram_bots")
    .select("member_id, bot_token_enc")
    .eq("bot_username", botUsername)
    .eq("status", "active")
    .single();

  if (error || !data) {
    return c.json({ error: "not_found" }, 404);
  }

  const row = data as unknown as ByobBotRow;

  try {
    const token = decrypt(row.bot_token_enc, row.member_id);
    return c.json({ token });
  } catch (err) {
    console.error(
      `[orchestrator] Failed to decrypt BYOB token for ${botUsername}:`,
      err,
    );
    return c.json({ error: "decrypt_failed" }, 500);
  }
});
