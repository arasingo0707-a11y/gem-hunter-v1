import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {setImmediate as flush} from 'node:timers/promises';
import {encode58} from '../src/forensics.mjs';
import {ScanPool,RpcGate} from '../src/scan-pool.mjs';
import {ScanReview} from '../src/scan-review.mjs';
import {Boards,BoardScan,boardStatus} from '../src/boards.mjs';
import {CandidateQueue,restoreJournal} from '../src/paper-live.mjs';

const ts=1780000000000;
const id=i=>encode58(Buffer.alloc(32,i));
const [a,b,c,d]=[1,2,3,4].map(id);
const header={type:'session',version:1,mode:'live-paper',startedAt:ts-1000,referenceSolUsd:55};
const entry=(m,vUsd24h,mc=12500,age=180)=>({m,c:'solana:mainnet',lp:'pump',mc,age,vUsd24h});
const body=(url,now,entries)=>Response.json({data:{board:url.includes('movers')?'movers':'trending',
  entries,serverTs:now},meta:{source:'pump.fun',fetchedAt:new Date(now).toISOString()}});
const key='pf_live_'+'y'.repeat(16);
function wire(){
  let now=ts,entries=[];
  const boards=new Boards({key,clock:()=>now,request:async url=>body(url,now,entries)});
  const review=new ScanReview(true),q=new CandidateQueue(),rows=[header];
  const scan=new BoardScan(boards,ts+7200000,info=>{
    review.rank(info,now);
    const held=new Set(),active=new Set();
    const queued=q.offerBoard(info,now,held,new Map());
    const row={type:'paper-board-scan',version:119,ts:now,total:info.total,common:info.both,
      shortlist:info.entries.length,queued,graduates:info.graduates,counts:info.counts,singles:info.singles,
      graduated:info.graduated,tooOld:info.tooOld,extended:info.extended,...review.pack(info,q.direct,held,active)};
    review.scan(row);rows.push(row);
    return queued;
  });
  return {boards,review,q,rows,scan,refresh(t,data,early=false){now=t;entries=data;return scan.refresh(early);}};
}
const event=(mint,ts,code)=>({type:'paper-review',version:119,mint,ts,code});

