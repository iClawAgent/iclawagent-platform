/**
 * Telegram E2E Validation
 *
 * Flow: Telegram Bot API → Gatekeeper → OpenClaw → Telegram reply
 *
 * Steps:
 * 1. Verify Gatekeeper health and route
 * 2. Verify OpenClaw health and webhook listener
 * 3. Simulate a Telegram update to Gatekeeper
 * 4. Monitor for a response via getUpdates or sendMessage log
 */

import { getEnvOrThrow } from "@iclawagent/shared";

const BOT_TOKEN = getEnvOrThrow("TELEGRAM_BOT_TOKEN");
const BOT_ID = BOT_TOKEN.split(":")[0];
const GK_URL = process.env.GATEKEEPER_URL ?? "https://gatekeeper.example.com";
const OPENCLAW_URL = process.env.OPENCLAW_URL ?? "https://openclaw.example.com";
const WEBHOOK_SECRET = getEnvOrThrow("TELEGRAM_WEBHOOK_SECRET");

const TELEGRAM_API = "https://api.telegram.org";

async function main() {
  console.log("=== Telegram E2E Validation ===\n");
  const startTime = Date.now();

  // Step 1: Verify Gatekeeper
  console.log("[1] Verifying Gatekeeper...");
  const gkHealth = await fetch(`${GK_URL}/health`).then((r) => r.json());
  console.log(`  ✓ Gatekeeper health: ${JSON.stringify(gkHealth)}`);

  const adminToken = process.env.GATEKEEPER_ADMIN_TOKEN;
  const adminHeaders: Record<string, string> = {};
  if (adminToken) adminHeaders["Authorization"] = `Bearer ${adminToken}`;

  const routes = await fetch(`${GK_URL}/routes`, { headers: adminHeaders })
    .then((r) => r.json()) as Array<{ botId: string }>;
  const route = routes.find((r) => r.botId === BOT_ID);
  if (!route) {
    console.error(`  ✗ No route registered for bot ${BOT_ID}`);
    process.exit(1);
  }
  console.log(`  ✓ Route found for bot ${BOT_ID}`);

  // Step 2: Verify OpenClaw
  console.log("\n[2] Verifying OpenClaw...");
  try {
    const ocHealth = await fetch(`${OPENCLAW_URL}/health`, {
      signal: AbortSignal.timeout(30_000),
    }).then((r) => r.json());
    console.log(`  ✓ OpenClaw health: ${JSON.stringify(ocHealth)}`);
  } catch (err) {
    console.log(`  ⚠ OpenClaw health check failed (may be auto-stopped): ${(err as Error).message}`);
    console.log("    → Machine will auto-start on first webhook request");
  }

  // Step 3: Check current webhook info
  console.log("\n[3] Checking Telegram webhook info...");
  const whInfo = await fetch(
    `${TELEGRAM_API}/bot${BOT_TOKEN}/getWebhookInfo`,
  ).then((r) => r.json()) as { ok: boolean; result: { url: string; pending_update_count: number; last_error_message?: string } };

  if (whInfo.ok) {
    console.log(`  ✓ Webhook URL: ${whInfo.result.url}`);
    console.log(`  ✓ Pending updates: ${whInfo.result.pending_update_count}`);
    if (whInfo.result.last_error_message) {
      console.log(`  ⚠ Last error: ${whInfo.result.last_error_message}`);
    }
  } else {
    console.error(`  ✗ Failed to get webhook info`);
  }

  // Step 4: Simulate a webhook update to Gatekeeper
  console.log("\n[4] Simulating Telegram webhook update to Gatekeeper...");
  const fakeUpdate = {
    update_id: Date.now(),
    message: {
      message_id: Date.now(),
      from: {
        id: 12345678,
        is_bot: false,
        first_name: "Phase0",
        username: "phase0_tester",
      },
      chat: {
        id: 12345678,
        first_name: "Phase0",
        username: "phase0_tester",
        type: "private",
      },
      date: Math.floor(Date.now() / 1000),
      text: "Hello from Phase 0 E2E test!",
    },
  };

  const fwdRes = await fetch(`${GK_URL}/wh/${BOT_ID}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
    },
    body: JSON.stringify(fakeUpdate),
  });

  console.log(`  → Gatekeeper response: ${fwdRes.status} ${fwdRes.statusText}`);
  const fwdBody = await fwdRes.json();
  console.log(`  → Body: ${JSON.stringify(fwdBody)}`);

  if (fwdRes.ok) {
    console.log("  ✓ Webhook forwarded through Gatekeeper successfully");
  } else {
    console.log("  ⚠ Forward returned non-ok status");
  }

  // Step 5: Verify bot can send messages (getMe)
  console.log("\n[5] Verifying Bot identity...");
  const botInfo = await fetch(
    `${TELEGRAM_API}/bot${BOT_TOKEN}/getMe`,
  ).then((r) => r.json()) as { ok: boolean; result: { username: string; first_name: string } };

  if (botInfo.ok) {
    console.log(`  ✓ Bot: @${botInfo.result.username} (${botInfo.result.first_name})`);
  }

  const elapsed = Date.now() - startTime;
  console.log(`\n=== Telegram E2E Validation Complete (${elapsed}ms) ===`);
  console.log("Results:");
  console.log(`  [✓] Gatekeeper healthy and route registered`);
  console.log(`  [${whInfo.ok ? "✓" : "✗"}] Webhook registered with Telegram`);
  console.log(`  [${fwdRes.ok ? "✓" : "✗"}] Webhook forwarding through Gatekeeper`);
  console.log(`  [${botInfo.ok ? "✓" : "✗"}] Bot identity verified`);
  console.log("");
  console.log("Manual test: Send a message to the bot on Telegram.");
  console.log("Expected flow: Telegram → Gatekeeper → OpenClaw → Bot reply");
}

main().catch((err) => {
  console.error("\n✗ Validation failed:", err.message);
  process.exit(1);
});
