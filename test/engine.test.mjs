import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Engine,defaults,quote,score} from '../src/engine.mjs';
import {WalletBook} from '../src/wallets.mjs';
const t=1_800_000_000_000;
function s(overrides={}){
  return {type:'snapshot',source:'synthetic',mint:'DEMO-1',ts:t,quoteTs:t,solUsd:150,
    venue:'pump-sol-curve',migrated:false,sameCreationBlock:false,
    vSol:100,vToken:1e8,realSol:60,realToken:6e7,ageMs:90000,
    volatility:.01,latencyMs:200,adverseMove:.002,mevRisk:false,
    fees:{curve:.0125,provider:.005,networkSol:.000005,prioritySol:.0002,tipSol:.0001,accountSol:.002},
    risk:{mintAuthorityDisabled:true,freezeAuthorityDisabled:true,supportedTokenProgram:true,top10Share:.2,creatorDump:false},
    activity:{uniqueBuyers:20,uniqueSellers:4,buySol:10,sellSol:2,momentum:.1,earlyWallets:3,provenWallets:2},
    ...overrides};
}
const later=(offset,extra={})=>s({ts:t+offset,quoteTs:t+offset,...extra});
test('hard 7% ceiling; rejects excessive required slippage rather than pretending fill',()=>{
  assert.throws(()=>new Engine({maxSlip:.071}));
  assert.equal(quote(s({volatility:.2}),'buy',.13).ok,false);
  assert.equal(quote(s({adverseMove:.08}),'sell',100000).ok,false);
});
test('fees and round-trip losses use both sides; market cap ignored',()=>{
  const a=quote(s(),'buy',.13), b=quote(s(),'buy',.13,{...defaults});
  assert.deepEqual(a,b);
  const sale=quote(s(),'sell',a.units);
  assert.ok(a.ok&&sale.ok&&sale.proceeds<a.cost);
  assert.ok(a.fees>.13*.0125&&sale.fees>0);
  assert.deepEqual(quote(s({marketCapSol:999999}),'buy',.13),a);
});
test('missing fee, malformed values and inadequate real reserve rejected',()=>{
  assert.equal(quote(s({fees:undefined}),'buy',.1).ok,false);
  assert.equal(quote(s({realToken:0}),'buy',.1).ok,false);
  assert.equal(quote(s({realSol:0}),'sell',1e5).ok,false);
  assert.equal(quote(s({vSol:NaN}),'buy',.1).ok,false);
});
test('dynamic slippage increases with latency/volatility',()=>{
  assert.ok(quote(s({latencyMs:1000,volatility:.04}),'buy',.13).required>quote(s(),'buy',.13).required);
});
test('unknown risk, stale source, migration, same block and MEV are blocked',()=>{
  for(const x of [{risk:{}},{quoteTs:t-20000},{source:'pumpportal-free'},{migrated:true},{sameCreationBlock:true},{mevRisk:true},{venue:'unsupported'}]){
    const e=new Engine();assert.equal(e.onSnapshot(s(x)).action,'skip');
    assert.equal(e.positions.size,0);
  }
});
test('the net hurdle is enforced',()=>{
  const e=new Engine({minEdge:.5});assert.equal(e.onSnapshot(s()).reason,'net hurdle / sellability');
});
test('entry accounting, duplicate rejection, profit partial and strong remaining runner',()=>{
  const e=new Engine();
  const b=e.onSnapshot(s());assert.equal(b.action,'buy');
  assert.ok(e.cash<e.startSol);
  assert.equal(e.onSnapshot(s()).reason,'duplicate/out-of-order');
  const partial=e.onSnapshot(later(1000,{vSol:150,vToken:6e7,realSol:110}));
  assert.equal(partial.action,'partial');
  assert.equal(e.positions.size,1);
  assert.equal(e.onSnapshot(later(2000,{vSol:155,vToken:6e7,realSol:115})).action,'hold');
  assert.equal(e.report().exitLegs,1);
  assert.ok(e.report().realizedPnlSol>0);
  const exit=e.onSnapshot(later(3000,{vSol:110,vToken:7e7,realSol:70,mevRisk:true}));
  assert.equal(exit.action,'sell');
  assert.equal(e.positions.size,0);
  assert.ok(e.report().feesSol>0);
  assert.equal(e.onSnapshot(later(4000)).reason,'cooldown');
});
test('unfillable exit is not counted as profit and remains open',()=>{
  const e=new Engine();e.onSnapshot(s());
  const r=e.onSnapshot(later(1000,{migrated:true}));
  assert.equal(r.reason,'unverified exit');
  assert.equal(e.report().open,1);assert.equal(e.report().unpriced,1);
  assert.equal(e.report().exitLegs,0);
});
test('max positions, equity stop and no double exits',()=>{
  const e=new Engine({maxOpen:1,maxDrawdown:.01,maxDailyDrawdown:.01});
  e.onSnapshot(s());assert.equal(e.onSnapshot(later(1000,{mint:'DEMO-2'})).reason,'position cap');
  e.onSnapshot(later(2000,{vSol:25,vToken:1e8,realSol:8}));
  assert.equal(e.report().halted,true);
  assert.equal(e.onSnapshot(later(3000,{mint:'DEMO-2'})).reason,'portfolio halt');
});
test('wallet samples must be closed, unique, historical and fee-inclusive',()=>{
  const w=new WalletBook();
  for(let i=0;i<10;i++)assert.equal(w.record({wallet:'wallet-a',mint:'m'+i,complete:true,closedAt:t-1000,netReturn:.1,costSol:1},t),true);
  assert.equal(w.record({wallet:'wallet-a',mint:'m0',complete:true,closedAt:t-1000,netReturn:.1,costSol:1},t),false);
  assert.equal(w.record({wallet:'wallet-b',mint:'x',complete:false,closedAt:t-1000,netReturn:10,costSol:1},t),false);
  assert.equal(w.proven('wallet-a',t),true);
  assert.equal(w.proven('wallet-a',t-1000),false);
  w.observeEarly({mint:'new',wallet:'wallet-a',ageMs:50000,side:'buy'},t);
  w.observeEarly({mint:'new',wallet:'wallet-b',ageMs:50000,side:'buy'},t);
  w.observeEarly({mint:'new',wallet:'wallet-b',ageMs:50000,side:'buy'},t);
  assert.deepEqual(w.signals('new',t),{earlyWallets:2,provenWallets:1});
  assert.deepEqual(w.signals('new',t+300001),{earlyWallets:0,provenWallets:0});
});
test('missing activity does not produce a high score',()=>assert.equal(score(s({activity:null})),0));
test('a stale mark is not treated as liquid equity',()=>{
  const e=new Engine();e.onSnapshot(s());
  e.onSnapshot(later(130000,{mint:'DEMO-2',risk:{}}));
  assert.equal(e.report().unpriced,1);
  assert.equal(e.report().markedEquitySol,e.report().cashSol);
});
test('risk deterioration triggers a simulated exit if quote remains usable',()=>{
  const e=new Engine();e.onSnapshot(s());
  const result=e.onSnapshot(later(1000,{risk:{}}));
  assert.equal(result.action,'sell');assert.equal(result.reason,'risk exit');
});
test('fee stress can block even strong signals',()=>{
  const e=new Engine();
  const x=s();x.fees.provider=.2;
  assert.equal(e.onSnapshot(x).action,'skip');
});
test('fresh severe context prevents new paper entry but cannot invent exit fills',()=>{
  const e=new Engine();assert.equal(e.onSnapshot(s({contextRiskBlock:true})).reason,'context concentration/liquidity risk');
  const f=new Engine();assert.equal(f.onSnapshot(s()).action,'buy');
  const x=f.onSnapshot(later(1000,{contextRiskBlock:true,realSol:0}));
  assert.equal(x.reason,'exit unfillable');assert.equal(f.report().open,1);assert.equal(f.report().exitLegs,0);
});
