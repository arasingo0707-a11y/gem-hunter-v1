import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {encode58} from '../src/forensics.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {SaleBook,horizons,minute,scenario} from '../src/sale-book.mjs';
import {AfterSales} from '../src/after-sales.mjs';
import {restoreJournal} from '../src/paper-live.mjs';

const start=1780000000000,base=start+minute*15,gem='GEM Avcısı';
const mint=i=>encode58(Buffer.alloc(32,i));
const reserves=(times=1)=>({vSol:100*times,vToken:1000000,realSol:20,realToken:200000});
function leg(book,i,ts=base,opts={}){
  const s={mint:mint(i),...reserves(),fees:feeAssumptions,volatility:.01,adverseMove:.01,latencyMs:1000,
    ts,mayhem:false,activity:opts.missing?null:{}};
  const r={version:opts.version??120},name=opts.name??gem;
  book.observe({...s,ts:ts-600000},r,{name,action:'buy',entryCapUsd:opts.cap??13000});
  return book.observe(s,r,{name,action:opts.partial?'partial':'sell',pnlSol:-.01,
    reason:opts.reason??'low activity',unitsSold:1000,costSol:.10,proceedsSol:.09});
}
const sample=(p,k,times=1,change={})=>({
  type:'sample',id:p.id,k,at:p.ts+k*minute,ts:p.ts+k*minute+14000,slot:k+10,q:reserves(times),...change});
