import { config } from './config';

export async function sendTelegram(message: string): Promise<void> {
  if (!config.telegramBotToken || !config.telegramChatId) {
    console.log('[telegram disabled]', message);
    return;
  }
  const response = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: config.telegramChatId, text: message, disable_web_page_preview: true }),
  });
  if (!response.ok) console.error('Telegram send failed:', response.status, await response.text());
}
