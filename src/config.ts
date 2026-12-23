import "dotenv/config";
function num(name: string, fallback: number): number {
  const v = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(v) || v < 0) throw new Error(`Invalid ${name}`);
  return v;
}
export const config = {
  paper: process.env.PAPER_TRADING !== "false",
  startingBalance: num("STARTING_BALANCE_USD", 1000),
  positionUsd: num("PAPER_POSITION_USD", 20),
  maxOpen: num("MAX_OPEN_POSITIONS", 5),
  maxSlippagePct: num("MAX_SLIPPAGE_PCT", 7),
  entrySlippagePct: num("PAPER_ENTRY_SLIPPAGE_PCT", 2),
  exitSlippagePct: num("PAPER_EXIT_SLIPPAGE_PCT", 2),
  pumpFeePct: num("PUMP_FEE_PCT", 1.25),
  platformFeePct: num("PLATFORM_FEE_PCT", 0),
  networkFeeUsd: num("NETWORK_FEE_USD", 0.02),
  priorityFeeUsd: num("PRIORITY_FEE_USD", 0.03),
  minNetEdgePct: num("MIN_NET_EDGE_PCT", 8),
  minScore: num("MIN_GEM_SCORE", 70),
  maxHoldMinutes: num("MAX_HOLD_MINUTES", 1440),
  trailDrawdownPct: num("TRAIL_DRAWDOWN_PCT", 22),
  takeProfitPct: num("TAKE_PROFIT_PCT", 100),
  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID ?? "",
  wsUrl: process.env.PUMPPORTAL_WS_URL ?? "wss://pumpportal.fun/api/data",
  scanIntervalMs: num("SCAN_INTERVAL_MS", 15000)
};
if (config.maxSlippagePct > 7 || config.entrySlippagePct > config.maxSlippagePct || config.exitSlippagePct > config.maxSlippagePct) {
  throw new Error("Paper slippage cannot exceed MAX_SLIPPAGE_PCT (7%).");
}
