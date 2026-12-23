export interface PaperPosition { mint: string; symbol: string; entryUsd: number; openedAt: number; }

export class PaperPortfolio {
  private balance: number;
  private positions = new Map<string, PaperPosition>();
  constructor(startingBalance: number, private readonly maxPositions: number, private readonly positionUsd: number) {
    this.balance = startingBalance;
  }
  open(mint: string, symbol: string): PaperPosition | null {
    if (this.positions.has(mint) || this.positions.size >= this.maxPositions || this.balance < this.positionUsd) return null;
    const position = { mint, symbol, entryUsd: this.positionUsd, openedAt: Date.now() };
    this.balance -= this.positionUsd;
    this.positions.set(mint, position);
    return position;
  }
  summary(): string {
    return `Paper balance: $${this.balance.toFixed(2)} | open paper positions: ${this.positions.size}`;
  }
}
