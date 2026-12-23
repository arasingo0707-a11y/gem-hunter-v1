import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Lab} from '../src/lab.mjs';
import {marketCapUsd} from '../src/engine.mjs';
import {feeAssumptions} from '../src/live-data.mjs';
import {restoreJournal,previewHunter} from '../src/paper-live.mjs';
import {formatLab,formatPaperTrade,formatQuality,formatHit} from '../src/report-tr.mjs';

const start=1800000000000;
const header={type:'session',mode:'live-paper',version:1,startedAt:start-100000,referenceSolUsd:55};
const data={version:112,supply:1e9,comparison:'ready',trades:[]};
function point(sec=0,cap=11000,fields={}){
  const ts=start+sec*1000;
  return {mint:'x',ts,quoteTs:ts-8000,ageMs:90000+sec*1000,source:'observed-snapshot',
    venue:'pump-sol-curve',migrated:false,mayhem:false,sameCreationBlock:false,
    solUsd:55,vSol:cap/110,vToken:5e8,realSol:8,realToken:4e8,
    volatility:.01,adverseMove:.01,latencyMs:8000,fees:feeAssumptions,mevRisk:false,
    risk:{top10Share:.2,creatorDump:false,mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true},
    activity:{uniqueBuyers:10,uniqueSellers:1,buySol:2,sellSol:.1,momentum:.04,earlyWallets:4,provenWallets:0},...fields};
}
const row=(snapshot,research=data)=>({type:'snapshot',snapshot,research,candidate:{mint:snapshot.mint},marker:{ts:snapshot.ts}});
const engines=state=>[state.engine,...state.lab.arms.map(a=>a.engine)];
test('all five live paper accounts require unrounded MCAP >= 11,000 including first quotes',()=>{
  for(const cap of [1679,1713,1731,2311,10999.99,10999.999,11000,11000.01,20500]){
    const s=point(0,cap);
    const state=restoreJournal([header,row(s)]);
    const all=engines(state);
    assert.equal(all.length,5);
    for(const engine of all){
      assert.equal(engine.positions.has('x'),cap>=11000,String(cap));
      if(cap<11000)assert.equal(engine.rejected['mcap below floor'],1);
    }
    assert.equal(state.lab.report().discovery.seen,1);
    const first={...s,activity:null,mevRisk:null,risk:{...s.risk,creatorDump:null},volatility:null,adverseMove:null};
    const trial=new Lab(55,start).observe(first,{...data,comparison:'first'})[3];
    assert.equal(trial.action,cap>=11000?'buy':'skip');
  }
});
test('missing or invalid supply and invalid prices cannot open, even with a claimed high MCAP',()=>{
  for(const supply of [null,undefined,0,-9,NaN,Infinity,'1000000000',Number.MAX_VALUE]){
    const state=restoreJournal([header,row(point(0,11000,{mcap:1e8,entryCapUsd:1e8,vSol:1000,vToken:1}),{...data,supply})]);
    assert.ok(engines(state).every(e=>!e.positions.size&&e.rejected['mcap unavailable']===1));
    assert.equal(state.lab.capReport(112).unknown,1);
  }
  for(const key of ['vSol','vToken','solUsd']){
    for(const value of [0,-1,null,Infinity,NaN,'40'])assert.equal(marketCapUsd(point(0,11000,{[key]:value}),1e9),null);
  }
});
test('same coin can cross later, old high cannot qualify a later dip, other guards still apply',()=>{
  const lab=new Lab(55,start);
  const low=lab.observe(point(0,1700),data);
  assert.ok(low.every(d=>d.reason==='mcap below floor'&&d.detail.group==='observed'));
  const risk=lab.observe(point(10,11500,{mevRisk:true}),data);
  assert.ok(risk.every(d=>d.action==='skip'));
  assert.match(formatHit(risk.map(d=>({name:d.name,...d.hit}))),/MCAP 11.000/);
  assert.ok(lab.observe(point(20,10890),data).every(d=>d.reason==='mcap below floor'));
  const buys=lab.observe(point(30),data);
  assert.ok(buys.every(d=>d.action==='buy'&&d.entryCapUsd===11000));
  for(const d of buys)assert.match(formatPaperTrade('x',d),/MCAP 11.000/);
  assert.deepEqual(lab.capReport(112),{floor:11000,seen:1,reached:1,below:2,above:2,unknown:0});
  assert.match(formatLab(lab.report()),/eşiğe ulaşan 1\/1 coin/);
  assert.match(formatQuality(lab.report()),/MCAP 11.000/);
});
test('existing sub-floor V1.11 positions survive upgrade, sell with missing supply and replay deterministically',()=>{
  const past=row(point(0,2311),{...data,version:111});
  const before=restoreJournal([header,past]);
  assert.ok(engines(before).every(e=>e.positions.has('x')));
  const mixed=[header,past,row(point(10,2311,{mint:'other'}))];
  const state=restoreJournal(mixed);
  for(const [i,e] of engines(state).entries()){
    assert.deepEqual([...e.positions.keys()],['x']);
    assert.equal(e.cash,engines(before)[i].cash);
  }
  mixed.push(row(point(20,2311,{mevRisk:true}),{...data,supply:null}));
  const sold=restoreJournal(mixed);
  assert.ok(engines(sold).every(e=>!e.positions.size&&e.closed[0]?.reason==='risk exit'));
  assert.deepEqual(sold.lab.report(),restoreJournal(JSON.parse(JSON.stringify(mixed))).lab.report());
  assert.equal(sold.header.startedAt,header.startedAt);
  assert.throws(()=>restoreJournal([...mixed,row(point(30),{...data,version:111})]),/V1.12/);
});
test('Mayhem, missing mode, late, stale and high-slippage samples never qualify for buys',()=>{
  for(const fields of [{mayhem:true},{ageMs:600001},{quoteTs:start-31000},{volatility:.08,adverseMove:.08}]){
    const state=restoreJournal([header,row(point(0,14000,fields))]);
    assert.ok(engines(state).every(e=>e.positions.size===0));
  }
  assert.throws(()=>restoreJournal([header,row(point(0,14000,{mayhem:undefined}))]),/verified curve mode/);
});
test('coverage command counts historical V1.11 separately without writing or locking, legacy preview excludes V1.12',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cap-')),file=join(dir,'paper-live.jsonl');
  const old={...data,version:111};
  const rows=[header,row(point(0,2300),old),row(point(10,11000),old),row(point(20,11020),old),
    row(point(30,1800,{mint:'other'}),old),row(point(40,13000,{mint:'new'}))];
  const bytes=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
  try{
    writeFileSync(file,bytes);writeFileSync(join(dir,'paper-live.lock'),'busy');
    const msg=execFileSync(process.execPath,['src/paper-live.mjs','--validate','--cap-coverage'],{env:{DATA_DIR:dir},encoding:'utf8'});
    assert.match(msg,/eşiğe ulaşan 1\/2 coin/);assert.equal(readFileSync(file,'utf8'),bytes);
    assert.equal(readFileSync(join(dir,'paper-live.lock'),'utf8'),'busy');
    assert.equal(restoreJournal(rows).lab.capReport(112).seen,1);
    assert.equal(previewHunter([header,row(point())]),undefined);
  }finally{rmSync(dir,{force:true,recursive:true});}
});
