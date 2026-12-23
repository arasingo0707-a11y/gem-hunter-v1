import WebSocket from 'ws';
import { config } from './config';
import { sendTelegram } from './telegram';
import { PaperPortfolio } from './paper';

const portfolio = new PaperPortfolio(config.startingBalanceUsd, config.maxOpenPositions, config.paperPositionUsd);
const seen = new Set<string>();
let socket: WebSocket | undefined;
let reconnectTimer: NodeJS.Timeout | undefined;

async function handleMessage(raw: WebSocket.RawData): Promise<void> {
  let event: Record<string, unknown>;
  try { event = JSON.parse(raw.toString()) as Record<string, unknown>; } catch { return; }
  const mint = typeof event.mint === 'string' ? event.mint : '';
  if (!mint || seen.has(mint)) return;
  seen.add(mint);
  const symbol = typeof event.symbol === 'string' ? event.symbol : 'UNKNOWN';
  const name = typeof event.name === 'string' ? event.name : symbol;
  const message = `🟡 GEM Hunter: new token event\n${name} (${symbol})\nMint: ${mint}\n\nThis is an alert only. V1 does not submit real trades.`;
  console.log(message);
  await sendTelegram(message);
  // Discovery-only in V1: no automated entry until price/liquidity/security checks are implemented.
}

function connect(): void {
  console.log('Connecting to PumpPortal stream:', config.pumpPortalWsUrl);
  socket = new WebSocket(config.pumpPortalWsUrl);
  socket.on('open', () => {
    console.log('PumpPortal connected; subscribing to new token events.');
    socket?.send(JSON.stringify({ method: 'subscribeNewToken' }));
    void sendTelegram('🟢 GEM Hunter V1 connected. PAPER TRADING ONLY; no real transactions are possible.');
  });
  socket.on('message', raw => { void handleMessage(raw); });
  socket.on('error', error => console.error('WebSocket error:', error.message));
  socket.on('close', () => {
    console.warn('Stream disconnected; reconnecting in 5 seconds.');
    reconnectTimer = setTimeout(connect, 5000);
  });
}

console.log('GEM Hunter V1 starting.');
console.log('MODE: PAPER TRADING / DISCOVERY ONLY');
console.log(portfolio.summary());
connect();

process.on('SIGINT', () => { if (reconnectTimer) clearTimeout(reconnectTimer); socket?.close(); process.exit(0); });