test('volume changes reorder fresh candidates only, with no inference from missing or falling totals',async()=>{
  const w=wire();
  await w.refresh(ts,[entry(a,10000),entry(b,'900'),entry(c,null),entry(d,4000)]);
  for(const mint of [a,b,c,d])w.review.event(event(mint,ts+1,'started'));
  await w.refresh(ts+120000,[entry(a,10050),entry(b,1900),entry(c,50000),entry(d,2000)],true);
  assert.equal(w.q.takeDirect(ts+120000).mint,b);
  assert.equal(w.review.rows.get(b).rate,500);
  assert.equal(w.review.rows.get(a).rate,25);
  for(const mint of [c,d])assert.equal(w.review.rows.get(mint).rate,null);
  assert.equal(w.boards.calls,4);
});
test('overdue candidates rotate forward only on fresh membership; old proof cannot authorize a new entry',async()=>{
  const w=wire();
  await w.refresh(ts,[entry(a,30),entry(b,40),entry(c,50)]);
  const proof=await w.scan.check(c);
  assert.equal(w.q.takeDirect(ts).mint,a);
  const start=event(a,ts+10,'started');w.rows.push(start);w.review.event(start);
  assert.equal(w.q.takeDirect(ts+60000),null);
  assert.match(w.review.summary(ts+60000),/Süresi dolan 2/);
  await w.refresh(ts+62000,[entry(a,10000),entry(b,50),entry(d,1000)],true);
  assert.equal(w.q.takeDirect(ts+62000).mint,b);
  assert.ok(!w.q.direct.has(c));
  assert.equal(boardStatus(proof,c,ts+62000),'unavailable');
  assert.equal(boardStatus(await w.scan.check(c),c,ts+62000),'outside');
  const state=restoreJournal(w.rows,{details:true});
  assert.deepEqual(state.review.summary(ts+62000),w.review.summary(ts+62000));
  assert.match(state.review.explain({rows:new Map()},new Set(),c),/Sıra gelmeden liste süresi doldu.*\n.*Yeni ön seçimde yok/);
  assert.equal(state.review.rows.get(b).retry,true);
  assert.equal(state.current.scans,2);
  assert.equal(state.engine.positions.size,0);
});
test('reserved quota stops extra reloads even with 58 unserved candidates',async()=>{
  const w=wire();w.boards.calls=1186;
  const entries=Array.from({length:58},(_,i)=>entry(id(i+1),1000));
  await w.refresh(ts,entries);
  assert.equal(w.q.direct.size,58);
  await w.refresh(ts+62000,entries,true);
  assert.equal(w.boards.calls,1188);
  assert.equal(w.q.takeDirect(ts+62000),null);
  assert.equal(await w.scan.check(a),null);
  assert.equal(w.rows.length,2);
});
test('shared pace prioritizes exit reads, enforces one 350 ms clock, and honors server cooldown',async()=>{
  let now=ts;
  const calls=[];
  const gate=new RpcGate({clock:()=>now,wait:async ms=>{await flush();now+=ms;},request:async url=>{
    calls.push([url,now-ts]);return url==='limit'?new Response('',{status:429,headers:{'retry-after':'90'}}):new Response('');
  }});
  const normal=gate.fetcher(0),held=gate.fetcher(2),prices=gate.fetcher(1);
  await Promise.all([normal('a',{}),normal('b',{}),held('sell',{}),prices('prices',{})]);
  assert.deepEqual(calls,[['a',0],['sell',350],['prices',700],['b',1050]]);
  const results=await Promise.allSettled([held('limit',{}),normal('paused',{})]);
  assert.equal(results[1].status,'rejected');
  assert.equal(gate.retry,ts+1400+90000);
  assert.equal(calls.length,5);
  now=gate.retry;await held('resumed',{});
  assert.equal(calls.length,6);
});
test('two extra workers do not duplicate a mint or block the regular position lane',async()=>{
  const work=[a,b,c],pending=new Map(),started=[];
  const pool=new ScanPool({take:()=>work.shift(),enabled:()=>true,onError:assert.fail,run:({mint})=>{
    started.push(mint);return new Promise(resolve=>pending.set(mint,resolve));
  }});
  work.splice(0,work.length,...work.map(mint=>({mint})));
  pool.fill();pool.fill();
  assert.deepEqual(started,[a,b]);assert.equal(pool.workers,2);
  await pool.inspect({mint:a});
  const normal=pool.inspect({mint:d});
  assert.deepEqual(started,[a,b,d]);
  pending.get(b)();await flush();
  assert.deepEqual(started,[a,b,d,c]);assert.equal(pool.workers,2);
  pending.get(c)();pending.get(a)();pending.get(d)();await normal;await flush();
  assert.equal(pool.active.size,0);assert.equal(pool.workers,0);
});
test('a read-only CLI report separates expired, unknown, unverified and out-of-window candidates; rejects invalid journal',async()=>{
  const w=wire();
  await w.refresh(ts,[entry(a,40),entry(b,30),entry(c,null,100,3900),{...entry(d,30),gd:ts}]);
  w.rows.push(event(b,ts+2,'started'),event(b,ts+5,'creation-unverified'));
  const dir=mkdtempSync(join(tmpdir(),'scan-audit-'));
  try{
    const journal=join(dir,'paper-live.jsonl'),raw=w.rows.map(x=>JSON.stringify(x)).join('\n')+'\n';
    writeFileSync(journal,raw);
    const sample=(at,k,price,slot)=>({type:'sample',at,ts:at+1000,slot,items:[a,id(10)].map(mint=>({mint,k,price}))});
    const first={type:'start',ts,items:[a,id(10)].map(mint=>({mint,source:'movers',eligible:false}))};
    writeFileSync(join(dir,'paper-prices-'+header.startedAt+'.jsonl'),
      [first,sample(ts,0,1,1),sample(ts+1800000,30,2.205,2)].map(x=>JSON.stringify(x)).join('\n')+'\n');
    const why=(...args)=>execFileSync(process.execPath,['src/paper-live.mjs','--why',...args],{env:{DATA_DIR:dir},encoding:'utf8'});
    const report=why();
    assert.match(report,/2.205x/);assert.match(report,/Sıra gelmeden/);assert.match(report,/Karar kaydı yok/);
    assert.match(why(b.slice(0,9)),/Oluşturma işlemi doğrulanamadı/);
    assert.match(why(c),/60 dk aşıldı/);assert.match(why(d),/Eğri tamamlandı/);
    assert.match(why('bad'),/Tek eşleşme bulunamadı/);
    assert.equal(readFileSync(journal,'utf8'),raw);
    const bad=structuredClone(w.rows);bad[1].review[0][0]=b;
    assert.throws(()=>restoreJournal(bad),/Invalid review/);
    assert.throws(()=>restoreJournal([...w.rows,event(a,ts+10,'invented')]),/Invalid review/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('58 fresh candidates with a virtual clock and bounded RPC work per candidate',async t=>{
  for(const callsPerCandidate of [8,24]){
    const w=wire();
    await w.refresh(ts,Array.from({length:58},(_,i)=>entry(id(i+1),500)));
    let now=ts,starts=0,finished=0,calls=0;
    const gate=new RpcGate({clock:()=>now,wait:async ms=>{await flush();now+=ms;},
      request:async()=>{calls++;return {status:200};}});
    const read=gate.fetcher(0);
    const pool=new ScanPool({enabled:()=>true,take:()=>w.q.takeDirect(now),onError:assert.fail,
      run:async()=>{
        starts++;
        for(let i=0;i<callsPerCandidate;i++)await read('simulated',{});
        if(now<ts+60000)finished++;
      }});
    pool.fill();
    while(pool.workers)await flush();
    t.diagnostic(callsPerCandidate+' calls each: '+starts+' started, '+finished+' complete in first minute');
    assert.ok(finished>5&&finished<58);
    assert.equal(calls,starts*callsPerCandidate);
    assert.ok(now-ts>=(calls-1)*350);
  }
});
