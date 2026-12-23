import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectContext,marketSummary,socialSummary,contextFlags,ContextBook,WSOL,USDC} from '../src/context.mjs';
const mint='A55XjvzRU4Kt3RSn6GfKhHNSPuJtPf3bgwRk7tWBvEYo';
const pair='JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const now=1800000000000;
const pool=(extra={})=>({chainId:'solana',baseToken:{address:mint},quoteToken:{address:USDC},pairAddress:pair,
  priceUsd:'0.001',liquidity:{usd:1000},priceChange:{m5:-20,h1:4},txns:{m5:{buys:2,sells:8}},boosts:{active:1},...extra});
const post=(i,age,text=mint,author='a'+i)=>({id:String(i),author_id:author,created_at:new Date(now-age).toISOString(),text,public_metrics:{like_count:2}});
const response=x=>({ok:true,status:200,text:async()=>JSON.stringify(x)});
test('market uses exact base mint and largest valid pool, not symbol or wrong chain',()=>{
  const m=marketSummary(mint,[pool({baseToken:{address:WSOL},liquidity:{usd:999999}}),
    pool({chainId:'ethereum',liquidity:{usd:999999}}),pool(),pool({liquidity:{usd:3000}})]);
  assert.equal(m.status,'observed');assert.equal(m.liquidityUsd,3000);assert.equal(m.poolCount,2);
  assert.equal(m.buyShare5m,.2);assert.equal(m.activeBoosts,1);
  assert.ok(contextFlags(m,{status:'unknown'},{status:'disabled'}).includes('SELL_PRESSURE'));
});
test('missing pool does not imply zero price',()=>{
  assert.deepEqual(marketSummary(mint,[]),{status:'no-indexed-pool',poolSnapshots:[]});
  assert.equal(marketSummary(mint,[pool({priceUsd:'0'})]).status,'no-indexed-pool');
});
test('social only counts exact case-sensitive address, unique post ids and time window',()=>{
  const s=socialSummary(mint,{data:[post(1,10000),post(1,10000),post(2,10000,'ABC'+mint),
    post(3,10000,mint.toLowerCase()),post(4,3700000),post(5,-1000),post(6,20000,mint,'a1')],meta:{}},now);
  assert.equal(s.sampledPosts,2);assert.equal(s.uniqueAuthors,1);assert.equal(s.duplicateTextShare,.5);
});
test('truncated search does not imply complete trend; failure is not zero mentions',()=>{
  assert.equal(socialSummary(mint,{data:[post(1,1000)],meta:{next_token:'more'}},now).status,'partial');
  assert.equal(socialSummary(mint,{errors:[{}]},now).status,'unavailable');
  assert.equal(socialSummary(mint,{meta:{result_count:0}},now).sampledPosts,0);
});
test('time-normalized attention ratio and decline flags use complete sample only',()=>{
  const data=[post(1,1800000),post(2,1900000),post(3,2000000),post(4,1000),post(5,2000),post(6,3000)];
  const s=socialSummary(mint,{data,meta:{}},now);
  assert.equal(s.attentionRatio,3);assert.ok(contextFlags({}, {}, s).includes('RISING_ATTENTION'));
  assert.equal(socialSummary(mint,{data,meta:{next_token:'n'}},now).attentionRatio,null);
});
test('X calls remain off by default and require both explicit request and opt-in',async()=>{
  const calls=[];const fetcher=async u=>{calls.push(u);return response([]);};
  for(const opts of [{xToken:'secret',xEnabled:true},{requestX:true,xToken:'secret'},{requestX:true,xEnabled:true}]){
    const r=await collectContext(mint,{fetcher,now,...opts});assert.notEqual(r.social.status,'observed');
  }
  assert.equal(calls.length,6);assert.ok(calls.every(u=>u.startsWith('https://api.dexscreener.com/')));
});
test('one explicit X search has bounded results, no pagination and no secret in report',async()=>{
  const calls=[];
  const fetcher=async(u,o)=>{calls.push({u,o});return response(u.startsWith('https://api.x.com')?{meta:{result_count:0,next_token:'more'}}:[]);};
  const r=await collectContext(mint,{fetcher,now,requestX:true,xEnabled:true,xToken:'secret'});
  const x=calls.filter(c=>c.u.startsWith('https://api.x.com'));
  assert.equal(x.length,1);assert.equal(new URL(x[0].u).searchParams.get('max_results'),'30');
  assert.equal(new URL(x[0].u).searchParams.get('post.fields'),'created_at,author_id,public_metrics');
  assert.equal(x[0].o.headers.Authorization,'Bearer secret');
  assert.ok(!JSON.stringify(r).includes('secret'));
});
test('unavailable market and social API result are reported honestly',async()=>{
  const r=await collectContext(mint,{fetcher:async()=>({ok:false,status:429}),now,requestX:true,xEnabled:true,xToken:'x'});
  assert.equal(r.market.status,'http-429');assert.equal(r.social.status,'http-429');
  assert.ok(r.flags.includes('MARKET_UNKNOWN'));
});
test('context replay rejects future, expired or differently sourced reports',()=>{
  const b=new ContextBook();assert.equal(b.add({type:'context',mint,ts:now,source:'synthetic',market:{status:'observed'},social:{status:'disabled'}}),true);
  assert.equal(b.at(mint,now-1,'synthetic').status,'unknown-or-stale');
  assert.equal(b.at(mint,now+300001,'synthetic').status,'unknown-or-stale');
  assert.equal(b.at(mint,now,'observed-snapshot').status,'unknown-or-stale');
  assert.equal(b.at(mint,now,'synthetic').status,'available');
});
