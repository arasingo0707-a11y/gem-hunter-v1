import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LiquidityBook,bubbleSummary,bubbleFlags,collectBubble,severeRisk} from '../src/risk-context.mjs';
import {ContextBook,collectContext,marketSummary} from '../src/context.mjs';
const mint='A55XjvzRU4Kt3RSn6GfKhHNSPuJtPf3bgwRk7tWBvEYo';
const wallet1='So11111111111111111111111111111111111111112';
const wallet2='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const pair='JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const ts=1800000000000;
const pool=(usd=10000,base=1000,quote=100,extra={})=>({pair,quote:wallet1,liquidityUsd:usd,baseReserve:base,quoteReserve:quote,...extra});
const report=(t,p=pool(),other={})=>({type:'context',source:'synthetic',mint,ts:t,
  market:{status:'observed',pair:p.pair,liquidityUsd:p.liquidityUsd,poolSnapshots:[p]},...other});
test('same-pool USD and both reserves drop triggers risk without a confirmed withdrawal',()=>{
  const b=new LiquidityBook();assert.equal(b.observe(report(ts)).status,'insufficient-data');
  const x=b.observe(report(ts+60000,pool(5000,500,50)));
  assert.equal(x.comparisons[0].usdDropPct,50);
  assert.ok(x.flags.includes('BOTH_POOL_RESERVES_DROP'));assert.equal(severeRisk(x.flags),true);
});
test('USD value only decline is not an LP removal claim',()=>{
  const b=new LiquidityBook();b.observe(report(ts));const x=b.observe(report(ts+60000,pool(7000,1000,100)));
  assert.ok(x.flags.includes('RAPID_USD_LIQUIDITY_DROP'));
  assert.ok(x.flags.includes('WITHDRAWAL_NOT_CONFIRMED'));assert.ok(!x.flags.includes('BOTH_POOL_RESERVES_DROP'));
});
test('different pool, quote, or stale baseline cannot produce a fake drain',()=>{
  for(const next of [report(ts+60000,pool(1000,100,10,{pair:'other'})),
    report(ts+60000,pool(1000,100,10,{quote:'other'})),report(ts+300001,pool(1000,100,10))]){
    const b=new LiquidityBook();b.observe(report(ts));assert.ok(!b.observe(next).flags.includes('RAPID_USD_LIQUIDITY_DROP'));
  }
});
test('missing pool not interpreted as zero; explicit zero pool can be compared',()=>{
  const b=new LiquidityBook();b.observe(report(ts));
  const none=b.observe(report(ts+60000,pool(),{market:{status:'no-indexed-pool',poolSnapshots:[]}}));
  assert.ok(none.flags.includes('PREVIOUS_POOL_UNOBSERVED'));assert.equal(none.comparisons.length,0);
  const zero=b.observe(report(ts+120000,pool(0,0,0),{market:{status:'no-indexed-pool',poolSnapshots:[pool(0,0,0)]}}));
  assert.ok(zero.flags.includes('BOTH_POOL_RESERVES_DROP'));
});
const map=(overrides={})=>({metadata:{ts_update:ts/1000},metrics:{supply_stats:{top_10_adjusted:.55,fresh_wallets:.28,bundles:.35}},
  clusters:[{share:.22,holder_count:2,holders:[wallet1,wallet2]}],...overrides});
test('Bubble API metrics are fractions and cluster flags are conservative',()=>{
  const b=bubbleSummary(map(),ts+1000);
  assert.equal(b.status,'observed');assert.equal(b.largestClusterShare,.22);assert.equal(b.largestClusterHolders,2);
  assert.ok(bubbleFlags(b).includes('LARGE_CONNECTED_CLUSTER'));assert.ok(bubbleFlags(b).includes('HIGH_ADJUSTED_CONCENTRATION'));
  assert.ok(bubbleFlags(b).includes('HIGH_FRESH_WALLET_SHARE'));
});
test('overlapping or stale cluster data is unknown, not proof of concentration',()=>{
  const r=map();r.clusters.push({...r.clusters[0]});assert.equal(bubbleSummary(r,ts+100).status,'partial');
  assert.equal(bubbleSummary(map(),ts+600001).status,'stale-or-unknown');
  assert.equal(bubbleSummary(map(),ts-1000).status,'stale-or-unknown');
  assert.deepEqual(bubbleFlags({status:'disabled'}),['CLUSTER_DATA_UNKNOWN']);
});
test('explicit one-shot Bubble call only, no key leakage',async()=>{
  const calls=[];const fetcher=async(u,o)=>{calls.push({u,o});return {ok:true,text:async()=>JSON.stringify(map())};};
  for(const opt of [{enabled:true,apiKey:'secret'},{request:true,apiKey:'secret'},{request:true,enabled:true}])await collectBubble(mint,{fetcher,...opt});
  assert.equal(calls.length,0);
  const result=await collectBubble(mint,{fetcher,request:true,enabled:true,apiKey:'secret',clock:()=>ts+100});
  assert.equal(calls.length,1);assert.equal(calls[0].o.headers['X-ApiKey'],'secret');
  assert.equal(new URL(calls[0].u).searchParams.get('return_nodes'),'false');
  assert.equal(result.status,'observed');assert.ok(!JSON.stringify(result).includes('secret'));
});
test('ContextBook recomputes and blocks known severe risk, not stale or mixed source',()=>{
  const b=new ContextBook();b.add({...report(ts),bubble:bubbleSummary(map(),ts)});
  assert.equal(b.at(mint,ts,'synthetic').riskBlock,true);
  assert.equal(b.at(mint,ts+300001,'synthetic').status,'unknown-or-stale');
  assert.equal(b.at(mint,ts,'observed-snapshot').status,'unknown-or-stale');
});
test('zero-liquidity indexed pool retained without claiming positive quote',()=>{
  const p={chainId:'solana',baseToken:{address:mint},quoteToken:{address:wallet1},pairAddress:pair,liquidity:{usd:0,base:0,quote:0}};
  const m=marketSummary(mint,[p]);assert.equal(m.status,'no-indexed-pool');assert.equal(m.poolSnapshots[0].liquidityUsd,0);
});
test('market-only refresh preserves recently reported severe cluster risk until provider data expires',()=>{
  const b=new ContextBook();b.add({...report(ts),bubble:bubbleSummary(map(),ts)});
  b.add(report(ts+60000));assert.equal(b.at(mint,ts+60000,'synthetic').riskBlock,true);
  b.add(report(ts+600001));assert.equal(b.at(mint,ts+600001,'synthetic').riskBlock,false);
  assert.ok(b.at(mint,ts+600001,'synthetic').flags.includes('CLUSTER_DATA_UNKNOWN'));
});
