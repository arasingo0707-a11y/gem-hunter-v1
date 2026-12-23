import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Lab} from '../src/lab.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,previewHunter} from '../src/paper-live.mjs';
import {formatPaperTrade,formatLab,formatQuality,formatPreview} from '../src/report-tr.mjs';

const ts=1800000000000;
const header={type:'session',mode:'live-paper',version:1,startedAt:ts-100000,referenceSolUsd:59};
const point=(sec=0,changes={})=>({
  type:'snapshot',source:'observed-snapshot',mint:'a',ts:ts+sec*1000,quoteTs:ts+sec*1000-12000,
  venue:'pump-sol-curve',migrated:false,mayhem:false,sameCreationBlock:false,ageMs:90000+sec*1000,
  solUsd:60,vSol:32,vToken:1e9,realSol:2,realToken:7e8,volatility:sec ? .01 : null,
  latencyMs:12500,adverseMove:sec ? .01 : null,mevRisk:null,fees:feeAssumptions,
  risk:{top10Share:.3,creatorDump:null,mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true},
  activity:null,...changes});
const first={version:111,comparison:'first',supply:1e9,historyIssue:'truncated',trades:null};
const ready={...first,comparison:'ready'};
const row=(snapshot,version=111)=>({type:'snapshot',snapshot,marker:{ts:snapshot.ts},candidate:{mint:snapshot.mint},
  research:{...(snapshot.volatility==null?first:ready),version}});
const trial=lab=>lab.report().arms.find(a=>a.trial);

