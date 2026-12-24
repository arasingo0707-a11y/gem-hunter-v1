// Paper research only. All quotes are counterfactual, in SOL, never executable orders.
import {entryFloorUsd,entryAgeLimit,entryShareLimit,measuredShare} from './entry-policy.mjs';
import {boardStatus,listed} from './boards.mjs';
export const defaults = Object.freeze({
  startingUsd: 1000, referenceSolUsd: 150, positionUsd: 20, maxOpen: 5,
  maxSlip: .07, minEdge: .08, scenarioRise: .30, minScore: 70,
  maxDrawdown: .20, maxDailyDrawdown: .08, cooldownMs: 300_000,
  maxHoldMs: 24 * 3600_000, maxQuoteAgeMs: 10_000, maxMarkAgeMs: 120_000, minLiquiditySol: 5,
  maxTop10Share: .35, minAgeMs: 60_000, maxTokens: 100_000
});
const finite = x => typeof x === 'number' && Number.isFinite(x);
const pos = x => finite(x) && x > 0;
const nonnegative = x => finite(x) && x >= 0;
const unit = x => nonnegative(x) && x <= 1;
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const sum = xs => xs.reduce((a,b)=>a+b,0);

export {entryFloorUsd};
// Use only the observed curve, token supply and SOL/USD at this observation.
// A previously reached high or a rounded figure in a message cannot qualify.
export function marketCapUsd(s,supply){
  if(![s.vSol,s.vToken,supply,s.solUsd].every(pos))return null;
  const cap=s.vSol*(supply/s.vToken)*s.solUsd;
  return pos(cap)?cap:null;
}

// Explicit assumptions; price impact from virtual reserves, not market cap.
// Fees are independent from the slippage allowance.
export function quote(s, side, amount, c=defaults) {
  if (!pos(amount) || !pos(s.vSol) || !pos(s.vToken) ||
      !nonnegative(s.realSol) || !nonnegative(s.realToken) ||
      !s.fees || !unit(s.fees.curve) || !unit(s.fees.provider) ||
      s.fees.curve+s.fees.provider >= 1 || !nonnegative(s.fees.networkSol) ||
      !nonnegative(s.fees.prioritySol) || !nonnegative(s.fees.tipSol) ||
      !nonnegative(s.fees.accountSol) || !nonnegative(s.volatility) ||
      !nonnegative(s.latencyMs) || !nonnegative(s.adverseMove) ||
      !pos(c.maxSlip) || c.maxSlip > .07) return {ok:false, reason:'invalid quote inputs'};
  if (!['buy','sell'].includes(side)) return {ok:false,reason:'invalid side'};
  const rate=s.fees.curve+s.fees.provider;
  const fixed=s.fees.networkSol+s.fees.prioritySol+s.fees.tipSol+(side==='buy'?s.fees.accountSol:0);
  const spot=s.vSol/s.vToken;
  // Volatility and latency buffer. Never silently clamp a required tolerance to 7%.
  const buffer=.003 + s.volatility*.5 + s.latencyMs/1000*.001;
  if (side==='buy') {
    const net=amount*(1-rate);
    const tokens=s.vToken*net/(s.vSol+net);
    const impact=1-tokens/(net/spot);
    const required=impact+Math.max(buffer,s.adverseMove);
    const out=tokens*(1-Math.max(buffer,s.adverseMove));
    if (!pos(out) || tokens>s.realToken || required>c.maxSlip+1e-12)
      return {ok:false,reason:'slippage/liquidity',required};
    return {ok:true,units:out,cost:amount+fixed,fees:amount*rate+fixed,required,impact,buffer};
  }
  const gross=s.vSol*amount/(s.vToken+amount);
  const impact=1-gross/(amount*spot);
  const required=impact+Math.max(buffer,s.adverseMove);
  const out=gross*(1-Math.max(buffer,s.adverseMove))*(1-rate)-fixed;
  if (!pos(out) || gross>s.realSol || required>c.maxSlip+1e-12)
    return {ok:false,reason:'slippage/liquidity',required};
  return {ok:true,proceeds:out,fees:gross*(1-Math.max(buffer,s.adverseMove))*rate+fixed,required,impact,buffer};
}

