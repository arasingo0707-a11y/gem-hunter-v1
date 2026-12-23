// Only evaluates supplied complete, fee-inclusive, closed historical samples.
// No inferred P&L from public-key presence, buys, or token price changes.
export class WalletBook {
  constructor(){this.history=new Map();this.early=new Map();}
  record(sample,now){
    if(!sample || typeof sample.wallet!=='string' || !sample.wallet ||
       typeof sample.mint!=='string' || !sample.mint || sample.complete!==true ||
       !Number.isFinite(sample.closedAt) || sample.closedAt>now ||
       !Number.isFinite(sample.netReturn) || sample.netReturn < -1 ||
       !Number.isFinite(sample.costSol) || sample.costSol<=0)return false;
    let h=this.history.get(sample.wallet);
    if(!h){if(this.history.size>=10000)return false;h=new Map();this.history.set(sample.wallet,h);}
    if(h.has(sample.mint)||h.size>=1000)return false;
    h.set(sample.mint,{...sample});return true;
  }
  proven(wallet,now,excludeMint=null){
    const h=[...(this.history.get(wallet)?.values()??[])].filter(t=>t.mint!==excludeMint&&t.closedAt<now&&t.closedAt>=now-30*86400_000);
    if(h.length<10)return false;
    const pnl=h.reduce((n,t)=>n+t.costSol*t.netReturn,0);
    const wins=h.filter(t=>t.netReturn>0).length;
    return pnl>0 && wins/h.length>=.6;
  }
  observeEarly({mint,wallet,ageMs,side},ts){
    if(typeof wallet!=='string'||!wallet||typeof mint!=='string'||!mint||
       !Number.isFinite(ts)||!Number.isFinite(ageMs)||ageMs<0||ageMs>120000||side!=='buy')return;
    let list=this.early.get(mint);
    if(!list){if(this.early.size>=10000)return;list=new Map();this.early.set(mint,list);}
    if(list.size<500&&!list.has(wallet))list.set(wallet,ts);
  }
  signals(mint,now){
    const active=[...(this.early.get(mint)?.entries()??[])].filter(([,t])=>t<=now&&now-t<=300000).map(([w])=>w);
    return {earlyWallets:active.length,provenWallets:active.filter(w=>this.proven(w,now)).length};
  }
}
