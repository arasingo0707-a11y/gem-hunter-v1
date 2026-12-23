import 'dotenv/config';

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

export const config = {
  paperTrading: process.env.PAPER_TRADING !== 'false',
  startingBalanceUsd: numberFromEnv('STARTING_BALANCE_USD', 1000),
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID ?? '',
  pumpPortalWsUrl: process.env.PUMPPORTAL_WS_URL ?? 'wss://pumpportal.fun/api/data',
  scanIntervalMs: numberFromEnv('SCAN_INTERVAL_MS', 15000),
  maxOpenPositions: numberFromEnv('MAX_OPEN_POSITIONS', 5),
  paperPositionUsd: numberFromEnv('PAPER_POSITION_USD', 20),
};

if (!config.paperTrading) throw new Error('Real trading is not implemented in V1. Keep PAPER_TRADING=true.');
