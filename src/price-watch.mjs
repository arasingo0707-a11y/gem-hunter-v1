// The price study owns a separate append-only file. Its data is never passed
// to the entry engine, position monitor, wallet scoring or the trade journal.
import {appendFileSync,existsSync,statSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pubkey,RpcReader} from './forensics.mjs';
import {readQuotes,batchSize} from './curve-quotes.mjs';
import {entryFloorUsd} from './entry-policy.mjs';

const minute=60000,limit=64*1024*1024;
export const checkpoints=[1,5,10,15,30];
const sources={movers:'Hareketliler',trending:'Popülerler',both:'Ortak'};
const errors={account:'hesap doğrulanamadı',reserve:'rezerv eksik',mayhem:'Mayhem',complete:'eğri tamamlandı',
  unsupported:'desteklenmeyen eğri',time:'zincir saati geçersiz',limit:'RPC sınırı',rpc:'RPC yanıtı yok',
  early:'zincir zamanı hedefe ulaşmadı',late:'ölçüm süresi geçti'};
const terminal=new Set(['mayhem','complete','unsupported']);
const date=ts=>new Date(ts).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'});
const ratio=n=>n.toLocaleString('tr-TR',{maximumFractionDigits:3})+'x';
const validTime=x=>Number.isSafeInteger(x)&&x>0;
const due=(p,k)=>k===0?p.ts:p.values.get(0).at+k*minute;
const width=k=>k===0?90000:45000;
const deadline=(p,k)=>due(p,k)+width(k);
const positive=n=>Number.isFinite(n)&&n>0;
const fail=()=>{throw Error('Invalid price study record');};

