// Read-only study. Outcomes describe sampled SOL prices, never wallet returns.
// The trading engine never receives these labels or wallet candidates.
import {entryAgeLimit,entryShareLimit} from './entry-policy.mjs';
import {pubkey} from './forensics.mjs';
import {marketCapUsd} from './engine.mjs';

const minute=60_000;
const finite=Number.isFinite;
const positive=x=>finite(x)&&x>0;
const features=['breadth','inflow','rising','creatorSale','concentrated','repeat','pastCrash'];

function buyersAt(s,r,birth){
  if(!s.activity||r.historyIssue||!Array.isArray(r.trades)||!pubkey(r.creator))return null;
  const buyers=new Set();
  for(const t of r.trades){
    if(!t||!pubkey(t.wallet)||!finite(t.ts)||t.ts<Math.max(birth,s.ts-minute)||t.ts>s.quoteTs||
       !['buy','sell'].includes(t.side)||!positive(t.sol))return null;
    if(t.side==='buy'&&t.wallet!==r.creator)buyers.add(t.wallet);
  }
  return buyers;
}

function sample(s,price,labels){
  return {ts:s.ts,quote:s.quoteTs,last:s.quoteTs,price,labels,high:0,low:Infinity};
}

function advance(p,s,price){
  if(!p||s.ts<=p.ts||s.quoteTs<=p.last||s.quoteTs<=p.ts)return false;
  const elapsed=s.quoteTs-p.quote;
  const ratio=price/p.price;
  if(elapsed>6*minute||!positive(ratio))return false;
  p.last=s.quoteTs;
  p.high=Math.max(p.high,ratio);
  p.low=Math.min(p.low,ratio);
  if(elapsed<3*minute||p.result!==undefined)return false;
  p.peakBeforeResult=p.high;
  p.lowBeforeResult=p.low;
  p.result=ratio;
  p.knownAt=s.ts;
  return true;
}

function counts(rows){
  const settled=rows.filter(p=>p.result!==undefined);
  return {total:rows.length,settled:settled.length,unknown:rows.length-settled.length,
    doubled:settled.filter(p=>p.result>=2).length,down:settled.filter(p=>p.result<1).length,
    halved:settled.filter(p=>p.result<=.5).length};
}

function summary(map){
  const rows=[...map.values()];
  const parts={};
  for(const key of features){
    parts[key]={};
    for(const side of ['yes','no']){
      const subset=rows.filter(p=>p.labels[key]===(side==='yes'));
      parts[key][side]=counts(subset);
      parts[key][side].peaks=[5,10,50].map(k=>subset.filter(p=>p.high>=k).length);
      parts[key][side].followed=subset.filter(p=>p.high>0).length;
    }
    parts[key].unknown=rows.length-parts[key].yes.total-parts[key].no.total;
  }
  const seen=rows.filter(p=>p.high>0);
  return {...counts(rows),parts,followed:seen.length,
    faded:rows.filter(p=>p.peakBeforeResult>=2&&p.result<1).length,
    recovered:rows.filter(p=>p.lowBeforeResult<=.8&&p.result>=1).length,
    peaks:[2,5,10,50].map(k=>seen.filter(p=>p.high>=k).length),
    hitHalf:seen.filter(p=>p.low<=.5).length};
}

function stats(history=[],before=Infinity){
  let n=0,hits=0,halved=0;
  for(const p of history){
    if(!(p.knownAt<before))continue;
    n++;
    if(p.result>=2)hits++;
    if(p.result<=.5)halved++;
  }
  return {n,hits,halved,candidate:n>=5&&hits/n>=.6};
}

function record(map,id,p){
  if(!map.has(id))map.set(id,[]);
  map.get(id).push(p);
}

export class Discovery {
  early=new Map();
  band=new Map();
  buyers=new Map();
  wallets=new Map();
  creators=new Map();
  seen=new Set();
  withSupply=new Set();
  observe(s,r,measured){
    if(![19,110,111,112,113,114,115,116,117,118,119,120].includes(r?.version)||s.mayhem===true||(r.version>=110&&s.mayhem!==false)||s.source!=='observed-snapshot'||s.venue!=='pump-sol-curve'||
       s.migrated!==false||s.sameCreationBlock!==false||!positive(s.ts)||!positive(s.quoteTs)||
       s.ts<s.quoteTs||s.ts-s.quoteTs>30000||!finite(s.ageMs)||s.ageMs<0||
       !positive(s.vSol)||!positive(s.vToken))return;
    const mint=s.mint,price=s.vSol/s.vToken,birth=s.ts-s.ageMs;
    if(!positive(price)||s.quoteTs<birth)return;
    this.seen.add(mint);
    const first=this.early.get(mint),entry=this.buyers.get(mint);
    if(advance(first,s,price)&&first.creator)record(this.creators,first.creator,first);
    if(advance(entry,s,price)){
      for(const wallet of entry.wallets)record(this.wallets,wallet,entry);
    }
    advance(this.band.get(mint),s,price);
    if(s.ageMs>entryAgeLimit(r))return;
    const cap=marketCapUsd(s,r.supply);
    if(positive(cap))this.withSupply.add(mint);
    const inBand=cap>=15000&&cap<=20000&&!this.band.has(mint);
    const early=s.ageMs<=2*minute;
    if(!inBand&&(!early||first&&entry))return;
    const buyers=buyersAt(s,r,birth);
    const creator=pubkey(r.creator)?r.creator:null;
    // Lock every feature at the reference observation. Even a price seen
    // between this token's launch and its first observation cannot qualify a wallet.
    const repeat=buyers?.size?[...buyers].some(w=>stats(this.wallets.get(w),birth).candidate):null;
    const a=s.activity;
    const history=creator?stats(this.creators.get(creator),birth):null;
    const labels={
      breadth:buyers?buyers.size>=5:null,
      inflow:buyers&&finite(a.buySol)&&finite(a.sellSol)&&a.buySol>=0&&a.sellSol>=0?
        a.buySol>1.5*a.sellSol:null,
      rising:buyers&&r.comparison==='ready'&&finite(a?.momentum)?a.momentum>0:null,
      creatorSale:buyers&&typeof s.risk?.creatorDump==='boolean'?s.risk.creatorDump:null,
      concentrated:measured?s.risk.top10Share>entryShareLimit(r):null,
      repeat,
      pastCrash:history?.n?history.halved>0:null
    };
    if(early&&!first)this.early.set(mint,{...sample(s,price,labels),creator});
    if(early&&!entry&&buyers?.size){
      this.buyers.set(mint,{...sample(s,price,labels),wallets:[...buyers]});
    }
    if(inBand)this.band.set(mint,sample(s,price,labels));
  }
  report(){
    const leaders=[];
    for(const [wallet,history] of this.wallets){
      const row=stats(history);
      if(row.candidate)leaders.push({wallet,...row});
    }
    leaders.sort((a,b)=>b.hits-a.hits||a.halved-b.halved||a.wallet.localeCompare(b.wallet));
    return {seen:this.seen.size,withSupply:this.withSupply.size,
      early:summary(this.early),band:summary(this.band),buyers:summary(this.buyers),
      wallets:this.wallets.size,candidates:leaders.length,leaders:leaders.slice(0,3)};
  }
}
