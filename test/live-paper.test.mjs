import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encode58,decode58,PUMP,SYSTEM} from '../src/forensics.mjs';
import {verifiedCreation,decodeState,curveTrade,summarizeTrades,observeCandidate,solUsd} from '../src/live-data.mjs';
import {CandidateQueue,restoreJournal} from '../src/paper-live.mjs';
const pk=i=>encode58(Buffer.alloc(32,i)),sg=i=>encode58(Buffer.alloc(64,i));
const mint=pk(1),curve=pk(2),vault=pk(3),wallet=pk(4),creator=pk(5),userToken=pk(6),other=pk(7);
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ts=1800000000000, signature=sg(1);
const candidate={mint,curve,vault,createdAt:ts-90000,slot:1,signature,receivedAt:ts-89000};
const createIx={programId:PUMP,accounts:[mint,other,curve,vault,other,wallet],data:encode58(Buffer.from([214,144,76,236,95,139,49,180]))};
function tx(sig,instructions,changes=[],slot=1,time=ts-90000,deltaSol=0){
  const keys=[...new Set([wallet,curve,...changes.map(c=>c[0]),...instructions.flatMap(i=>i.accounts)])];
  return {slot,blockTime:time/1000,transaction:{signatures:[sig],message:{accountKeys:keys.map(pubkey=>({pubkey,signer:pubkey===wallet})),instructions}},
    meta:{err:null,preBalances:keys.map(()=>1e10),postBalances:keys.map(k=>k===curve?1e10+deltaSol:1e10),
    preTokenBalances:changes.map(c=>({accountIndex:keys.indexOf(c[0]),mint,owner:c[1],uiTokenAmount:{amount:String(c[2])}})),
    postTokenBalances:changes.map(c=>({accountIndex:keys.indexOf(c[0]),mint,owner:c[1],uiTokenAmount:{amount:String(c[3])}})),innerInstructions:[]}};
}
function accounts(){
  const c=Buffer.alloc(115);Buffer.from([23,183,248,55,96,216,172,96]).copy(c);
  c.writeBigUInt64LE(1000000000000n,8);c.writeBigUInt64LE(100000000000n,16);
  c.writeBigUInt64LE(700000000000n,24);c.writeBigUInt64LE(60000000000n,32);
  decode58(creator).copy(c,49);decode58(SYSTEM).copy(c,83);
  const m=Buffer.alloc(82);m.writeBigUInt64LE(1000000000000n,36);m[44]=6;m[45]=1;
  const v=Buffer.alloc(165);decode58(mint).copy(v,0);decode58(curve).copy(v,32);v.writeBigUInt64LE(700000000000n,64);v[108]=1;
  const a=(owner,b)=>({owner,executable:false,data:[b.toString('base64'),'base64']});
  return [a(PUMP,c),a(TOKEN,m),a(TOKEN,v)];
}
test('creation must be successful exact program + mint + signature + signer',()=>{
  const t=tx(signature,[createIx]);assert.equal(verifiedCreation(t,signature,mint).curve,curve);
  assert.equal(verifiedCreation(t,sg(2),mint),null);
  assert.equal(verifiedCreation(t,signature,other),null);
  assert.equal(verifiedCreation(tx(signature,[{...createIx,programId:other}]),signature,mint),null);
});
test('curve reserves, SOL quote, mint authority, verified vault and conservative concentration upper bound',()=>{
  const a=accounts(),s=decodeState(candidate,a);assert.equal(s.vSol,100);assert.equal(s.realSol,60);
  assert.equal(s.realToken,700000);assert.ok(s.top10Upper>=.3&&s.top10Upper<.301);
  assert.equal(s.risk.mintAuthorityDisabled,true);assert.equal(s.risk.freezeAuthorityDisabled,true);
  const b=accounts();b[1].owner=other;assert.equal(decodeState(candidate,b),null);
  const c=accounts();const ext=Buffer.concat([Buffer.from(c[1].data[0],'base64'),Buffer.alloc(10)]);c[1].data[0]=ext.toString('base64');assert.equal(decodeState(candidate,c),null);
});
const buyIx={programId:PUMP,accounts:[other,other,mint,curve,vault,userToken,wallet],data:encode58(Buffer.from([102,6,61,18,1,218,235,234]))};
test('buy requires exact instruction, signer, token and SOL reserve movements; transfer is not a buy',()=>{
  const sig=sg(2),t=tx(sig,[buyIx],[[userToken,wallet,10,20],[vault,curve,100,90]],2,ts-20000,1000000000);
  assert.equal(curveTrade(t,sig,candidate).sol,1);
  assert.equal(curveTrade(tx(sig,[{...buyIx,programId:other}],[[userToken,wallet,10,20],[vault,curve,100,90]],2,ts-20000,1000000000),sig,candidate),null);
  assert.equal(curveTrade(tx(sig,[buyIx,buyIx],[[userToken,wallet,10,20],[vault,curve,100,90]],2,ts-20000,1000000000),sig,candidate),null);
});
test('missing or truncated activity must not manufacture a safe signal',()=>{
  const rows=Array.from({length:8},(_,i)=>({signature:sg(i+10),blockTime:(ts-i*1000)/1000,err:null}));
  assert.equal(summarizeTrades(rows,new Map(),candidate,ts,creator).complete,false);
  const a=summarizeTrades([],new Map(),candidate,ts,creator);assert.equal(a.complete,false);
});
test('mocked public RPC observation exposes missing trading evidence without faking risk/price',async()=>{
  const reader={signatures:async()=>[],call:async(m)=>m==='getMultipleAccounts'?{context:{slot:3},value:accounts()}:ts/1000-10};
  const r=await observeCandidate(candidate,60,{ts:ts-20000,spot:100/1000000},{reader,clock:()=>ts});
  assert.equal(r.status,'snapshot');assert.equal(r.activityComplete,false);assert.equal(r.snapshot.mevRisk,null);assert.equal(r.snapshot.risk.creatorDump,null);
  assert.equal(r.snapshot.quoteTs,ts-10000);assert.equal(r.snapshot.sameCreationBlock,false);
});
test('candidate queue bounded, deduplicated and waits for finalization',()=>{
  const q=new CandidateQueue();for(let i=1;i<=5;i++)q.offer({txType:'create',mint:pk(i),signature:sg(i)},ts);
  assert.equal(q.pending.size,3);assert.equal(q.next(ts+30000),null);
  assert.equal(q.next(ts+45000).mint,pk(1));assert.equal(q.offer({txType:'create',mint:pk(1),signature:sg(1)},ts),false);
});
test('journal restoration keeps starting balance and conservatively marks unavailable position',()=>{
  const h={type:'session',mode:'live-paper',version:1,startedAt:ts,referenceSolUsd:60};
  const s={type:'snapshot',source:'observed-snapshot',mint,ts:ts+1000,quoteTs:ts+1000,solUsd:60,venue:'pump-sol-curve',migrated:false,sameCreationBlock:false,vSol:100,vToken:1e8,realSol:60,realToken:5e7,ageMs:90000,volatility:.01,latencyMs:200,adverseMove:.002,mevRisk:false,
    fees:{curve:.0125,provider:.005,networkSol:.000005,prioritySol:.0002,tipSol:.0001,accountSol:.002},
    risk:{mintAuthorityDisabled:true,freezeAuthorityDisabled:true,top10Share:.2,supportedTokenProgram:true,creatorDump:false},activity:{uniqueBuyers:12,uniqueSellers:2,buySol:10,sellSol:1,momentum:.1,earlyWallets:3,provenWallets:0}};
  const snapshot={type:'snapshot',snapshot:s,candidate,marker:{ts:s.ts,spot:1e-6}};
  const e=restoreJournal([h,snapshot,{type:'unpriced',mint,ts:ts+2000}]);
  assert.equal(e.engine.positions.size,1);assert.equal(e.engine.report().unpriced,1);assert.equal(e.engine.report().exitLegs,0);
  assert.equal(e.engine.startSol,1000/60);
});
test('SOL price response must be correct pair and positive',async()=>{
  const fetcher=async()=>({ok:true,json:async()=>({data:{base:'SOL',currency:'USD',amount:'60'}})});
  assert.equal(await solUsd(fetcher),60);
  assert.equal(await solUsd(async()=>({ok:true,json:async()=>({data:{base:'BTC',currency:'USD',amount:'60'}})})),null);
});
test('Token-2022 accepts metadata-only mint and immutable-owner vault, rejects transfer fee',()=>{
 const a=accounts(),token22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
 const m=Buffer.alloc(234);Buffer.from(a[1].data[0],'base64').copy(m);m[165]=1;m.writeUInt16LE(18,166);m.writeUInt16LE(64,168);
 const v=Buffer.alloc(170);Buffer.from(a[2].data[0],'base64').copy(v);v[165]=2;v.writeUInt16LE(7,166);
 a[1]={...a[1],owner:token22,data:[m.toString('base64'),'base64']};
 a[2]={...a[2],owner:token22,data:[v.toString('base64'),'base64']};
 assert.ok(decodeState(candidate,a));
 m.writeUInt16LE(1,166);a[1].data[0]=m.toString('base64');assert.equal(decodeState(candidate,a),null);
});
test('V1.7 requests 16 rows and retains conservative estimate when census unavailable',async()=>{
  const calls=[];
  const reader={signatures:async(address,n)=>{assert.equal(n,16);return [];},call:async(m,args)=>{
    calls.push(m);
    if(m==='getMultipleAccounts')return {context:{slot:3},value:accounts()};
    if(m==='getBlockTime')return ts/1000-10;
    assert.equal(args[1].filters[0].memcmp.bytes,mint);
    return null;
  }};
  const r=await observeCandidate(candidate,60,null,{reader,clock:()=>ts,limit:16,census:true});
  assert.deepEqual(calls,['getMultipleAccounts','getBlockTime','getProgramAccounts']);
  assert.equal(r.status,'snapshot');assert.equal(r.research.distribution,null);
  assert.ok(r.snapshot.risk.top10Share>=.3);
});
test('round trip evidence needs a zero endpoint and actual signer debit',()=>{
  const sig=sg(2),t=tx(sig,[buyIx],[[userToken,wallet,0,20],[vault,curve,100,80]],2,ts-20000,1e9);
  assert.equal(curveTrade(t,sig,candidate).leg,null);
  t.meta.postBalances[0]-=1000005000;
  assert.deepEqual(curveTrade(t,sig,candidate).leg,{units:'20',account:userToken,lamports:1000005000});
});

