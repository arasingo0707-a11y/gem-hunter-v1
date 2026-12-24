import {appendFileSync,existsSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {readQuotes,batchSize} from './curve-quotes.mjs';
import {horizons,errors,minute,grace,scenario,target,stamp,signed,multiple} from './sale-book.mjs';
import {label} from './report-tr.mjs';

const limit=32*1024*1024;
const terminal=new Set(['complete','mayhem','unsupported']);
const thresholds=[2,5,10];
const valid=x=>Number.isSafeInteger(x)&&x>0;
const fail=()=>{throw Error('Invalid after-sale record');};
const onTime=(p,k,at,ts)=>valid(at)&&valid(ts)&&at<=ts&&ts-at<=30000&&at>=target(p,k)&&at<=target(p,k)+grace;
const validQuote=q=>q&&[q.vToken,q.vSol].every(x=>Number.isFinite(x)&&x>0)&&
  [q.realToken,q.realSol].every(x=>Number.isFinite(x)&&x>=0)&&Number.isFinite(q.vSol/q.vToken)&&q.vSol/q.vToken>0;

// Only measurements and Telegram receipts go in this file. The original
// ledger is the source of sale IDs and remains fully replayable without it.
export class AfterSales{
  paused='';
  retry=0;
  busy=false;
  sending=false;
  alerts=new Map();
  constructor(book,{dir,start,clock=Date.now,reader,running=()=>true,send,read=readQuotes}={}){
    Object.assign(this,{book,start,clock,reader,running,send,read});
    if(!dir)return;
    this.path=join(dir,'paper-after-'+start+'.jsonl');
    try{
      if(!existsSync(this.path))return;
      if(statSync(this.path).size>limit)fail();
      const raw=readFileSync(this.path,'utf8');
      if(raw&&!raw.endsWith('\n'))fail();
      for(const line of raw.split('\n'))if(line)this.apply(JSON.parse(line));
    }catch{this.paused='Satış sonrası kayıt okunamadı. Dosyayı koruyun.';}
  }
  apply(e){
    if(!valid(e.ts)||e.ts<this.start)fail();
    if(e.type==='sent'){
      if(!Array.isArray(e.keys)||!e.keys.length||!e.keys.every(k=>this.alerts.has(k)))fail();
      for(const key of e.keys)this.alerts.delete(key);
      return;
    }
    const p=this.book.rows.get(e.id),k=e.k;
    if(!p||p.stop||!horizons.includes(k)||p.values.has(k)||e.ts<target(p,k))fail();
    if(e.type==='miss'){
      const n=(p.attempts.get(k)?.count??0)+1;
      if(!Object.hasOwn(errors,e.error)||n>4)fail();
      p.attempts.set(k,{count:n,ts:e.ts,error:e.error});
      if(terminal.has(e.error)){p.stop=e.error;p.stopAt=k;this.book.active.delete(p.id);}
      return;
    }
    if(e.type!=='sample'||!validQuote(e.q)||!onTime(p,k,e.at,e.ts)||!valid(e.slot)||
       [...p.values.values()].some(v=>v.slot>=e.slot||v.at>=e.at))fail();
    const ratio=e.q.vSol/e.q.vToken/p.price;
    if(!Number.isFinite(ratio)||ratio<=0)fail();
    const peak=Math.max(1,...[...p.values.values()].map(v=>v.ratio));
    const v={ratio,at:e.at,ts:e.ts,slot:e.slot,model:scenario(p,e.q)};
    p.values.set(k,v);
    if(k===180)this.book.active.delete(p.id);
    for(const level of thresholds)if(peak<level&&ratio>=level)
      this.alerts.set(p.id+'/'+level,{p,k,v,level});
    if(k===30&&p.account==='GEM Avcısı')this.alerts.set(p.id+'/review',{p,k,v,level:0});
  }
  save(event){
    if(this.paused||!this.running())return;
    try{
      const line=JSON.stringify(event)+'\n';
      if(this.path&&(existsSync(this.path)?statSync(this.path).size:0)+Buffer.byteLength(line)>limit)fail();
      this.apply(event);
      if(this.path)appendFileSync(this.path,line,{mode:0o600});
    }catch{this.paused='Satış sonrası takip durdu. Dosya ve disk alanını kontrol edin.';}
  }
  pending(now){
    const jobs=[];
    for(const id of this.book.active){
      const p=this.book.rows.get(id);
      if(now>target(p,180)+grace){this.book.active.delete(id);continue;}
      for(const k of horizons){
        const due=target(p,k),last=p.attempts.get(k);
        if(p.values.has(k)||now>due+grace)continue;
        if(now>=due+13000&&(!last||last.count<4&&now-last.ts>=12000))jobs.push({p,k,due});
        break;
      }
    }
    return jobs.sort((a,b)=>a.due-b.due);
  }
  async tick(){
    const now=this.clock();
    if(this.paused||this.busy||!this.running()||now<this.retry)return;
    const jobs=this.pending(now);
    if(!jobs.length)return;
    this.busy=true;
    try{
      const mints=[...new Set(jobs.map(j=>j.p.mint))].slice(0,batchSize);
      let batch;
      try{batch=await this.read(mints,this.reader(),this.clock,true);}
      catch{batch={error:'rpc'};}
      const ts=this.clock();
      if(!this.running())return;
      this.retry=ts+(batch.error==='limit'?minute:2500);
      for(const {p,k} of jobs){
        const i=mints.indexOf(p.mint);
        if(i<0)continue;
        const q=batch.quotes?.[i],{slot,at}=batch;
        const error=batch.error??(!onTime(p,k,at,ts)||!valid(slot)||
          [...p.values.values()].some(v=>v.slot>=slot)?'time':q?.error??(!validQuote(q)?'reserve':null));
        this.save(error?{type:'miss',ts,id:p.id,k,error}:{type:'sample',ts,id:p.id,k,slot,at,q});
      }
    }finally{this.busy=false;}
  }
  async flush(){
    if(!this.send||this.paused||this.sending||!this.running()||this.clock()<this.nextSend||!this.alerts.size)return;
    this.sending=true;
    try{
      const {p,k,v}=this.alerts.values().next().value;
      const group=[...this.alerts].filter(([,a])=>a.p.id===p.id&&a.k===k);
      const levels=group.map(([,a])=>a.level).filter(Boolean);
      const lines=['GEM Hunter V1.20 • Satış sonrası • SANAL',p.account+' • '+(p.partial?'Kısmi':'Tam')+' • '+label(p.reason),
        p.mint,'Satış '+stamp(p.ts)+' TSİ • Sonuç '+signed(p.pnl)+' SOL',
        k+' dk • Satış anı fiyatına göre '+multiple(v.ratio)];
      if(levels.length)lines.push('İlk ölçülen eşikler • '+levels.map(x=>x+'x').join(', '));
      lines.push(v.model?'Aynı miktarı bekletme tahmini • Net '+signed(v.model.pnl)+' SOL • Fark '+signed(v.model.delta)+' SOL':
        'Bu miktar için net satış tahmini yok.');
      if(k===30&&this.book.compare(p).testWait)lines.push('Geçmişe göre seçilen bekleme denemesi • '+
        (!v.model?'Net sonuç belirsiz':v.model.delta>0?'Bekleme daha iyi':v.model.delta<0?'İlk satış daha iyi':'Eşit'));
      lines.push('Tahmin bakiyeyi değiştirmez.');
      this.nextSend=this.clock()+minute;
      if(await this.send(lines.join('\n'))){
        this.save({type:'sent',ts:this.clock(),keys:group.map(([key])=>key)});
        this.nextSend=this.clock()+3000;
      }
    }catch{this.nextSend=this.clock()+minute;}
    finally{this.sending=false;}
  }
  report(query,ended=false,brief=false){
    if(this.paused)return this.paused;
    return this.book.report(this.clock(),query,ended,brief);
  }
}