test('a first incomplete, low-score observation buys only in the new paper account',()=>{
  const s=point(),copy=structuredClone(s),lab=new Lab(60,ts);
  const decisions=lab.observe(s,first);
  assert.deepEqual(decisions.map(d=>d.action),['skip','skip','skip','buy']);
  const buy=decisions[3],a=trial(lab);
  assert.equal(a.name,'GEM Avcısı');assert.equal(a.startingSol,1000/60);
  assert.ok(buy.costSol>10/60&&buy.costSol<11/60);
  assert.ok(buy.slippage<=.07&&buy.roundTripLoss>0&&buy.roundTripLoss<=.15);
  assert.ok(buy.entry.assumed&&buy.entry.missingHistory&&!buy.entry.measured);
  assert.equal(a.trial.groups.missing.buys,1);
  assert.ok(a.feesSol>0&&a.solReturn<0);
  assert.match(formatPaperTrade('a',buy),/İşlem geçmişi eksik/);
  assert.match(formatLab(lab.report()),/GEM Avcısı.*Alım 1/);
  assert.match(formatQuality(lab.report()),/Agresif • Birlikte/);
  assert.deepEqual(s,copy);
  assert.equal(lab.report().quality.samples,1);
  assert.equal(lab.report().discovery.seen,1);
});
test('known danger, Mayhem, unsupported assets, invalid and stale quotes are still rejected',()=>{
  const risk=point().risk;
  for(const change of [{mayhem:true},{mayhem:undefined},{mayhem:null},{migrated:true},{sameCreationBlock:true},
    {source:'synthetic'},{ageMs:59999},{ageMs:600001},{quoteTs:ts-30001},{venue:'unknown'},
    {risk:{...risk,creatorDump:true}},{risk:{...risk,mintAuthorityDisabled:false}},
    {risk:{...risk,freezeAuthorityDisabled:false}},{risk:{...risk,supportedTokenProgram:false}},
    {risk:{...risk,top10Share:.351}},{risk:{...risk,top10Share:null}},{mevRisk:true},
    {activity:{sellSol:5,buySol:1},risk:{...risk,creatorDump:false}},
    {realSol:.249},{realToken:1},{vSol:.2},{fees:null},{latencyMs:90000},{volatility:.07,adverseMove:.07}]){
    const lab=new Lab(60,ts);
    assert.ok(lab.observe(point(0,change),first).every(d=>d.action==='skip'),JSON.stringify(change));
    assert.equal(lab.open().size,0);
  }
  const lab=new Lab(60,ts);
  assert.equal(lab.observe(point(),first,true)[3].reason,'context concentration/liquidity risk');
  assert.ok(lab.observe(point(1,{mint:'b',mayhem:true}),ready).every(d=>d.action==='skip'));
  assert.equal(lab.report().samples,1);
});
test('fresh measured quote and complete weak activity can enter, expired movement never receives a proxy',()=>{
  const lab=new Lab(60,ts);
  assert.equal(lab.observe(point(),{...first,comparison:'expired'})[3].action,'skip');
  const s=point(1,{risk:{...point().risk,creatorDump:false},realSol:.25,mevRisk:false,
    activity:{uniqueBuyers:1,uniqueSellers:1,buySol:.1,sellSol:.1,momentum:0,earlyWallets:0}});
  const d=lab.observe(s,{...ready,distribution:{share:.2},historyIssue:null,trades:[]})[3];
  assert.equal(d.action,'buy');assert.ok(d.entry.measured&&!d.entry.assumed&&!d.entry.missingHistory);
  assert.equal(trial(lab).trial.groups.complete.buys,1);
});
test('round trip cost ceiling and two open limit survive the signal relaxation',()=>{
  const lab=new Lab(60,ts);
  assert.equal(lab.observe(point(0,{fees:{...feeAssumptions,accountSol:.03}}),first)[3].reason,'round trip cost');
  for(const [sec,mint] of [[1,'b'],[2,'c']])assert.equal(lab.observe(point(sec,{mint}),ready)[3].action,'buy');
  assert.equal(lab.observe(point(3,{mint:'d'}),ready)[3].reason,'position cap');
  assert.equal(trial(lab).open,2);
});
test('time exit needs valid quotes, no fake sale, no repeat, net result includes entry and exit fees',()=>{
  const lab=new Lab(60,ts);
  lab.observe(point(),first);
  assert.equal(lab.observe(point(10),ready)[3].action,'hold');
  assert.equal(lab.observe(point(180,{volatility:null,adverseMove:null}),{...ready,comparison:'expired'})[3].action,'skip');
  assert.equal(trial(lab).unpriced,1);assert.equal(trial(lab).fullSales,0);
  assert.equal(lab.observe(point(190,{realSol:0}),ready)[3].reason,'exit unfillable');
  const exit=lab.observe(point(200),ready)[3];
  assert.equal(exit.reason,'time exit');assert.equal(exit.action,'sell');assert.ok(exit.pnlSol<0);
  assert.equal(lab.observe(point(505),ready)[3].reason,'already sampled');
  const a=trial(lab);
  assert.equal(a.fullSales,1);assert.equal(a.trial.groups.missing.closed,1);
  assert.equal(a.trial.groups.missing.pnl,exit.pnlSol);
  assert.ok(Math.abs(a.cashSol-a.startingSol-exit.pnlSol)<1e-10);
});
test('a partial leg and later risk exit count once and are grouped by history at entry',()=>{
  const lab=new Lab(60,ts);
  lab.observe(point(),first);
  const up={vSol:55,vToken:6e8,realSol:25};
  const firstSale=lab.observe(point(50,up),ready)[3];
  assert.equal(firstSale.action,'partial');assert.equal(trial(lab).trial.groups.missing.closed,0);
  const last=lab.observe(point(90,{...up,mevRisk:true}),ready)[3];
  assert.equal(last.reason,'risk exit');
  const a=trial(lab);
  assert.equal(a.trial.groups.missing.wins,1);
  assert.equal(a.trial.groups.missing.pnl,firstSale.pnlSol+last.pnlSol);
});
test('replay never backfills V1.10 entries, preserves old accounts and restores the V1.11 position',()=>{
  const old=[header,row(point(),110)],prior=restoreJournal(old);
  assert.equal(prior.lab.arms.length,3);
  const newPoint=point(30,{mint:'fresh',solUsd:64});
  const rows=[...old,row(newPoint)];
  const state=restoreJournal(rows),control=restoreJournal([...old,row(newPoint,110)]);
  assert.deepEqual(state.engine.report(),control.engine.report());
  assert.deepEqual(state.lab.report().arms.slice(0,3),control.lab.report().arms);
  assert.equal(state.header.startedAt,header.startedAt);
  assert.equal(state.lab.report().samples,2);
  assert.equal(trial(state.lab).startingSol,1000/64);
  assert.deepEqual([...state.lab.open()],['fresh']);
  assert.deepEqual(restoreJournal(rows).lab.report(),state.lab.report());
  assert.throws(()=>restoreJournal([...rows,row(point(31),110)]),/V1.11/);
  assert.throws(()=>restoreJournal([...rows,row(point(31,{mayhem:undefined}))]),/verified curve mode/);
});
test('isolated preview uses only V1.10 standard coins and is read-only with a running pilot',()=>{
  const rows=[header,row(point(0,{mint:'legacy',mayhem:undefined}),19),row(point(1,{mint:'excluded',mayhem:true}),110),
    row(point(2),110),row(point(182),110),row(point(200,{mint:'fresh'}))];
  const copy=structuredClone(rows),a=previewHunter(rows);
  assert.equal(a.buys,1);assert.equal(a.fullSales,1);assert.equal(a.events,2);
  assert.deepEqual(rows,copy);assert.match(formatPreview(a),/yeni hesaba aktarılmaz/);
  assert.equal(previewHunter([header,row(point())]),undefined);
  const dir=mkdtempSync(join(tmpdir(),'hunter-')),path=join(dir,'paper-live.jsonl');
  try{
    const bytes=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    writeFileSync(path,bytes);writeFileSync(join(dir,'paper-live.lock'),'busy');
    const output=execFileSync(process.execPath,['src/paper-live.mjs','--hunter-preview'],{env:{DATA_DIR:dir},encoding:'utf8'});
    assert.equal(output.trim(),formatPreview(a));
    assert.equal(readFileSync(path,'utf8'),bytes);assert.equal(readFileSync(join(dir,'paper-live.lock'),'utf8'),'busy');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
