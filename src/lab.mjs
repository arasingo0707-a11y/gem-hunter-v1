// Independent paper accounts. Identical inputs, no signing or order endpoints.
import {entryAgeLimit,entryShareLimit,measuredShare} from './entry-policy.mjs';
import {boardStatus,listed as isListed} from './boards.mjs';
import {Discovery} from './discovery.mjs';
import {Engine,entryFloorUsd,marketCapUsd} from './engine.mjs';
import {explainSkip} from './quality.mjs';
import {WalletBook} from './wallets.mjs';

export const profiles=[
  {name:'Mevcut',minLiquiditySol:5,minScore:70,positionUsd:20},
  {name:'Dengeli',minLiquiditySol:2,minScore:65,positionUsd:15},
  {name:'Agresif',minLiquiditySol:1,minScore:60,positionUsd:10}
];
const minute=60000;
const hunter={name:'GEM Avcısı',hunter:true,minLiquiditySol:.25,minScore:0,positionUsd:10,maxHoldMs:3*minute /* replay through V1.17 only */};
function armCounters(){
  return {paths:new Rejections(),liquid:0,both:0,groups:{unknown:0,observed:0,mixed:0,other:0},causes:{}};
}
function trialDecision(a,s,extra,measured,held){
  // Only a first observation can use assumed movement. Never replace an
  // expired comparison, measured movement or an exit quote with this proxy.
  const assumed=!held&&extra?.comparison==='first'&&s.volatility==null&&s.adverseMove==null;
  const result=a.engine.onSnapshot(assumed?{...s,volatility:.02,adverseMove:.02}:s,extra);
  const t=a.trial;
  if(result.action==='buy'){
    const cap=result.entryCapUsd??marketCapUsd(s,extra.supply);
    const entry={missingHistory:!s.activity,assumed,measured,cap:Number.isFinite(cap)&&cap>0?cap:null,
      upper:s.risk.top10Share,reserve:s.realSol};
    t.entries.set(s.mint,entry);
    result.entry=entry;
  }
  if(!held&&result.action==='skip')t.skips[result.reason]=(t.skips[result.reason]??0)+1;
  return result;
}
function trialReport(a){
  const {startedAt,entries,skips}=a.trial;
  const groups={complete:{buys:0,closed:0,wins:0,pnl:0},missing:{buys:0,closed:0,wins:0,pnl:0}};
  let assumed=0,upper=0,inBand=0;
  const pnl=new Map();
  for(const leg of a.engine.closed)pnl.set(leg.mint,(pnl.get(leg.mint)??0)+leg.pnl);
  for(const [mint,e] of entries){
    const g=e.missingHistory?groups.missing:groups.complete;
    g.buys++;
    if(e.assumed)assumed++;
    if(!e.measured)upper++;
    if(e.cap>=10000&&e.cap<=20000)inBand++;
    if(a.engine.positions.has(mint))continue;
    const net=pnl.get(mint);
    g.closed++;g.pnl+=net;if(net>0)g.wins++;
  }
  return {startedAt,groups,assumed,upper,inBand,skips:{...skips}};
}

// Count only matched, single-account round trips, using the signer's net SOL
// debit and credit. A partial exit or missing interval invalidates the pair.
export class MatchedWallets {
  book=new WalletBook();
  observed=new Map();
  pairs=0;
  signals(s,block){
    if(!block?.trades||!s.activity){
      this.observed.delete(s.mint);
      return 0;
    }
    const trades=block.trades;
    let h=this.observed.get(s.mint);
    if(!h||s.ts-h.ts>minute) h={pending:new Map(),seen:new Set()};
    h.ts=s.ts;
    this.observed.set(s.mint,h);
    if(this.observed.size>1000)this.observed.delete(this.observed.keys().next().value);
    const buyers=new Set();
    // The history used here must predate the decision and exclude this mint.
    for(const t of trades)if(t.side==='buy'&&t.ts<=s.ts&&t.ts>=s.ts-minute&&this.book.proven(t.wallet,s.ts,s.mint))buyers.add(t.wallet);
    for(const t of [...trades].reverse()){
      if(h.seen.has(t.signature)||t.ts>s.ts||t.ts<s.ts-minute)continue;
      h.seen.add(t.signature);
      const old=h.pending.get(t.wallet);
      h.pending.delete(t.wallet);
      if(!t.leg||!Number.isSafeInteger(t.leg.lamports)||t.leg.lamports<=0)continue;
      if(t.side==='buy'){
        h.pending.set(t.wallet,t);
      }else if(t.side==='sell'&&old&&t.ts>old.ts&&old.leg.account===t.leg.account&&old.leg.units===t.leg.units){
        if(this.book.record({wallet:t.wallet,mint:s.mint,complete:true,closedAt:t.ts,
          costSol:old.leg.lamports/1e9,netReturn:t.leg.lamports/old.leg.lamports-1},s.ts))this.pairs++;
      }
    }
    return buyers.size;
  }
}

