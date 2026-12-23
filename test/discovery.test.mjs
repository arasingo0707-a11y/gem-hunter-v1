import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Discovery} from '../src/discovery.mjs';
import {restoreJournal} from '../src/paper-live.mjs';
import {encode58} from '../src/forensics.mjs';
import {formatDiscovery} from '../src/report-tr.mjs';

const key=i=>encode58(Buffer.alloc(32,i)),wallet=key(1),creator=key(2);
const base=1800000000000;
function make(mint,t=base,elapsed=0,ratio=1,accounts=[wallet]){
  const ts=t+elapsed*1000;
  const snapshot={source:'observed-snapshot',mint,ts,quoteTs:ts-10000,ageMs:80000+elapsed*1000,
    sameCreationBlock:false,venue:'pump-sol-curve',migrated:false,solUsd:50,
    vSol:32*ratio,vToken:1e8,realSol:2,realToken:1e7,
    activity:{buySol:3,sellSol:1,momentum:.05},risk:{creatorDump:false,top10Share:.51}};
  const research={version:19,supply:1e9,creator,comparison:'ready',
    trades:accounts.map((wallet,i)=>({wallet,signature:'s'+i,ts:ts-15000,side:'buy',sol:1}))};
  return {type:'snapshot',candidate:{mint},snapshot,research,marker:{ts}};
}
function add(d,r,measured=false){d.observe(r.snapshot,r.research,measured);}
test('separate price paths retain peaks, reversals, recoveries and unknown outcomes',()=>{
  const d=new Discovery();
  for(const [id,peak,end] of [['a',51,.4],['b',.5,1.5]]){
    for(const [t,x] of [[0,1],[25,peak],[180,end],[190,8]])add(d,make(id,base,t,x));
  }
  add(d,make('missing'));
  const r=d.report();
  for(const g of [r.early,r.band,r.buyers]){
    assert.equal(g.total,3);assert.equal(g.settled,2);assert.equal(g.unknown,1);
    assert.equal(g.faded,1);assert.equal(g.recovered,1);
    assert.equal(g.halved,1);assert.equal(g.down,1);assert.equal(g.doubled,0);
    assert.deepEqual(g.peaks,[2,2,1,1]);
  }
  assert.equal(r.wallets,1);assert.equal(r.candidates,0);
});
test('independent band baseline uses verified supply and observed dollar rate only at entry',()=>{
  const d=new Discovery();
  add(d,make('a',base,0,.5));add(d,make('a',base,60,1));
  const end=make('a',base,240,1.5);end.snapshot.solUsd=500;add(d,end);
  const b=make('b');delete b.research.supply;add(d,b);
  assert.equal(d.report().band.total,1);assert.equal(d.report().band.doubled,0);
  assert.equal(d.report().early.doubled,1);assert.equal(d.report().withSupply,1);
  for(const price of [15000,20000,14999,20001]){
    const row=make(String(price));row.snapshot.solUsd=price/320;add(d,row);
  }
  assert.equal(d.report().band.total,3);
});
test('verification gaps and estimates are unknown, creators do not qualify as independent buyers',()=>{
  const d=new Discovery();
  for(const [i,issue] of ['future','old','missing','invalid','incomplete'].entries()){
    const row=make(String(i));
    if(issue==='future')row.research.trades[0].ts=row.snapshot.quoteTs+1;
    if(issue==='old')row.research.trades[0].ts=base-61000;
    if(issue==='missing')row.snapshot.activity=null;
    if(issue==='invalid')row.research.trades[0].wallet='invalid';
    if(issue==='incomplete')row.research.historyIssue='truncated';
    add(d,row);
  }
  add(d,make('creator',base,0,1,[creator]));
  assert.equal(d.report().buyers.total,0);
  const row=make('valid',base,0,1,[creator,wallet,wallet,key(3),key(4),key(5),key(6)]);
  add(d,row,true);
  const p=d.report().early.parts;
  assert.equal(p.breadth.unknown,5);assert.equal(p.breadth.yes.total,1);
  assert.equal(p.inflow.unknown,5);assert.equal(p.concentrated.unknown,6);
  assert.equal(p.concentrated.yes.total,1);
});
test('wallet qualifies only after distinct settled observations strictly before a new launch',()=>{
  const d=new Discovery();
  const owners=[wallet,wallet,creator];
  for(let i=0;i<5;i++){
    const t=base+i*400000;
    for(const [j,x] of [[0,1],[10,1],[180,i<3?2:.4],[220,8]])add(d,make('mint'+i,t,j,x,owners));
    assert.equal(d.report().candidates,i===4?1:0);
  }
  const last=base+4*400000+180000;
  // First observation after a prior outcome, but launched at that exact time.
  add(d,make('same',last+80000));add(d,make('later',last+80001));
  const r=d.report();
  assert.deepEqual(r.leaders,[{wallet,n:5,hits:3,halved:2,candidate:true}]);
  assert.equal(r.buyers.parts.repeat.yes.total,1);assert.equal(r.buyers.parts.repeat.no.total,6);
  assert.equal(r.early.parts.pastCrash.yes.total,3);
  add(d,make('later',last+80001,180,.4));
  const after=d.report();
  assert.equal(after.candidates,0);assert.equal(after.buyers.parts.repeat.yes.halved,1);
  assert.equal(after.buyers.parts.repeat.yes.total,1);
});
test('stale, migrated, reversed and late quotes cannot settle outcomes',()=>{
  const d=new Discovery();
  add(d,make('a'));
  for(const edit of [{quoteTs:base+130000},{migrated:true},{venue:'other'},{sameCreationBlock:true},{vSol:NaN}]){
    const row=make('a',base,180,10);Object.assign(row.snapshot,edit);add(d,row);
  }
  add(d,make('a',base,361,10));
  assert.equal(d.report().early.followed,0);assert.equal(d.report().early.unknown,1);
  assert.equal(d.report().wallets,0);
});
test('mixed upgrades reproduce observations exactly, V1.9 does not change decisions or capital',()=>{
  const header={type:'session',mode:'live-paper',version:1,startedAt:base-200000,referenceSolUsd:50};
  const rows=[header,make('old',base-100000),make('a'),make('a',base,185,2)];
  rows[1].research.version=18;
  const state=restoreJournal(rows),report=state.lab.report();
  assert.deepEqual(restoreJournal(JSON.parse(JSON.stringify(rows))).lab.report(),report);
  assert.equal(report.discovery.early.total,1);assert.equal(report.discovery.buyers.doubled,1);
  assert.equal(report.quality.samples,3);
  for(const row of rows.slice(1))row.research.version=18;
  const old=restoreJournal(rows);
  assert.deepEqual(old.engine.report(),state.engine.report());
  assert.deepEqual(old.lab.report().arms,report.arms);
  assert.equal(old.lab.report().discovery.seen,0);
  const msg=formatDiscovery(report.discovery);
  assert.match(msg,/15–20 bin/);assert.match(msg,/alım başlatmaz/);assert.ok(msg.length<4096);
  assert.match(formatDiscovery(report.discovery,true),/Kurucu satışı/);
});
test('feature tables keep missing data and subsequent price peaks separate from timed outcomes',()=>{
  const d=new Discovery();
  add(d,make('a'));add(d,make('a',base,30,12));add(d,make('a',base,210,.3));
  add(d,make('b',base+500000));
  const g=d.report().early.parts;
  assert.deepEqual(g.inflow.yes.peaks,[1,1,0]);
  assert.equal(g.inflow.yes.halved,1);assert.equal(g.inflow.yes.unknown,1);
  assert.equal(g.pastCrash.unknown,1);assert.equal(g.pastCrash.yes.total,1);
  assert.match(formatDiscovery(d.report(),true),/5x \/ 10x \/ 50x 1 \/ 1 \/ 0/);
});
test('a later complete window can start buyer research without rewriting the original reference',()=>{
  const d=new Discovery(),row=make('a');
  row.snapshot.activity=null;row.research.trades=null;
  add(d,row);add(d,make('a',base,35,2));add(d,make('a',base,220,2));
  const r=d.report();
  assert.equal(r.early.parts.inflow.unknown,1);assert.equal(r.early.doubled,1);
  assert.equal(r.buyers.parts.inflow.yes.total,1);assert.equal(r.buyers.doubled,0);
  assert.equal(r.buyers.settled,1);
});
