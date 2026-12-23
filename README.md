# GEM Hunter V1 — paper trading build

Solana/Pump.fun token discovery, Telegram alerts and simulated paper positions only. This build does not sign transactions, submit real trades, or require a wallet/private key.

## Setup
1. Install Docker + Docker Compose, or Node.js 22.
2. Copy .env.example to .env.
3. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. Never commit .env or share the token.
4. Run docker compose up -d --build.
5. View logs with docker compose logs -f.

## Strategy controls
- Hard slippage ceiling: 7%. Entry and exit paper assumptions above 7% are rejected at startup.
- Fees are applied on entry and exit separately. Defaults are estimates; set fee variables to match the actual route/provider.
- Network and priority fees are included as fixed USD estimates.
- Candidate score is a heuristic based on PumpPortal event fields; it is not an audit, rug-pull detector, or proof of a GEM.
- Paper exits use trailing drawdown, maximum holding period and a take-profit checkpoint.
- Sharp sell/price moves trigger a possible MEV/sandwich warning only. Public event data cannot reliably prove a sandwich attack or guarantee MEV protection.
- marketCapSol is used as a rough price proxy, not an executable quote. Actual slippage, pool fees, migration and fills can differ.

## Important limitations
This is a test scaffold, not a production trading system. No wallet tracking, holder concentration analysis, independent token-security checks, executable route quotes, or seven-day historical validation is implemented. Observe a full seven-day paper period before considering any future live-trading work. Do not fund a bot wallet; live trading is not implemented.

## Telegram
Create a bot with @BotFather, put its token in .env, start a chat with it and set the chat ID. Keep credentials private.

## Commands
npm install
npm run build
npm test
npm start