// Only the independent paper experiment tolerates missing flow evidence.
// A known sale or adverse observation still vetoes a trade.
function flowRisk(s,c) {
  if(!c.hunter)return s.mevRisk!==false;
  return s.mevRisk===true || s.volatility>.10 ||
    (s.activity?.sellSol>2*s.activity?.buySol);
}
function creatorRisk(s,c) {
  const flag=s.risk?.creatorDump;
  return flag!==false && !(c.hunter && flag==null && !s.activity);
}

// One complete rolling minute from summarizeTrades. Never add overlapping
// samples or treat a truncated RPC response as an empty trading window.
export const hunterExit=Object.freeze({afterMs:600_000,minTrades:5,minVolumeSol:1});
function hunterFlow(s,research,heldMs){
  const a=s.activity,trades=research.trades;
  if(!a||research.historyIssue||!Array.isArray(trades)||!nonnegative(a.buySol)||!nonnegative(a.sellSol))return null;
  const seen=new Set();
  let buys=0,sells=0;
  for(const t of trades){
    if(!t?.signature||seen.has(t.signature)||!finite(t.ts)||t.ts<s.ts-60000||t.ts>s.ts||!pos(t.sol))return null;
    seen.add(t.signature);
    if(t.side==='buy')buys+=t.sol;
    else if(t.side==='sell')sells+=t.sol;
    else return null;
  }
  // Compare in lamports, including the exact 1 SOL boundary.
  const lamports=sol=>Math.round(sol*1e9);
  if(lamports(buys)!==lamports(a.buySol)||lamports(sells)!==lamports(a.sellSol))return null;
  const volumeSol=(lamports(buys)+lamports(sells))/1e9;
  return {heldMs,count:trades.length,volumeSol,low:trades.length<hunterExit.minTrades&&volumeSol<hunterExit.minVolumeSol};
}

export function entryRisk(s,c) {
  if((c.hunter||Object.hasOwn(s,'mayhem'))&&s.mayhem!==false)return 'mayhem or unknown mode';
  if(c.hunter&&s.source!=='observed-snapshot')return 'unverified source';
  if (s.source!=='synthetic' && s.source!=='observed-snapshot') return 'unverified source';
  if (s.venue!=='pump-sol-curve' || s.migrated!==false) return 'unsupported venue/migration';
  if (!pos(s.ts) || !pos(s.quoteTs) || s.quoteTs>s.ts || s.ts-s.quoteTs>c.maxQuoteAgeMs) return 'stale quote';
  if (!nonnegative(s.ageMs) || s.ageMs<c.minAgeMs || s.sameCreationBlock!==false) return 'too early/unknown block';
  if (s.risk?.mintAuthorityDisabled!==true || s.risk?.freezeAuthorityDisabled!==true ||
      !unit(s.risk?.top10Share) || s.risk.top10Share>c.maxTop10Share ||
      s.risk?.supportedTokenProgram!==true || creatorRisk(s,c)) return 'risk unknown/high';
  if (flowRisk(s,c) || s.realSol<c.minLiquiditySol) return 'adverse flow/liquidity';
  if (!pos(s.solUsd) || !pos(s.vSol) || !pos(s.vToken)) return 'missing price';
  return null;
}

export function score(s) {
  const a=s.activity;
  if (!a || !nonnegative(a.uniqueBuyers) || !nonnegative(a.uniqueSellers) ||
      !nonnegative(a.buySol) || !nonnegative(a.sellSol) || !finite(a.momentum) ||
      !nonnegative(a.earlyWallets) || !nonnegative(a.provenWallets)) return 0;
  // Early wallets and separately scored historical wallets; neither alone authorizes a trade.
  return clamp(20+Math.min(20,a.uniqueBuyers*2)+
    (a.buySol>a.sellSol*1.5?15:0)+(a.momentum>.03?15:0)+
    Math.min(15,a.earlyWallets*5)+Math.min(15,a.provenWallets*5),0,100);
}

