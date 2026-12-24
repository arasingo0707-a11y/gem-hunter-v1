import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BoardScan,Boards,boardStatus,parseBoard} from '../src/boards.mjs';
import {encode58} from '../src/forensics.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,screenBoards,CandidateQueue,heldSchedule,parkDue,revisit} from '../src/paper-live.mjs';
import {formatLab,formatPaperTrade} from '../src/report-tr.mjs';
import {Lab} from '../src/lab.mjs';
const mint=encode58(Buffer.alloc(32,3)),other=encode58(Buffer.alloc(32,4));
const key='pf_live_'+'x'.repeat(20),ts=1800000000000;
const header={type:'session',mode:'live-paper',version:1,startedAt:ts-100000,referenceSolUsd:55};
const body=(board,entries=[{m:mint,c:'solana:mainnet',lp:'pump'}],time=ts)=>({
  data:{board,entries,serverTs:time},meta:{source:'pump.fun',fetchedAt:new Date(time).toISOString()}});
const success=name=>Response.json(body(name));
const row=(sec=0,fields={})=>{
  const time=ts+sec*1000;
  return {type:'snapshot',candidate:{mint},research:{version:113,supply:1e9,trades:[],comparison:'ready'},
    marker:{ts:time},snapshot:{mint,ts:time,quoteTs:time-8000,ageMs:90000+sec*1000,source:'observed-snapshot',
      venue:'pump-sol-curve',migrated:false,mayhem:false,sameCreationBlock:false,solUsd:55,vSol:100,vToken:5e8,
      realSol:8,realToken:4e8,volatility:.01,adverseMove:.01,latencyMs:8000,fees:feeAssumptions,mevRisk:false,
      risk:{top10Share:.2,creatorDump:false,mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true},
      activity:{uniqueBuyers:10,uniqueSellers:1,buySol:2,sellSol:.1,momentum:.04,earlyWallets:4,provenWallets:0},...fields}};
};
const accounts=state=>[state.engine,...state.lab.arms.map(a=>a.engine)];
const proof=(a=true,b=true)=>({mint,checkedAt:ts,movers:{ts,found:a},trending:{ts,found:b}});
test('independent lists, exact mint, Solana and Pump only, no redirects or wallet identifiers',async()=>{
  const calls=[];
  const boards=new Boards({key,clock:()=>ts,request:async(url,opts)=>{
    calls.push({url,redirect:opts.redirect,auth:opts.headers.Authorization==='Bearer '+key});
    return success(url.includes('/movers?')?'movers':'trending');
  }});
  assert.deepEqual(await boards.check(mint),proof());
  assert.equal(boardStatus(await boards.check(other),other,ts),'outside');
  assert.deepEqual(await boards.diagnostic(),{movers:1,trending:1,both:1});
  assert.deepEqual(calls,['movers','trending'].map(n=>({url:'https://api.pumpfomo.com/v1/pump/boards/'+n+'?chains=solana',redirect:'error',auth:true})));
  assert.ok(!JSON.stringify(boards).includes(key));
  for(const fields of [{c:'base'},{lp:'other'},{m:'bad'},{m:other}]){
    const parsed=parseBoard(body('movers',[{m:mint,c:'solana:mainnet',lp:'pump',...fields}]),'movers',ts);
    assert.ok(!parsed.mints.has(mint));
  }
});
test('fail closed on expired, future, mismatched, malformed or unavailable responses',async()=>{
  for(const payload of [body('trending'),body('movers',[],ts-60001),body('movers',[],ts+1),body('movers',null),{},null,
     {...body('movers'),meta:{source:'other',fetchedAt:new Date(ts).toISOString()}}]){
    assert.throws(()=>parseBoard(payload,'movers',ts));
  }
  for(const status of [401,402,403,429,503]){
    const b=new Boards({key,clock:()=>ts,request:async()=>new Response('error',{status})});
    assert.equal(await b.check(mint),null);assert.equal(await b.check(mint),null);assert.equal(b.calls,1);
  }
  const noKey=new Boards({key:''});
  assert.equal(await noKey.check(mint),null);assert.equal(noKey.calls,0);
  let time=ts;
  const b=new Boards({key,clock:()=>time,request:async url=>success(url.includes('/movers?')?'movers':'trending')});
  const old=await b.check(mint);time+=61000;
  assert.equal(boardStatus(old,mint,time),'unavailable');
  assert.equal(await b.check(mint),null);
});
test('legacy V1.13 ledgers reject a single board, no board, stale evidence and mint substitution',()=>{
  for(const boards of [null,undefined,proof(false,false),proof(false,true),proof(true,false),{...proof(),mint:other},
     {...proof(),checkedAt:ts+1},{...proof(),movers:{found:true,ts:ts-60001}},proof(1,true)]){
    const r=row();r.research.boards=boards;
    const state=restoreJournal([header,r]);
    assert.equal(accounts(state).length,5);
    assert.ok(accounts(state).every(a=>!a.positions.size));
    assert.equal(state.lab.report().discovery.seen,0);
  }
});
test('positive intersection respects MCAP and risk, replay is deterministic, delisting never blocks exits',async()=>{
  const r=row();
  await screenBoards(r,{check:async()=>proof()},false,false,()=>ts+1000);
  assert.equal(r.marker.ts,ts+1000);
  const state=restoreJournal([header,r]);
  assert.ok(accounts(state).every(e=>e.positions.has(mint)));
  assert.match(formatLab(state.lab.report()),/İkisinde 1/);
  const lab=new Lab(55,ts);
  const d=lab.observe(r.snapshot,r.research)[3];
  assert.match(formatPaperTrade(mint,d),/Hareketliler ve Popülerler/);
  assert.deepEqual(restoreJournal(JSON.parse(JSON.stringify([header,r]))).lab.report(),state.lab.report());
  const exit=row(20,{mevRisk:true});
  await screenBoards(exit,{check:()=>assert.fail()},true,false);
  const closed=restoreJournal([header,r,exit]);
  assert.ok(accounts(closed).every(e=>!e.positions.size&&e.closed[0].reason==='risk exit'));
  for(const fields of [{vSol:99},{mayhem:true},{mevRisk:true},{migrated:true},{ageMs:600001}]){
    const x=row(0,fields);x.research.boards=proof();
    assert.ok(accounts(restoreJournal([header,x])).every(e=>e.positions.size===0));
  }
});
test('legacy V1.12 fills kept, no downgrade, no lookahead or queries on ineligible inputs',async()=>{
  const r=row();r.research.version=112;
  const s=restoreJournal([header,r,row(2)]);
  assert.ok(accounts(s).every(e=>e.positions.has(mint)));
  const old=row(4);old.research.version=112;
  assert.throws(()=>restoreJournal([header,r,row(2),old]),/V1.13/);
  for(const fields of [{vSol:80},{ageMs:58000},{mayhem:true},{quoteTs:ts-32000}]){
    await screenBoards(row(0,fields),{check:()=>assert.fail()},false,false);
  }
  const slow=row();
  await screenBoards(slow,{check:async()=>proof()},false,false,()=>ts+24000);
  assert.ok(accounts(restoreJournal([header,slow])).every(e=>!e.positions.size));
});
test('persistent request budget survives restart, no API key in stored usage',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'boards-'));
  try{
    const path=join(dir,'paper-board-calls.log');
    writeFileSync(path,'1\n'.repeat(1199));
    const opts={key,dir,clock:()=>ts,request:async()=>success('movers')};
    assert.equal(await new Boards(opts).check(mint),null);
    const b=new Boards(opts);
    assert.equal(await b.check(mint),null);assert.equal(b.calls,1200);assert.equal(b.status,'limit');
    assert.ok(!readFileSync(path,'utf8').includes(key));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const point=(sec,id=mint,fields={},version=114)=>{
  const r=row(sec,{mint:id,ageMs:90000,...fields});
  r.candidate.mint=id;
  const time=r.snapshot.ts;
  r.research.version=version;
  r.research.boards={mint:id,checkedAt:time,movers:{ts:time,found:true},trending:{ts:time,found:true}};
  return r;
};
const park=sec=>({type:'paper-park',ts:ts+sec*1000});
const third=encode58(Buffer.alloc(32,5));
test('two illiquid legacy holdings free two slots in all five accounts only after the journal event',()=>{
  const past=[header,point(0,mint,{},113),point(1,other,{},113),
    point(2,mint,{realSol:1.3e-8},113),point(3,other,{realSol:4e-9},113),
    point(850*60,third,{},113)];
  const old=restoreJournal(past);
  assert.ok(accounts(old).every(e=>e.activeCount()===2&&e.rejected['position cap']===1));
  const rows=[...past,park(851*60)];
  const state=restoreJournal(rows);
  for(const [i,e] of accounts(state).entries()){
    const before=accounts(old)[i],r=e.report();
    assert.equal(e.cash,before.cash);assert.equal(e.fees,before.fees);
    assert.equal(r.open,2);assert.equal(r.parked,2);assert.equal(r.activeOpen,0);
    assert.equal(r.parkedCostSol,e.positions.get(mint).cost+e.positions.get(other).cost);
    assert.equal(r.exitLegs,0);assert.equal(r.realizedPnlSol,0);assert.equal(e.equity(),e.cash);
  }
  assert.match(formatLab(state.lab.report()),/Aktif 0 • Ayrı izlenen 2/);
  assert.deepEqual(parkDue(state.engine,state.lab,ts+852*60000),[]);
  assert.deepEqual(heldSchedule(state.engine,state.lab,ts+861*60000-1),{regular:[],due:[]});
  assert.deepEqual(heldSchedule(state.engine,state.lab,ts+861*60000),{regular:[],due:[mint,other]});
  assert.throws(()=>restoreJournal([...rows,point(852*60,third,{},113)]),/V1.14/);
  rows.push(point(852*60,third));
  const next=restoreJournal(rows);
  assert.ok(accounts(next).every(e=>e.positions.has(third)&&e.activeCount()===1&&e.positions.size===3));
  assert.deepEqual(restoreJournal(JSON.parse(JSON.stringify(rows))).lab.report(),next.lab.report());
  assert.equal(next.summary.buys['GEM Avcısı'],1);
  assert.equal(next.summary.buys.Pilot,1);
});
test('a valid quote resets the five minute timer, missing data cannot credit cash',()=>{
  const rows=[header,point(0),point(1,mint,{realSol:0}),point(30),
    {type:'unpriced',mint,ts:ts+31000}];
  assert.throws(()=>restoreJournal([...rows,park(330)]),/maintenance/);
  const state=restoreJournal([...rows,park(331)]);
  assert.ok(accounts(state).every(e=>e.report().parked===1&&e.closed.length===0));
});
test('recovery requires a fresh pair of prices and real reserves, even if delisted',()=>{
  const rows=[header,point(0),point(1,mint,{realSol:0}),park(301)];
  const sample=(sec,fields)=>{
    const r=point(sec,mint,{ageMs:sec*1000,...fields});
    delete r.research.boards;rows.push(r);return restoreJournal(rows);
  };
  const expired={volatility:null,adverseMove:null};
  const poor=sample(901,{...expired,realSol:1e-8});
  assert.ok(accounts(poor).every(e=>e.positions.get(mint).retryAt===ts+1501000));
  const retry=sample(1501,expired);
  assert.deepEqual(heldSchedule(retry.engine,retry.lab,ts+1513000).due,[mint]);
  const stale=sample(1513,expired);
  assert.ok(accounts(stale).every(e=>e.positions.get(mint).retryAt===ts+2113000));
  sample(2113,expired);
  const bad=sample(2125,{adverseMove:.08});
  assert.ok(accounts(bad).every(e=>!e.closed.length&&e.report().parked===1));
  sample(2725,expired);
  const sold=sample(2737,{});
  for(const e of accounts(sold)){
    assert.equal(e.positions.size,0);assert.equal(e.closed.length,1);
    assert.equal(e.closed[0].reason,'recovered exit');
    assert.ok(Math.abs(e.cash-e.startSol-e.closed[0].pnl)<1e-10);
  }
  assert.match(formatPaperTrade(mint,{action:'sell',reason:'recovered exit',pnlSol:-.01}),/Ayrı izlenen/);
});
test('board-first discovery works without stream, deduplicates the union, ranks hints and expires',async()=>{
  let now=ts;
  const entry=(m,fields)=>({m,c:'solana:mainnet',lp:'pump',...fields});
  const rows=[entry(mint,{mc:15000,age:91}),entry(other,{age:150,mc:30000}),entry(third,{age:3601}),
    entry(encode58(Buffer.alloc(32,6)),{gd:ts})];
  const b=new Boards({key,clock:()=>now,request:async url=>url.includes('movers')?
    Response.json(body('movers',[...rows,entry(encode58(Buffer.alloc(32,7)))])):Response.json(body('trending',rows))});
  const q=new CandidateQueue(0);
  const sig=encode58(Buffer.alloc(64,1));
  q.offer({txType:'create',mint:other,signature:sig},now);
  const scan=new BoardScan(b,ts+86400000,info=>q.offerBoard(info,now,new Set(),new Map()));
  await Promise.all([scan.refresh(),scan.refresh(),scan.check(mint)]);
  assert.equal(b.calls,2);
  assert.deepEqual(scan.stats,{scans:1,errors:0,total:5,common:4,shortlist:3,queued:3,graduated:1,tooOld:1,extended:0,counts:{moversOnly:0,trendingOnly:0,both:2}});
  const c=q.next(ts);assert.equal(c.mint,mint);assert.equal(c.signature,undefined);
  assert.equal(q.next(ts).signature,sig);
  assert.equal(q.next(ts).mint,encode58(Buffer.alloc(32,7)));
  assert.equal(q.next(ts),null);
  const x=point(0);await screenBoards(x,scan,false,false,()=>ts);
  const log={type:'paper-board-scan',ts,common:4,shortlist:2,queued:2};
  assert.ok(accounts(restoreJournal([header,log,x])).every(e=>e.positions.has(mint)));
  for(const fields of [{vSol:99},{ageMs:59999},{ageMs:600001},{mayhem:true},{migrated:true}]){
    const z=point(0,mint,fields);
    assert.ok(accounts(restoreJournal([header,z])).every(e=>!e.positions.size));
  }
  const info=await b.discover();q.offerBoard(info,now,new Set([other]),new Map());
  assert.equal(q.direct.size,2);
  now+=60001;
  assert.equal(q.next(now),null);assert.equal(await scan.check(mint),null);
  assert.equal(b.calls,2);
});
test('scheduled scan preserves quota and does not authorize entries when a board is unavailable',async()=>{
  let now=ts;
  const b=new Boards({key,clock:()=>now,request:async url=>url.includes('movers')?
    Response.json(body('movers',undefined,now)):new Response('',{status:429})});
  b.calls=1196;
  const scan=new BoardScan(b,ts+7200000,()=>assert.fail());
  await scan.refresh();
  assert.equal(b.calls,1198);assert.equal(scan.stats.errors,1);
  now+=70000;assert.equal(await scan.check(mint),null);
  assert.equal(b.calls,1198);
  now+=3600000;await scan.refresh();assert.equal(b.calls,1200);
  now+=70000;assert.equal(await scan.check(mint),null);assert.equal(b.calls,1200);
});

function v115(ageMs,upper=.7,share=.49,sec=0){
  const x=point(sec,mint,{ageMs},115);
  x.snapshot.risk.top10Share=upper;
  if(share!==null)x.research.distribution={share};
  return x;
}
test('V1.15 inclusive entry limits for five accounts and no extra relaxation',()=>{
  for(const [age,upper,measured,allowed] of [
    [59999,.7,.49,false],[60000,.7,.49,true],[3600000,.7,.49,true],[3600001,.7,.49,false],
    [1800000,.7,.490001,false],[1850000,.49,null,true],[1850000,.490001,null,false],
    [1800000,.7,null,false],[1800000,null,null,false],[1800000,.7,.42,true]
  ]){
    const s=restoreJournal([header,v115(age,upper,measured)]);
    assert.equal(accounts(s).length,5);
    assert.ok(accounts(s).every(e=>e.positions.has(mint)===allowed),JSON.stringify([age,upper,measured]));
    assert.equal(s.previous.buys.Pilot??0,allowed?1:0);
  }
  for(const fields of [{vSol:99},{mevRisk:true},{mayhem:true},{migrated:true},{adverseMove:.08}]){
    const r=v115(1500000);
    Object.assign(r.snapshot,fields);
    assert.ok(accounts(restoreJournal([header,r])).every(e=>e.positions.size===0));
  }
  const x=v115(1800000);
  x.research.boards=proof(true,false);
  assert.ok(accounts(restoreJournal([header,x])).every(e=>!e.positions.size));
});
test('V1.15 replay leaves historical windows, risk rules and positions intact',()=>{
  for(const r of [point(0,mint,{ageMs:610000}),point()]){
    r.snapshot.risk.top10Share=.41;
    assert.ok(accounts(restoreJournal([header,r])).every(e=>!e.positions.size));
  }
  const old=point();old.snapshot.risk.top10Share=.3;
  const next=v115(100000,.45,.45,10);
  const s=restoreJournal([header,old,next]);
  assert.ok(accounts(s).every(e=>e.closed[0]?.reason==='risk exit'));
  assert.equal(s.previous.buys.Pilot,undefined);assert.equal(s.summary.buys.Pilot,1);
  assert.throws(()=>restoreJournal([header,old,next,point(20)]),/V1.15/);
  const modern=[header,v115(3598000),v115(3606000,.7,.49,8)];
  const state=restoreJournal(modern);
  assert.ok(accounts(state).every(e=>e.positions.has(mint)));
  const exit=v115(3610000,.7,.490001,12);delete exit.research.boards;
  assert.ok(accounts(restoreJournal([...modern,exit])).every(e=>e.closed[0]?.reason==='risk exit'));
});
test('V1.15 entry age is checked again after network wait and prior to requeue',async()=>{
  const x=v115(3599999);
  await screenBoards(x,{check:async()=>proof()},false,false,()=>ts+2);
  assert.equal(x.snapshot.ageMs,3600001);
  assert.ok(accounts(restoreJournal([header,x])).every(e=>!e.positions.size));
  const q=new CandidateQueue();
  q.requeue({mint,receivedAt:ts-900000,createdAt:ts-1200000},ts);
  assert.equal(q.next(ts).mint,mint);
  q.requeue({mint,receivedAt:ts,createdAt:ts-3600001},ts);
  assert.equal(q.next(ts),null);
});
test('V1.16 queues both single sources once and still reads V1.15 counts',async()=>{
  const row=(i,age,gd=0,mc=11000)=>({m:encode58(Buffer.alloc(32,i)),c:'solana:mainnet',lp:'pump',age,gd,mc});
  const common=[row(1,601),row(2,3600),row(3,3601),row(4,8000,ts),row(5,59)];
  const b=new Boards({key,clock:()=>ts,request:async url=>url.includes('movers')?
    Response.json(body('movers',[...common,row(6,65),row(7,180,0,10999)])):
    Response.json(body('trending',[...common,row(8,300),row(9,3601)]))});
  const info=await b.discover();
  assert.equal(b.calls,2);
  assert.deepEqual(info.counts,{both:2,moversOnly:1,trendingOnly:1});
  assert.deepEqual([info.both,info.graduated,info.tooOld,info.extended,info.entries.length],[5,1,2,2,6]);
  const q=new CandidateQueue();
  assert.equal(q.offerBoard(info,ts,new Set(),new Map()),6);
  assert.deepEqual(new Set(q.direct.keys()),new Set([1,2,5,6,7,8].map(i=>encode58(Buffer.alloc(32,i)))));
  assert.equal(info.total,9);
  const scan={type:'paper-board-scan',version:115,ts,common:5,graduated:1,tooOld:1,extended:2,shortlist:3,queued:3,counts:info.counts,graduates:info.graduates};
  const state=restoreJournal([header,scan]);
  assert.equal(state.previous.extended,2);
  assert.throws(()=>restoreJournal([header,{...scan,graduated:2}]),/V1.15/);
  assert.throws(()=>restoreJournal([header,scan,point(1)]),/V1.15/);
});

test('26 common above floor with 21 graduates and five older than an hour yield zero candidates',async()=>{
  const rows=Array.from({length:26},(_,i)=>({m:encode58(Buffer.alloc(32,i+1)),c:'solana:mainnet',lp:'pump',mc:12000,age:i<21?150:4000,gd:i<21?ts:0}));
  const b=new Boards({key,clock:()=>ts,request:async url=>Response.json(body(url.includes('movers')?'movers':'trending',rows))});
  const info=await b.discover();
  assert.deepEqual([info.both,info.graduated,info.tooOld,info.entries.length],[26,21,5,0]);
  assert.equal(new CandidateQueue().offerBoard(info,ts,new Set(),new Map()),0);
});

test('10–20k study requires earlier fresh SOL curve sample; completion is deduplicated, never backfilled',()=>{
  const scan={type:'paper-board-scan',version:115,ts:ts+1000,common:1,graduated:1,tooOld:0,extended:0,shortlist:0,queued:0,
    counts:{both:0,moversOnly:0,trendingOnly:0},graduates:[mint]};
  const old=point();old.research.boards=proof(true,false);
  const s=restoreJournal([header,old,scan,scan]);
  assert.deepEqual(s.watch.report(),{band:1,matched:1,completed:1,bought:0,outside:1,unavailable:0});
  assert.equal(restoreJournal([header,scan,v115(90000,.7,.42,2)]).watch.report().matched,0);
  const good=v115(120000);
  assert.equal(restoreJournal([header,good,scan]).watch.report().bought,1);
  for(const fields of [{vSol:90},{vSol:190},{quoteTs:ts-31000},{migrated:true},{mayhem:true}]){
    assert.equal(restoreJournal([header,point(0,mint,fields),scan]).watch.report().matched,0);
  }
  const low=v115(120000);low.snapshot.vSol=95;
  const watch=restoreJournal([header,low,scan]).watch.report();
  assert.equal(watch.matched,1);assert.equal(watch.bought,0);
});
test('10–20k priority hint replaces only unverified pending samples and never carries an order price',()=>{
  const q=new CandidateQueue(1),signature=encode58(Buffer.alloc(64,1));
  q.offer({txType:'create',mint:other,signature},ts);
  assert.ok(q.offer({txType:'create',mint,signature,marketCapSol:200},ts,60));
  assert.equal(q.next(ts+44999),null);
  const candidate=q.next(ts+45000);
  assert.equal(candidate.mint,mint);assert.equal(candidate.marketCapSol,undefined);
  const r=v115(100000);
  const a=revisit({...candidate,createdAt:ts-100000},r.snapshot,ts,r.research.supply,'outside');
  assert.equal(a.due,ts+62000);
  assert.equal(revisit(a,r.snapshot,ts+63000,r.research.supply,'outside'),null);
  const fast=revisit(candidate,r.snapshot,ts,r.research.supply);
  assert.equal(fast.bandReview,true);assert.equal(revisit(fast,r.snapshot,ts+2000,r.research.supply).bandReview,false);
});

test('V1.16 either source reaches all five accounts, correct label and no backfill',async()=>{
  for(const [a,b,source,label] of [[true,false,'movers','Sadece Hareketliler'],[false,true,'trending','Sadece Popülerler'],[true,true,'both','Hareketliler ve Popülerler']]){
    const boards=new Boards({key,clock:()=>ts,request:async url=>{
      const movers=url.includes('movers');
      return Response.json(body(movers?'movers':'trending',(movers?a:b)?undefined:[]));
    }});
    const q=new CandidateQueue(),scan=new BoardScan(boards,ts+86400000,info=>q.offerBoard(info,ts,new Set(),new Map()));
    await scan.refresh();
    assert.equal(scan.stats.queued,1);
    assert.equal(q.next(ts).mint,mint);
    const x=point(0,mint,{},116);
    await screenBoards(x,scan,false,false,()=>ts);
    assert.equal(x.research.boardStatus,source);
    assert.deepEqual(x.research.boards,proof(a,b));
    assert.deepEqual(await boards.check(mint),proof(a,b));
    assert.equal(boards.calls,2);
    const state=restoreJournal([header,x]);
    assert.equal(accounts(state).length,5);
    assert.ok(accounts(state).every(e=>e.positions.has(mint)));
    assert.equal(state.v116.listed,1);
    assert.equal(state.lab.report().discovery.seen,1);
    assert.equal(state.lab.report().boardCounts[source],1);
    const d=new Lab(55,ts).observe(x.snapshot,x.research)[3];
    assert.ok(formatPaperTrade(mint,d).includes(label));
    assert.equal(d.bothBoards,a&&b);
    assert.throws(()=>restoreJournal([header,x,v115(120000,.4,.4,10)]),/V1.16/);
  }
});
test('V1.16 still checks freshness, both responses, exact mint, age, MCAP and risk',()=>{
  for(const boards of [proof(false,false),null,{...proof(true,false),mint:other},{...proof(false,true),movers:null},
    {...proof(true,false),trending:{found:false,ts:ts-60001}},proof(1,false)]){
    const r=point(0,mint,{},116);r.research.boards=boards;r.research.boardStatus='movers';
    assert.ok(accounts(restoreJournal([header,r])).every(e=>!e.positions.size));
  }
  for(const fields of [{vSol:99},{ageMs:59999},{ageMs:3600001},{mayhem:true},{adverseMove:.08},{mevRisk:true},{migrated:true}]){
    const r=point(0,mint,fields,116);r.research.boards=proof(false,true);
    assert.ok(accounts(restoreJournal([header,r])).every(e=>!e.positions.size));
  }
});
const scan116={type:'paper-board-scan',ts,version:116,total:2,common:0,shortlist:2,queued:2,graduated:0,tooOld:0,extended:0,
  graduates:[],singles:[{mint,source:'movers'},{mint:other,source:'trending'}],counts:{both:0,moversOnly:1,trendingOnly:1}};
test('V1.16 replay validates union size up to 300, category counts and duplicate mints',()=>{
  const big={...scan116,total:300,shortlist:300,queued:300};
  assert.equal(restoreJournal([header,big]).v116.queued,300);
  for(const fields of [{total:301},{common:1},{queued:301},{shortlist:299},{singles:[]},
    {singles:[scan116.singles[0],{mint,source:'trending'}]},{version:115}]){
    assert.throws(()=>restoreJournal([header,{...big,...fields}]),/Invalid/);
  }
});
test('V1.15 single-list rejection is measured only from actual snapshots without rewriting fills',()=>{
  const x=point(0,mint,{},115);x.research.boards=proof(true,false);
  const follow=(sec,vSol)=>{const a=point(sec,mint,{vSol},115);delete a.research.boards;return a;};
  const s=restoreJournal([header,x,follow(20,210),follow(25,40),follow(630,900)]);
  assert.ok(accounts(s).every(e=>!e.positions.size));
  assert.match(s.singles.report(true),/V1.15 tek liste reddi 1 .*ölçülen 1 .*2x veya üzeri 1 .*Yarıya düşen 1/);
  assert.match(s.singles.report(true),/en yüksek 2,1x .*En düşük 0,4x/);
  const miss=point(0,mint,{},115);miss.research.boards=proof(false,false);
  assert.equal(restoreJournal([header,miss]).singles.legacy.size,0);
});
test('V1.16 unknown, delayed, stale and bought candidates never inflate unbought gains',()=>{
  const skip=(sec,vSol,fields={})=>point(sec,mint,{vSol,mevRisk:true,...fields},116);
  const rows=[header,scan116,scan116,skip(10,100),skip(15,900),skip(50,900,{quoteTs:ts+10000}),
    skip(60,900,{migrated:true}),skip(65,900,{mayhem:true}),skip(120,240),skip(615,900)];
  const state=restoreJournal(rows);
  assert.equal(state.singles.records.size,2);
  assert.match(state.singles.report(true),/V1.16 tek liste adayı 2 .*ölçülen 1 .*Ölçülemeyen 1 .*2x veya üzeri 1/);
  assert.match(state.singles.report(true),/en yüksek 2,4x/);
  assert.match(state.singles.report(true),/Başlangıç fiyatı yok/);
  const bought=restoreJournal([header,scan116,point(10,mint,{},116),skip(50,300)]);
  assert.match(bought.singles.report(),/V1.16 tek liste adayı 2 .*kaydı olan 1 .*ölçülen 0 .*2x veya üzeri 0/);
});

test('moves CLI reports historical counts without inventing addresses or changing the journal',()=>{
  const dir=mkdtempSync(join(tmpdir(),'gem-moves-'));
  try{
    const graduates=Array.from({length:25},(_,i)=>encode58(Buffer.alloc(32,i+10)));
    const old={type:'paper-board-scan',version:115,ts,common:28,graduated:25,tooOld:3,extended:0,shortlist:0,queued:0,
      counts:{both:0,moversOnly:2,trendingOnly:0},graduates};
    const data=[header,old,scan116].map(x=>JSON.stringify(x)).join('\n')+'\n';
    const path=join(dir,'paper-live.jsonl');
    writeFileSync(path,data);
    const result=execFileSync(process.execPath,['src/paper-live.mjs','--moves'],{encoding:'utf8',env:{DATA_DIR:dir}});
    assert.match(result,/Sadece Hareketliler 2/);
    assert.match(result,/V1.15 tek liste reddi 0/);
    assert.match(result,/V1.16 tek liste adayı 2 .*Ölçülemeyen 2/);
    assert.equal(readFileSync(path,'utf8'),data);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('V1.17 preserves V1.16 paper history and either board admission; no price study data in portfolios',()=>{
  const old=point(0,mint,{},116);old.research.boards=proof(false,true);
  const next=point(3,other,{},117);next.research.boards.trending.found=false;
  const rows=[header,scan116,old,{...scan116,ts:ts+1000,version:117},next];
  const state=restoreJournal(rows);
  assert.equal(state.v117.listed,1);
  assert.equal(state.v116.listed,1);
  assert.ok(accounts(state).every(e=>e.positions.has(mint)&&e.positions.has(other)));
  assert.throws(()=>restoreJournal([...rows,point(8,third,{},116)]),/V1.17/);
  assert.throws(()=>restoreJournal([...rows,{type:'sample',items:[]}]),/Invalid/);
});

function flowPoint(sec,amounts=[],version=118){
  const trades=amounts.map((sol,i)=>({signature:'sig'+i,side:i%2?'sell':'buy',sol,
    wallet:'w'+i,ts:ts+sec*1000-1000*i}));
  const buys=trades.filter(t=>t.side==='buy'),sells=trades.filter(t=>t.side==='sell');
  const total=list=>list.reduce((v,t)=>v+t.sol,0);
  const r=point(sec,mint,{ageMs:900000+sec*1000,activity:{uniqueBuyers:buys.length,uniqueSellers:sells.length,
    buySol:total(buys),sellSol:total(sells),momentum:0,earlyWallets:0,provenWallets:0}},version);
  r.research.trades=trades;
  r.research.historyIssue=null;
  if(sec)delete r.research.boards; // Held observations skip board lookups.
  return r;
}
const stepHunter=(lab,r)=>lab.observe(r.snapshot,r.research).find(d=>d.name==='GEM Avcısı');
function openHunter(){
  const lab=new Lab(55,ts);
  assert.equal(stepHunter(lab,flowPoint(0)).action,'buy');
  return lab;
}
test('V1.18 uses time since buy and both activity limits, with a reported full exit',()=>{
  const lab=openHunter();
  for(const sec of [180,599.999])assert.equal(stepHunter(lab,flowPoint(sec)).action,'hold');
  const sale=stepHunter(lab,flowPoint(600,[.2,.2,.2,.2]));
  assert.equal(sale.action,'sell');
  assert.equal(sale.reason,'low activity');
  assert.deepEqual(sale.flow,{heldMs:600000,count:4,volumeSol:.8,low:true});
  assert.match(formatPaperTrade(mint,sale),/İşlem sayısı ve hacim düşük.*\n.*10 dk 0 sn.*4 işlem.*0,8 SOL/);
  assert.equal(lab.hunter.engine.positions.size,0);
});
test('exact thresholds, combined buy and sell volume and repeated checks following minute ten',()=>{
  const lab=openHunter();
  for(const [sec,amounts] of [[600,[.1,.1,.1,.1,.1]],[620,[.6,.4]],[640,[1.1]],[660,[.4,.3,.2,.1]]]){
    assert.equal(stepHunter(lab,flowPoint(sec,amounts)).action,'hold');
  }
  const sale=stepHunter(lab,flowPoint(680));
  assert.equal(sale.reason,'low activity');
  assert.equal(sale.flow.count,0);
});
test('missing, truncated, inconsistent or stale history cannot be used as a quiet minute',()=>{
  const lab=openHunter();
  for(const [i,change] of [
    r=>{r.snapshot.activity=null;r.snapshot.risk.creatorDump=null;r.research.trades=null;},
    r=>{r.research.historyIssue='truncated';},
    r=>{r.research.trades=null;},
    r=>{r.research.trades[0].ts-=61000;},
    r=>{r.research.trades[1].signature='sig0';},
    r=>{r.snapshot.activity.buySol=.7;}
  ].entries()){
    const r=flowPoint(600+i*10,[.1,.1]);change(r);
    assert.equal(stepHunter(lab,r).action,'hold');
    assert.equal(lab.hunter.engine.positions.get(mint).lastFlow,null);
  }
  const stale=flowPoint(670);stale.snapshot.quoteTs-=60000;
  assert.equal(stepHunter(lab,stale).reason,'unverified exit');
  const dry=flowPoint(680);dry.snapshot.realSol=0;
  assert.equal(stepHunter(lab,dry).reason,'exit unfillable');
  assert.equal(stepHunter(lab,flowPoint(690)).reason,'low activity');
});
test('risk, stop, trailing and partial exits still work before the flow check',()=>{
  for(const [change,reason] of [[{mevRisk:true},'risk exit'],[{vSol:50},'loss threshold'],
    [{vSol:75},'trailing exit'],[{vSol:240},'partial profit']]){
    const lab=openHunter(),r=flowPoint(30);
    Object.assign(r.snapshot,change);
    assert.equal(stepHunter(lab,r).reason,reason);
    if(reason==='partial profit'){
      const later=flowPoint(600);later.snapshot.vSol=240;
      assert.equal(stepHunter(lab,later).reason,'low activity');
    }
  }
  const r=flowPoint(600);r.snapshot.mevRisk=true;
  assert.equal(stepHunter(openHunter(),r).reason,'risk exit');
});
test('V1.18 replays old sales unchanged and carries an open timer across an upgrade',()=>{
  const old=point(0,mint,{},117);
  const before=restoreJournal([header,old,flowPoint(180,[],117)]);
  assert.equal(before.lab.hunter.engine.closed[0].reason,'time exit');
  const rows=[header,old,{...scan116,version:118,ts:ts+1000},flowPoint(180),flowPoint(600,[1])];
  const during=restoreJournal(rows);
  assert.equal(during.v118.scans,1);
  assert.equal(during.v118.samples,2);
  assert.equal(during.v117.listed,1);
  assert.ok(accounts(during).every(e=>e.positions.has(mint)));
  const after=restoreJournal([...rows,flowPoint(620)]);
  assert.equal(after.lab.hunter.engine.closed[0].reason,'low activity');
  assert.ok(accounts(after).filter(e=>!e.c.hunter).every(e=>e.positions.has(mint)));
  assert.throws(()=>restoreJournal([...rows,flowPoint(620,[],117)]),/V1.18/);
});

test('V1.19 reconstructs exact GEM decisions, historical exits and reports without changing a balance',()=>{
  const old=flowPoint(0,[],118),exit=flowPoint(600,[],118);
  const rows=[header,old,exit];
  const history=restoreJournal(rows);
  const next=point(620,other,{vSol:40},119);
  const updated=restoreJournal([...rows,next],{details:true});
  assert.equal(updated.current.samples,1);
  assert.equal(updated.v118.samples,2);
  assert.deepEqual(updated.lab.hunter.engine.closed,history.lab.hunter.engine.closed);
  assert.equal(updated.lab.hunter.engine.cash,history.lab.hunter.engine.cash);
  assert.match(updated.review.explain({rows:new Map()},new Set(),other),/MCAP 11.000 .* altında/);
  assert.match(updated.review.explain({rows:new Map()},new Set(),mint),/İşlem sayısı ve hacim düşük/);
  assert.throws(()=>restoreJournal([...rows,next,point(650,third,{},118)]),/V1.19/);
  const lab=new Lab(55,ts);
  assert.equal(stepHunter(lab,flowPoint(0,[],119)).action,'buy');
  assert.equal(stepHunter(lab,flowPoint(180,[],119)).action,'hold');
  assert.equal(stepHunter(lab,flowPoint(600,[1],119)).action,'hold');
  assert.equal(stepHunter(lab,flowPoint(620,[],119)).reason,'low activity');
});
