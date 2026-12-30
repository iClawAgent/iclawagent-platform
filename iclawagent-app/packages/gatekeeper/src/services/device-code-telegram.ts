import { SECURITY } from "@iclawagent/shared";
import { sendTelegramMessage } from "./telegram.js";
import * as portalApi from "../clients/portal-api.js";

const activePolls = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Handle /connect_openai command from Telegram.
 * Initiates the device code flow via Portal API and sends the
 * verification code to the user. Polls in the background.
 */
export async function handleConnectOpenAI(
  chatId: number,
  memberId: string,
  botToken?: string,
): Promise<void> {
  // Cancel any existing poll for this member
  cancelPoll(memberId);

  let data;
  try {
    data = await portalApi.deviceStart(memberId);
  } catch (err) {
    console.error("[gk] Device code start failed:", err);
    await sendTelegramMessage(
      chatId,
      "無法啟動 OpenAI 連接流程，請稍後再試。\nFailed to start OpenAI connection. Please try again later.",
      undefined,
      botToken,
    );
    return;
  }

  await sendTelegramMessage(
    chatId,
    [
      "🔐 <b>連接 OpenAI 帳號</b>",
      "",
      `驗證碼：<code>${data.userCode}</code>`,
      "",
      "請點擊下方按鈕開啟驗證頁面，輸入上方驗證碼並登入你的 OpenAI 帳號。",
      `驗證碼將在 ${Math.floor(data.expiresIn / 60)} 分鐘後失效。`,
    ].join("\n"),
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "開啟 OpenAI 驗證頁面",
              url: data.verificationUrl,
            },
          ],
        ],
      },
    },
    botToken,
  );

  startBackgroundPoll(chatId, memberId, data.interval, data.expiresIn, botToken);
}

function startBackgroundPoll(
  chatId: number,
  memberId: string,
  interval: number,
  expiresIn: number,
  botToken?: string,
): void {
  const maxMs = Math.min(expiresIn, SECURITY.deviceCodeMaxTtlSec) * 1000;
  const startTime = Date.now();
  const pollIntervalMs = Math.max(interval, 3) * 1000;

  function schedulePoll() {
    const timer = setTimeout(async () => {
      if (Date.now() - startTime > maxMs) {
        activePolls.delete(memberId);
        await sendTelegramMessage(
          chatId,
          "驗證已超時，請重新輸入 /connect_openai\nVerification timed out. Please try /connect_openai again.",
          undefined,
          botToken,
        );
        return;
      }

      try {
        const result = await portalApi.devicePoll(memberId);

        if (result.status === "completed") {
          activePolls.delete(memberId);
          if (result.codexOAuthStatus === "connected") {
            await sendTelegramMessage(
              chatId,
              "✅ OpenAI 帳號已連接！現在可以開始對話了。\nOpenAI account connected! You can start chatting now.",
              undefined,
              botToken,
            );
          } else {
            // Token exchange succeeded but the running OpenClaw instance has
            // not confirmed native Codex activation yet. Do not tell the
            // member they can start chatting.
            await sendTelegramMessage(
              chatId,
              "🔄 驗證已儲存，工作區仍在同步，稍後即可開始使用。\nVerification saved. Your workspace is still syncing — it will finish connecting shortly.",
              undefined,
              botToken,
            );
          }
          return;
        }

        if (result.status === "expired") {
          activePolls.delete(memberId);
          await sendTelegramMessage(
            chatId,
            "驗證已過期，請重新輸入 /connect_openai\nVerification expired. Please try /connect_openai again.",
            undefined,
            botToken,
          );
          return;
        }

        if (result.status === "error") {
          activePolls.delete(memberId);
          const msg =
            result.error === "no_running_instance"
              ? "請先啟動你的實例後再連接 OpenAI。\nPlease start your instance before connecting OpenAI."
              : `連接失敗：${result.error}\nConnection failed: ${result.error}`;
          await sendTelegramMessage(chatId, msg, undefined, botToken);
          return;
        }

        // status === "pending" — schedule next poll
        schedulePoll();
      } catch (err) {
        console.warn("[gk] Device code poll error:", err);
        schedulePoll();
      }
    }, pollIntervalMs);

    activePolls.set(memberId, timer);
  }

  schedulePoll();
}

function cancelPoll(memberId: string): void {
  const timer = activePolls.get(memberId);
  if (timer) {
    clearTimeout(timer);
    activePolls.delete(memberId);
  }
}