export class PriceWatch{
  rows=new Map();
  active=new Set();
  busy=false;
  paused='';
  retry=0;
  constructor({start,dir,clock=Date.now,reader=()=>new RpcReader({maxCalls:2}),running=()=>true}){
    this.start=start;this.clock=clock;this.reader=reader;this.running=running;
    if(!validTime(start)){this.paused='Başlangıç zamanı geçersiz.';return;}
    if(!dir)return;
    this.path=join(dir,'paper-prices-'+start+'.jsonl');
    try{
      if(!existsSync(this.path))return;
      if(statSync(this.path).size>limit)throw Error('Price file full');
      const raw=readFileSync(this.path,'utf8');
      for(const line of raw.split('\n'))if(line)this.apply(JSON.parse(line));
      if(raw&&!raw.endsWith('\n'))throw Error('Incomplete price file');
    }catch{this.paused='Fiyat dosyası okunamadı. Kayıtları koruyun.';}
  }
  apply(event){
    const {ts,items}=event;
    if(!validTime(ts)||ts<this.start||!Array.isArray(items)||!items.length||
       new Set(items.map(x=>x.mint)).size!==items.length)fail();
    if(event.type==='start'){
      if(items.length>300)fail();
      for(const {mint,source,eligible} of items){
        const old=this.rows.get(mint);
        if(!pubkey(mint)||typeof source!=='string'||!Object.hasOwn(sources,source)||typeof eligible!=='boolean'||
           old&&(old.values.has(0)||ts<=deadline(old,0)))fail();
        this.rows.set(mint,{mint,source,eligible,ts,values:new Map(),attempts:new Map()});
        this.active.add(mint);
      }
      return;
    }
    if(event.type!=='sample'||items.length>batchSize)fail();
    for(const {mint,k,price,error} of items){
      const p=this.rows.get(mint);
      if(!p||ts<p.ts||p.stop||p.values.has(k)||k!==0&&(!checkpoints.includes(k)||!p.values.has(0)))fail();
      if(error!==undefined){
        if(typeof error!=='string'||!Object.hasOwn(errors,error)||price!==undefined)fail();
        const count=(p.attempts.get(k)?.count??0)+1;
        p.attempts.set(k,{ts,count,error});
        if(terminal.has(error)){p.stop=error;p.stopAt=k;this.active.delete(mint);}
        continue;
      }
      const {at,slot}=event;
      if(!validTime(at)||!validTime(slot)||!positive(price)||at>ts||ts-at>30000||
         at<due(p,k)||at>deadline(p,k)||k>0&&slot<=p.values.get(0).slot)fail();
      p.values.set(k,{at,slot,price});
      if(k===30)this.active.delete(mint);
    }
  }
  save(event){
    if(this.paused||!this.running())return;
    try{
      if(this.path){
        const line=JSON.stringify(event)+'\n';
        if((existsSync(this.path)?statSync(this.path).size:0)+Buffer.byteLength(line)>limit)throw Error('Price file full');
        appendFileSync(this.path,line,{mode:0o600});
      }
      this.apply(event);
    }catch{this.paused='Fiyat kaydı durdu. Dosyayı ve alanı kontrol edin.';}
  }
  scan(entries,ts){
    if(this.paused)return;
    const items=[];
    for(const {mint,source,age,cap} of entries){
      const old=this.rows.get(mint);
      if(old&&(old.values.has(0)||ts<=deadline(old,0)||old.stop))continue;
      items.push({mint,source,eligible:age>=60&&cap>=entryFloorUsd});
    }
    if(items.length)this.save({type:'start',ts,items});
  }
  pending(now){
    const jobs=[];
    for(const mint of this.active){
      const p=this.rows.get(mint),has=p.values.has(0);
      if(now>deadline(p,has?30:0)){this.active.delete(mint);continue;}
      for(const k of has?checkpoints:[0]){
        if(p.values.has(k)||now>deadline(p,k))continue;
        const target=due(p,k),attempt=p.attempts.get(k);
        // Leave time for finalization; targets are always checked against block time.
        if(now>=target+13000&&(!attempt||attempt.count<4&&now-attempt.ts>=12000))
          jobs.push({mint,k,target,eligible:p.eligible,attempts:attempt?.count??0});
        break;
      }
    }
    return jobs.sort((a,b)=>Number(a.k!==0)-Number(b.k!==0)||a.attempts-b.attempts||
      Number(b.eligible)-Number(a.eligible)||a.target-b.target).slice(0,batchSize);
  }
  async tick(){
    const now=this.clock();
    if(this.paused||this.busy||!this.running()||now<this.retry)return;
    const jobs=this.pending(now);
    if(!jobs.length)return;
    this.busy=true;
    try{
      let batch;
      try{batch=await readQuotes(jobs.map(j=>j.mint),this.reader(),this.clock);}
      catch{batch={error:'rpc'};}
      const ts=this.clock();
      if(!this.running())return;
      this.retry=ts+(batch.error==='limit'?minute:2500);
      const items=[];
      for(const [i,{mint,k,target}] of jobs.entries()){
        const p=this.rows.get(mint);
        if(due(p,k)!==target)continue;
        const result=batch.quotes?.[i];
        const error=batch.error??(batch.at<target?'early':batch.at>deadline(p,k)?'late':
          ts-batch.at>30000||ts<batch.at||k>0&&batch.slot<=p.values.get(0).slot?'time':result?.error);
        items.push({mint,k,...(error?{error}:{price:result.price})});
      }
      if(items.length)this.save({type:'sample',ts,slot:batch.slot,at:batch.at,items});
    }finally{this.busy=false;}
  }
  report(bought=new Set(),details=false){
    const now=this.clock(),all=[...this.rows.values()],priced=all.filter(p=>p.values.has(0));
    const missing=(p,k)=>(k>=p.stopAt?errors[p.stop]:undefined)??errors[p.attempts.get(k)?.error]??(now>deadline(p,k)?'süre geçti':'bekliyor');
    const lines=['V1.20 • Bağımsız fiyat takibi (SOL)',...(this.paused?[this.paused]:[]),
      'Farklı aday '+all.length+' • İlk fiyat '+priced.length+' • Liste eşiğinde ilk fiyat '+
      priced.filter(p=>p.eligible).length+'/'+all.filter(p=>p.eligible).length];
    const reasons=new Map();
    for(const p of all)if(!p.values.has(0)){
      const key=missing(p,0);reasons.set(key,(reasons.get(key)??0)+1);
    }
    if(reasons.size)lines.push('İlk fiyat eksik • '+[...reasons].map(([key,n])=>key+' '+n).join(' • '));
    const without=priced.filter(p=>!bought.has(p.mint));
    lines.push('GEM Avcısı alımı olmayanlar • Ölçülen / zamanı gelen');
    for(const k of checkpoints){
      const ready=without.filter(p=>now>=due(p,k)),seen=ready.filter(p=>p.values.has(k));
      const ratios=seen.map(p=>p.values.get(k).price/p.values.get(0).price);
      lines.push(k+' dk • '+seen.length+'/'+ready.length+' • 2x ve üstü '+ratios.filter(r=>r>=2).length+
        ' • Yarıya inen '+ratios.filter(r=>r<=.5).length);
    }
    const sorted=details?all.sort((a,b)=>b.ts-a.ts||Number(b.eligible)-Number(a.eligible)):[];
    if(details==='recent')lines.push('Son adaylar • En fazla 6 adres');
    for(const p of details==='recent'?sorted.slice(0,6):sorted){
      lines.push('',date(p.ts)+' TSİ • '+sources[p.source]+(p.eligible?' • Liste eşiğinde':' • Ön seçim'),
        p.mint,bought.has(p.mint)?'GEM Avcısı sanal alım kaydı var':'GEM Avcısı sanal alım kaydı yok');
      const first=p.values.get(0);
      if(!first){lines.push('İlk fiyat • '+missing(p,0));continue;}
      lines.push('İlk fiyat '+first.price.toPrecision(7)+' SOL • '+date(first.at));
      for(const k of checkpoints){
        const v=p.values.get(k);
        lines.push(k+' dk • '+(v?ratio(v.price/first.price)+' ('+Math.round((v.at-first.at)/1000)+' sn)':missing(p,k)));
      }
    }
    lines.push('Ölçümler anlıktır. Ara hareketler ve net kâr bilinmez.');
    return lines.join('\n');
  }
}
