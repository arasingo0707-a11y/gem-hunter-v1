export interface PumpEvent {
  txType?: string; mint?: string; name?: string; symbol?: string;
  marketCapSol?: number; solAmount?: number; traderPublicKey?: string;
  vSolInBondingCurve?: number; vTokensInBondingCurve?: number;
  signature?: string; [key: string]: unknown;
}
export interface Position {
  mint: string; symbol: string; name: string; entryPrice: number;
  units: number; costUsd: number; entryFeesUsd: number;
  openedAt: number; peakPrice: number; score: number;
  lastPrice: number; lastBuyers: Set<string>; lastSellers: Set<string>;
}