test('a missing buyer balance is not zero without on-chain initialization and vault evidence',()=>{
  const sig=sg(5);
  const t=tx(sig,[buyIx],[[userToken,wallet,0,20],[vault,curve,100,80]],2,ts-20000,1e9);
  const k=t.meta.preTokenBalances.shift().accountIndex;
  t.meta.preBalances[k]=0;t.meta.postTokenBalances[0].programId=TOKEN;
  assert.equal(curveTrade(t,sig,candidate),null);
  const info={owner:wallet,mint,account:userToken};
  t.meta.innerInstructions=[{instructions:[{programId:TOKEN,parsed:{type:'initializeAccount3',info}}]}];
  const trade=curveTrade(t,sig,candidate);
  assert.equal(trade.initialized,true);assert.equal(trade.leg,null);
  info.owner=creator;assert.equal(curveTrade(t,sig,candidate),null);
  info.owner=wallet;t.meta.preBalances[k]=1;assert.equal(curveTrade(t,sig,candidate),null);
  t.meta.preBalances[k]=0;t.meta.postTokenBalances[0].uiTokenAmount.amount='21';
  assert.equal(curveTrade(t,sig,candidate),null);
});

function historyReader({second=3,changed=false,fail=false}={}){
  const rows=Array.from({length:28},(_,i)=>({signature:sg(10+i),blockTime:ts/1000-i-10,err:null,slot:2}));
  const calls=[];
  return {calls,signatures:async(address,n,before)=>{
    assert.equal(address,curve);calls.push(n);
    if(n===16)return rows.slice(0,16);
    if(n===12){assert.equal(before,rows[15].signature);return fail?null:rows.slice(16,16+second);}
    assert.equal(n,1);return changed?[rows[1]]:[rows[0]];
  },transaction:async sig=>{
    const r=rows.find(r=>r.signature===sig);
    return tx(sig,[buyIx],[[userToken,wallet,1,11],[vault,curve,100,90]],2,r.blockTime*1000,1e9);
  },call:async m=>m==='getMultipleAccounts'?{context:{slot:3},value:accounts()}:ts/1000-8};
}
test('16+3 signatures produce 19 verified samples with no duplicated wallet',async()=>{
  const reader=historyReader();
  const r=await observeCandidate(candidate,60,{ts:ts-30000,spot:.0001},{reader,limit:16,clock:()=>ts});
  assert.deepEqual(reader.calls,[16,12,1]);assert.equal(r.activityComplete,true);
  assert.equal(r.snapshot.mayhem,false);
  assert.equal(r.research.version,115);assert.equal(r.research.creator,creator);
  assert.equal(r.research.supply,1000000);
  assert.equal(r.research.trades.length,19);assert.equal(r.snapshot.activity.uniqueBuyers,1);
  assert.equal(r.research.comparison,'ready');assert.equal(r.research.expanded,true);
});
test('second page unavailable, truncated, or changing never authorizes a buy',async()=>{
  for(const [options,issue] of [[{fail:true},'secondPage'],[{second:12},'truncated'],[{changed:true},'changedHead']]){
    const r=await observeCandidate(candidate,60,{ts:ts-121000,spot:.0001},{reader:historyReader(options),limit:16,clock:()=>ts});
    assert.equal(r.research.historyIssue,issue);assert.equal(r.research.comparison,'expired');
    assert.equal(r.snapshot.risk.creatorDump,null);assert.equal(r.snapshot.activity,null);
    assert.equal(r.snapshot.mevRisk,null);assert.equal(r.activityComplete,false);
  }
});
test('missing transaction, unrecognized swap and duplicate page are separate data gaps',()=>{
  const sig=sg(4),r={signature:sig,err:null,blockTime:ts/1000-20};
  assert.equal(summarizeTrades([r],new Map(),candidate,ts,creator).issue,'missingTx');
  assert.equal(summarizeTrades([r],new Map([[sig,tx(sig,[],[],2,ts-20000)]]),candidate,ts,creator).issue,'unparsed');
  assert.equal(summarizeTrades([r,r],new Map(),candidate,ts,creator).issue,'malformed');
});

