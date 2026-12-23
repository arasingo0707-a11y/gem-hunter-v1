import WebSocket from "ws";
import { config } from "./config";
import { PumpEvent } from "./types";
import { PaperTrader } from "./paper";
import { notify } from "./telegram";
const trader = new PaperTrader();
let ws: WebSocket;
let reconnectMs = 1000;
function connect(): void {
  ws = new WebSocket(config.wsUrl);
  ws.on("open", () => {
    reconnectMs = 1000;
    console.log("PumpPortal connected; PAPER_TRADING=", config.paper);
    ws.send(JSON.stringify({ method: "subscribeNewToken" }));
  });
  ws.on("message", async raw => {
    try {
      const e = JSON.parse(raw.toString()) as PumpEvent;
      if (e.txType === "create" && e.mint) {
        ws.send(JSON.stringify({ method: "subscribeTokenTrade", keys: [e.mint] }));
      }
      if (config.paper) await trader.onEvent(e);
    } catch (err) { console.error("Event error", err); }
  });
  ws.on("close", () => { console.warn(`WS closed; reconnect in ${reconnectMs}ms`); setTimeout(connect, reconnectMs); reconnectMs = Math.min(reconnectMs * 2, 30000); });
  ws.on("error", err => console.error("WS error", err.message));
}
connect();
setInterval(() => { console.log(trader.summary()); void notify(trader.summary()).catch(console.error); }, 6 * 60 * 60 * 1000);
process.on("SIGINT", () => { console.log(trader.summary()); ws?.close(); process.exit(0); });
