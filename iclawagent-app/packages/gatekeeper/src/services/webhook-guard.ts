import { getPlatformBotToken } from "./telegram.js";

const PLATFORM_BOT_USERNAME =
  process.env.PLATFORM_BOT_USERNAME ?? "example_shared_bot";

const WEBHOOK_CHECK_INTERVAL_MS = 30_000;

let timer: ReturnType<typeof setInterval> | null = null;

function getWebhookUrl(): string {
  const base =
    process.env.GATEKEEPER_WEBHOOK_BASE ??
    "https://gatekeeper.example.com";
  return `${base}/wh/${PLATFORM_BOT_USERNAME}`;
}

async function ensurePlatformWebhook(): Promise<void> {
  const token = getPlatformBotToken();
  if (!token) {
    console.warn("[gk] webhook-guard: no PLATFORM_BOT_TOKEN, skipping");
    return;
  }

  const expectedUrl = getWebhookUrl();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";

  // Unconditional setWebhook — idempotent and guarantees both URL and
  // secret_token are correct.  getWebhookInfo cannot verify the secret
  // (Telegram never returns it), so URL-only checks left a drift window.
  try {
    const params = new URLSearchParams({
      url: expectedUrl,
      secret_token: secret,
      allowed_updates: JSON.stringify(["message", "callback_query"]),
    });
    const setRes = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook?${params}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    const setData = (await setRes.json()) as {
      ok: boolean;
      description?: string;
    };

    if (!setData.ok) {
      console.error(
        `[gk] webhook-guard: setWebhook FAILED: ${JSON.stringify(setData)}`,
      );
    }
  } catch (err) {
    console.error("[gk] webhook-guard: setWebhook error:", err);
  }
}

export function startWebhookGuard(): void {
  ensurePlatformWebhook();

  timer = setInterval(() => {
    ensurePlatformWebhook();
  }, WEBHOOK_CHECK_INTERVAL_MS);

  console.log(
    `[gk] Webhook guard started (interval=${WEBHOOK_CHECK_INTERVAL_MS}ms)`,
  );
}

export function stopWebhookGuard(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