// One reference per rejected mint. Only later observed prices count. These
// are price paths, never hypothetical fills, holdings, fees or portfolio P&L.
class Rejections {
  paths=new Map();
  observe(s,decision,detail,ageLimit){
    if(s.migrated!==false||s.venue!=='pump-sol-curve'||!Number.isFinite(s.quoteTs)||
       s.ts<s.quoteTs||s.ts-s.quoteTs>30000||!(s.vToken>0&&s.vSol>0))return;
    const price=s.vSol/s.vToken;
    const p=this.paths.get(s.mint);
    if(!p){
      if(decision.action==='skip'&&s.ageMs>=minute&&s.ageMs<=ageLimit)
        this.paths.set(s.mint,{ts:s.ts,price,reason:decision.reason,detail,high:0,low:Infinity});
      return;
    }
    if(s.ts<=p.ts||s.ts-p.ts>600000)return;
    if(decision.action==='buy')p.bought=true;
    const before=p.high;
    const ratio=price/p.price;
    p.high=Math.max(p.high,ratio);p.low=Math.min(p.low,ratio);
    if(!p.after5&&s.ts-p.ts>=300000)p.after5=ratio;
    const levels=[2,5,10].filter(k=>before<k&&ratio>=k);
    if(levels.length)return {mint:s.mint,levels,reason:p.reason,detail:p.detail,ts:s.ts,
      rejectedAt:p.ts,bought:p.bought===true};
  }
  report(){
    const all=[...this.paths.values()],seen=all.filter(p=>p.high>0);
    const hits=k=>seen.filter(p=>p.high>=k).length;
    return {rejectedMints:all.length,followed:seen.length,noLaterPrice:all.length-seen.length,
      x2:hits(2),x5:hits(5),x10:hits(10),halved:seen.filter(p=>p.low<=.5).length,
      observedAfter5m:seen.filter(p=>p.after5).length};
  }
}

