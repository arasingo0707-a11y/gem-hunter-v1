// PumpFomo read:pump, public board data only. Never send a candidate or a wallet.
import {appendFileSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {liveVersion,entryFloorUsd,maxEntryAgeMs,inWatchBand} from './entry-policy.mjs';
import {pubkey} from './forensics.mjs';

const ttl=60_000, maxCalls=1200;
const fresh=(ts,now)=>Number.isSafeInteger(ts)&&ts>0&&ts<=now&&now-ts<=ttl;
export const validKey=k=>typeof k==='string'&&/^pf_live_[a-zA-Z0-9_-]{8,256}$/.test(k);

export function parseBoard(body,name,now){
  const {data,meta}=body??{};
  const fetched=Date.parse(meta?.fetchedAt);
  if(!['movers','trending'].includes(name)||data?.board!==name||meta?.source!=='pump.fun'||
     !Array.isArray(data.entries)||data.entries.length>150||
     !fresh(fetched,now)||!fresh(data.serverTs,now))throw Error('invalid board');
  const mints=new Set(),hints=new Map();
  for(const row of data.entries){
    if(row?.c==='solana:mainnet'&&row.lp==='pump'&&pubkey(row.m)){
      mints.add(row.m);
      const volume=[row.vUsd24h,row.vUsd].map(v=>typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?Number(v):v)
        .find(v=>Number.isFinite(v)&&v>=0)??null;
      hints.set(row.m,{volume,age:Number.isFinite(row.age)&&row.age>=0?row.age:null,
        cap:Number.isFinite(row.mc)?row.mc:0,graduated:row.gd>0});
    }
  }
  return {name,ts:Math.min(fetched,data.serverTs),mints,hints};
}

// Save only the exact address, decisions and timestamps for repeatable replay.
export const listed=status=>['movers','trending','both'].includes(status);
export function boardStatus(proof,mint,ts,version=liveVersion){
  if(!pubkey(mint)||proof?.mint!==mint||!fresh(proof.checkedAt,ts))return 'unavailable';
  for(const name of ['movers','trending']){
    const row=proof[name];
    if(!fresh(row?.ts,proof.checkedAt)||!fresh(row.ts,ts)||typeof row.found!=='boolean')return 'unavailable';
    if(version<116&&!row.found)return 'outside';
  }
  if(proof.movers.found)return proof.trending.found?'both':'movers';
  return proof.trending.found?'trending':'outside';
}

export class Boards{
  #key;
  constructor({key=process.env.PUMPFOMO_API_KEY,dir,request=fetch,clock=Date.now}={}){
    this.#key=key;this.clock=clock;this.request=request;
    this.cache=new Map();this.retry=0;this.calls=0;
    this.status=validKey(key)?'ready':'key';
    if(dir){
      this.path=join(dir,'paper-board-calls.log');
      try{
        if(existsSync(this.path))this.calls=readFileSync(this.path,'utf8').split('\n').filter(Boolean).length;
      }catch{this.calls=maxCalls;this.status='storage';}
    }
  }
  async read(name){
    if(!['movers','trending'].includes(name)||!validKey(this.#key))return null;
    const now=this.clock(),cached=this.cache.get(name);
    if(now<this.retry)return null;
    if(cached&&fresh(cached.ts,now))return cached;
    try{
      // Include diagnostic reads made by another process since boot.
      if(this.path&&existsSync(this.path)){
        this.calls=Math.max(this.calls,readFileSync(this.path,'utf8').split('\n').filter(Boolean).length);
      }
      if(this.calls>=maxCalls){this.status='limit';return null;}
      if(this.path)appendFileSync(this.path,now+'\n',{mode:0o600});
      this.calls++;
    }catch{this.status='storage';return null;}
    try{
      const res=await this.request('https://api.pumpfomo.com/v1/pump/boards/'+name+'?chains=solana',
        {headers:{Authorization:'Bearer '+this.#key},redirect:'error',signal:AbortSignal.timeout(3200)});
      if(!res.ok){
        this.status='HTTP '+res.status;
        this.retry=this.clock()+Math.max(60000,(Number(res.headers.get('retry-after'))||0)*1000);
        if([401,402,403].includes(res.status))this.retry=Infinity;
        this.cache.clear();return null;
      }
      if(Number(res.headers.get('content-length'))>1000000)throw Error('size');
      let length=0;const chunks=[];
      for await(const chunk of res.body){
        length+=chunk.length;if(length>1000000)throw Error('size');
        chunks.push(chunk);
      }
      const row=parseBoard(JSON.parse(Buffer.concat(chunks).toString('utf8')),name,this.clock());
      this.cache.set(name,row);this.status='ok';return row;
    }catch{
      this.status='unavailable';this.retry=this.clock()+60000;this.cache.clear();return null;
    }
  }
  async check(mint){
    if(!pubkey(mint))return null;
    const result={mint};
    for(const name of ['movers','trending']){
      const row=await this.read(name);
      if(!row)return null;
      result[name]={ts:row.ts,found:row.mints.has(mint)};
    }
    return {...result,checkedAt:this.clock()};
  }
  async discover(){
    const a=await this.read('movers'),b=a&&await this.read('trending');
    const now=this.clock();
    if(!b||!fresh(a.ts,now)||!fresh(b.ts,now))return null;
    const union=new Set([...a.mints,...b.mints]),entries=[],graduates=[],singles=[],oldMints=[];
    const counts={moversOnly:0,trendingOnly:0,both:0};
    let both=0,tooOld=0,extended=0;
    for(const mint of union){
      const x=a.hints.get(mint),y=b.hints.get(mint);
      const source=x&&y?'both':x?'movers':'trending';
      if(source==='both')both++;
      if(x?.graduated||y?.graduated){graduates.push(mint);continue;}
      const age=Math.max(x?.age??-1,y?.age??-1),cap=Math.max(x?.cap??0,y?.cap??0);
      if(age>maxEntryAgeMs/1000){oldMints.push(mint);tooOld++;continue;}
      if(age>600)extended++;
      // Board hints only rank candidates. Chain data still determines entry.
      entries.push({mint,age,cap,source,volume:x?.volume??y?.volume??null});
      if(age>=60&&cap>=entryFloorUsd){
        if(source==='both')counts.both++;
        else {counts[source+'Only']++;singles.push({mint,source});}
      }
    }
    entries.sort((x,y)=>Number(y.age>=60)-Number(x.age>=60)||
      Number(inWatchBand(y.cap))-Number(inWatchBand(x.cap))||y.cap-x.cap);
    return {total:union.size,both,entries,oldMints,graduates,singles,graduated:graduates.length,tooOld,extended,counts,
      expiresAt:Math.min(a.ts,b.ts)+ttl};
  }
  async diagnostic(){
    const a=await this.read('movers'),b=a&&await this.read('trending');
    if(!b||!fresh(a.ts,this.clock()))return null;
    return {movers:a.mints.size,trending:b.mints.size,both:[...a.mints].filter(m=>b.mints.has(m)).length};
  }
}

// Target one full scan every 20 minutes. Spread the remaining call budget
// across the remaining pilot time, keeping spare pairs for local MCAP hits.
export class BoardScan {
  constructor(boards,end,onScan){
    this.boards=boards;this.end=end;this.onScan=onScan;
    this.next=0;this.lockedUntil=0;this.pending=null;
    this.stats={scans:0,errors:0,total:0,common:0,shortlist:0,queued:0};
  }
  async refresh(onDemand=false){
    if(this.pending)return this.pending;
    const b=this.boards,now=b.clock(),remaining=this.end-now;
    if(remaining<=0||now<this.lockedUntil||now<b.retry)return;
    const pairs=Math.floor((maxCalls-b.calls)/2);
    if(pairs<1){b.status='limit';return;}
    if(now<this.next&&(!onDemand||pairs<=Math.ceil(remaining/1200000)))return;
    this.lockedUntil=now+61000;
    this.next=now+Math.max(1200000,Math.ceil(remaining/pairs));
    this.pending=b.discover().then(info=>{
      if(!info){this.stats.errors++;return;}
      this.stats.scans++;
      this.stats.counts=info.counts;
      this.stats.total=info.total;this.stats.common=info.both;
      this.stats.graduated=info.graduated;
      this.stats.tooOld=info.tooOld;
      this.stats.extended=info.extended;
      this.stats.shortlist=info.entries.length;
      this.stats.queued+=this.onScan({...info,onDemand});
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
  async check(mint){
    await this.refresh(true);
    const now=this.boards.clock(),result={mint,checkedAt:now};
    for(const name of ['movers','trending']){
      const row=this.boards.cache.get(name);
      if(now<this.boards.retry||!fresh(row?.ts,now))return null;
      result[name]={ts:row.ts,found:row.mints.has(mint)};
    }
    return result;
  }
}
