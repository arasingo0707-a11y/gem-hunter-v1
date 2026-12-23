import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PUMP,AMM,SYSTEM,encode58,decode58,pubkey,verifyPool,inspectTransaction,inspectFunding,analyzeEvidence,RpcReader,collectForensics} from '../src/forensics.mjs';
import {ContextBook} from '../src/context.mjs';
const pk=i=>encode58(Buffer.alloc(32,i));
const sg=i=>encode58(Buffer.alloc(64,i));
const mint=pk(1),quote=pk(2),lp=pk(3),poolAddress=pk(4),creator=pk(5),baseVault=pk(6),quoteVault=pk(7),
  w1=pk(8),w2=pk(9),w3=pk(10),userToken=pk(11),userQuote=pk(12),userLP=pk(13),funder=pk(14),other=pk(15);
const ts=1800000000000;
const pool={address:poolAddress,creator,baseMint:mint,quoteMint:quote,lpMint:lp,baseVault,quoteVault};
const SELL=[51,230,133,164,1,127,131,173],SELL2=[93,246,130,60,231,233,64,178],WITHDRAW=[183,18,70,156,148,109,161,34],MIGRATE=[155,234,231,146,236,158,162,30];
function ix(programId,disc,accounts){
  const b=Buffer.alloc(24);Buffer.from(disc).copy(b);b.writeBigUInt64LE(1n,8);return {programId,accounts,data:encode58(b)};
}
function tx(signature,signer,instructions,changes=[],when=ts,innerInstructions=[]){
  const keys=[...new Set([signer,...changes.map(x=>x[0]),...instructions.flatMap(x=>x.accounts??[])])];
  const balances=(side)=>changes.filter(x=>x[side]!==null).map(x=>({accountIndex:keys.indexOf(x[0]),mint:x[1],owner:x[4],uiTokenAmount:{amount:String(x[side]),decimals:6}}));
  return {blockTime:when/1000,transaction:{signatures:[signature],message:{accountKeys:keys.map(pubkey=>({pubkey,signer:pubkey===signer})),instructions}},
    meta:{err:null,preTokenBalances:balances(2),postTokenBalances:balances(3),innerInstructions}};
}
function poolAccount(){
  const b=Buffer.alloc(211);Buffer.from([241,154,109,4,17,177,109,188]).copy(b);
  for(const [i,p] of [creator,mint,quote,lp,baseVault,quoteVault].entries())decode58(p).copy(b,11+i*32);
  return {owner:AMM,executable:false,data:[b.toString('base64'),'base64']};
}
test('base58 and verified Pool layout',()=>{
  assert.equal(encode58(decode58(SYSTEM)),SYSTEM);assert.equal(pubkey(mint),true);assert.equal(pubkey('123456'),false);
  assert.deepEqual(verifyPool(poolAddress,poolAccount(),mint),pool);
  assert.equal(verifyPool(poolAddress,{...poolAccount(),owner:PUMP},mint),null);
  assert.equal(verifyPool(poolAddress,poolAccount(),other),null);
});
const ammSale=(w=w1)=>ix(AMM,SELL,[poolAddress,w,other,mint,quote,userToken,userQuote,baseVault,quoteVault]);
const changes=(w=w1)=>[[userToken,mint,100,50,w],[baseVault,mint,1000,1050,poolAddress]];
test('known sell is independently matched by exact program, mint, signer and raw balance changes',()=>{
  const s=sg(1),a=tx(s,w1,[ammSale()],changes());
  const result=inspectTransaction(a,s,mint,pool);
  assert.equal(result.sales.length,1);assert.equal(result.sales[0].netTokenDecreaseRaw,'50');
  assert.equal(result.sales[0].venue,'pumpswap');
  assert.equal(inspectTransaction(a,s,other,pool).sales.length,0);
  assert.equal(inspectTransaction({...a,meta:{...a.meta,err:{InstructionError:1}}},s,mint,pool).sales.length,0);
  const fake=tx(s,w1,[ix(other,SELL,ammSale().accounts)],changes());
  assert.equal(inspectTransaction(fake,s,mint,pool).sales.length,0);
  assert.equal(inspectTransaction(tx(s,w2,[ammSale()],changes()),s,mint,pool).sales.length,0);
});
test('curve sells v1/v2 and CPI; duplicate account deltas are not counted twice',()=>{
  const s=sg(2);
  const sale=ix(PUMP,SELL,[other,other,mint,poolAddress,baseVault,userToken,w1]);
  const inner=tx(s,w1,[sale],changes(),ts,[{index:0,instructions:[sale]}]);
  assert.equal(inspectTransaction(inner,s,mint).sales.length,1);
  const a=Array(15).fill(other);a[1]=mint;a[10]=poolAddress;a[11]=baseVault;a[13]=w1;a[14]=userToken;
  assert.equal(inspectTransaction(tx(s,w1,[ix(PUMP,SELL2,a)],changes()),s,mint).sales[0].venue,'pump-curve');
});
const withdraw=ix(AMM,WITHDRAW,[poolAddress,other,w1,mint,quote,lp,userToken,userQuote,userLP,baseVault,quoteVault]);
const withdrawChanges=[[baseVault,mint,1000,600,poolAddress],[quoteVault,quote,100,60,poolAddress],[userLP,lp,50,30,w1]];
test('withdrawal requires verified pool, exact vaults, confirmed successful instruction, both reserve and LP decreases',()=>{
  const s=sg(3),a=tx(s,w1,[withdraw],withdrawChanges);
  const w=inspectTransaction(a,s,mint,pool).withdrawals[0];assert.equal(w.baseDropPct,40);assert.equal(w.quoteDropPct,40);
  assert.equal(inspectTransaction(a,s,mint,null).withdrawals.length,0);
  assert.equal(inspectTransaction(a,s,mint,{...pool,quoteVault:other}).withdrawals.length,0);
  assert.equal(inspectTransaction(tx(s,w1,[withdraw],withdrawChanges.slice(0,2)),s,mint,pool).withdrawals.length,0);
  assert.equal(inspectTransaction(tx(s,w1,[withdraw],[[baseVault,mint,1000,600,poolAddress],[quoteVault,quote,100,120,poolAddress],[userLP,lp,50,30,w1]]),s,mint,pool).withdrawals.length,0);
  assert.equal(inspectTransaction(tx(s,w1,[ammSale()],withdrawChanges),s,mint,pool).withdrawals.length,0);
});
test('migration is not a rug withdrawal',()=>{
  const s=sg(4),a=Array(10).fill(other);a[2]=mint;a[3]=baseVault;a[9]=poolAddress;
  const r=inspectTransaction(tx(s,w1,[ix(PUMP,MIGRATE,a)]),s,mint,pool);
  assert.equal(r.migrations.length,1);assert.equal(r.withdrawals.length,0);
});
const transfer=(destination,lamports=10000000)=>({programId:SYSTEM,parsed:{type:'transfer',info:{source:funder,destination,lamports}}});
test('direct signed SOL transfers only; dust and other programs excluded',()=>{
  const s=sg(5);
  const a=tx(s,funder,[transfer(w1),transfer(w1,10),{...transfer(w1),programId:other}],[],ts);
  assert.equal(inspectFunding(a,s,w1).length,1);
  assert.equal(inspectFunding(a,s,w2).length,0);
  assert.equal(inspectFunding(tx(s,w2,[transfer(w1)]),s,w1).length,0);
  assert.equal(inspectFunding(tx(s,funder,[],[],ts,[{index:0,instructions:[transfer(w1)]}]),s,w1).length,0);
});
function sale(w,i,t=ts){return {signature:sg(i),wallet:w,ts:t,pair:poolAddress,netTokenDecreaseRaw:'100',venue:'pumpswap'};}
function fund(w,i,t=ts-10000){return {signature:sg(i),funder,wallet:w,ts:t,lamports:10000000};}
test('same funder and near-time sells correlated; unrelated simultaneous sells alone not collusion',()=>{
  const sales=[sale(w1,1,ts),sale(w2,2,ts-20000),sale(w3,3,ts-40000)];
  const funding=[fund(w1,4,ts-30000),fund(w2,5,ts-30000)];
  const a=analyzeEvidence({sales,funding},ts);
  assert.ok(a.flags.includes('NEAR_TIME_MULTI_WALLET_SELLS'));assert.ok(a.flags.includes('FUNDED_WALLETS_SELL_NEAR_TIME'));
  assert.equal(a.linkedBursts[0].sales.length,2);
  assert.ok(!analyzeEvidence({sales,funding},ts,[funder]).flags.includes('FUNDED_WALLETS_SELL_NEAR_TIME'));
  assert.ok(!analyzeEvidence({sales,funding:[fund(w1,4,ts-30000),fund(w2,5,ts-1000)]},ts).flags.includes('FUNDED_WALLETS_SELL_NEAR_TIME'));
});
test('RPC budget and rate-limit are enforced with no retries or write methods',async()=>{
  const calls=[];const r=new RpcReader({delayMs:0,maxCalls:2,fetcher:async(u,o)=>{calls.push(JSON.parse(o.body));return {ok:false,status:429};}});
  await r.signatures(mint,12);await r.signatures(mint,12);
  assert.equal(calls.length,1);assert.equal(r.errors,1);assert.equal(r.stopped,true);
  const q=new RpcReader({delayMs:0,fetcher:async()=>{throw Error('must not call');}});
  await assert.rejects(q.call('sendTransaction',[]));
});
test('bounded collector fetches real-shaped decoded data through injected RPC responses and records coverage',async()=>{
  const saleSig=sg(1),withdrawSig=sg(2);
  const records={[saleSig]:tx(saleSig,w1,[ammSale()],changes()),[withdrawSig]:tx(withdrawSig,w1,[withdraw],withdrawChanges)};
  const reader=new RpcReader({delayMs:0,fetcher:async(u,o)=>{
    const q=JSON.parse(o.body);let result;
    if(q.method==='getAccountInfo')result={value:poolAccount()};
    else if(q.method==='getSignaturesForAddress')result=q.params[0]===w1?[]:[saleSig,withdrawSig].map(signature=>({signature,blockTime:ts/1000,err:null}));
    else result=records[q.params[0]]??null;
    return {ok:true,text:async()=>JSON.stringify({id:q.id,result})};
  }});
  const r=await collectForensics(mint,{poolAddress,reader,clock:()=>ts+1000});
  assert.equal(r.poolStatus,'verified-current-pumpswap-pool');assert.equal(r.sales.length,1);assert.equal(r.withdrawals.length,1);
  assert.ok(r.flags.includes('LARGE_VERIFIED_WITHDRAWAL'));assert.equal(r.coverage.transactionsFetched,2);
  assert.ok(r.coverage.rpcCalls<=36);
});
test('forensics context blocks new paper entry only for recent linked burst or large withdrawal',()=>{
  const a=new ContextBook(),sales=[sale(w1,1,ts),sale(w2,2,ts-20000)];
  const e=analyzeEvidence({sales,funding:[fund(w1,3,ts-30000),fund(w2,4,ts-30000)]},ts);
  assert.equal(a.addForensics({type:'forensics',source:'synthetic',mint,ts,status:'bounded-sample',...e}),true);
  assert.equal(a.at(mint,ts,'synthetic').riskBlock,true);
  assert.equal(a.at(mint,ts+300001,'synthetic').status,'unknown-or-stale');
  assert.equal(a.at(mint,ts,'observed-snapshot').status,'unknown-or-stale');
});
test('creator linkage is independently flagged from signed direct funding before a sale',()=>{
  const sales=[sale(w1,1,ts)];
  const e=analyzeEvidence({sales,funding:[fund(w1,2,ts-1000)],creator:funder},ts);
  assert.ok(e.flags.includes('CREATOR_FUNDING_LINK'));
  assert.equal(e.creatorFunding.length,1);
  assert.ok(!analyzeEvidence({sales,funding:[fund(w1,2,ts-1000)],creator:other},ts).flags.includes('CREATOR_FUNDING_LINK'));
});
test('current coin creator is decoded only from the documented program-owned state',async()=>{
  const {curveCreator}=await import('../src/forensics.mjs');
  const b=Buffer.alloc(81);Buffer.from([23,183,248,55,96,216,172,96]).copy(b);decode58(creator).copy(b,49);
  const account={owner:PUMP,executable:false,data:[b.toString('base64'),'base64']};
  assert.equal(curveCreator(account),creator);assert.equal(curveCreator({...account,owner:AMM}),null);
  const p=poolAccount(),a=Buffer.alloc(243);Buffer.from(p.data[0],'base64').copy(a);decode58(creator).copy(a,211);
  assert.equal(verifyPool(poolAddress,{...p,data:[a.toString('base64'),'base64']},mint).coinCreator,creator);
});
