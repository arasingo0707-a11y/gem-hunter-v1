import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Lab,MatchedWallets} from '../src/lab.mjs';
import {distribution,feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,revisit,CandidateQueue,planTick} from '../src/paper-live.mjs';
import {formatLab} from '../src/report-tr.mjs';
import {encode58} from '../src/forensics.mjs';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const ts=1800000000000;
function point(override={}){
  return {type:'snapshot',source:'observed-snapshot',mint:'x',ts,quoteTs:ts-12000,
    venue:'pump-sol-curve',migrated:false,sameCreationBlock:false,ageMs:90000,solUsd:60,
    vSol:34,vToken:1000000,realSol:3,realToken:500000,volatility:.032,latencyMs:12000,
    adverseMove:.032,mevRisk:false,fees:feeAssumptions,
    risk:{top10Share:.3,creatorDump:false,mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true},
    activity:{uniqueBuyers:3,uniqueSellers:0,buySol:1,sellSol:0,momentum:.032,earlyWallets:3,provenWallets:0},...override};
}
const header={type:'session',mode:'live-paper',version:1,startedAt:ts-120000,referenceSolUsd:59};
const row=(snapshot,research)=>({type:'snapshot',snapshot,marker:{ts:snapshot.ts},candidate:{mint:snapshot.mint},research});
const extra={version:17,trades:[],distribution:null};
test('independent paper accounts, distinct thresholds and costs, fixed 7% ceiling',()=>{
  for(const [realSol,buys] of [[.99,[0,0,0]],[1,[0,0,1]],[2,[0,1,1]],[5,[1,1,1]]]){
    const lab=new Lab(60,ts),s=point({realSol});
    const result=lab.observe(s,extra);
    assert.deepEqual(lab.report().arms.map(a=>a.buys),buys);
    assert.deepEqual(lab.arms.map(a=>a.engine.c.minScore),[70,65,60]);
    lab.arms.forEach((a,i)=>{
      assert.equal(a.engine.c.maxSlip,.07);
      assert.equal(a.engine.startSol,1000/60);
      if(buys[i])assert.ok(Math.abs(result[i].costSol-[20,15,10][i]/60-.002305)<1e-10);
    });
  }
});
test('high slippage, missing evidence, risk and external veto still block every profile',()=>{
  for(const o of [{adverseMove:.08},{mevRisk:null},{risk:{...point().risk,creatorDump:null}},{activity:null},{migrated:true},{ageMs:600001},{quoteTs:ts-31000}]){
    assert.ok(new Lab(60,ts).observe(point({realSol:6,...o}),extra).every(d=>d.action==='skip'));
  }
  assert.ok(new Lab(60,ts).observe(point({realSol:6}),extra,true).every(d=>d.action==='skip'));
});
test('matched owners can resolve the upper bound without changing the original input',()=>{
  const s=point({risk:{...point().risk,top10Share:.6}});
  assert.ok(new Lab(60,ts).observe(s,extra).every(d=>d.action==='skip'));
  assert.equal(new Lab(60,ts).observe(s,{...extra,distribution:{share:.3}})[1].action,'buy');
  assert.equal(s.risk.top10Share,.6);
});
test('migration, failed exit and unavailable marks never book fictional profits',()=>{
  const lab=new Lab(60,ts);lab.observe(point(),extra);
  lab.observe(point({ts:ts+1000,migrated:true}),extra);
  for(const a of lab.report().arms.slice(1)){
    assert.equal(a.unpriced,1);assert.equal(a.failedExitQuotes,1);assert.equal(a.exitLegs,0);
  }
  lab.missing('x',ts+1500);
  lab.observe(point({ts:ts+2000,mevRisk:true}),extra);
  for(const a of lab.report().arms.slice(1)){
    assert.equal(a.fullSales,1);assert.ok(a.realizedPnlSol<0);assert.ok(a.feesSol>0);
  }
});
test('missed move coverage counts each mint once, only valid later prices, no PnL',()=>{
  const lab=new Lab(60,ts);lab.observe(point({realSol:0}),extra);
  for(const [i,vSol] of [70,14,360].entries())lab.observe(point({ts:ts+1000+i,vSol,realSol:0,migrated:i===2}),extra);
  lab.observe(point({mint:'y',ts:ts+5000,realSol:0}),extra);
  const a=lab.report().arms[0];
  assert.deepEqual(a.missed,{rejectedMints:2,followed:1,noLaterPrice:1,x2:1,x5:0,x10:0,halved:1,observedAfter5m:0});
  assert.equal(a.realizedPnlSol,0);assert.ok(formatLab(lab.report()).includes('Dengeli'));
});
test('legacy start, historical comparison and new trial stay separate across restart',()=>{
  const rows=[header,row(point()),row(point({ts:ts+5000}),extra),{type:'unpriced',mint:'x',ts:ts+6000}];
  const old=restoreJournal(rows.slice(0,2));
  assert.equal(old.lab,null);
  const now=restoreJournal(rows);
  assert.equal(now.engine.startSol,1000/59);assert.equal(now.lab.startedAt,ts+5000);
  assert.equal(now.lab.report().arms[1].unpriced,1);
  assert.equal(now.lab.report().samples,1);assert.equal(restoreJournal(rows,{historical:true}).lab.report().samples,2);
  assert.deepEqual(restoreJournal(JSON.parse(JSON.stringify(rows))).lab.report(),now.lab.report());
  assert.throws(()=>restoreJournal([...rows,row(point(),extra)]));
  assert.throws(()=>restoreJournal([...rows,{type:'window-end'},row(point(),extra)]));
});
test('read-only comparison on a running journal leaves bytes and lock unchanged',()=>{
  const dir=mkdtempSync(join(tmpdir(),'gem-test-')),path=join(dir,'paper-live.jsonl');
  try{
    const bytes=[header,row(point()),row(point({ts:ts+1}),extra)].map(x=>JSON.stringify(x)).join('\n')+'\n';
    writeFileSync(path,bytes);writeFileSync(join(dir,'paper-live.lock'),'active');
    for(const op of ['--compare','--validate']){
      const output=execFileSync(process.execPath,['src/paper-live.mjs',op],{env:{DATA_DIR:dir},encoding:'utf8'});
      assert.match(output,/Kayıt sayısı 2/);
      if(op==='--compare')assert.match(output,/Agresif/);
      assert.equal(readFileSync(path,'utf8'),bytes);assert.equal(readFileSync(join(dir,'paper-live.lock'),'utf8'),'active');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('deferred follow-ups do not fill the discovery queue and every open mint is scheduled',()=>{
  const q=new CandidateQueue(6),c={mint:'x',rounds:1,receivedAt:ts-90000,createdAt:ts-90000};
  const later=revisit(c,point({realSol:.1}),ts);
  q.requeue(later,ts);assert.equal(q.pending.size,0);assert.equal(q.next(ts+299999),null);
  assert.equal(q.next(ts+300000).mint,'x');assert.equal(revisit(later,point({realSol:.1}),ts+300000),null);
  const open=['a','b','c','d','e','f'];let index=0;
  for(let i=0;i<6;i++){const p=planTick(open,q,i,index,ts);index=p.index;assert.equal(p.mint,open[i]);}
});
test('wallet history requires ten distinct prior matched mints, ignores duplicates and gaps',()=>{
  const w=new MatchedWallets();
  const buy={wallet:'wallet',signature:'a',side:'buy',ts:ts-5000,leg:{units:'5',account:'u',lamports:100}};
  const sell={...buy,signature:'b',side:'sell',ts:ts-2000,leg:{...buy.leg,lamports:111}};
  const pair={trades:[sell,buy]};
  for(let i=0;i<10;i++){
    const s=point({mint:String(i)});
    assert.equal(w.signals(s,pair),0);w.signals(s,pair);
  }
  assert.equal(w.pairs,10);assert.equal(w.signals(point(),{trades:[buy]}),1);
  assert.equal(w.signals(point({mint:'0'}),pair),0);
  w.signals(point(),{});w.signals(point(),{trades:[sell]});assert.equal(w.pairs,10);
});
test('holder census groups owners, excludes vault and fails closed on partial or stale reads',()=>{
  const key=i=>encode58(Buffer.alloc(32,i)),candidate={mint:key(1),curve:key(2),vault:key(3)};
  const account=b=>({owner:'program',executable:false,data:[b.toString('base64'),'base64']});
  const m=Buffer.alloc(82),v=Buffer.alloc(165);m.writeBigUInt64LE(1000n,36);v.writeBigUInt64LE(700n,64);
  const rows=Array.from({length:13},(_,i)=>{
    const b=Buffer.alloc(109);b.fill(1,0,32);b.fill(i===0?2:i===12?4:i+3,32,64);
    b.writeBigUInt64LE(i===0?700n:25n,64);b[108]=1;
    return {pubkey:key(i+3),account:account(b)};
  });
  const get=(value,slot=10)=>distribution(candidate,[null,account(m),account(v)],10,{context:{slot},value});
  assert.deepEqual(get(rows),{share:.275,owners:11,slot:10});
  assert.equal(get(rows.slice(1)),null);assert.equal(get(rows.slice(0,-1)),null);
  assert.equal(get(rows,9),null);assert.equal(get(rows,15),null);assert.equal(get([...rows,rows[1]]),null);
});
test('synthetic reconstruction of 414 checks across 49 mints never infers missing liquidity values',()=>{
  const lab=new Lab(60,ts);
  for(let i=0;i<414;i++){
    const missing=i<67||(i>=277&&i<293),blocked=i>=407;
    const s=point({ts:ts+1000*i,quoteTs:ts+1000*i-12000,
      mint:String(i===2?0:i%49),ageMs:blocked?601000:i>=396?45000:90000,
      realSol:i<3?5:.5,risk:{...point().risk,top10Share:i<277?.4:.2,creatorDump:missing?null:false},
      activity:missing?null:point().activity});
    lab.observe(s,null);
  }
  const r=lab.report();
  assert.equal(r.samples,414);assert.equal(r.uniqueMints,49);assert.equal(r.eligibleAge,396);
  assert.equal(r.above35,277);assert.equal(r.missingActivity,83);
  const a=r.arms[0];assert.equal(a.liquid,3);assert.equal(a.both,0);assert.equal(a.buys,0);
  assert.deepEqual(a.rejected,{'risk unknown/high':293,'adverse flow/liquidity':103,
    'too early/unknown block':11,'context concentration/liquidity risk':7});
});
test('changing liquidity for low-reserve observations can change shadow results with same baseline',()=>{
  const low=new Lab(60,ts),high=new Lab(60,ts);
  low.observe(point({realSol:.4}),null);
  high.observe(point({realSol:2.5}),null);
  assert.deepEqual(low.report().arms[0],high.report().arms[0]);
  assert.notEqual(low.report().arms[1].buys,high.report().arms[1].buys);
});

test('Mayhem is excluded from entries, highlights, followups and wallet research even on a 10x move',()=>{
  const lab=new Lab(60,ts),r={version:110,trades:[],supply:1e9};
  for(const [i,x] of [[0,1],[1,10]]){
    const s=point({mayhem:true,realSol:6,vSol:x*34,ts:ts+i*1000});
    assert.equal(revisit({mint:s.mint},s,s.ts),null);
    assert.ok(lab.observe(s,r).every(d=>d.action==='skip'&&!d.hit));
    assert.equal(lab.arms[0].engine.onSnapshot(s).action,'skip');
  }
  const report=lab.report();
  assert.equal(report.samples,0);assert.equal(report.discovery.seen,0);
  assert.equal(report.highlights.length,0);assert.equal(lab.wallets.observed.size,0);
  assert.equal(lab.open().size,0);
  assert.ok(lab.observe(point(),r).every(d=>d.action==='skip'));
});
test('transition isolates unverified old research without resetting the ledgers or seven-day window',()=>{
  const old={version:19,trades:[],supply:1e9},fresh={...old,version:110};
  const rows=[header,row(point({realSol:0}),old),row(point({ts:ts+1000,vSol:180,realSol:0}),old),
    row(point({ts:ts+2000,mint:'held',realSol:6}),old)];
  const previous=restoreJournal(rows);
  assert.ok(previous.lab.firstHit);assert.ok(previous.engine.positions.has('held'));
  const normal=point({mint:'new',ts:ts+3000,realSol:0,mayhem:false});
  rows.push(row(normal,fresh));
  const state=restoreJournal(rows);
  assert.equal(state.header.startedAt,header.startedAt);
  assert.equal(state.engine.cash,previous.engine.cash);
  assert.ok(state.lab.open().has('held'));
  assert.equal(state.lab.report().samples,1);
  assert.equal(state.lab.report().discovery.early.total,1);
  assert.equal(state.lab.firstHit,undefined);
  assert.equal(state.lab.report().arms[0].missed.x5,0);
  assert.throws(()=>restoreJournal([...rows,row(point({mint:'z',ts:ts+4000}),fresh)]),/mode/);
  assert.throws(()=>restoreJournal([...rows,row(point({mint:'z',ts:ts+4000}),old)]),/Legacy/);
  rows.push(row({...normal,ts:ts+4000,vSol:180},fresh));
  const restored=restoreJournal(rows);
  assert.equal(restored.lab.report().arms[0].missed.x5,1);
  assert.equal(restored.lab.firstHit[0].mint,'new');
  rows.push(row(point({ts:ts+5000,mint:'held',mayhem:true,realSol:6}),fresh));
  const exit=restoreJournal(rows);
  assert.equal(exit.engine.positions.size,0);assert.equal(exit.lab.open().size,0);
  assert.equal(exit.lab.report().samples,2);
  assert.equal(exit.engine.closed[0].reason,'risk exit');
});