export class Lab {
  constructor(referenceSolUsd,startedAt){
    this.startedAt=startedAt;
    this.arms=profiles.map(p=>({name:p.name,
      engine:new Engine({...p,startingUsd:1000,referenceSolUsd,maxOpen:2,maxQuoteAgeMs:30000,maxSlip:.07})}));
    this.resetStudy();
  }
  // Keep portfolio state. Older research lacks a verified mode and must
  // never confer wallet scores or price milestones on the new cohort.
  resetStudy(){
    this.firstHit=undefined;
    this.wallets=new MatchedWallets();
    this.discovery=new Discovery();
    this.highlights=[];
    this.quality={samples:0,expanded:0,recovered:0,first:0,expired:0,issues:{}};
    this.mints=new Set();
    this.capWindows=new Map();
    this.boardCounts={movers:0,trending:0,both:0,outside:0,unavailable:0};
    this.counts={samples:0,eligibleAge:0,missingActivity:0,missingPriceChange:0,
      actualDistribution:0,upperBound:0,above35:0,creatorSales:0,provenSignals:0};
    for(const arm of this.arms)Object.assign(arm,armCounters());
  }
  standardOnly(){
    if(this.filtered)return;
    this.filtered=true;
    this.resetStudy();
  }
  open(){return new Set(this.arms.flatMap(a=>[...a.engine.positions.keys()]));}
  missing(mint,ts){for(const a of this.arms)a.engine.markUnavailable(mint,ts);}
  observe(raw,extra,blocked=false){
    if([110,111,112,113,114,115,116,117,118,119,120].includes(extra?.version))this.standardOnly();
    if(raw.mayhem===true||(this.filtered&&raw.mayhem!==false)){
      return this.arms.map(({name,engine})=>({name,...(raw.mayhem===true&&engine.positions.has(raw.mint)?
        engine.onSnapshot(raw):{action:'skip',reason:'mayhem or unknown mode'})}));
    }
    if([111,112,113,114,115,116,117,118,119,120].includes(extra?.version)&&!this.hunter){
      this.hunter={name:hunter.name,...armCounters(),trial:{startedAt:raw.ts,entries:new Map(),skips:{}},
        engine:new Engine({...hunter,startingUsd:1000,referenceSolUsd:raw.solUsd,maxOpen:2,maxQuoteAgeMs:30000,maxSlip:.07})};
      this.arms.push(this.hunter);
    }
    const listed=extra?.version>=113?boardStatus(extra.boards,raw.mint,raw.ts,extra.version):'both';
    if(extra?.version>=113&&Object.hasOwn(extra,'boards'))this.boardCounts[listed]++;
    const proven=isListed(listed)?this.wallets.signals(raw,extra):this.wallets.signals(raw,null);
    const ageLimit=entryAgeLimit(extra),maxTop10Share=entryShareLimit(extra);
    const s={...raw,risk:{...raw.risk},activity:raw.activity?{...raw.activity,provenWallets:proven}:null,
      contextRiskBlock:blocked||raw.ageMs>ageLimit};
    const share=extra?.distribution?.share;
    const measured=extra?.version>=115?measuredShare(s,extra)!==null:Number.isFinite(share)&&share>=0&&share<=1&&share<=s.risk.top10Share;
    if(measured)s.risk.top10Share=share;
    if(isListed(listed))this.discovery.observe(s,extra,measured);
    if([18,19,110,111,112,113,114,115,116,117,118,119,120].includes(extra?.version)){
      const q=this.quality;
      q.samples++;
      if(extra.expanded){q.expanded++;if(s.activity)q.recovered++;}
      if(extra.comparison==='first')q.first++;
      if(extra.comparison==='expired')q.expired++;
      if(extra.historyIssue)q.issues[extra.historyIssue]=(q.issues[extra.historyIssue]??0)+1;
    }
    const c=this.counts;
    c.samples++;this.mints.add(s.mint);
    c[measured?'actualDistribution':'upperBound']++;
    if(!s.activity)c.missingActivity++;
    if(s.volatility==null)c.missingPriceChange++;
    if(s.risk.creatorDump===true)c.creatorSales++;
    if(proven)c.provenSignals++;
    const eligible=!s.contextRiskBlock&&!s.migrated&&s.ageMs>=minute&&s.sameCreationBlock===false;
    if(eligible){c.eligibleAge++;if(s.risk.top10Share>.35)c.above35++;}
    // Separate historical coverage from new observations. Count a mint only
    // once per window even if it crosses the threshold repeatedly.
    if(eligible&&[111,112,113,114,115,116,117,118,119,120].includes(extra?.version)&&s.source==='observed-snapshot'&&
       s.venue==='pump-sol-curve'&&s.migrated===false&&Number.isFinite(s.quoteTs)&&
       s.quoteTs>0&&s.quoteTs<=s.ts&&s.ts-s.quoteTs<=30000){
      const cohort=extra.version===111?111:112;
      const w=this.capWindows.get(cohort)??{seen:new Set(),reached:new Set(),below:0,above:0,unknown:0};
      this.capWindows.set(cohort,w);
      w.seen.add(s.mint);
      const cap=marketCapUsd(s,extra.supply);
      if(cap===null)w.unknown++;
      else if(cap<entryFloorUsd)w.below++;
      else {w.above++;w.reached.add(s.mint);}
    }
    const hits=[];
    const decisions=this.arms.map(a=>{
      const e=a.engine;
      if(eligible&&s.realSol>=e.c.minLiquiditySol){
        a.liquid++;
        if(Number.isFinite(s.risk.top10Share)&&s.risk.top10Share>=0&&s.risk.top10Share<=maxTop10Share)a.both++;
      }
      const held=e.positions.has(s.mint);
      const result=a.trial?trialDecision(a,s,extra,measured,held):e.onSnapshot(s,extra);
      const detail=!held&&result.action==='skip'?explainSkip(s,result,{...e.c,maxTop10Share},measured,extra?.historyIssue):null;
      if(detail){
        a.groups[detail.group]++;
        for(const key of [...detail.unknown,...detail.observed])a.causes[key]=(a.causes[key]??0)+1;
      }
      const hit=isListed(listed)?a.paths.observe(s,held||result.reason==='already sampled'?{}:result,detail,ageLimit):undefined;
      if(hit)hits.push({name:a.name,...hit});
      return {name:a.name,...result,...(detail?{detail}:{}),...(hit?{hit}:{})};
    });
    if(hits.length){
      this.firstHit??=hits;
      this.highlights.push(hits);
      if(this.highlights.length>5)this.highlights.shift();
    }
    return decisions;
  }
  capReport(version){
    const w=this.capWindows.get(version);
    return {floor:entryFloorUsd,seen:w?.seen.size??0,reached:w?.reached.size??0,
      below:w?.below??0,above:w?.above??0,unknown:w?.unknown??0};
  }
  report(){
    return {startedAt:this.startedAt,filtered:this.filtered===true,capWindow:this.capReport(112),boardCounts:{...this.boardCounts},discovery:this.discovery.report(),quality:structuredClone(this.quality),highlights:[...this.highlights],...this.counts,uniqueMints:this.mints.size,walletPairs:this.wallets.pairs,
      arms:this.arms.map(a=>{
        const e=a.engine,full=e.closed.filter(t=>!t.partial).length;
        return {name:a.name,...e.report(),...(a.trial?{trial:trialReport(a)}:{}),buys:full+e.positions.size,fullSales:full,partialSales:e.closed.length-full,
          groups:{...a.groups},causes:{...a.causes},liquid:a.liquid,both:a.both,missed:a.paths.report(),dailyHalt:e.dailyHalt};
      })};
  }
}
