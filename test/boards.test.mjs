import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Boards,boardStatus,parseBoard} from '../src/boards.mjs';
import {encode58} from '../src/forensics.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,screenBoards} from '../src/paper-live.mjs';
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
