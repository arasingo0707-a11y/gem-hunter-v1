// Live FREE discovery/recording only. No paid trade subscriptions and no orders.
import {appendFileSync, mkdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {collectContext,validMint,ContextBook} from './context.mjs';
import {collectForensics,pubkey} from './forensics.mjs';
const dir=process.env.DATA_DIR||'data';
mkdirSync(dir,{recursive:true,mode:0o700});
const limit=Number(process.env.MAX_DAILY_RECORD_MB||25)*1024*1024;
if(!Number.isFinite(limit)||limit<=0||limit>500*1024*1024)throw Error('Invalid data limit');
if(process.env.PAPER_TRADING==='false')throw Error('Live trading is not implemented');
// User-selected watchlist only; no position engine runs in this collector.
const watchMints=[...new Set((process.env.CONTEXT_WATCH_MINTS||'').split(',').map(x=>x.trim()).filter(Boolean))];
if(watchMints.length>5||watchMints.some(x=>!validMint(x)))throw Error('CONTEXT_WATCH_MINTS: up to five Solana mint addresses');
const url='wss://pumpportal.fun/api/data';
let contextBusy=false;const lastFlags=new Map(),contextBook=new ContextBook(),latestPools=new Map();
const forensicMint=process.env.FORENSICS_AUTO==='true'?process.env.FORENSICS_WATCH_MINT:null;
if(process.env.FORENSICS_AUTO==='true'&&(!pubkey(forensicMint)||!watchMints.includes(forensicMint)))throw Error('Select one watched mint for FORENSICS_WATCH_MINT');
const excludedFunders=(process.env.FORENSICS_EXCLUDED_FUNDERS||'').split(',').map(x=>x.trim()).filter(Boolean);
if(excludedFunders.some(x=>!pubkey(x))||excludedFunders.length>100)throw Error('Invalid excluded funder list');
let forensicBusy=false,forensicFlags='';
async function reviewForensics(){
  if(!forensicMint||forensicBusy||stopped)return;
  forensicBusy=true;
  try{
    const result=await collectForensics(forensicMint,{poolAddress:latestPools.get(forensicMint)??null,excluded:excludedFunders});
    if(stopped)return;
    contextBook.addForensics(result);write(result);
    const flags=result.flags.join(',');console.log(JSON.stringify({type:'forensics-summary',mint:forensicMint,status:result.status,coverage:result.coverage,flags:result.flags}));
    if(flags&&flags!==forensicFlags)void notify('GEM Hunter — Zincir incelemesi\n'+forensicMint+'\n'+flags+'\nSınırlı veri; kesin manipülasyon kanıtı değil.');
    forensicFlags=flags;
  }catch{errors++;console.warn('Forensics review failed');}
  finally{forensicBusy=false;}
}
async function reviewWatchlist(){
  if(contextBusy||stopped)return;
  contextBusy=true;
  try{
    for(const mint of watchMints){
      if(stopped)break;
      const report=await collectContext(mint); // free market lookup; never automatic X billing
      if(report.market?.status==='observed'&&pubkey(report.market.pair))latestPools.set(mint,report.market.pair);
      if(!contextBook.add(report))continue;
      const review=contextBook.at(mint,report.ts,report.source);
      write({...report,review});console.log(JSON.stringify({type:'watch-context',mint,flags:review.flags,liquidity:review.liquidity}));
      const key=review.flags.join(',');
      if(lastFlags.get(mint)!==key){
        lastFlags.set(mint,key);
        void notify('GEM Hunter — piyasa izleme (sanal işlem yok)\n'+mint+'\n'+(key||'Gözlem bayrağı yok'));
      }
    }
  }catch{errors++;console.warn('Context review failed');}
  finally{contextBusy=false;}
}
let socket,timer,stopped=false,wait=1000,count=0,dropped=0,errors=0,lastEvent=0,connects=0;
const seen=new Set();
let date='',path='',size=0;
function write(event){
  const d=new Date().toISOString().slice(0,10);
  if(d!==date){date=d;path=join(dir,'discovery-'+date+'.jsonl');try{size=statSync(path).size;}catch{size=0;}}
  const line=JSON.stringify(event)+'\n';const bytes=Buffer.byteLength(line);
  if(size+bytes>limit){dropped++;return;}
  appendFileSync(path,line,{mode:0o600});size+=bytes;
}
function record(e){
  if(!e||typeof e!=='object'||typeof e.mint!=='string'||!e.mint||e.mint.length>64)return;
  const isCreate=e.txType==='create',isMigration=e.txType==='migration'||e.txType==='migrate';
  if(!isCreate&&!isMigration)return;
  const key=(e.signature||e.mint)+':'+e.txType;
  if(seen.has(key))return;
  seen.add(key);
  if(seen.size>20000)seen.delete(seen.values().next().value);
  count++;lastEvent=Date.now();
  write({type:'discovery',receivedAt:lastEvent,source:'pumpportal-free',event:e});
}
function summary(){return {mode:'WATCH ONLY — no paper fills',uptimeSeconds:Math.round(process.uptime()),connects,events:count,dropped,errors,lastEvent:lastEvent?new Date(lastEvent).toISOString():null,connected:socket?.readyState===WebSocket.OPEN};}
async function notify(message){
  const token=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;
  if(!token||!chat)return;
  try{
    const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({chat_id:chat,text:message}),signal:AbortSignal.timeout(8000)});
    if(!r.ok)console.warn('Telegram HTTP',r.status);
  }catch{console.warn('Telegram delivery failed');}
}
function connect(){
  if(stopped)return;
  socket=new WebSocket(url);
  socket.addEventListener('open',()=>{
    connects++;console.log('Connected: free discovery stream; no paper fills');
    socket.send(JSON.stringify({method:'subscribeNewToken'}));
    socket.send(JSON.stringify({method:'subscribeMigration'}));
    // reset backoff only after connection remains open
    const active=socket;setTimeout(()=>{if(socket===active&&active.readyState===WebSocket.OPEN)wait=1000;},30000).unref();
  });
  socket.addEventListener('message',async ({data})=>{
    try{
      const raw=typeof data==='string'?data:await data.text();
      if(raw.length>65536){dropped++;return;}
      record(JSON.parse(raw));
    }catch{errors++;}
  });
  socket.addEventListener('error',()=>{errors++;console.warn('WebSocket error');});
  socket.addEventListener('close',()=>{
    if(stopped)return;
    const delay=wait+Math.floor(Math.random()*500);wait=Math.min(wait*2,60000);
    timer=setTimeout(connect,delay);
  });
}
if(process.argv.includes('--check')){console.log(JSON.stringify({mode:'WATCH ONLY',dataDirectory:dir,limitBytes:limit,watchlistCount:watchMints.length,telegramConfigured:!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID)}));}
else {
  connect();
  void reviewWatchlist();
  const forensicInterval=setInterval(()=>void reviewForensics(),300000);
  const contextInterval=setInterval(()=>void reviewWatchlist(),60000);
  const interval=setInterval(()=>{
    const text=JSON.stringify(summary());console.log(text);
    try{write({type:'health',receivedAt:Date.now(),...summary()});}catch{errors++;}
    void notify('GEM Hunter — ücretsiz izleme özeti\n'+text);
  },3600000);
  function stop(){stopped=true;clearInterval(interval);clearInterval(contextInterval);clearInterval(forensicInterval);clearTimeout(timer);socket?.close();console.log(JSON.stringify(summary()));process.exit(0);}
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
}
