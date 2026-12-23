import { config } from "./config";
export async function notify(message: string): Promise<void> {
  if (!config.telegramToken || !config.telegramChatId) {
    console.log("[telegram disabled]", message); return;
  }
  const url = `https://api.telegram.org/bot${config.telegramToken}/sendMessage`;
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: config.telegramChatId, text: message, disable_web_page_preview: true }) });
  if (!res.ok) throw new Error(`Telegram error: ${res.status}`);
}
