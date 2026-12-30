const TELEGRAM_API = "https://api.telegram.org";

export async function setTelegramWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken?: string,
): Promise<void> {
  const url = `${TELEGRAM_API}/bot${botToken}/setWebhook`;
  const body: Record<string, string> = { url: webhookUrl };
  if (secretToken) body.secret_token = secretToken;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok: boolean; description?: string };
  if (!data.ok) {
    throw new Error(`setWebhook failed: ${JSON.stringify(data)}`);
  }
}

export async function deleteTelegramWebhook(
  botToken: string,
): Promise<void> {
  const url = `${TELEGRAM_API}/bot${botToken}/deleteWebhook`;
  const res = await fetch(url, { method: "POST" });
  const data = (await res.json()) as { ok: boolean };
  if (!data.ok) {
    throw new Error(`deleteWebhook failed: ${JSON.stringify(data)}`);
  }
}

export interface BotInfo {
  id: number;
  is_bot: boolean;
  first_name: string;
  username: string;
}

export async function getBotInfo(botToken: string): Promise<BotInfo> {
  const url = `${TELEGRAM_API}/bot${botToken}/getMe`;
  const res = await fetch(url);
  const data = (await res.json()) as { ok: boolean; result: BotInfo };
  if (!data.ok) {
    throw new Error(`getMe failed: ${JSON.stringify(data)}`);
  }
  return data.result;
}

export async function getWebhookInfo(
  botToken: string,
): Promise<{ url: string; pending_update_count: number }> {
  const url = `${TELEGRAM_API}/bot${botToken}/getWebhookInfo`;
  const res = await fetch(url);
  const data = (await res.json()) as {
    ok: boolean;
    result: { url: string; pending_update_count: number };
  };
  if (!data.ok) {
    throw new Error(`getWebhookInfo failed: ${JSON.stringify(data)}`);
  }
  return data.result;
}
