// Experimental live PAPER only; free new-token discovery + bounded public RPC sampling.
// No private keys, trading endpoints, paid feeds, or automatic deposit.
import {appendFileSync,mkdirSync,readFileSync,statSync,existsSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {maxEntryAgeMs,entryAgeLimit,liveVersion,inWatchBand} from './entry-policy.mjs';
import {Engine,entryFloorUsd,marketCapUsd} from './engine.mjs';
import {BoardScan,Boards,boardStatus,listed} from './boards.mjs';
import {observeCandidate,solUsd} from './live-data.mjs';
import {pubkey,decode58,RpcReader} from './forensics.mjs';
import {collectContext,ContextBook} from './context.mjs';
import {RpcStats} from './quality.mjs';
import {SaleBook} from './sale-book.mjs';
import {AfterSales} from './after-sales.mjs';
import {PriceWatch} from './price-watch.mjs';
import {ScanReview} from './scan-review.mjs';
import {RpcGate,ScanPool} from './scan-pool.mjs';
import {SingleWatch} from './single-watch.mjs';
import {CurveWatch,formatCurveWatch} from './curve-watch.mjs';
import {Lab} from './lab.mjs';
import {checkSocial,SocialBook} from './social-links.mjs';
import {formatFlow,flowRule,formatParked,formatPositions,formatCapWindow,formatPreview,formatSocial,formatSocialRow,formatDiscovery,formatQuality,formatHit,formatLab,formatPaperReport,formatPaperTrade} from './report-tr.mjs';
const cap=160*1024*1024,period=7*86400000;
export const pilotConfig=referenceSolUsd=>({startingUsd:1000,referenceSolUsd,maxOpen:2,maxQuoteAgeMs:30000});
const ledgers=(engine,lab)=>[engine,...(lab?.arms??[]).map(a=>a.engine)];
export function parkDue(engine,lab,ts){
  return ledgers(engine,lab).flatMap(e=>e.parkDue(ts).map(p=>({...p,name:e.c.name??'İlk pilot'})));
}
// Coalesce shared mints. A holding active in another account keeps its
// normal coverage. Parked-only mints consume no ticks between retries.
export function heldSchedule(engine,lab,now){
  const regular=new Set(),due=new Map();
  for(const e of ledgers(engine,lab))for(const [mint,p] of e.positions){
    if(!p.parkedAt)regular.add(mint);
    else if(p.retryAt<=now)due.set(mint,Math.min(due.get(mint)??Infinity,p.retryAt));
  }
  for(const m of regular)due.delete(m);
  return {regular:[...regular],due:[...due.keys()].sort((a,b)=>due.get(a)-due.get(b))};
}
function formatBoardCounts(c){
  return 'Liste tahmini • 1–60 dk, 11.000 $ ve üzeri, eğri açık görünüyor'+
    '\nSadece Hareketliler '+c.moversOnly+' • Sadece Popülerler '+c.trendingOnly+' • Ortak '+c.both;
}
export function restoreJournal(rows,{historical=false,details=false}={}){
  const review=new ScanReview(details),sales=new SaleBook();
  const header=rows[0];
  if(header?.type!=='session'||header.version!==1||header.mode!=='live-paper'||!Number.isFinite(header.startedAt)||
    !(header.referenceSolUsd>0))throw Error('Invalid paper journal header; do not reset');
  const engine=new Engine(pilotConfig(header.referenceSolUsd)),context=new ContextBook(),candidates=new Map(),markers=new Map();
  const socials=new SocialBook(),watch=new CurveWatch(),singles=new SingleWatch();
  const counter=()=>({scans:0,queued:0,samples:0,listed:0,both:0,last:null,buys:{},graduated:0,tooOld:0,extended:0});
  const summary=counter(),previous=counter(),v116=counter(),v117=counter(),v118=counter(),v119=counter(),current=counter();
  const counters=v=>v===liveVersion?current:v===119?v119:v===118?v118:v===117?v117:v===116?v116:v===115?previous:summary;
  let newest=0;
  let snapshots=0,contexts=0,ended=false,lab=null,filtered=false,hunterEra=false,capEra=false,boardEra=false,recoveryEra=false;
  for(const r of rows.slice(1)){
    if(ended)throw Error("Unexpected record after session end");
    if(r.type==='window-end'){ended=true;continue;}
    if(r.type==='social'){
      if(!filtered||!lab?.mints.has(r.mint))throw Error('Unexpected social observation');
      socials.add(r);
      continue;
    }
    if(r.type==='context'){if(!context.add(r.record))throw Error('Invalid context journal');contexts++;continue;}
    if(r.type==='paper-review'){
      if(![119,120].includes(r.version)||r.version<newest||r.ts<header.startedAt)throw Error('Invalid review version');
      newest=r.version;review.event(r);continue;
    }
    if(r.type==='paper-board-scan'){
      const union=[116,117,118,119,120].includes(r.version),total=union?r.total:r.common;
      if((r.version!=null&&![115,116,117,118,119,120].includes(r.version))||(r.version??114)<newest)throw Error('Invalid board scan version');
      if(!Number.isSafeInteger(r.ts)||r.ts<header.startedAt||!Number.isSafeInteger(r.common)||r.common<0||r.common>150||
        ![total,r.shortlist,r.queued].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=300-r.common)||
        total<r.common||r.queued>r.shortlist||r.shortlist>total)throw Error('Invalid board scan');
      const stats=counters(r.version);
      if(r.version){
        const version='V1.'+(r.version-100);
        const bounded=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
        if(![r.graduated,r.tooOld,r.extended].every(n=>bounded(n,total))||
           ![r.counts?.moversOnly,r.counts?.trendingOnly,r.counts?.both].every(n=>bounded(n,150))||
           r.counts.both>Math.min(r.common,r.shortlist)||
           r.graduated+r.tooOld+r.shortlist!==total||r.extended>r.shortlist)throw Error('Invalid '+version+' board counts');
        if(!Array.isArray(r.graduates)||r.graduates.length!==r.graduated||
           !r.graduates.every(pubkey)||new Set(r.graduates).size!==r.graduated)throw Error('Invalid '+version+' graduates');
        if(union){
          const ids=new Set([...r.graduates,...(Array.isArray(r.singles)?r.singles.map(x=>x?.mint):[])]);
          if(!Array.isArray(r.singles)||r.singles.length>total-r.common||r.singles.length+r.counts.both>r.shortlist||
             !['movers','trending'].every(k=>r.counts[k+'Only']<=150-r.common&&
               r.singles.filter(x=>x?.source===k).length===r.counts[k+'Only'])||
             ids.size!==r.graduated+r.singles.length||r.singles.some(x=>!pubkey(x?.mint)||!['movers','trending'].includes(x.source)))
            throw Error('Invalid '+version+' single-list entries');
          if(r.version===116)singles.scan(r);
          if(r.version>=119)review.scan(r);
        }
        watch.complete(r.graduates,r.ts);
        newest=r.version;
        stats.graduated+=r.graduated;stats.tooOld+=r.tooOld;stats.extended+=r.extended;
      }
      recoveryEra=true;stats.scans++;stats.queued+=r.queued;stats.last=r;
      continue;
    }
    if(r.type==='paper-park'){
      if(!Number.isSafeInteger(r.ts)||r.ts<engine.lastTs||!parkDue(engine,lab,r.ts).length)
        throw Error('Invalid V1.14 maintenance record');
      engine.lastTs=r.ts;recoveryEra=true;continue;
    }
    if(r.type==='unpriced'){engine.markUnavailable(r.mint,r.ts);lab?.missing(r.mint,r.ts);continue;}
    if(r.type!=='snapshot'||r.snapshot?.source!=='observed-snapshot'||r.candidate?.mint!==r.snapshot.mint||
      r.marker?.ts!==r.snapshot.ts)throw Error('Invalid paper journal record');
    const s={...r.snapshot};
    if(!Number.isFinite(s.ts)||s.ts<engine.lastTs||s.ts<=(engine.seenTs.get(s.mint)??0))throw Error('Invalid journal order');
    const version=r.research?.version;
    if(newest&&(![115,116,117,118,119,120].includes(version)||version<newest))throw Error('Legacy snapshot after V1.'+(newest-100)+' boundary');
    if([115,116,117,118,119,120].includes(version))newest=version;
    const stats=counters(version);
    if(recoveryEra&&![114,115,116,117,118,119,120].includes(r.research?.version))throw Error('Legacy snapshot after V1.14 boundary');
    if([114,115,116,117,118,119,120].includes(r.research?.version))recoveryEra=true;
    if(boardEra&&![113,114,115,116,117,118,119,120].includes(r.research?.version))throw Error('Legacy snapshot after V1.13 boundary');
    if([113,114,115,116,117,118,119,120].includes(r.research?.version))boardEra=true;
    if(capEra&&![112,113,114,115,116,117,118,119,120].includes(r.research?.version))throw Error('Legacy snapshot after V1.12 boundary');
    if([112,113,114,115,116,117,118,119,120].includes(r.research?.version))capEra=true;
    if(hunterEra&&![111,112,113,114,115,116,117,118,119,120].includes(r.research?.version))throw Error('Legacy snapshot after V1.11 boundary');
    if([111,112,113,114,115,116,117,118,119,120].includes(r.research?.version))hunterEra=true;
    if([110,111,112,113,114,115,116,117,118,119,120].includes(r.research?.version)){
      if(typeof s.mayhem!=='boolean')throw Error('Missing verified curve mode');
      filtered=true;
    }else if(filtered)throw Error('Legacy snapshot after V1.10 boundary');
    if([17,18,19,110,111,112,113,114,115,116,117,118,119,120].includes(r.research?.version)||historical){
      lab??=new Lab(historical?header.referenceSolUsd:s.solUsd,historical?header.startedAt:s.ts);
      const ds=lab.observe(s,r.research,context.at(s.mint,s.ts,s.source).riskBlock===true);
      for(const d of ds)sales.observe(s,r.research,d);
      review.decision(s,ds);
      watch.observe(s,r.research,ds);singles.observe(s,r.research,ds);
      if([114,115,116,117,118,119,120].includes(r.research?.version)){
        stats.samples++;
        const source=boardStatus(r.research.boards,s.mint,s.ts,version);
        if(listed(source))stats.listed++;
        if(source==='both')stats.both++;
        for(const d of ds)if(d.action==='buy')stats.buys[d.name]=(stats.buys[d.name]??0)+1;
      }
    }else if(lab)throw Error('Missing V1.10 data after upgrade');
    s.contextRiskBlock=context.at(s.mint,s.ts,s.source).riskBlock===true||(!engine.positions.has(s.mint)&&s.ageMs>entryAgeLimit(r.research));
    const result=engine.onSnapshot(s,r.research);
    sales.observe(s,r.research,result);
    if([114,115,116,117,118,119,120].includes(r.research?.version)&&result.action==='buy')stats.buys.Pilot=(stats.buys.Pilot??0)+1;
    candidates.set(s.mint,r.candidate);markers.set(s.mint,r.marker);snapshots++;
  }
  return {header,engine,context,candidates,markers,snapshots,contexts,ended,lab,socials,summary,previous,v116,v117,v118,v119,current,watch,singles,review,sales};
}
// Separate, read-only replay. Do not backfill the new account on startup.
export function previewHunter(rows){
  const end=rows.findIndex(r=>r.type==='snapshot'&&[111,112,113,114,115,116,117,118,119,120].includes(r.research?.version));
  const past=rows.slice(0,end<0?rows.length:end).map(r=>
    r.type==='snapshot'&&r.research?.version===110?{...r,research:{...r.research,version:111}}:r);
  return restoreJournal(past).lab?.report().arms.find(a=>a.trial);
}
async function notify(message){
  const token=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;if(!token||!chat)return false;
  if(message.length>4000){
    const split=message.lastIndexOf('\n',4000);
    if(split>0)return await notify(message.slice(0,split))&&await notify(message.slice(split+1));
  }
  try{const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chat,text:message}),signal:AbortSignal.timeout(8000)});
    if(!r.ok){console.warn('Telegram HTTP',r.status);return false;}
    return (await r.json()).ok===true;
  }catch{console.warn('Telegram unavailable');}
}
function validSig(s){try{return typeof s==='string'&&s.length<=88&&decode58(s).length===64;}catch{return false;}}
export class CandidateQueue{
  constructor(capacity=3){this.direct=new Map();this.stream=new Map();this.turn=0;this.priority=new Map();this.capacity=capacity;this.later=new Map();this.pending=new Map();this.seen=new Set();}
  offer(e,now,solPrice){
    if(e?.txType!=='create'||!pubkey(e.mint)||!validSig(e.signature)||this.seen.has(e.mint))return false;
    this.seen.add(e.mint);if(this.seen.size>10000)this.seen.delete(this.seen.values().next().value);
    this.stream.set(e.mint,{signature:e.signature,receivedAt:now});
    if(this.stream.size>10000)this.stream.delete(this.stream.keys().next().value);
    if(this.direct.has(e.mint))return false;
    // Stream MCAP only suggests priority. Never pass it to the order engine.
    if(Number.isFinite(e.marketCapSol)&&e.marketCapSol>0&&solPrice>0&&inWatchBand(e.marketCapSol*solPrice)&&this.capacity){
      if(this.pending.size>=this.capacity){
        const last=[...this.pending.values()].reverse().find(x=>!x.createdAt&&!x.bandHint);
        if(!last)return false;
        this.pending.delete(last.mint);
      }
      this.pending.set(e.mint,{mint:e.mint,signature:e.signature,receivedAt:now,bandHint:true});
      return true;
    }
    if(this.pending.size>=this.capacity)return false;
    this.pending.set(e.mint,{mint:e.mint,signature:e.signature,receivedAt:now});return true;
  }
  offerBoard({entries,expiresAt},now,held,known){
    this.direct.clear();
    if(expiresAt<=now)return 0;
    for(const {mint} of entries){
      if(!pubkey(mint)||held.has(mint))continue;
      const old=known.get(mint);
      if(old?.createdAt&&now-old.createdAt>maxEntryAgeMs)continue;
      const event=this.stream.get(mint);
      const signature=event&&now-event.receivedAt<=maxEntryAgeMs?event.signature:undefined;
      for(const queue of [this.priority,this.pending,this.later])queue.delete(mint);
      this.direct.set(mint,{mint,signature,receivedAt:now,...old,fromBoard:true,expiresAt});
    }
    return this.direct.size;
  }
  // Short rotations reserve time for fresh price comparisons, discovery
  // and delayed reviews. Open positions keep their outer planTick priority.
  takeDirect(now){
    for(const [mint,c] of this.direct){
      this.direct.delete(mint);
      if(c.expiresAt>now)return c;
    }
    return null;
  }
  next(now){
    const direct=this.takeDirect(now);
    if(direct)return direct;
    for(const [mint,c] of this.pending){
      if(c.bandHint&&now-c.receivedAt>=45000&&now-c.receivedAt<=maxEntryAgeMs&&!(c.due>now)){
        this.pending.delete(mint);return {...c,bandHint:false};
      }
    }
    for(const [mint,c] of this.priority){
      if(now-(c.createdAt??c.receivedAt)>maxEntryAgeMs){this.priority.delete(mint);continue;}
      if(c.bandReview&&c.due<=now){
        this.priority.delete(mint);
        return c;
      }
    }
    const rotation=[this.priority,this.pending,this.priority,this.later];
    for(let i=0;i<4;i++){
      const queue=rotation[this.turn++%4];
      for(const [m,c] of queue){
        if(now-(c.createdAt??c.receivedAt)>maxEntryAgeMs){queue.delete(m);continue;}
        if(!c.createdAt&&now-c.receivedAt<45000||c.due>now)continue;
        queue.delete(m);
        return c;
      }
    }
    return null;
  }
  requeue(c,now){
    if(now-(c.createdAt??c.receivedAt)>maxEntryAgeMs||this.direct.has(c.mint))return;
    if(c.priority){
      if(c.bandReview&&this.priority.size>=Math.min(4,this.capacity)){
        const stale=[...this.priority.values()].find(p=>!p.bandReview);
        if(stale){this.priority.delete(stale.mint);this.requeue({...stale,priority:false},now);}
      }
      if(this.priority.size<Math.min(4,this.capacity)){
        this.priority.set(c.mint,c);
        return;
      }
    }else if(c.followUp&&c.due>now){
      if(this.later.size<40)this.later.set(c.mint,c);
      return;
    }
    if(this.pending.size>=this.capacity){
      if(!c.createdAt)return;
      this.pending.delete([...this.pending.keys()].at(-1));
    }
    this.pending.set(c.mint,c);
  }
}
// Return after the first comparison for dormant tokens, then take a later
// sample to measure missed moves without keeping the entire queue occupied.
export function revisit(c,s,now,supply,status){
  const rounds=(c.rounds??0)+1;
  if(s.mayhem===true||s.migrated||s.ageMs>=maxEntryAgeMs)return null;
  if(status==='outside'){
    // Allow one recheck after the current board expires. No membership
    // proof is carried forward and the shared quota still applies.
    if(c.relisted||!inWatchBand(marketCapUsd(s,supply)))return null;
    return {...c,rounds,relisted:true,priority:false,followUp:true,bandReview:false,due:now+62000};
  }
  // One fast second measurement per mint. Do not monopolise the queue.
  const bandReview=!c.bandReviewed&&inWatchBand(marketCapUsd(s,supply));
  if(bandReview)return {...c,rounds,priority:true,followUp:false,bandReview:true,bandReviewed:true,due:now+1500};
  if(c.bandReview)c={...c,bandReview:false};
  if(rounds>=2&&s.realSol<1){
    if(c.followUp)return null;
    return {...c,rounds,priority:false,followUp:true,due:now+300000};
  }
  return {...c,rounds,priority:s.realSol>=1,followUp:false,due:now+1500};
}
export function planTick(open,pending,turn,index,now){
  const chooseOpen=()=>open.length?open[index%open.length]:null;
  const useOpen=open.length&&turn%(open.length+1)!==open.length;
  if(!useOpen){
    const c=pending.next(now);
    if(c)return {candidate:c,index};
  }
  return {mint:chooseOpen(),index:index+1};
}
// On-demand lookup after the local screen. Held positions never wait on a
// remote list. Other accounts cannot open on a held-only observation.
export async function screenBoards(live,boards,held,blocked,clock=Date.now){
  const {snapshot:s,research:r}=live;
  if(held||blocked||s.mayhem!==false||s.migrated!==false||s.sameCreationBlock!==false||
     s.ageMs<60000||s.ageMs>entryAgeLimit(r)||s.ts-s.quoteTs>30000||
     !(marketCapUsd(s,r.supply)>=entryFloorUsd))return;
  r.boards=await boards.check(s.mint);
  const now=clock(),elapsed=now-s.ts;
  s.ageMs+=elapsed;s.latencyMs+=elapsed;s.ts=now;live.marker.ts=now;
  r.boardStatus=boardStatus(r.boards,s.mint,now,r.version);
}
async function run(){
  if(process.env.PAPER_TRADING==='false')throw Error('Real trades are not implemented');
  const dir=process.env.DATA_DIR||'data';mkdirSync(dir,{recursive:true,mode:0o700});
  const path=join(dir,'paper-live.jsonl'),lockPath=join(dir,'paper-live.lock');
  const boards=new Boards({dir});
  if(process.argv.includes('--boards-check')){
    const counts=await boards.discover();
    if(!counts){
      console.log('Liste kontrolü başarısız • '+boards.status+' • Doğrulama olmadan yeni alım yapılmaz.');
      process.exitCode=1;return;
    }
    console.log('Listeler okundu • Hareketliler '+boards.cache.get('movers').mints.size+' • Popülerler '+boards.cache.get('trending').mints.size+' • Farklı coin '+counts.total+' • Ortak '+counts.both);
    console.log('Eğri tamamlandı '+counts.graduated+' • 60 dk üzeri '+counts.tooOld+' • Ön seçim '+counts.entries.length);
    console.log(formatBoardCounts(counts.counts));
    return;
  }
  if(process.argv.includes('--check')){
    console.log(JSON.stringify({mode:'LIVE PAPER ONLY',journalExists:existsSync(path),telegramConfigured:!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID),paidApis:false}));return;
  }
  const afterIndex=process.argv.indexOf('--after');
  const why=process.argv.indexOf('--why');
  const brief=process.argv.includes('--brief');
  const pricesOnly=process.argv.includes('--prices');
  const moves=process.argv.includes('--moves');
  const status=process.argv.includes('--status');
  const preview=process.argv.includes('--hunter-preview');
  if(afterIndex>=0||why>=0||pricesOnly||moves||brief||status||preview||process.argv.includes('--cap-coverage')||process.argv.includes('--compare')||process.argv.includes('--validate')){
    if(statSync(path).size>cap)throw Error('Journal exceeds limit');
    const raw=readFileSync(path,'utf8');
    const end=raw.lastIndexOf('\n');
    if(end<0||process.argv.includes('--validate')&&end!==raw.length-1)throw Error('Incomplete journal');
    const rows=raw.slice(0,end).split('\n').map(JSON.parse);
    if(preview){console.log(formatPreview(previewHunter(rows)));return;}
    const state=restoreJournal(rows,{historical:process.argv.includes('--compare'),details:why>=0});
    state.lab?.standardOnly();
    console.log('V1.20 • Kayıt sayısı',state.snapshots,'• İlk oturum',new Date(state.header.startedAt).toISOString());
    if(afterIndex>=0){
      const study=new AfterSales(state.sales,{dir,start:state.header.startedAt});
      console.log(study.report(process.argv[afterIndex+1],state.ended));return;
    }
    if(why>=0){
      const prices=new PriceWatch({dir,start:state.header.startedAt});
      console.log(state.review.explain(prices,state.singles.bought,process.argv[why+1]));return;
    }
    const priceReport=details=>new PriceWatch({dir,start:state.header.startedAt}).report(state.singles.bought,details);
    if(pricesOnly){console.log(priceReport('recent'));return;}
    if(moves){
      const last=state.previous.last;
      if(last)console.log('V1.15 son başarılı tarama • '+new Date(last.ts).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})+
        ' TSİ • Tek listedeki adayların adresleri taramaya kaydedilmedi.\n'+formatBoardCounts(last.counts));
      console.log(state.singles.report(true));console.log(priceReport(true));return;
    }
    if(process.argv.includes('--cap-coverage')&&state.lab){
      console.log(formatCapWindow(state.lab.capReport(111),true));
    }
    if(process.argv.includes('--compare')&&state.lab){
      console.log('Geçmiş kayıtların sanal tekrarı');
      console.log(formatLab(state.lab.report()));
      console.log(formatDiscovery(state.lab.report().discovery,true));
    }
    if(brief||status){
      const z=state.current;
      console.log('V1.20 • SANAL • Başarılı tarama '+z.scans+' • Liste kuyruğuna eklenen '+z.queued+' • İstek '+boards.calls+'/1200');
      console.log('Giriş 1–60 dk • İlk 10 en fazla %49 • MCAP en az 11.000 $ • Hareketliler veya Popülerler');
      console.log(flowRule);console.log(state.review.summary());
      const study=new AfterSales(state.sales,{dir,start:state.header.startedAt});
      console.log(study.report(null,state.ended,true));
      console.log('Tarama toplamı • Eğri tamamlandı '+z.graduated+' • 60 dk üzeri '+z.tooOld+' • Ön seçimde 10 dk üzeri '+z.extended);
      if(z.last)console.log('Son tarama '+new Date(z.last.ts).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})+' TSİ • Farklı coin '+z.last.total+' • Ortak '+z.last.common+' • Ön seçim '+z.last.shortlist+' • Eklenen '+z.last.queued);
      if(z.last)console.log(formatBoardCounts(z.last.counts));
      console.log('V1.20 gözlem '+z.samples+' • En az bir listede doğrulanan '+z.listed+' • İkisinde '+z.both);
      for(const e of ledgers(state.engine,state.lab)){
        const name=e.c.name??'Pilot';
        console.log(name+' • V1.20 alım '+(z.buys[name]??0)+' • '+formatPositions(e.report())+
          (e.halted||e.dailyHalt?' • Zarar limiti etkin':''));
        if(e.c.hunter)for(const [mint,p] of e.positions){
          if(!p.unpriced&&Object.hasOwn(p,'lastFlow'))
            console.log(mint+' • Son kontrol • '+formatFlow(p.lastFlow));
        }
      }
      console.log(formatCurveWatch(state.watch.report()));
      console.log(state.singles.report());console.log(priceReport(false));
      if(brief)return;
      const lab=state.lab?.report();
      console.log(formatLab(lab));
      console.log(formatQuality(lab));
      console.log(formatSocial(state.socials.report()));
      const selected=process.argv[process.argv.indexOf('--status')+1];
      const recent=selected?[state.socials.records.get(selected)]:[...state.socials.records.values()].slice(-5);
      for(const entry of recent)console.log(entry?entry.mint+' • '+formatSocialRow(entry):'Bu coin için sosyal kontrol kaydı yok.');
      console.log(formatDiscovery(lab?.discovery,true));
      for(const hits of lab?.highlights??[]){
        if(hits!==state.lab.firstHit)console.log(formatHit(hits,state.socials.records.get(hits[0].mint)));
      }
      if(state.lab?.firstHit){
        console.log('Karşılaştırmanın ilk 2x gözlemi');
        console.log(formatHit(state.lab.firstHit,state.socials.records.get(state.lab.firstHit[0].mint)));
      }
    }
    return;
  }
  let fd;
  try{fd=openSync(lockPath,'wx',0o600);}catch{throw Error('Paper session lock exists. Stop existing instance; never delete lock while running.');}
  const release=()=>{try{closeSync(fd);unlinkSync(lockPath);}catch{}};
  process.once('exit',release);
  let price=await solUsd(),state;
  if(existsSync(path)){
    if(statSync(path).size>cap)throw Error('Journal limit reached');
    const raw=readFileSync(path,'utf8');
    if(!raw.endsWith('\n'))throw Error('Journal not complete; preserve and inspect');
    state=restoreJournal(raw.trimEnd().split('\n').map(JSON.parse));
  }else{
    if(!price)throw Error('SOL/USD source unavailable; no paper session created');
    const header={type:'session',version:1,mode:'live-paper',startedAt:Date.now(),referenceSolUsd:price};
    appendFileSync(path,JSON.stringify(header)+'\n',{mode:0o600});state=restoreJournal([header]);
  }
  const {engine,context,candidates,markers,header,socials,sales}=state;
  state.lab?.standardOnly();
  let lab=state.lab,openIndex=0,backoff=0,censusAfter=0,lastWasRetry=false;
  const rpc=new RpcStats(),skipReasons={};
  const active=()=>new Set([...engine.positions.keys(),...(lab?.open()??[])]);
  const q=new CandidateQueue(6),lastContext=new Map();let stopped=false,busy=false,socket,reconnect,interval,health,events=0,skips=0,snapshots=state.snapshots,contexts=state.contexts,lastPriceAt=price?Date.now():0,turn=0,networkErrors=0,contextBusy=false;
  let priceTimer,boardTimer;
  const running=()=>!stopped&&!state.ended&&Date.now()<header.startedAt+period;
  const gate=new RpcGate({enabled:running});
  const rpcReady=()=>Date.now()>=Math.max(backoff,gate.retry);
  const priceReady=()=>price&&Date.now()-lastPriceAt<=120000;
  const pool=new ScanPool({take:()=>q.takeDirect(Date.now()),run:inspect,
    enabled:()=>running()&&rpcReady()&&priceReady(),onError:scanError});
  let retryScan=false;
  const prices=new PriceWatch({dir,start:header.startedAt,running,reader:()=>new RpcReader({maxCalls:2,delayMs:0,fetcher:gate.fetcher(1)})});
  const study=new AfterSales(sales,{dir,start:header.startedAt,running,send:notify,
    reader:()=>new RpcReader({maxCalls:2,delayMs:0,fetcher:gate.fetcher(1)})});
  async function afterTick(){
    try{
      if(rpcReady())await study.tick();
      await study.flush();
    }catch{study.paused='Satış sonrası ölçüm durdu. Kayıtları kontrol edin.';}
  }
  function tradeText(mint,d,record){
    const note=record&&!study.paused?sales.note(record):'';
    return formatPaperTrade(mint,d)+(note?'\n'+note:'')+'\n'+formatSocialRow(socials.records.get(mint));
  }
  async function priceTick(){
    void afterTick();
    if(!rpcReady())return;
    try{await prices.tick();}
    catch{prices.paused='Fiyat takibi durdu. Fiyat kayıtlarını kontrol edin.';}
  }
  const scan=new BoardScan(boards,header.startedAt+period,info=>{
    if(stopped||Date.now()-header.startedAt>=period)return 0;
    const ts=Date.now(),held=active();
    if(info.expiresAt<=ts)return 0;
    state.review.rank(info,ts);
    const queued=q.offerBoard(info,ts,new Set([...held,...pool.active]),candidates);
    const row={type:'paper-board-scan',version:liveVersion,ts,
      ...state.review.pack(info,q.direct,held,pool.active),
      total:info.total,singles:info.singles,graduates:info.graduates,counts:info.counts,graduated:info.graduated,tooOld:info.tooOld,extended:info.extended,common:info.both,shortlist:info.entries.length,queued};
    state.review.scan(row);append(row);state.watch.complete(row.graduates,row.ts);
    prices.scan(info.entries,row.ts);
    const {graduates,singles,review,oldMints,...totals}=row;console.log(JSON.stringify(totals));
    retryScan=!info.onDemand;
    pool.fill();
    return queued;
  });
  // Spend at most one spare refresh per scheduled scan. When the budget
  // is reserved, wait for the next normal scan; no old membership is reused.
  function boardWork(){
    if(!running())return;
    if(retryScan&&Date.now()>=scan.lockedUntil&&Date.now()>=state.review.until){
      retryScan=false;
      if([...state.review.rows.values()].some(p=>p.code==='queued'))void scan.refresh(true).catch(scanError);
    }
    pool.fill();
  }
  function maintain(){
    const ts=Date.now(),moved=parkDue(engine,lab,ts);
    if(!moved.length)return;
    append({type:'paper-park',ts});
    engine.lastTs=ts;
    console.log(JSON.stringify({type:'paper-park',ts,moved}));
    void notify(formatParked(moved));
  }
  function append(r){
    const line=JSON.stringify(r)+'\n';
    if(statSync(path).size+Buffer.byteLength(line)>cap)throw Error('Journal limit reached; stop without overwriting');
    appendFileSync(path,line,{mode:0o600});
  }
  function report(){
    const now=Date.now(),fullSales=engine.closed.filter(t=>!t.partial).length;return {...engine.report(),comparison:lab?.report(),socials:socials.report(),rpc:rpc.report(),skipReasons:{...skipReasons},mode:'LIVE PAPER pilot — actual trades disabled',startedAt:new Date(header.startedAt).toISOString(),
      startingUsd:engine.c.startingUsd,buyCount:fullSales+engine.positions.size,fullSales,partialSales:engine.closed.length-fullSales,
      elapsedHours:(now-header.startedAt)/3600000,windowEnded:now-header.startedAt>=period,acceptedCreations:events,queued:q.pending.size+q.later.size+q.priority.size+q.direct.size,boardScan:{...scan.stats},
      verifiedSnapshots:snapshots,contextReports:contexts,skips,networkErrors,websocketConnected:socket?.readyState===WebSocket.OPEN};
  }
  function markMissing(mint,ts){
    if(!active().has(mint))return;
    append({type:'unpriced',mint,ts});
    engine.markUnavailable(mint,ts);lab?.missing(mint,ts);
  }
  async function sendReport(r,kind){
    await notify('İlk pilot hesabı\n'+formatPaperReport(r,kind)+'\n\n'+formatLab(r.comparison)+
      '\n'+formatCurveWatch(state.watch.report())+'\n'+state.singles.report()+'\nPumpFomo • '+boards.status+' • İstek '+boards.calls+'/1200'+
      '\n'+state.review.summary()+'\nDoğrudan tarama • Son başlatmadan beri '+r.boardScan.scans+' başarılı • '+r.boardScan.errors+' başarısız • Kuyruğa eklenen '+r.boardScan.queued+
      '\nSon başarılı tarama • Farklı coin '+r.boardScan.total+' • Ortak '+r.boardScan.common+' • Ön seçim '+r.boardScan.shortlist+
      (r.boardScan.scans?'\nEğri tamamlandı '+r.boardScan.graduated+' • 60 dk üzeri '+r.boardScan.tooOld+' • Ön seçimde 10 dk üzeri '+r.boardScan.extended+'\n'+formatBoardCounts(r.boardScan.counts):''));
    if(kind!=='stopped'){
      await notify(prices.report(state.singles.bought)+'\n\n'+study.report(null,state.ended,true));
      await notify(formatQuality(r.comparison,r.rpc,r.skipReasons)+'\n\n'+formatSocial(r.socials));
      if(r.comparison?.discovery.seen)await notify(formatDiscovery(r.comparison.discovery));
    }
  }
  function stop(){
    if(stopped)return;stopped=true;clearTimeout(reconnect);clearInterval(interval);clearInterval(health);clearInterval(priceTimer);clearInterval(boardTimer);
    socket?.close();const r=report();console.log(JSON.stringify(r));void sendReport(r,'stopped').finally(()=>process.exit(0));
    setTimeout(()=>process.exit(0),9000).unref();
  }
  function finishWindow(){
    if(stopped)return;
    if(!state.ended)expire();
    stopped=true;clearTimeout(reconnect);clearInterval(interval);clearInterval(health);clearInterval(priceTimer);clearInterval(boardTimer);socket?.close();
    const r=report();console.log(JSON.stringify(r));
    if(!state.ended){append({type:'window-end',ts:Date.now()});state.ended=true;void sendReport(r,'finished');}
    // Remain idle instead of triggering Docker's unless-stopped restart loop.
    process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);
    process.once('SIGTERM',()=>process.exit(0));process.once('SIGINT',()=>process.exit(0));
    setInterval(()=>{},3600000);
  }
  function connect(){
    if(stopped)return;
    socket=new WebSocket('wss://pumpportal.fun/api/data');
    socket.addEventListener('open',()=>socket.send(JSON.stringify({method:'subscribeNewToken'})));
    socket.addEventListener('message',async e=>{try{
      const raw=typeof e.data==='string'?e.data:await e.data.text();if(stopped||raw.length>65536)return;
      const event=JSON.parse(raw);if(!pool.active.has(event.mint)&&q.offer(event,Date.now(),Date.now()-lastPriceAt<=120000?price:null))events++;
    }catch{networkErrors++;}});
    socket.addEventListener('error',()=>networkErrors++);
    socket.addEventListener('close',()=>{if(!stopped)reconnect=setTimeout(connect,30000);});
  }
  // One check per verified non-Mayhem mint. Never wait for web pages on the price path.
  const checking=new Set();
  async function reviewSocial(mint,uri){
    if(socials.records.has(mint)||checking.has(mint)||checking.size>=2)return;
    checking.add(mint);
    try{
      const evidence=await checkSocial(mint,uri);
      if(stopped||Date.now()-header.startedAt>=period)return;
      const row={type:'social',mint,ts:Date.now(),...evidence};
      append(row);
      socials.add(row);
    }catch{console.warn('Social observation unavailable');}
    finally{checking.delete(mint);}
  }
  async function refreshContext(mint){
    if(contextBusy||Date.now()-(lastContext.get(mint)??0)<60000||stopped)return;
    contextBusy=true;lastContext.set(mint,Date.now());
    try{
      const record=await collectContext(mint);if(stopped||Date.now()-header.startedAt>=period)return;
      append({type:'context',record});if(context.add(record))contexts++;
    }catch{networkErrors++;}
    finally{contextBusy=false;}
  }
  function scanError(error){
    if(stopped)return;
    console.error('Tarama durdu. Kayıtları koruyun.',error?.name??'');
    stop();
  }
  async function tick(){
    if(stopped||busy)return;
    if(Date.now()-header.startedAt>=period||state.ended){finishWindow();return;}
    busy=true;
    try{
      expire();maintain();
      // A board refresh runs independently of the exit path.
      void scan.refresh().catch(scanError);
      if(Date.now()-lastPriceAt>=60000){const p=await solUsd();if(p){price=p;lastPriceAt=Date.now();}}
      if(stopped)return;
      if(Date.now()-header.startedAt>=period){finishWindow();return;}
      const {regular,due}=heldSchedule(engine,lab,Date.now());
      if(!price||Date.now()-lastPriceAt>120000){
        for(const mint of [...regular,...due])markMissing(mint,Date.now());
        return;
      }
      if(!rpcReady())return;
      // Alternate overdue recovery work with normal ticks when busy.
      const retry=due.length>0&&!lastWasRetry;
      const pick=retry?{mint:due[0],index:openIndex}:planTick(regular,q,turn++,openIndex,Date.now());
      lastWasRetry=retry;
      openIndex=pick.index;
      const c=pick.candidate??candidates.get(pick.mint);
      if(!c){if(pick.mint)markMissing(pick.mint,Date.now());return;}
      await pool.inspect(c);
    }catch(e){console.error('Paper pilot error:',e instanceof Error?e.message:'unknown');stop();}
    finally{busy=false;}
  }
  function audit(mint,code){
    const row={type:'paper-review',version:liveVersion,mint,ts:Date.now(),code};
    state.review.event(row);append(row);
  }
  async function inspect(c){
    const held=active().has(c.mint);
    if(!held)audit(c.mint,'started');
    const reader=new RpcReader({maxCalls:36,delayMs:0,stats:rpc,fetcher:gate.fetcher(held?2:0)});
    const census=Date.now()>=censusAfter;
    const live=await observeCandidate(c,price,markers.get(c.mint),{reader,limit:16,census,held});
    if(live.research?.censusUnavailable)censusAfter=Date.now()+600000;
    if(stopped)return;
    if(Date.now()-header.startedAt>=period){finishWindow();return;}
    networkErrors+=reader.errors;
    if(reader.stopped)backoff=Date.now()+60000;
    if(!priceReady()){if(!held)audit(c.mint,'stale');return;}
    if(!held&&(!rpcReady()||live.status!=='snapshot'))audit(c.mint,rpcReady()?live.status:'limited');
    if(!held&&!rpcReady())return;
    if(live.status==='mayhem-excluded'){
      q.direct.delete(c.mint);
      skipReasons[live.status]=(skipReasons[live.status]??0)+1;
      candidates.delete(c.mint);markers.delete(c.mint);
      console.log(JSON.stringify({type:'paper-exclusion',mint:c.mint,reason:live.status}));
      return;
    }
    if(live.candidate)candidates.set(c.mint,live.candidate);
    if(live.status!=='snapshot'){
      q.direct.delete(c.mint);
      skipReasons[live.status]=(skipReasons[live.status]??0)+1;
      skips++;console.log(JSON.stringify({type:'paper-observation-skip',mint:c.mint,reason:live.status}));if(active().has(c.mint))markMissing(c.mint,Date.now());
      else if(live.status!=='outside-entry-window'&&(c.failures??0)<2)q.requeue({...(live.candidate??c),failures:(c.failures??0)+1},Date.now());
      return;
    }
    const s=live.snapshot;
    s.latencyMs=Math.max(s.latencyMs,s.ts-s.quoteTs);
    await screenBoards(live,scan,active().has(s.mint),context.at(s.mint,s.ts,s.source).riskBlock===true);
    if(stopped)return;
    if(!priceReady()){if(!held)audit(c.mint,'stale');return;}
    if(!held&&!rpcReady()){audit(c.mint,'limited');return;}
    if(Date.now()-header.startedAt>=period){finishWindow();return;}
    q.direct.delete(c.mint);
    // Commit in completion order, no await until all ledgers have consumed
    // this event. Preserve quoteTs and charge waiting time to latency.
    const now=Date.now(),wait=now-s.ts;
    if(wait<0||now<engine.lastTs)throw Error('Clock moved backwards');
    s.ageMs+=wait;s.latencyMs+=wait;s.ts=now;live.marker.ts=now;
    if(live.research.boards)live.research.boardStatus=boardStatus(live.research.boards,s.mint,now,liveVersion);
    const blocked=context.at(s.mint,s.ts,s.source).riskBlock===true;
    s.contextRiskBlock=blocked||(!engine.positions.has(s.mint)&&s.ageMs>maxEntryAgeMs);
    append({type:'snapshot',snapshot:s,candidate:live.candidate,marker:live.marker,research:live.research});
    lab??=new Lab(s.solUsd,s.ts);
    const decisions=lab.observe(s,live.research,blocked);
    state.review.decision(s,decisions);
    state.watch.observe(s,live.research,decisions);
    state.singles.observe(s,live.research,decisions);
    const hits=decisions.filter(d=>d.hit).map(d=>({name:d.name,...d.hit}));
    if(listed(live.research.boardStatus))void reviewSocial(s.mint,live.candidate.metadataUri);
    if(hits.length)void notify(formatHit(hits,socials.records.get(s.mint)));
    const trades=decisions.filter(d=>['buy','sell','partial'].includes(d.action));
    if(trades.length)void notify(trades.map(d=>'V1.20 '+d.name+'\n'+tradeText(s.mint,d,sales.observe(s,live.research,d))).join('\n\n'));
    console.log(JSON.stringify({type:'paper-comparison',mint:s.mint,ts:s.ts,decisions}));
    markers.set(s.mint,live.marker);snapshots++;
    const result=engine.onSnapshot(s,live.research);console.log(JSON.stringify({type:'paper-decision',mint:s.mint,ts:s.ts,...result,activityComplete:live.activityComplete}));
    if(['buy','sell','partial'].includes(result.action))void notify('İlk pilot hesabı\n'+tradeText(s.mint,result,sales.observe(s,live.research,result)));
    if(!active().has(c.mint)){
      const next=revisit(live.candidate,s,Date.now(),live.research.supply,live.research.boardStatus);
      if(next)q.requeue(next,Date.now());
    }
    // Free market/context data is timestamped separately, for future decisions only.
    if(!s.mayhem&&active().has(c.mint))void refreshContext(c.mint);
    // Bound in-memory candidate state; never drop open positions.
    if(candidates.size>1000)for(const k of candidates.keys())if(!active().has(k)){candidates.delete(k);markers.delete(k);break;}
  }
  function expire(){
    const now=Date.now();
    for(const mint of active()){
      const positions=[engine,...(lab?.arms??[]).map(a=>a.engine)].map(e=>e.positions.get(mint)).filter(Boolean);
      if(positions.some(p=>!p.unpriced&&now-p.markTs>120000))markMissing(mint,now);
    }
  }
  if(!state.ended&&Date.now()-header.startedAt<period){expire();maintain();}
  console.log('GEM Hunter V1.20 | SANAL TEST');console.log(JSON.stringify(report()));
  if(Date.now()-header.startedAt>=period||state.ended){finishWindow();return;}
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  boardTimer=setInterval(boardWork,1000);
  priceTimer=setInterval(()=>void priceTick(),3000);
  connect();void scan.refresh().catch(scanError);interval=setInterval(()=>void tick(),12000);
  health=setInterval(()=>{const r=report();console.log(JSON.stringify(r));void sendReport(r);},3600000);
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href)await run();
