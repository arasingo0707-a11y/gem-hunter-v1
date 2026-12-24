import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {encode58,SYSTEM,PUMP} from '../src/forensics.mjs';
import {Boards} from '../src/boards.mjs';
import {publicAddress,pumpCurve,readQuotes} from '../src/curve-quotes.mjs';
import {watchQuote} from '../src/live-data.mjs';
import {PriceWatch,checkpoints} from '../src/price-watch.mjs';
const start=1800000000000;
const token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const mint=i=>{const b=Buffer.alloc(32);b.writeUInt32BE(i);return encode58(b);};
const entry=i=>({mint:mint(i),age:120,cap:12000,source:'movers'});
function pair(sol=20,change=()=>{}){
  const c=Buffer.alloc(115),m=Buffer.alloc(82);
  Buffer.from([23,183,248,55,96,216,172,96]).copy(c);
  c.writeBigUInt64LE(1000000000000000n,8);c.writeBigUInt64LE(BigInt(sol)*1000000000n,16);
  m.writeBigUInt64LE(1000000000000000n,36);m[44]=6;m[45]=1;
  change(c,m);
  const a=(owner,b)=>({owner,executable:false,data:[b.toString('base64'),'base64']});
  return [a(PUMP,c),a(token,m)];
}
function setup(dir){
  const x={now:start,time:start,slot:100,sol:20,calls:[],running:true};
  x.reader=()=>({async call(method,params){
    x.calls.push({method,params});
    if(method==='getBlockTime')return x.time/1000;
    if(x.limited){this.stopped=true;return null;}
    return {context:{slot:x.slot},value:params[0].flatMap((id,i)=>i%2===0?(x.pair?.(id)??pair(x.sol)):[])};
  }});
  x.create=()=>new PriceWatch({dir,start,clock:()=>x.now,reader:x.reader,running:()=>x.running});
  x.w=x.create();
  x.tick=async(seconds,delay=14)=>{
    x.time=start+seconds*1000;x.now=x.time+delay*1000;x.slot++;
    await x.w.tick();
  };
  return x;
}
test('public address derivation matches Solana helloWorld bump 254 and Pump global examples',()=>{
  assert.equal(publicAddress(SYSTEM,[Buffer.from('helloWorld')]),'46GZzzetjCURsdFPb7rcnspbEMnCBXe9kpjrsZAkKb6X');
  assert.equal(publicAddress(PUMP,[Buffer.from('global')]),'4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf');
  assert.throws(()=>pumpCurve('bad'));
});
test('only fresh SOL curves with known mode and valid mint supply are priced',()=>{
  assert.equal(watchQuote(...pair()).price,2e-8);
  for(const [change,error] of [[c=>c[81]=1,'mayhem'],[c=>c[48]=1,'complete'],[c=>c[83]=7,'unsupported'],
    [c=>c[0]=0,'account'],[c=>c.writeBigUInt64LE(0n,16),'reserve'],[(_,m)=>m[44]=16,'account']]){
    assert.equal(watchQuote(...pair(20,change)).error,error);
  }
  const [c,m]=pair();
  for(const bad of [null,{...c,owner:token},{...c,executable:true},{...c,data:['xyz','base64']}]){
    assert.equal(watchQuote(bad,m).error,'account');
  }
  assert.equal(watchQuote(c,{...m,owner:PUMP}).error,'account');
});
test('48 shortlisted including four eligible get independent baselines in one batch without any trade observations',async()=>{
  const x=setup();
  const boards=new Boards({key:'pf_live_abcdefgh',clock:()=>start,request:async url=>{
    const board=url.includes('movers')?'movers':'trending';
    const entries=Array.from({length:board==='movers'?48:0},(_,i)=>({m:mint(i+1),age:180,mc:i<44?9000:12000,c:'solana:mainnet',lp:'pump'}));
    return Response.json({data:{entries,board,serverTs:start},meta:{source:'pump.fun',fetchedAt:new Date(start).toISOString()}});
  }});
  const found=await boards.discover();
  x.w.scan(found.entries,start);
  assert.equal(x.w.rows.size,48);
  await Promise.all([x.tick(1),x.w.tick()]);
  assert.deepEqual(x.calls.map(x=>x.method),['getMultipleAccounts','getBlockTime']);
  const [addresses,options]=x.calls[0].params;
  assert.equal(addresses.length,96);
  assert.equal(options.commitment,'finalized');
  assert.equal(addresses[0],pumpCurve(mint(45)));
  assert.equal(addresses[1],mint(45));
  assert.match(x.w.report(),/İlk fiyat 48 .*ilk fiyat 4\/4/);
  assert.equal(boards.calls,2);
  x.w.scan(found.entries,start+200000);
  assert.equal(x.w.rows.get(mint(1)).ts,start);
});
test('two disjoint boards up to 300 candidates are processed in batches of 50, one active request at a time',async()=>{
  const x=setup();
  x.w.scan(Array.from({length:300},(_,i)=>({...entry(i+1),source:i<150?'trending':'movers'})),start);
  for(let i=1;i<=6;i++)await x.tick(i*3);
  assert.equal(x.calls.length,12);
  assert.ok(x.calls.filter(c=>c.method==='getMultipleAccounts').every(c=>c.params[0].length===100));
  assert.match(x.w.report(),/İlk fiyat 300/);
  await assert.rejects(readQuotes(Array.from({length:51},(_,i)=>mint(i)),x.reader()),/Invalid/);
});
test('all five checkpoints use initial chain time and survive restart, report and CLI are read only',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'gem-prices-'));
  try{
    const x=setup(dir);
    x.w.scan([entry(1),{...entry(2),source:'both'},{...entry(3),source:'trending'}],start);
    await x.tick(2);
    for(const [i,k] of checkpoints.entries()){
      x.w=x.create();
      assert.equal(x.w.paused,'');
      x.sol=[40,10,60,20,50][i];
      await x.tick(2+60*k);
    }
    assert.equal(x.calls.length,12);
    const s=x.w.report(new Set([mint(3)]),true);
    assert.match(s,/1 dk • 2\/2 • 2x ve üstü 2/);
    assert.match(s,/5 dk • 2\/2 • 2x ve üstü 0 • Yarıya inen 2/);
    assert.match(s,/30 dk • 2,5x \(1800 sn\)/);
    assert.equal(x.create().report(new Set([mint(3)]),true),s);
    const data=JSON.stringify({type:'session',version:1,startedAt:start,mode:'live-paper',referenceSolUsd:55})+'\n';
    const path=join(dir,'paper-live.jsonl');
    writeFileSync(path,data);
    const before=readFileSync(x.w.path,'utf8');
    for(const flag of ['--moves','--prices','--brief']){
      const out=execFileSync(process.execPath,['src/paper-live.mjs',flag],{encoding:'utf8',env:{DATA_DIR:dir}});
      assert.match(out,/Bağımsız fiyat takibi/);
      if(flag!=='--brief')assert.match(out,/30 dk • 2,5x/);
    }
    assert.equal(readFileSync(path,'utf8'),data);assert.equal(readFileSync(x.w.path,'utf8'),before);
    appendFileSync(x.w.path,'{"broken":');
    const broken=x.create();assert.ok(broken.paused);
    assert.equal(execFileSync(process.execPath,['src/paper-live.mjs','--validate'],{encoding:'utf8',env:{DATA_DIR:dir}}).includes('V1.20'),true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('stale, early, late and missed targets remain unknown; later targets work, baseline stays fixed',async()=>{
  const x=setup();
  x.w.scan([entry(1)],start);
  await x.tick(-2,17);
  assert.match(x.w.report(),/zincir zamanı/);
  await x.tick(1,32);
  assert.match(x.w.report(),/zincir saati/);
  await x.tick(35);
  const p=x.w.rows.get(mint(1));
  assert.equal(p.values.get(0).at,start+35000);
  await x.tick(93,17);
  await x.tick(150); // outside the 1 minute window
  assert.equal(p.values.size,1);
  await x.tick(335);
  assert.deepEqual([...p.values.keys()],[0,5]);
  assert.match(x.w.report(),/1 dk • 0\/1/);
  await x.tick(2000);
  assert.equal(x.w.active.size,0);
});
test('missing baseline cannot be replaced by a late quote; a new scan can start a new attempt',async()=>{
  const x=setup();
  x.w.scan([entry(1)],start);await x.tick(95);
  assert.equal(x.calls.length,0);
  assert.match(x.w.report(),/süre geçti/);
  x.w.scan([entry(1)],start+120000);await x.tick(123);
  assert.equal(x.w.rows.get(mint(1)).ts,start+120000);
  assert.match(x.w.report(),/İlk fiyat 1/);
});
test('malformed batch fails closed, missing accounts isolated, permanent exclusions stop polling',async()=>{
  const x=setup();
  assert.equal((await readQuotes([mint(1)],{call:async()=>({context:{slot:1},value:[null]})})).error,'rpc');
  x.w.scan([entry(1),entry(2),entry(3)],start);
  x.pair=id=>id===pumpCurve(mint(2))?[null,null]:id===pumpCurve(mint(3))?pair(20,c=>c[48]=1):pair();
  await x.tick(1);
  assert.match(x.w.report(),/İlk fiyat 1 .*1\/3/);
  assert.match(x.w.report(),/hesap doğrulanamadı 1 .*eğri tamamlandı 1/);
  x.pair=null;await x.tick(16);
  assert.equal(x.calls[2].params[0].length,2);
  assert.match(x.w.report(),/İlk fiyat 2/);
});
test('throttle, no future timestamps, no writes after shutdown or duplicate jobs',async()=>{
  const x=setup();
  x.w.scan([entry(1)],start);x.limited=true;
  await x.tick(1);x.limited=false;
  await x.tick(18);
  assert.equal(x.calls.length,1);assert.match(x.w.report(),/RPC sınırı/);
  await x.tick(61);
  assert.equal(x.calls.length,3);
  await x.tick(140,-1);
  assert.equal(x.w.rows.get(mint(1)).values.size,1);
  const job=x.tick(154);x.running=false;await job;
  assert.equal(x.w.rows.get(mint(1)).values.size,1);
});

test('post-sale account reads keep actual reserves for capacity checks without altering price studies',async()=>{
  const x=setup();
  x.pair=()=>pair(50,(c,m)=>{c.writeBigUInt64LE(8_000_000_000n,32);c.writeBigUInt64LE(400000000000000n,24);});
  const before=await readQuotes([mint(7)],x.reader(),()=>start);
  assert.deepEqual(before.quotes,[{price:5e-8}]);
  const withDepth=await readQuotes([mint(7)],x.reader(),()=>start,true);
  assert.deepEqual(withDepth.quotes,[{price:5e-8,vSol:50,vToken:1e9,realSol:8,realToken:4e8}]);
});