function stub(dir){
  const x={now:base,ratio:1,sent:[],reads:[],running:true};
  x.reload=()=>{
    x.b=new SaleBook();x.p=leg(x.b,1);
    x.w=new AfterSales(x.b,{dir,start,clock:()=>x.now,running:()=>x.running,reader:()=>({}),
      send:async text=>{x.sent.push(text);return !x.failed;},
      read:async (mints,reader,clock,full)=>{
        x.reads.push([mints,full]);return {at:x.now-14000,slot:x.now,quotes:mints.map(()=>x.q??reserves(x.ratio))};
      }});
    assert.equal(x.w.paused,'');
  };
  x.tick=async (k,ratio=1)=>{
    x.now=base+k*minute+14000;x.ratio=ratio;await x.w.tick();await x.w.flush();
  };
  x.reload();return x;
}
test('six sale checkpoints survive restarts, no re-alerts after a fall and recovery',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'sale-'));
  try{
    const x=stub(dir);
    for(const [i,k] of horizons.entries()){
      x.reload();await x.tick(k,[2,1.2,5,2,10,12][i]);
    }
    x.reload();await x.w.flush();
    assert.deepEqual([...x.p.values.keys()],[5,10,15,30,60,180]);
    assert.equal(x.reads.length,6);
    assert.equal(x.sent.length,4);
    assert.match(x.sent[0],/eşikler • 2x/);
    assert.match(x.sent[1],/eşikler • 5x/);
    assert.match(x.sent[2],/30 dk/);
    assert.match(x.sent[3],/eşikler • 10x/);
    assert.ok(!x.b.active.size);
    assert.match(x.w.report(),/180 dk • 12x/);
    assert.equal(x.w.alerts.size,0);
    appendFileSync(x.w.path,'{');
    const broken=new AfterSales(x.b,{start,dir});
    assert.ok(broken.paused);assert.match(broken.report(),/okunamadı/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('jumps through several levels coalesce; failed notification retries after restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'notify-'));
  try{
    const x=stub(dir);x.failed=true;
    await x.tick(5,11);
    assert.equal(x.w.alerts.size,3);
    x.failed=false;x.reload();await x.w.flush();await x.w.flush();
    assert.equal(x.sent.length,2);assert.match(x.sent[1],/2x, 5x, 10x/);
    assert.equal(x.w.alerts.size,0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('a single public mint read covers distinct accounts and multiple legs, each with its own clock',async()=>{
  const x=stub();
  const partial=leg(x.b,1,base,{name:'Pilot',partial:true,reason:'partial profit'});
  const final=leg(x.b,1,base+minute*5,{name:'Pilot'});
  await x.tick(5);
  assert.equal(partial.values.size,1);assert.equal(final.values.size,0);
  await x.tick(10);
  assert.deepEqual(x.reads,[[[mint(1)],true],[[mint(1)],true]]);
  assert.ok(partial.values.has(10)&&final.values.has(5));
  assert.equal(x.b.rows.size,3);
});
test('missed intervals never backfilled, stale blocks retry, terminal migration is unknown',async()=>{
  const x=stub();
  x.now=base+5*minute+12999;await x.w.tick();
  assert.equal(x.reads.length,0);
  x.now=base+10*minute+13000;await x.w.tick();
  assert.equal(x.p.values.size,0);
  assert.equal(x.p.attempts.get(10).error,'time');
  x.now+=13000;await x.w.tick();
  assert.equal(x.p.values.size,1);assert.equal(x.p.values.has(5),false);
  x.q={error:'complete'};await x.tick(15);await x.tick(30);
  assert.equal(x.reads.length,3);assert.equal(x.p.stop,'complete');assert.equal(x.sent.length,0);
  assert.match(x.w.report(),/30 dk • eğri tamamlandı/);
});
test('fixed assumptions cannot turn a price spike into an unfillable net sale',async()=>{
  const x=stub();
  x.q={...reserves(10),realSol:0};
  await x.tick(30);
  assert.equal(x.p.values.get(30).model,null);assert.match(x.sent[0],/net satış tahmini yok/);
  assert.equal(scenario(x.p,{...reserves(),vToken:100}),null);
  assert.ok(scenario(x.p,reserves(1.5)).pnl>0);
  assert.ok(scenario(x.p,reserves(.5)).delta<0);
});
test('prior decisions use only settled distinct peers of the same account, profile and exit reason',()=>{
  const x=stub(),w=x.w;
  w.apply(sample(x.p,30,1.3));
  for(let i=2;i<=5;i++)w.apply(sample(leg(x.b,i),30,i===5?.5:1.3));
  for(const [i,opts] of [{name:'Pilot'},{missing:true},{partial:true},{cap:35000},{reason:'risk exit'}].entries())
    w.apply(sample(leg(x.b,i+6,base,opts),30,2));
  const early=leg(x.b,12,base+30*minute+13000);
  assert.equal(x.b.compare(early).n,0);
  const next=leg(x.b,13,base+32*minute);
  const decision=x.b.compare(next);
  assert.equal(decision.n,5);assert.equal(decision.total,5);assert.equal(decision.better,4);
  assert.ok(decision.testWait);
  w.apply(sample(next,30,.7));
  w.apply(sample(leg(x.b,14,base+60*minute),30,3));
  assert.deepEqual(x.b.compare(next),decision);
  assert.match(x.b.note(next),/Ayrı deneme/);
  const tooManyMissing=leg(x.b,15,base+100*minute);
  for(const i of [16,17,18])leg(x.b,i,base+65*minute);
  assert.ok(!x.b.compare(tooManyMissing).ready);
  assert.match(x.b.report(base+100*minute,mint(13)),/bekleme denemesi 1 • Daha iyi 0\/1/);
});
test('a protective exit never selects the wait benchmark even with strong previous rebounds',()=>{
  const x=stub(),opts={reason:'loss threshold'};
  for(let i=2;i<=7;i++)x.w.apply(sample(leg(x.b,i,base,opts),30,6));
  const r=x.b.compare(leg(x.b,20,base+35*minute,opts));
  assert.equal(r.n,6);assert.ok(r.ready);assert.equal(r.testWait,false);
});
test('only valid on-time slots load; disabled study never requests data',async()=>{
  const x=stub();x.running=false;await x.tick(30);
  assert.equal(x.reads.length,0);
  for(const patch of [{q:reserves(0)},{ts:base+5*minute+31000},{id:'missing'},{slot:0},{k:2}])
    assert.throws(()=>x.w.apply(sample(x.p,5,2,patch)),/Invalid/);
  x.w.apply(sample(x.p,5,2));
  assert.throws(()=>x.w.apply(sample(x.p,10,3,{slot:15})),/Invalid/);
  assert.throws(()=>x.w.apply(sample(x.p,5,3)),/Invalid/);
});

function row(sec,version=120){
  const ts=base+sec*1000,m=mint(4);
  const s={mint:m,ts,ageMs:90000+sec*1000,quoteTs:ts-8000,source:'observed-snapshot',
    venue:'pump-sol-curve',migrated:false,mayhem:false,sameCreationBlock:false,solUsd:60,
    vSol:100,vToken:5e8,realSol:8,realToken:4e8,volatility:.01,adverseMove:.01,
    latencyMs:8000,fees:feeAssumptions,mevRisk:false,risk:{top10Share:.2,creatorDump:false,
      mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true},
    activity:{uniqueBuyers:0,uniqueSellers:0,buySol:0,sellSol:0,momentum:0,earlyWallets:0,provenWallets:0}};
  return {type:'snapshot',candidate:{mint:m},marker:{ts},snapshot:s,
    research:{version,comparison:'ready',trades:[],historyIssue:null,supply:1e9,
      boards:{mint:m,checkedAt:ts,movers:{ts,found:true},trending:{ts,found:false}}}};
}
const header={type:'session',mode:'live-paper',version:1,startedAt:start,referenceSolUsd:60};
test('V1.17 through V1.20 restore full sales from the actual engine and CLI never modifies cash or the ledger',()=>{
  const rows=[header,row(0,117),row(180,117)];
  const old=restoreJournal(rows),b=old.sales;
  assert.equal(b.rows.size,1);
  const p=[...b.rows.values()][0];
  assert.equal(p.reason,'time exit');
  assert.equal(p.price,2e-7);
  assert.ok(p.units>0&&p.pnl<0);
  assert.equal(old.lab.hunter.engine.closed[0].pnl,p.pnl);
  const mixed=restoreJournal([...rows,row(195,119),row(220)]);
  assert.equal(mixed.sales.rows.size,1);
  assert.equal(mixed.v119.samples,1);assert.equal(mixed.current.samples,1);
  assert.throws(()=>restoreJournal([...rows,row(220),{type:'paper-review',version:119,ts:base+240000,mint:mint(9),code:'started'}]),/version/);
  const modern=restoreJournal([header,row(0,119),row(180),row(600)]);
  assert.equal([...modern.sales.rows.values()][0].reason,'low activity');
  const dir=mkdtempSync(join(tmpdir(),'after-report-'));
  try{
    const file=join(dir,'paper-live.jsonl'),raw=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    writeFileSync(file,raw);
    const watch=new AfterSales(b,{dir,start,clock:()=>p.ts+31*minute});
    const before=old.lab.hunter.engine.report();
    watch.save(sample(p,30,1,{q:{vSol:120,vToken:5e8,realSol:50,realToken:4e8}}));
    assert.deepEqual(before,old.lab.hunter.engine.report());
    const measured=readFileSync(watch.path,'utf8');
    for(const flag of ['--after','--brief']){
      const out=execFileSync(process.execPath,['src/paper-live.mjs',flag,p.mint.slice(0,8)],{encoding:'utf8',env:{DATA_DIR:dir}});
      assert.match(out,/GEM Avcısı • Tam 1/);
      if(flag==='--after'){
        assert.match(out,/30 dk • 1,2x/);
        assert.match(out,/Bekleme süresi doldu/);
      }
    }
    assert.equal(readFileSync(file,'utf8'),raw);assert.equal(readFileSync(watch.path,'utf8'),measured);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('new purchases see only earlier same-account full sales and exclude the same mint',()=>{
  const x=stub();
  for(let i=2;i<=6;i++)x.w.apply(sample(leg(x.b,i),30,1.2));
  const entry=x.b.observe({mint:mint(1),ts:base+35*minute,...reserves(),activity:{}},
    {version:120},{action:'buy',name:gem,entryCapUsd:14000});
  const view=x.b.compare(entry);
  assert.equal(view.n,5);assert.equal(view.total,5);
  assert.equal(view.testWait,false);
  assert.match(x.b.note(entry),/Benzer girişler.*5\/5/);
  x.w.apply(sample(leg(x.b,8,base+36*minute),30,.1));
  assert.deepEqual(x.b.compare(entry),view);
});
test('a partial and a final exit of one position use separate clocks and separate reference prices',()=>{
  const b=new SaleBook();
  const part=leg(b,7,base,{partial:true,reason:'partial profit'});
  const closing=b.observe({mint:mint(7),ts:base+5*minute,...reserves(2),mayhem:false,
    fees:feeAssumptions,volatility:.01,adverseMove:.01,latencyMs:1000},{version:120},
    {name:gem,action:'sell',reason:'risk exit',unitsSold:1000,costSol:.1,pnlSol:.092,proceedsSol:.192});
  const watch=new AfterSales(b,{start});
  watch.apply(sample(part,10,2));watch.apply(sample(closing,5,2));
  assert.equal(part.values.get(10).ratio,2);assert.equal(closing.values.get(5).ratio,1);
  assert.equal(watch.alerts.size,1);assert.equal(b.entries.size,0);
});
test('a fresh HTTP throttling result waits a minute, deadlines still apply and the next observation is independent',async()=>{
  const x=stub();
  const read=x.w.read;
  x.w.read=async()=>({error:'limit'});
  await x.tick(5);x.w.read=read;x.now+=14000;await x.w.tick();
  assert.equal(x.reads.length,0);
  await x.tick(10);assert.ok(x.p.values.has(10));assert.equal(x.p.values.has(5),false);
  x.q={error:'mayhem'};await x.tick(15);await x.tick(30);
  assert.match(x.w.report(),/5 dk • RPC beklemesi/);
  assert.equal(x.w.alerts.size,0);
});
