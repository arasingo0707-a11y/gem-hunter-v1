// Experimental live PAPER only; free new-token discovery + bounded public RPC sampling.
// No private keys, trading endpoints, paid feeds, or automatic deposit.
import {appendFileSync,mkdirSync,readFileSync,statSync,existsSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {Engine} from './engine.mjs';
import {observeCandidate,solUsd} from './live-data.mjs';
import {pubkey,decode58} from './forensics.mjs';
import {collectContext,ContextBook} from './context.mjs';
import {formatPaperReport,formatPaperTrade} from './report-tr.mjs';
const cap=40*1024*1024,period=7*86400000;
export const pilotConfig=referenceSolUsd=>({startingUsd:1000,referenceSolUsd,maxOpen:2,maxQuoteAgeMs:30000});
export function restoreJournal(rows){
  const header=rows[0];
  if(header?.type!=='session'||header.version!==1||header.mode!=='live-paper'||!Number.isFinite(header.startedAt)||
    !(header.referenceSolUsd>0))throw Error('Invalid paper journal header; do not reset');
  const engine=new Engine(pilotConfig(header.referenceSolUsd)),context=new ContextBook(),candidates=new Map(),markers=new Map();
  let snapshots=0,contexts=0,ended=false;
  for(const r of rows.slice(1)){
    if(r.type==='window-end'){ended=true;continue;}
    if(r.type==='context'){if(!context.add(r.record))throw Error('Invalid context journal');contexts++;continue;}
    if(r.type==='unpriced'){engine.markUnavailable(r.mint,r.ts);continue;}
    if(r.type!=='snapshot'||r.snapshot?.source!=='observed-snapshot'||r.candidate?.mint!==r.snapshot.mint||
      r.marker?.ts!==r.snapshot.ts)throw Error('Invalid paper journal record');
    const s=r.snapshot;
    s.contextRiskBlock=context.at(s.mint,s.ts,s.source).riskBlock===true||(!engine.positions.has(s.mint)&&s.ageMs>600000);
    engine.onSnapshot(s);candidates.set(s.mint,r.candidate);markers.set(s.mint,r.marker);snapshots++;
  }
  return {header,engine,context,candidates,markers,snapshots,contexts,ended};
}
async function notify(message){
  const token=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;if(!token||!chat)return;
  try{const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chat,text:message}),signal:AbortSignal.timeout(8000)});
    if(!r.ok)console.warn('Telegram HTTP',r.status);
  }catch{console.warn('Telegram unavailable');}
}
function validSig(s){try{return typeof s==='string'&&s.length<=88&&decode58(s).length===64;}catch{return false;}}
export class CandidateQueue{
  constructor(){this.pending=new Map();this.seen=new Set();}
  offer(e,now){
    if(e?.txType!=='create'||!pubkey(e.mint)||!validSig(e.signature)||this.seen.has(e.mint))return false;
    this.seen.add(e.mint);if(this.seen.size>10000)this.seen.delete(this.seen.values().next().value);
    if(this.pending.size>=3)return false;
    this.pending.set(e.mint,{mint:e.mint,signature:e.signature,receivedAt:now});return true;
  }
  next(now){for(const [m,c] of this.pending){if(now-c.receivedAt>600000){this.pending.delete(m);continue;}if(now-c.receivedAt<45000&&!c.createdAt)continue;this.pending.delete(m);return c;}return null;}
  requeue(c,now){if(now-c.receivedAt>600000)return;if(this.pending.size>=3){if(!c.createdAt)return;const k=[...this.pending.keys()].at(-1);this.pending.delete(k);}this.pending.set(c.mint,c);}
}
async function run(){
  if(process.env.PAPER_TRADING==='false')throw Error('Real trades are not implemented');
  const dir=process.env.DATA_DIR||'data';mkdirSync(dir,{recursive:true,mode:0o700});
  const path=join(dir,'paper-live.jsonl'),lockPath=join(dir,'paper-live.lock');
  if(process.argv.includes('--check')){
    console.log(JSON.stringify({mode:'LIVE PAPER ONLY',journalExists:existsSync(path),telegramConfigured:!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID),paidApis:false}));return;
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
  const {engine,context,candidates,markers,header}=state;
  const q=new CandidateQueue(),lastContext=new Map();let stopped=false,busy=false,socket,reconnect,interval,health,events=0,skips=0,snapshots=state.snapshots,contexts=state.contexts,lastPriceAt=price?Date.now():0,turn=0,networkErrors=0,contextBusy=false;
  function append(r){
    const line=JSON.stringify(r)+'\n';
    if(statSync(path).size+Buffer.byteLength(line)>cap)throw Error('Journal limit reached; stop without overwriting');
    appendFileSync(path,line,{mode:0o600});
  }
  function report(){
    const now=Date.now(),fullSales=engine.closed.filter(t=>!t.partial).length;return {...engine.report(),mode:'LIVE PAPER pilot — actual trades disabled',startedAt:new Date(header.startedAt).toISOString(),
      startingUsd:engine.c.startingUsd,buyCount:fullSales+engine.positions.size,fullSales,partialSales:engine.closed.length-fullSales,
      elapsedHours:(now-header.startedAt)/3600000,windowEnded:now-header.startedAt>=period,acceptedCreations:events,queued:q.pending.size,
      verifiedSnapshots:snapshots,contextReports:contexts,skips,networkErrors,websocketConnected:socket?.readyState===WebSocket.OPEN};
  }
  function markMissing(mint,ts){if(engine.positions.has(mint)){append({type:'unpriced',mint,ts});engine.markUnavailable(mint,ts);}}
  function stop(){
    if(stopped)return;stopped=true;clearTimeout(reconnect);clearInterval(interval);clearInterval(health);
    socket?.close();const r=report();console.log(JSON.stringify(r));void notify(formatPaperReport(r,'stopped')).finally(()=>process.exit(0));
    setTimeout(()=>process.exit(0),9000).unref();
  }
  function finishWindow(){
    if(stopped)return;stopped=true;clearTimeout(reconnect);clearInterval(interval);clearInterval(health);socket?.close();
    const r=report();console.log(JSON.stringify(r));
    if(!state.ended){append({type:'window-end',ts:Date.now()});state.ended=true;void notify(formatPaperReport(r,'finished'));}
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
      const event=JSON.parse(raw);if(q.offer(event,Date.now()))events++;
    }catch{networkErrors++;}});
    socket.addEventListener('error',()=>networkErrors++);
    socket.addEventListener('close',()=>{if(!stopped)reconnect=setTimeout(connect,30000);});
  }
  async function refreshContext(mint){
    if(contextBusy||Date.now()-(lastContext.get(mint)??0)<60000||stopped)return;
    contextBusy=true;lastContext.set(mint,Date.now());
    try{
      const record=await collectContext(mint);if(stopped)return;
      append({type:'context',record});if(context.add(record))contexts++;
    }catch{networkErrors++;}
    finally{contextBusy=false;}
  }
  async function tick(){
    if(stopped||busy)return;
    if(Date.now()-header.startedAt>=period||state.ended){finishWindow();return;}
    busy=true;
    try{
      if(Date.now()-lastPriceAt>=60000){const p=await solUsd();if(p){price=p;lastPriceAt=Date.now();}}
      if(!price||Date.now()-lastPriceAt>120000){for(const mint of engine.positions.keys())markMissing(mint,Date.now());return;}
      const open=[...engine.positions.keys()];
      // Reserve two of every three samples for open positions; queue is intentionally bounded.
      const slot=turn++;let c=open.length&&slot%3!==2?candidates.get(open[slot%open.length]):q.next(Date.now());
      if(!c&&open.length)c=candidates.get(open[slot%open.length]);
      if(!c)return;
      const live=await observeCandidate(c,price,markers.get(c.mint));
      if(stopped)return;
      if(live.candidate)candidates.set(c.mint,live.candidate);
      if(live.status!=='snapshot'){
        skips++;console.log(JSON.stringify({type:'paper-observation-skip',mint:c.mint,reason:live.status}));if(engine.positions.has(c.mint))markMissing(c.mint,Date.now());
        else q.requeue(live.candidate??c,Date.now());
        return;
      }
      const s=live.snapshot;
      s.latencyMs=Math.max(s.latencyMs,s.ts-s.quoteTs);
      s.contextRiskBlock=context.at(s.mint,s.ts,s.source).riskBlock===true||(!engine.positions.has(s.mint)&&s.ageMs>600000);
      append({type:'snapshot',snapshot:s,candidate:live.candidate,marker:live.marker});
      markers.set(s.mint,live.marker);snapshots++;
      const result=engine.onSnapshot(s);console.log(JSON.stringify({type:'paper-decision',mint:s.mint,ts:s.ts,...result,activityComplete:live.activityComplete}));
      if(['buy','sell','partial'].includes(result.action))void notify(formatPaperTrade(s.mint,result));
      if(!engine.positions.has(c.mint)&&!s.migrated&&s.ageMs<=600000)q.requeue(live.candidate,Date.now());
      // Free market/context data is timestamped separately, for future decisions only.
      if(engine.positions.has(c.mint)||result.action==='buy')void refreshContext(c.mint);
      // Bound in-memory candidate state; never drop open positions.
      if(candidates.size>1000)for(const k of candidates.keys())if(!engine.positions.has(k)){candidates.delete(k);markers.delete(k);break;}
    }catch(e){console.error('Paper pilot error:',e instanceof Error?e.message:'unknown');stop();}
    finally{busy=false;}
  }
  for(const [mint,p] of engine.positions)if(Date.now()-p.markTs>120000)markMissing(mint,Date.now());
  console.log(JSON.stringify(report()));
  if(Date.now()-header.startedAt>=period||state.ended){finishWindow();return;}
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  connect();interval=setInterval(()=>void tick(),20000);
  health=setInterval(()=>{const r=report();console.log(JSON.stringify(r));void notify(formatPaperReport(r));},3600000);
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href)await run();
