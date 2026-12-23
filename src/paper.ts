import { config } from "./config";
import { Position, PumpEvent } from "./types";
import { notify } from "./telegram";
const usdPerSol = Number(process.env.PAPER_SOL_USD ?? 150);
const feeRate = (config.pumpFeePct + config.platformFeePct) / 100;
export class PaperTrader {
  balance = config.startingBalance;
  positions = new Map<string, Position>();
  trades: Array<{mint:string; pnl:number; reason:string}> = [];
  private entryCooldownUntil = 0;
  score(e: PumpEvent): number {
    let s = 35;
    const liq = Number(e.vSolInBondingCurve ?? 0);
    if (liq >= 30) s += 20; else if (liq >= 10) s += 10;
    if (Number(e.solAmount ?? 0) >= 1) s += 15;
    if (e.traderPublicKey) s += 10;
    if (e.name && e.symbol) s += 10;
    if (Number(e.marketCapSol ?? 0) > 0) s += 10;
    return Math.min(100, s);
  }
  async onEvent(e: PumpEvent): Promise<void> {
    const mint = String(e.mint ?? "");
    if (!mint) return;
    const px = Number(e.marketCapSol ?? 0);
    if (!(px > 0)) return;
    const pos = this.positions.get(mint);
    if (!pos) {
      if (e.txType !== "create" && e.txType !== "buy") return;
      const score = this.score(e);
      if (Date.now() < this.entryCooldownUntil) return;
      if (score < config.minScore || this.positions.size >= config.maxOpen) return;
      const grossUsd = config.positionUsd;
      const fee = grossUsd * feeRate;
      const fixed = config.networkFeeUsd + config.priorityFeeUsd;
      const total = grossUsd + fee + fixed;
      if (total > this.balance) return;
      const slip = Math.min(config.entrySlippagePct, config.maxSlippagePct) / 100;
      const fill = px * (1 + slip);
      this.balance -= total;
      const p: Position = { mint, symbol: String(e.symbol ?? "???"), name: String(e.name ?? "Unknown"),
        entryPrice: fill, units: grossUsd / fill, costUsd: total, entryFeesUsd: fee + fixed,
        openedAt: Date.now(), peakPrice: fill, lastPrice: fill, score, lastBuyers: new Set(), lastSellers: new Set() };
      this.positions.set(mint, p);
      await notify(`🟡 PAPER GEM WATCH\n${p.name} (${p.symbol})\nScore: ${score}/100\nSanal pozisyon: $${grossUsd.toFixed(2)}\nTahmini giriş maliyeti: $${total.toFixed(2)}\nSlippage: ${config.entrySlippagePct}% (tavan ${config.maxSlippagePct}%)\nMint: ${mint}\nNot: Puan heuristiktir; güvenlik denetimi değildir.`);
      return;
    }
    const slipNow = Number(e.marketCapSol ?? 0);
    if (!(slipNow > 0)) return;
    const changePct = (slipNow / pos.lastPrice - 1) * 100;
    if (e.txType === "buy" && e.traderPublicKey) pos.lastBuyers.add(e.traderPublicKey);
    if (e.txType === "sell" && e.traderPublicKey) pos.lastSellers.add(e.traderPublicKey);
    pos.lastPrice = slipNow;
    pos.peakPrice = Math.max(pos.peakPrice, slipNow);
    const drawdown = (pos.peakPrice - slipNow) / pos.peakPrice * 100;
    const ageMin = (Date.now() - pos.openedAt) / 60000;
    const sandwichFlag = Math.abs(changePct) >= 12 && e.txType === "sell";
    const grossExit = pos.units * slipNow * (1 - Math.min(config.exitSlippagePct, config.maxSlippagePct) / 100);
    const exitFee = grossExit * feeRate + config.networkFeeUsd + config.priorityFeeUsd;
    const netExit = grossExit - exitFee;
    const estimatedNetPnl = netExit - pos.costUsd;
    const netPct = estimatedNetPnl / pos.costUsd * 100;
    if (sandwichFlag) await notify(`🚨 MEV/SANDWICH ŞÜPHESİ\n${pos.symbol}: ani satış ve fiyat hareketi tespit edildi. Paper bot yeni alım açmayacak; bu sinyal tek başına saldırı kanıtı değildir.`);
    const reason = drawdown >= config.trailDrawdownPct ? "trailing drawdown" :
      netPct >= config.takeProfitPct ? "take profit checkpoint" :
      ageMin >= config.maxHoldMinutes ? "maximum holding time" : "";
    if (reason) {
      this.balance += netExit;
      this.trades.push({ mint, pnl: estimatedNetPnl, reason });
      this.positions.delete(mint);
      await notify(`🔴 PAPER EXIT ${pos.symbol}\nNeden: ${reason}\nTahmini net P/L: $${estimatedNetPnl.toFixed(2)} (${netPct.toFixed(1)}%)\nTahmini masraf: $${(pos.entryFeesUsd + exitFee).toFixed(2)}\nKalan sanal bakiye: $${this.balance.toFixed(2)}\nMint: ${mint}`);
    }
  }
  summary(): string {
    const pnl = this.trades.reduce((a,t)=>a+t.pnl,0);
    return `GEM Hunter paper özeti\nBakiye: $${this.balance.toFixed(2)}\nAçık pozisyon: ${this.positions.size}\nKapanan işlem: ${this.trades.length}\nKapanan işlemlerin net P/L: $${pnl.toFixed(2)}\nNot: canlı emir/fill veya gerçek MEV tespiti değildir.`;
  }
}
