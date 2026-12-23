// PumpFomo read:pump, public board data only. Never send a candidate or a wallet.
import {appendFileSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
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
  const mints=new Set();
  for(const row of data.entries){
    if(row?.c==='solana:mainnet'&&row.lp==='pump'&&pubkey(row.m))mints.add(row.m);
  }
  return {name,ts:Math.min(fetched,data.serverTs),mints};
}

// Save only the exact address, decisions and timestamps for repeatable replay.
export function boardStatus(proof,mint,ts){
  if(!pubkey(mint)||proof?.mint!==mint||!fresh(proof.checkedAt,ts))return 'unavailable';
  for(const name of ['movers','trending']){
    const row=proof[name];
    if(!fresh(row?.ts,proof.checkedAt)||!fresh(row.ts,ts)||typeof row.found!=='boolean')return 'unavailable';
    if(!row.found)return 'outside';
  }
  return 'both';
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
    if(this.calls>=maxCalls){this.status='limit';return null;}
    try{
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
      if(!result[name].found)break;
    }
    return {...result,checkedAt:this.clock()};
  }
  async diagnostic(){
    const a=await this.read('movers'),b=a&&await this.read('trending');
    if(!b||!fresh(a.ts,this.clock()))return null;
    return {movers:a.mints.size,trending:b.mints.size,both:[...a.mints].filter(m=>b.mints.has(m)).length};
  }
}
