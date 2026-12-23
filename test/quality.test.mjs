import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RpcStats,explainSkip} from '../src/quality.mjs';
import {RpcReader} from '../src/forensics.mjs';
import {defaults} from '../src/engine.mjs';
import {CandidateQueue,revisit,restoreJournal} from '../src/paper-live.mjs';
import {formatQuality,formatHit} from '../src/report-tr.mjs';
import {Lab} from '../src/lab.mjs';

const start=1800000000000;
const s={mint:'TOKEN',source:'observed-snapshot',ageMs:90000,sameCreationBlock:false,venue:'pump-sol-curve',
  migrated:false,ts:start,quoteTs:start-10000,solUsd:60,realSol:2,vToken:10000,vSol:32,
  risk:{mintAuthorityDisabled:true,freezeAuthorityDisabled:true,creatorDump:null,top10Share:.45,supportedTokenProgram:true}};
const extra={version:18,expanded:true,historyIssue:'unparsed',comparison:'first'};
const point=(i,ratio)=>({...s,ts:start+i*1000,quoteTs:start+i*1000-10000,vSol:32*ratio});
test('upper estimate is uncertainty, census and creator signals are separate, overlapping risks visible',()=>{
  const reason={reason:'risk unknown/high'};
  const u=explainSkip(s,reason,defaults,false,'unparsed');
  assert.deepEqual(u.unknown,['upper','unparsed']);assert.equal(u.group,'unknown');assert.equal(u.measured,false);
  const m=explainSkip(s,reason,defaults,true);
  assert.equal(m.group,'mixed');assert.deepEqual(m.observed,['top10']);
  const d=explainSkip({...s,risk:{...s.risk,creatorDump:true}},reason,defaults,true);
  assert.equal(d.group,'observed');assert.deepEqual(d.observed,['top10','creator']);
  assert.deepEqual(explainSkip({...s,mevRisk:null},{reason:'adverse flow/liquidity'},defaults,false).unknown,['comparison']);
});
test('each threshold fires once per arm, later prices retain first refusal and never count as realized gains',()=>{
  const lab=new Lab(60,start);
  lab.observe(s,extra);
  const two=lab.observe(point(1,2),extra);
  assert.deepEqual(two[2].hit.levels,[2]);
  assert.equal(lab.observe(point(2,2.1),extra)[2].hit,undefined);
  const ten=lab.observe(point(3,12),extra);
  assert.deepEqual(ten[2].hit.levels,[5,10]);
  const r=lab.report();
  assert.equal(r.arms[2].realizedPnlSol,0);assert.equal(r.highlights.length,2);
  const msg=formatHit(r.highlights[1]);
  assert.match(msg,/5x, 10x/);assert.match(msg,/Agresif/);assert.match(msg,/üst sınır/);
  assert.match(msg,/bakiye/);assert.ok(msg.length<4096);
  assert.equal(r.quality.expanded,4);assert.equal(r.quality.recovered,0);
  assert.equal(r.quality.issues.unparsed,4);
});
test('stale, migrated or late data cannot cause price milestones',()=>{
  const lab=new Lab(60,start);lab.observe(s,extra);
  lab.observe({...point(40,4),quoteTs:start},extra);
  lab.observe({...point(50,6),migrated:true},extra);
  lab.observe(point(601,12),extra);
  assert.equal(lab.report().highlights.length,0);
});
test('mixed V1.6, V1.7 and V1.8 journal recovers comparison clocks and deduplicates alerts',()=>{
  const header={type:'session',mode:'live-paper',version:1,startedAt:start-60000,referenceSolUsd:59};
  const row=(i,x,research)=>({type:'snapshot',snapshot:point(i,x),research,candidate:{mint:s.mint},marker:{ts:start+i*1000}});
  const rows=[header,row(0,1),row(1,1,{version:17}),row(2,2,extra)];
  const state=restoreJournal(rows);
  assert.equal(state.header.startedAt,header.startedAt);
  assert.equal(state.lab.startedAt,start+1000);
  assert.equal(state.lab.report().samples,2);assert.equal(state.lab.report().quality.samples,1);
  assert.equal(state.lab.report().highlights[0][0].detail.unknown.includes('history'),true);
  assert.ok(state.lab.observe(point(3,2.1),extra).every(d=>!d.hit));
});
test('RPC accounting includes latency, empty results, server errors, timeout and method-specific counters',async()=>{
  const stats=new RpcStats();
  const reader=new RpcReader({stats,delayMs:0,fetcher:async(_,o)=>{
    const {id,params}=JSON.parse(o.body);
    if(id===1)assert.equal(params[1].before,'cursor');
    if(id===4)throw new DOMException('Timeout','TimeoutError');
    return {ok:true,text:async()=>JSON.stringify(id===3?{id,error:{code:-1}}:{id,result:id===1?[]:null})};
  }});
  await reader.signatures('curve',12,'cursor');await reader.transaction('a');
  await reader.transaction('b');await reader.transaction('c');
  assert.deepEqual(stats.report().outcomes,{ok:1,empty:1,rpc:1,timeout:1});
  assert.equal(reader.errors,2);assert.equal(stats.report().methods.getTransaction.failures,3);
  stats.record('getTransaction','ok',500);
  assert.ok(stats.report().slowestMs>=500);
});
test('403 and 429 stop further calls and are distinguished from incomplete trading data',async()=>{
  for(const [status,k] of [[403,'forbidden'],[429,'limited']]){
    const stats=new RpcStats();
    const reader=new RpcReader({stats,delayMs:0,fetcher:async()=>({ok:false,status})});
    await reader.signatures('x',16);await reader.transaction('never');
    assert.equal(stats.calls,1);assert.equal(stats.outcomes[k],1);
    const lab=new Lab(60,start);lab.observe(s,extra);
    const msg=formatQuality(lab.report(),stats.report(),{'rpc-state-missing':3});
    assert.match(msg,/Hesap yanıtı alınamadı 3/);assert.ok(msg.length<4096);
  }
});
test('priority rotation revisits liquid candidates while retaining new and deferred reviews',()=>{
  const q=new CandidateQueue(6);
  const c={mint:'fresh',createdAt:start-60000,receivedAt:start-60000};
  q.requeue(c,start);
  for(let i=0;i<2;i++)q.requeue(revisit({...c,mint:'fast'+i},s,start),start);
  q.requeue({...c,mint:'delayed',followUp:true,due:start+1000},start);
  assert.deepEqual(Array.from({length:4},()=>q.next(start+12000).mint),['fast0','fresh','fast1','delayed']);
  const low=revisit({...c,priority:true,rounds:1},{...s,realSol:.9},start);
  assert.equal(low.priority,false);assert.equal(low.followUp,true);
});
