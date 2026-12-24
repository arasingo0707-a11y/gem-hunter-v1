import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BoardScan,Boards,boardStatus,parseBoard} from '../src/boards.mjs';
import {encode58} from '../src/forensics.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,screenBoards,CandidateQueue,heldSchedule,parkDue} from '../src/paper-live.mjs';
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
test('all five ledgers reject a single board, no board, stale evidence and mint substitution',()=>{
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
test('board-first discovery works without stream, keeps exact intersection, ranks hints and expires',async()=>{
  let now=ts;
  const entry=(m,fields)=>({m,c:'solana:mainnet',lp:'pump',...fields});
  const rows=[entry(mint,{mc:15000,age:91}),entry(other,{age:150,mc:30000}),entry(third,{age:601}),
    entry(encode58(Buffer.alloc(32,6)),{gd:ts})];
  const b=new Boards({key,clock:()=>now,request:async url=>url.includes('movers')?
    Response.json(body('movers',[...rows,entry(encode58(Buffer.alloc(32,7)))])):Response.json(body('trending',rows))});
  const q=new CandidateQueue(0);
  const sig=encode58(Buffer.alloc(64,1));
  q.offer({txType:'create',mint:other,signature:sig},now);
  const scan=new BoardScan(b,ts+86400000,info=>q.offerBoard(info,now,new Set(),new Map()));
  await Promise.all([scan.refresh(),scan.refresh(),scan.check(mint)]);
  assert.equal(b.calls,2);
  assert.deepEqual(scan.stats,{scans:1,errors:0,common:4,shortlist:2,queued:2});
  assert.equal(q.next(ts).signature,sig);
  const c=q.next(ts);assert.equal(c.mint,mint);assert.equal(c.signature,undefined);
  assert.equal(q.next(ts),null);
  const x=point(0);await screenBoards(x,scan,false,false,()=>ts);
  const log={type:'paper-board-scan',ts,common:4,shortlist:2,queued:2};
  assert.ok(accounts(restoreJournal([header,log,x])).every(e=>e.positions.has(mint)));
  for(const fields of [{vSol:99},{ageMs:59999},{ageMs:600001},{mayhem:true},{migrated:true}]){
    const z=point(0,mint,fields);
    assert.ok(accounts(restoreJournal([header,z])).every(e=>!e.positions.size));
  }
  const info=await b.discover();q.offerBoard(info,now,new Set([other]),new Map());
  assert.equal(q.direct.size,1);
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