function modeAccounts(mode,cashback=0){
  const a=accounts(),b=Buffer.from(a[0].data[0],'base64');
  b[81]=mode;b[82]=cashback;
  a[0].data[0]=b.toString('base64');return a;
}
function withCreationData(mode,uri){
  const borsh=str=>{
    const b=Buffer.from(str),size=Buffer.alloc(4);
    size.writeUInt32LE(b.length);return Buffer.concat([size,b]);
  };
  const bytes=Buffer.concat([decode58(createIx.data),borsh('Örnek'),borsh('TEST'),borsh(uri),decode58(creator),Buffer.from([mode,1])]);
  return tx(signature,[{...createIx,data:encode58(bytes)}]);
}
test('CreateV2 detects Mayhem at creation, decodes UTF-8 URI and avoids scanning trades',async()=>{
  const uri='https://ipfs.io/ipfs/bafy'+'a'.repeat(55);
  const create=withCreationData(1,uri);
  assert.equal(verifiedCreation(create,signature,mint).metadataUri,uri);
  assert.equal(verifiedCreation(withCreationData(0,uri),signature,mint).mayhemDetected,false);
  const r=await observeCandidate({mint,signature},60,null,{reader:{transaction:async()=>create},clock:()=>ts});
  assert.deepEqual(r,{status:'mayhem-excluded'});
});
test('finalized mode overrides supply, cashback and missing create hints',async()=>{
  for(const [flag,status] of [[1,'mayhem-excluded'],[2,'mode-unverified'],[0,'snapshot']]){
    const a=modeAccounts(flag,1);
    const reader={signatures:async()=>[],call:async m=>m==='getMultipleAccounts'?{context:{slot:3},value:a}:ts/1000-10};
    const r=await observeCandidate(candidate,60,null,{reader,clock:()=>ts});
    assert.equal(r.status,status);
    if(flag===0)assert.equal(r.snapshot.mayhem,false);
    else assert.equal(r.snapshot,undefined);
    if(flag===1){
      const exit=await observeCandidate(candidate,60,null,{reader,clock:()=>ts,held:true});
      assert.equal(exit.snapshot.mayhem,true);
    }
  }
  const a=accounts();a[0].data[0]=Buffer.alloc(81).toString('base64');
  assert.equal(decodeState(candidate,a),null);
});