export class Engine {
  constructor(options={}) {
    this.c={...defaults,...options};
    if (!(this.c.maxSlip>0 && this.c.maxSlip<=.07) ||
        !pos(this.c.startingUsd) || !pos(this.c.referenceSolUsd) || !pos(this.c.positionUsd) ||
        !Number.isInteger(this.c.maxOpen) || this.c.maxOpen<1) throw Error('invalid configuration');
    this.startSol=this.c.startingUsd/this.c.referenceSolUsd;
    this.cash=this.startSol; this.positions=new Map(); this.closed=[];
    this.rejected={}; this.cooldown=new Map(); this.seenTs=new Map();
    this.lastTs=0; this.day=-1; this.dayPeak=this.startSol; this.peak=this.startSol;
    this.maxDrawdown=0; this.halted=false; this.dailyHalt=false; this.events=0;
    this.fees=0; this.failures=0; this.lastSolUsd=this.c.referenceSolUsd;
  }
  reject(reason) { this.rejected[reason]=(this.rejected[reason]??0)+1; return {action:'skip',reason}; }
  equity() { return this.cash+sum([...this.positions.values()].map(p=>p.mark??0)); }
  metrics(ts) {
    const eq=this.equity(), day=Math.floor(ts/86400_000);
    if(day!==this.day){this.day=day;this.dayPeak=eq;this.dailyHalt=false;}
    this.peak=Math.max(this.peak,eq); this.dayPeak=Math.max(this.dayPeak,eq);
    this.maxDrawdown=Math.max(this.maxDrawdown,1-eq/this.peak);
    if (eq<=this.peak*(1-this.c.maxDrawdown)) this.halted=true;
    if (eq<=this.dayPeak*(1-this.c.maxDailyDrawdown)) this.dailyHalt=true;
  }
  activeCount(){return [...this.positions.values()].filter(p=>!p.parkedAt).length;}
  // Only a journalled maintenance event frees capacity. Old replays still
  // accumulate failure times but cannot retroactively change any decisions.
  parkDue(ts){
    const moved=[];
    if(!pos(ts)||ts<this.lastTs)return moved;
    for(const [mint,p] of this.positions){
      if(p.parkedAt||!p.unpriced||!pos(p.failedSince)||ts-p.failedSince<300000)continue;
      p.mark=0;p.parkedAt=ts;p.retryAt=ts+600000;
      moved.push({mint,cost:p.cost});
    }
    if(moved.length)this.lastTs=ts;
    return moved;
  }
  unavailable(p,ts,s){
    p.mark=0;p.unpriced=true;p.failedSince??=ts;
    if(p.parkedAt){
      // The comparison expires in 120s. A single extra sample can rebuild
      // it if the observed reserves could actually cover the full exit.
      p.probing=!!(!p.probing&&s&&s.volatility==null&&pos(s.vToken)&&pos(s.vSol)&&
        s.realSol>=s.vSol*p.units/(s.vToken+p.units));
      p.retryAt=ts+(p.probing?12000:600000);
    }
  }
  onSnapshot(s,research) {
    if (!s || typeof s.mint!=='string' || !s.mint || !pos(s.ts) || s.ts<this.lastTs ||
        s.ts<=(this.seenTs.get(s.mint)??0)) return this.reject('duplicate/out-of-order');
    if (!this.seenTs.has(s.mint) && this.seenTs.size>=this.c.maxTokens) return this.reject('token cap');
    // A last known price is not a current executable exit. Mark stale positions
    // conservatively at zero until the next usable snapshot.
    for(const [mint,open] of this.positions) {
      if(mint!==s.mint && s.ts-open.markTs>this.c.maxMarkAgeMs) {
        open.mark=0;open.unpriced=true;
      }
    }
    this.lastTs=s.ts; this.seenTs.set(s.mint,s.ts); this.events++;
    if(pos(s.solUsd))this.lastSolUsd=s.solUsd;
    this.metrics(s.ts);
    const p=this.positions.get(s.mint);
    // Keep a holding's original concentration rule for its exit checks.
    const maxTop10Share=p?.maxTop10Share??(research?.version>=115?entryShareLimit(research):this.c.maxTop10Share);
    const policy={...this.c,maxTop10Share};
    if(research?.version>=115){
      const share=measuredShare(s,research);
      if(share!==null)s={...s,risk:{...s.risk,top10Share:share}};
    }
    if(p) {
      // Unknown, stale, migrated and unfillable exits never become fictional profits.
      if (s.source!==p.source || s.venue!=='pump-sol-curve' || s.migrated!==false ||
          !pos(s.quoteTs) || s.quoteTs>s.ts || s.ts-s.quoteTs>this.c.maxQuoteAgeMs) {
        this.unavailable(p,s.ts);this.failures++;this.metrics(s.ts);return this.reject('unverified exit');
      }
      const q=quote(s,'sell',p.units,this.c);
      if(!q.ok){this.unavailable(p,s.ts,s);this.failures++;this.metrics(s.ts);return this.reject('exit unfillable');}
      p.mark=q.proceeds;p.markTs=s.ts;p.unpriced=false;delete p.failedSince;
      const ratio=q.proceeds/p.cost;
      p.peakRatio=Math.max(p.peakRatio,ratio);
      const strong=score(s)>=80 && s.mevRisk===false && entryRisk(s,policy)===null;
      const trail=strong?.30:.18;
      const heldMs=s.ts-p.opened;
      const adaptive=this.c.hunter && research?.version>=118;
      if(adaptive&&heldMs>=hunterExit.afterMs)p.lastFlow=hunterFlow(s,research,heldMs);
      let reason='',fraction=1;
      const remainingCap=p.cost;
      if(p.parkedAt)reason='recovered exit';
      else if(s.mayhem===true||this.halted||this.dailyHalt||flowRisk(s,this.c)||creatorRisk(s,this.c)||s.risk?.mintAuthorityDisabled!==true||s.risk?.freezeAuthorityDisabled!==true||s.risk?.supportedTokenProgram!==true||!unit(s.risk?.top10Share)||s.risk.top10Share>maxTop10Share)reason='risk exit';
      else if(ratio<=.65)reason='loss threshold';
      else if(ratio<=p.peakRatio*(1-trail))reason='trailing exit';
      else if(adaptive&&p.lastFlow?.low)reason='low activity';
      else if(!adaptive&&heldMs>=this.c.maxHoldMs&&(this.c.hunter||!strong))reason='time exit';
      else if(!p.partial && ratio>=2){reason='partial profit';fraction=.5;}
      else if(!strong && ratio>=1.6)reason='weak momentum profit';
      this.metrics(s.ts);
      if(!reason&&(this.halted||this.dailyHalt))reason='portfolio halt';
      if(!reason)return {action:'hold',netReturn:ratio-1};
      const part=fraction===1?q:quote(s,'sell',p.units*fraction,this.c);
      if(!part.ok){this.failures++;return this.reject('partial unfillable');}
      const cost=remainingCap*fraction,unitsSold=p.units*fraction;
      const pnl=part.proceeds-cost;
      this.cash+=part.proceeds;this.fees+=part.fees;
      this.closed.push({mint:s.mint,ts:s.ts,reason,pnl,cost,fees:part.fees,partial:fraction!==1});
      if(fraction===1){this.positions.delete(s.mint);this.cooldown.set(s.mint,s.ts+this.c.cooldownMs);}
      else {p.units*=1-fraction;p.cost*=1-fraction;p.partial=true;
        const mark=quote(s,'sell',p.units,this.c);p.mark=mark.ok?mark.proceeds:0;p.unpriced=!mark.ok;
        p.peakRatio=p.mark/p.cost;}
      this.metrics(s.ts);
      return {action:fraction===1?'sell':'partial',reason,pnlSol:pnl,unitsSold,costSol:cost,proceedsSol:part.proceeds,
        ...(reason==='low activity'?{flow:p.lastFlow}:{})};
    }
    if(this.halted||this.dailyHalt)return this.reject('portfolio halt');
    if(this.c.hunter&&this.cooldown.has(s.mint))return this.reject('already sampled');
    if(s.ts<(this.cooldown.get(s.mint)??0))return this.reject('cooldown');
    if(this.activeCount()>=this.c.maxOpen)return this.reject('position cap');
    if(research?.version>=115&&s.ageMs>entryAgeLimit(research))return this.reject('entry window expired');
    if(s.contextRiskBlock===true)return this.reject('context concentration/liquidity risk');
    // Old journal rows must reconstruct the original ledgers, including open
    // positions below the new floor. Exits above never consult this check.
    let entryCapUsd,sourceBoard;
    if(research?.version>=112){
      if(s.mayhem!==false)return this.reject('mayhem or unknown mode');
      entryCapUsd=marketCapUsd(s,research.supply);
      if(entryCapUsd===null)return this.reject('mcap unavailable');
      if(entryCapUsd<entryFloorUsd)return this.reject('mcap below floor');
    }
    if(research?.version>=113){
      sourceBoard=boardStatus(research.boards,s.mint,s.ts,research.version);
      if(!listed(sourceBoard))return this.reject(sourceBoard==='outside'?'outside boards':'boards unavailable');
    }
    const risk=entryRisk(s,policy); if(risk)return this.reject(risk);
    if(score(s)<this.c.minScore)return this.reject('weak signal');
    const q=quote(s,'buy',this.c.positionUsd/s.solUsd,this.c);
    if(!q.ok)return this.reject(q.reason);
    if(q.cost>this.cash)return this.reject('insufficient cash');
    // Evaluate the immediate liquidation and a hypothetical recovery scenario.
    // The scenario is a hurdle, NOT a prediction or verified statistical edge.
    const immediate=quote(s,'sell',q.units,this.c);
    let assessment;
    if(this.c.hunter){
      // Check both the post-buy curve and the unmodified observed reserves.
      // Never carry synthetic liquidity forward into a later mark or sale.
      const net=this.c.positionUsd/s.solUsd*(1-s.fees.curve-s.fees.provider);
      const delta=s.vToken*net/(s.vSol+net);
      const after={...s,vSol:s.vSol+net,realSol:s.realSol+net,vToken:s.vToken-delta,realToken:s.realToken-delta};
      const reverse=quote(after,'sell',q.units,this.c);
      if(!immediate.ok||!reverse.ok)return this.reject('no round trip');
      const roundTripLoss=1-Math.min(immediate.proceeds,reverse.proceeds)/q.cost;
      if(roundTripLoss>.15)return this.reject('round trip cost');
      assessment={roundTripLoss};
    }else{
      const raised={...s,vSol:s.vSol*Math.sqrt(1+this.c.scenarioRise),
        vToken:s.vToken/Math.sqrt(1+this.c.scenarioRise)};
      const target=quote(raised,'sell',q.units,this.c);
      if(!immediate.ok||!target.ok||target.proceeds/q.cost-1<this.c.minEdge)return this.reject('net hurdle / sellability');
      assessment={scenarioNet:target.proceeds/q.cost-1};
    }
    this.cash-=q.cost;this.fees+=q.fees;
    this.positions.set(s.mint,{maxTop10Share,source:s.source,units:q.units,cost:q.cost,mark:immediate.proceeds,
      opened:s.ts,markTs:s.ts,partial:false,peakRatio:immediate.proceeds/q.cost,unpriced:false});
    this.metrics(s.ts);
    return {action:'buy',costSol:q.cost,slippage:q.required,...assessment,...(entryCapUsd?{entryCapUsd}:{}),
      ...(sourceBoard?{sourceBoard,bothBoards:sourceBoard==='both'}:{})};
  }
  markUnavailable(mint,ts) {
    const p=this.positions.get(mint);if(!p||!pos(ts)||ts<this.lastTs)return false;
    this.unavailable(p,ts);this.lastTs=ts;this.metrics(ts);return true;
  }
  report() {
    const parked=[...this.positions.values()].filter(p=>p.parkedAt);
    const net= sum(this.closed.map(t=>t.pnl)), eq=this.equity();
    return {mode:'PAPER counterfactual',events:this.events,startingSol:this.startSol,cashSol:this.cash,
      markedEquitySol:eq,markedEquityUsd:eq*this.lastSolUsd,solReturn: eq/this.startSol-1,
      realizedPnlSol:net,feesSol:this.fees,open:this.positions.size,activeOpen:this.activeCount(),
      parked:parked.length,parkedCostSol:sum(parked.map(p=>p.cost)),
      unpriced:[...this.positions.values()].filter(p=>p.unpriced).length,
      exitLegs:this.closed.length,winningLegs:this.closed.filter(t=>t.pnl>0).length,
      maxDrawdown:this.maxDrawdown,halted:this.halted,failedExitQuotes:this.failures,
      rejected:this.rejected};
  }
}