test('direct scan without stream signature verifies creation independently and rejects stale or substituted mints',async()=>{
  for(const [id,time,expected] of [[mint,ts-90000,'snapshot'],[other,ts-90000,'creation-unverified'],
    [mint,ts-601000,'snapshot'],[mint,ts-3600000,'snapshot'],[mint,ts-3601000,'creation-unverified'],[mint,ts+1000,'creation-unverified']]){
    const reader=historyReader();
    const {signatures,transaction}=reader;
    reader.signatures=async (address,n,before)=>address===id?
      [{signature,err:null}]:signatures(address,n,before);
    reader.transaction=async sig=>sig===signature?tx(signature,[createIx],[],1,time):transaction(sig);
    const r=await observeCandidate({mint:id,fromBoard:true,receivedAt:ts},60,null,{reader,limit:16,clock:()=>ts});
    assert.equal(r.status,expected);
    if(r.snapshot){assert.equal(r.snapshot.ageMs,ts-time);assert.equal(r.candidate.curve,curve);}
  }
});

test('vault ceiling includes exactly 49%, never rounds an excess down',()=>{
  for(const [amount,share] of [[510000000000n,.49],[509999999999n,.490001]]){
    const values=accounts();
    const c=Buffer.from(values[0].data[0],'base64'),v=Buffer.from(values[2].data[0],'base64');
    c.writeBigUInt64LE(amount,24);v.writeBigUInt64LE(amount,64);
    values[0].data[0]=c.toString('base64');values[2].data[0]=v.toString('base64');
    assert.equal(decodeState(candidate,values).top10Upper,share);
  }
});
