// Verified live inputs for a read-only, bounded paper pilot. No signing or trade API.
import {maxEntryAgeMs,liveVersion} from './entry-policy.mjs';
import {PUMP,SYSTEM,decode58,encode58,pubkey,RpcReader} from './forensics.mjs';
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const WSOL='So11111111111111111111111111111111111111112';
const disc=a=>Buffer.from(a).toString('hex');
const CREATE=disc([24,30,200,40,5,28,7,119]),CREATE2=disc([214,144,76,236,95,139,49,180]);
const BUY=disc([102,6,61,18,1,218,235,234]),BUYEX=disc([56,252,116,8,158,223,205,95]),BUY2=disc([184,23,238,97,103,197,211,61]);
const SELL=disc([51,230,133,164,1,127,131,173]),SELL2=disc([93,246,130,60,231,233,64,178]);
const CURVE=disc([23,183,248,55,96,216,172,96]);
const n=x=>typeof x==='number'&&Number.isFinite(x);
const key=x=>typeof x==='string'?x:x?.pubkey;
const pk=(b,o)=>encode58(b.subarray(o,o+32));
const sigValid=s=>{try{return typeof s==='string'&&s.length<=88&&decode58(s).length===64;}catch{return false;}};
const safeAmount=x=>{try{return typeof x==='string'&&/^\d{1,40}$/.test(x)?BigInt(x):null;}catch{return null;}};
function ix(raw){try{if(raw.programId!==PUMP||!Array.isArray(raw.accounts))return null;const b=decode58(raw.data);return {tag:b.subarray(0,8).toString('hex'),a:raw.accounts,bytes:b};}catch{return null;}}
function txInfo(t,sig){
  if(!sigValid(sig)||t?.transaction?.signatures?.[0]!==sig||t.meta?.err!==null||
     !Number.isSafeInteger(t.slot)||!n(t.blockTime)||!Array.isArray(t.transaction.message?.accountKeys))return null;
  const msg=t.transaction.message;
  return {keys:msg.accountKeys.map(key),signers:new Set(msg.accountKeys.filter(a=>a?.signer===true).map(key)),
    instructions:[...(msg.instructions??[]),...(t.meta.innerInstructions??[]).flatMap(i=>i.instructions??[])]};
}
// CreateV2 starts with three Borsh strings followed by creator and mode.
// A positive flag avoids history requests. Every admission still requires
// an explicit false flag on the finalized curve account.
function creationDetails({tag,bytes}){
  let offset=8,uri;
  for(let i=0;i<3;i++){
    if(offset+4>bytes.length)return {};
    const size=bytes.readUInt32LE(offset);
    offset+=4;
    if(offset+size>bytes.length)return {};
    if(i===2&&size<=200)uri=bytes.toString('utf8',offset,offset+size);
    offset+=size;
  }
  return {metadataUri:uri,mayhemDetected:tag===CREATE2&&bytes[offset+32]===1};
}
export function verifiedCreation(t,sig,mint){
  const x=txInfo(t,sig);if(!x||!pubkey(mint))return null;
  const matches=x.instructions.map(ix).filter(i=>i&&[CREATE,CREATE2].includes(i.tag)&&i.a[0]===mint);
  if(matches.length!==1)return null;
  const a=matches[0].a,curve=a[2],vault=a[3],user=a[matches[0].tag===CREATE?7:5];
  if(!pubkey(curve)||!pubkey(vault)||!x.signers.has(user)||new Set([mint,curve,vault]).size!==3)return null;
  return {mint,curve,vault,createdAt:t.blockTime*1000,slot:t.slot,signature:sig,
    ...creationDetails(matches[0])};
}
function data(a){if(a?.executable!==false||!Array.isArray(a.data)||a.data[1]!=='base64')return null;try{return Buffer.from(a.data[0],'base64');}catch{return null;}}
// Token-2022 TLV: permit only metadata-pointer/token-metadata on mint and
// immutable owner on token account. All behavior-changing/unknown extensions fail closed.
function safeTokenData(b,program,isMint){
  if(!b)return false;
  const base=isMint?82:165;if(b.length===base)return true;
  if(program!==TOKEN22||b.length<166||b.length===355||b[165]!== (isMint?1:2))return false;
  if(isMint&&b.subarray(82,165).some(x=>x!==0))return false;
  const seen=new Set();let i=166;
  while(i<b.length){
    if(b.subarray(i).every(x=>x===0))return true;
    if(i+4>b.length)return false;
    const type=b.readUInt16LE(i),len=b.readUInt16LE(i+2);i+=4;
    if(i+len>b.length||seen.has(type))return false;seen.add(type);
    if(isMint?!(type===18&&len===64||type===19&&len>0):!(type===7&&len===0))return false;
    i+=len;
  }
  return true;
}
// Pump BondingCurve: discriminator + 5 u64 + complete + creator, then is_mayhem_mode.
export function curveMode(account){
  const b=data(account);
  if(account?.owner!==PUMP||!b||b.length<115||b.subarray(0,8).toString('hex')!==CURVE)return null;
  return b[81]===1?true:b[81]===0?false:null;
}
// A quote for the independent price study only. Accounts are sliced to 115
// bytes; this does not verify the vault, sellability or any admission rule.
export function watchQuote(curve,mint,reserves=false){
  try{
    const mode=curveMode(curve),c=data(curve),m=data(mint);
    if(mode===null||!m||m.length<82||![TOKEN,TOKEN22].includes(mint.owner)||
       m[45]!==1||m[44]>9||!m.readBigUInt64LE(36))return {error:'account'};
    if(mode)return {error:'mayhem'};
    if(c[48]===1)return {error:'complete'};
    if(c[48]!==0||![SYSTEM,WSOL].includes(pk(c,83)))return {error:'unsupported'};
    const vt=c.readBigUInt64LE(8),vs=c.readBigUInt64LE(16);
    if(!vt||!vs||c.readBigUInt64LE(24)>m.readBigUInt64LE(36))return {error:'reserve'};
    const vSol=Number(vs)/1e9,vToken=Number(vt)/10**m[44];
    const price=vSol/vToken;
    if(!reserves)return {price};
    return {price,vSol,vToken,realSol:Number(c.readBigUInt64LE(32))/1e9,realToken:Number(c.readBigUInt64LE(24))/10**m[44]};
  }catch{return {error:'account'};}
}
export function decodeState(candidate,accounts){
  if(!Array.isArray(accounts)||accounts.length!==3)return null;
  const [curve,mint,vault]=accounts,[c,m,v]=accounts.map(data);
  const mayhem=curveMode(curve);
  if(mayhem===null||!m||!v)return null;
  // Permit only explicitly listed extensions; no unsupported transfer behavior.
  if(![TOKEN,TOKEN22].includes(mint.owner)||vault.owner!==mint.owner||!safeTokenData(m,mint.owner,true)||!safeTokenData(v,vault.owner,false)||
    m[45]!==1||v[108]!==1||pk(v,0)!==candidate.mint||pk(v,32)!==candidate.curve)return null;
  const supply=m.readBigUInt64LE(36),vaultTokens=v.readBigUInt64LE(64),dec=m[44];
  if(!supply||vaultTokens>supply||dec>9||![0,1].includes(m.readUInt32LE(0))||![0,1].includes(m.readUInt32LE(46)))return null;
  const vt=c.readBigUInt64LE(8),vs=c.readBigUInt64LE(16),rt=c.readBigUInt64LE(24),rs=c.readBigUInt64LE(32);
  const complete=c[48],creator=pk(c,49),quote=pk(c,83);
  if(![0,1].includes(complete)||![SYSTEM,WSOL].includes(quote)||rt>vaultTokens||!vt||!vs||!pubkey(creator))return null;
  // Upper bound, not a holder ranking: all supply outside the verified curve token account
  // could theoretically be controlled by one entity. Public largest-accounts RPC is disabled.
  const upper=Number(((supply-vaultTokens)*1000000n+supply-1n)/supply)/1e6;
  return {vSol:Number(vs)/1e9,vToken:Number(vt)/10**dec,realSol:Number(rs)/1e9,realToken:Number(rt)/10**dec,
    migrated:complete===1,mayhem,creator,decimals:dec,supply:Number(supply)/10**dec,top10Upper:Math.min(1,upper),
    risk:{mintAuthorityDisabled:m.readUInt32LE(0)===0,freezeAuthorityDisabled:m.readUInt32LE(46)===0,supportedTokenProgram:true,top10Share:Math.min(1,upper)}};
}
function tokenDelta(t,keys,account,mint){
  const k=keys.indexOf(account);if(k<0)return null;
  const pre=t.meta.preTokenBalances?.find(b=>b.accountIndex===k&&b.mint===mint);
  const post=t.meta.postTokenBalances?.find(b=>b.accountIndex===k&&b.mint===mint);
  const a=safeAmount(pre?.uiTokenAmount?.amount),b=safeAmount(post?.uiTokenAmount?.amount);
  if(a===null||b===null)return null;return {delta:b-a,owner:pre.owner??post.owner,before:a,after:b,stable:pre.owner===post.owner};
}
// A missing pre-token row alone cannot establish a new account. Require
// initialization by the actual token program and an exact vault counterpart.
// The creation deposit is not a closed trading sample for WalletBook.
function initializedBuyer(t,x,account,mint,wallet,vault){
  const k=x.keys.indexOf(account);
  if(k<0||t.meta.preBalances?.[k]!==0||!(t.meta.postBalances?.[k]>0)||
     !Array.isArray(t.meta.preTokenBalances)||t.meta.preTokenBalances.some(b=>b.accountIndex===k))return null;
  const post=t.meta.postTokenBalances?.filter(b=>b.accountIndex===k);
  if(post?.length!==1||post[0].owner!==wallet||post[0].mint!==mint||
     ![TOKEN,TOKEN22].includes(post[0].programId))return null;
  const amount=safeAmount(post[0].uiTokenAmount?.amount);
  if(amount===null||amount<=0n||amount!==-vault.delta)return null;
  const init=x.instructions.filter(i=>i.programId===post[0].programId&&
    ['initializeAccount','initializeAccount2','initializeAccount3'].includes(i.parsed?.type)&&
    i.parsed?.info?.account===account);
  if(init.length!==1||init[0].parsed.info.owner!==wallet||init[0].parsed.info.mint!==mint)return null;
  return {owner:wallet,delta:amount,stable:false,initialized:true};
}
export function curveTrade(t,sig,candidate){
  const x=txInfo(t,sig);if(!x)return null;
  const found=[];
  for(const i of x.instructions.map(ix).filter(Boolean)){
    const buy=[BUY,BUYEX,BUY2].includes(i.tag),sell=[SELL,SELL2].includes(i.tag);if(!buy&&!sell)continue;
    const a=i.a,modern=[BUY2,SELL2].includes(i.tag);
    const mint=a[modern?1:2],curve=a[modern?10:3],vault=a[modern?11:4],wallet=a[modern?13:6],userAccount=a[modern?14:5];
    if(mint!==candidate.mint||curve!==candidate.curve||vault!==candidate.vault)continue;
    if(!x.signers.has(wallet)||!pubkey(userAccount)||userAccount===vault)return null;
    const v=tokenDelta(t,x.keys,vault,mint),k=x.keys.indexOf(curve);
    const user=tokenDelta(t,x.keys,userAccount,mint)??(buy&&v&&v.stable&&v.owner===curve?
      initializedBuyer(t,x,userAccount,mint,wallet,v):null);
    const pre=t.meta.preBalances?.[k],post=t.meta.postBalances?.[k];
    if(!user||!v||user.owner!==wallet||!Number.isSafeInteger(pre)||!Number.isSafeInteger(post))return null;
    if(buy&&!(user.delta>0n&&v.delta<0n&&post>pre)||sell&&!(user.delta<0n&&v.delta>0n&&post<pre))return null;
    // Only a single fee-paying signer, one Pump swap, no unrelated program
    // instructions and a zero-balance endpoint qualify for wallet history.
    const lamports=Math.abs(t.meta.postBalances?.[0]-t.meta.preBalances?.[0]);
    const simple=t.transaction.message.instructions?.every(j=>j.programId===PUMP||
      j.programId==='ComputeBudget111111111111111111111111111111')&&
      t.transaction.message.instructions.filter(j=>j.programId===PUMP).length===1;
    const leg=simple&&x.keys[0]===wallet&&x.signers.size===1&&user.stable&&user.delta===-v.delta&&
      (buy?user.before===0n:user.after===0n)&&Number.isSafeInteger(lamports)&&lamports>0&&
      (buy?t.meta.preBalances[0]>t.meta.postBalances[0]:t.meta.preBalances[0]<t.meta.postBalances[0])?
      {lamports,account:userAccount,units:String(buy?user.after:user.before)}:null;
    found.push({wallet,leg,...(user.initialized?{initialized:true}:{}),side:buy?'buy':'sell',sol:Math.abs(post-pre)/1e9,ts:t.blockTime*1000,signature:sig});
  }
  // Transaction-wide balance deltas must not be counted multiple times.
  return found.length===1?found[0]:null;
}
// Pull at most one additional page. An unavailable or ambiguous page is
// missing evidence, never a claim that there were no trades.
export async function signatureWindow(reader,curve,limit,now){
  const first=await reader.signatures(curve,limit);
  if(!Array.isArray(first)||first.length>limit)return {rows:[],limit,issue:'signatures'};
  const last=first.at(-1);
  if(limit!==16||first.length<16||!n(last?.blockTime)||last.blockTime*1000<now-60000)
    return {rows:first,limit};
  if(!sigValid(last.signature))return {rows:[],limit,issue:'malformed'};
  const more=await reader.signatures(curve,12,last.signature);
  if(!Array.isArray(more)||more.length>12)return {rows:[],limit:28,issue:'secondPage'};
  return {rows:first.concat(more),limit:28};
}

export function summarizeTrades(rows,txs,candidate,now,creator,windowMs=60000,limit=8){
  const cutoff=now-windowMs;
  const incomplete=issue=>({complete:false,trades:[],issue});
  if(!Array.isArray(rows)||!rows.length)return incomplete('noRecords');
  if(rows.length>limit||rows.some((r,i)=>!n(r?.blockTime)||r.blockTime*1000>now||
     !sigValid(r.signature)||!Object.hasOwn(r,'err')||(i>0&&r.blockTime>rows[i-1].blockTime))||
     new Set(rows.map(r=>r.signature)).size!==rows.length)return incomplete('malformed');
  if(rows.length===limit&&rows.at(-1).blockTime*1000>=cutoff)return incomplete('truncated');
  const trades=[];
  for(const r of rows){
    if(r.blockTime*1000<cutoff||r.err!==null)continue;
    const t=txs.get(r.signature);
    if(!t)return incomplete('missingTx');
    if(t.blockTime!==r.blockTime||r.slot!==undefined&&r.slot!==t.slot)return incomplete('malformed');
    const trade=curveTrade(t,r.signature,candidate);
    if(!trade)return incomplete('unparsed');
    trades.push(trade);
  }
  const buys=trades.filter(t=>t.side==='buy'),sells=trades.filter(t=>t.side==='sell');
  const buySol=buys.reduce((s,t)=>s+t.sol,0),sellSol=sells.reduce((s,t)=>s+t.sol,0);
  return {complete:true,trades,uniqueBuyers:new Set(buys.map(t=>t.wallet)).size,uniqueSellers:new Set(sells.map(t=>t.wallet)).size,
    buySol,sellSol,creatorDump:sells.some(t=>t.wallet===creator),
    earlyWallets:new Set(buys.filter(t=>t.ts-candidate.createdAt<=120000&&t.ts>=candidate.createdAt).map(t=>t.wallet)).size};
}
export const feeAssumptions=Object.freeze({curve:.0125,provider:.005,networkSol:.000005,prioritySol:.0002,tipSol:.0001,accountSol:.002});
export async function solUsd(fetcher=fetch){
  try{const r=await fetcher('https://api.coinbase.com/v2/prices/SOL-USD/spot',{signal:AbortSignal.timeout(7000),redirect:'error'});
    if(!r.ok)return null;const x=await r.json(),v=Number(x.data?.amount);
    return x.data?.base==='SOL'&&x.data?.currency==='USD'&&n(v)&&v>0?v:null;
  }catch{return null;}
}
// A board entry is only a hint. Resolve the Pump creation independently
// when its signature wasn't observed on the new-token stream.
export async function boardCreation(reader,mint,now){
  if(!pubkey(mint))return null;
  let before;
  const oldest=[];
  for(let page=0;page<2;page++){
    const rows=await reader.signatures(mint,1000,before);
    if(!Array.isArray(rows)||rows.length>1000)return null;
    for(const r of rows){
      if(r?.err===null&&sigValid(r.signature)){
        oldest.push(r.signature);
        if(oldest.length>3)oldest.shift();
      }
    }
    if(rows.length<1000)break;
    before=rows.at(-1)?.signature;
    if(!sigValid(before))return null;
  }
  for(const sig of oldest.reverse()){
    const v=verifiedCreation(await reader.transaction(sig),sig,mint);
    if(v&&v.createdAt>0&&v.createdAt<=now&&now-v.createdAt<=maxEntryAgeMs)return v;
  }
  return null;
}
export async function observeCandidate(candidate,price,previous,{reader=new RpcReader({maxCalls:36,delayMs:350}),clock=Date.now,limit=8,census=false,held=false}={}){
  const started=clock();
  if(!candidate.createdAt){
    let verified;
    if(sigValid(candidate.signature)){
      const create=await reader.transaction(candidate.signature);
      verified=verifiedCreation(create,candidate.signature,candidate.mint);
    }
    if(!verified&&candidate.fromBoard)verified=await boardCreation(reader,candidate.mint,started);
    if(!verified)return {status:'creation-unverified'};
    if(verified.mayhemDetected&&!held)return {status:'mayhem-excluded'};
    candidate={...candidate,...verified};
  }
  if(candidate.fromBoard&&!held&&(candidate.createdAt>started||started-candidate.createdAt>maxEntryAgeMs))
    return {status:'outside-entry-window'};
  if(![8,16].includes(limit))throw Error('Invalid sample limit');
  const page=await signatureWindow(reader,candidate.curve,limit,started);
  const {rows}=page,txs=new Map();
  // Avoid spending the transaction budget on an already truncated window.
  if(!page.issue&&!(rows.length===page.limit&&rows.at(-1)?.blockTime*1000>=started-60000)){
    for(const r of rows){
      if(r?.err!==null||!n(r.blockTime)||r.blockTime*1000<started-60000||!sigValid(r.signature))continue;
      if(txs.has(r.signature)||reader.stopped)break;
      const tx=await reader.transaction(r.signature);
      txs.set(r.signature,tx);
      if(!tx)break;
    }
  }else if(!page.issue)page.issue='truncated';
  const res=await reader.call('getMultipleAccounts',[[candidate.curve,candidate.mint,candidate.vault],{encoding:'base64',commitment:'finalized'}]);
  if(!res)return {status:'rpc-state-missing',candidate};
  const mode=curveMode(res.value?.[0]);
  if(mode===null)return {status:'mode-unverified',candidate};
  if((mode||candidate.mayhemDetected)&&!held)return {status:'mayhem-excluded'};
  if(candidate.mayhemDetected&&!mode)return {status:'mode-unverified',candidate};
  const state=decodeState(candidate,res.value);
  if(!state||!n(price)||price<=0||!Number.isSafeInteger(res?.context?.slot))return {status:'state-unavailable',candidate};
  // Finalized slot's block time is required; do not equate receipt timestamp with chain freshness.
  const blockTime=await reader.call('getBlockTime',[res.context.slot]);
  let owners=null,censusUnavailable=false;
  if(census&&!mode&&state.realSol>=1&&!state.migrated&&n(blockTime)){
    const r=await reader.call('getProgramAccounts',[res.value[1].owner,{
      commitment:'finalized',minContextSlot:res.context.slot,withContext:true,encoding:'base64',
      dataSlice:{offset:0,length:109},filters:[{memcmp:{offset:0,bytes:candidate.mint}}]}]);
    censusUnavailable=!r;
    owners=distribution(candidate,res.value,res.context.slot,r);
  }
  if(page.limit===28&&!page.issue){
    const head=await reader.signatures(candidate.curve,1);
    if(!Array.isArray(head)||head[0]?.signature!==rows[0]?.signature)page.issue='changedHead';
  }
  const ts=clock(),quoteTs=n(blockTime)?blockTime*1000:null;
  if(quoteTs===null||quoteTs>ts||ts-quoteTs>60000)return {status:'chain-time-unknown-or-stale',candidate};
  const activity=page.issue?{complete:false,issue:page.issue}:
    summarizeTrades(rows,txs,candidate,ts,state.creator,60000,page.limit);
  const spot=state.vSol/state.vToken;
  const move=previous&&n(previous.spot)&&previous.spot>0&&ts>previous.ts&&ts-previous.ts<=120000?spot/previous.spot-1:null;
  const momentum=move??0,volatility=move===null?null:Math.abs(move);
  const adverse=volatility;
  const observedMevProxy=activity.complete&&volatility!==null?volatility>.10||activity.sellSol>activity.buySol*2:null;
  return {status:'snapshot',candidate,activityComplete:activity.complete,
    research:{version:liveVersion,creator:state.creator,supply:state.supply,expanded:page.limit===28,historyIssue:activity.issue??null,
      comparison:move!==null?'ready':previous?'expired':'first',distribution:owners,censusUnavailable,trades:activity.complete?activity.trades:null},marker:{ts,spot},
    snapshot:{type:'snapshot',source:'observed-snapshot',mint:candidate.mint,ts,quoteTs,
      venue:'pump-sol-curve',mayhem:state.mayhem,migrated:state.migrated,sameCreationBlock:res.context.slot<=candidate.slot,
      ageMs:ts-candidate.createdAt,solUsd:price,vSol:state.vSol,vToken:state.vToken,realSol:state.realSol,realToken:state.realToken,
      volatility,latencyMs:ts-started,adverseMove:adverse,mevRisk:observedMevProxy,fees:feeAssumptions,
      risk:{...state.risk,creatorDump:activity.creatorDump??null},
      activity:activity.complete?{uniqueBuyers:activity.uniqueBuyers,uniqueSellers:activity.uniqueSellers,buySol:activity.buySol,
        sellSol:activity.sellSol,momentum,earlyWallets:activity.earlyWallets,provenWallets:0}:null}};
}

// Only use a reconciled, finalized mint-wide census. A token-account owner
// may control other addresses, so this is not a count of independent people.
export function distribution(candidate,accounts,slot,result){
  if(!Number.isSafeInteger(slot)||!Number.isSafeInteger(result?.context?.slot)||
    result.context.slot<slot||result.context.slot>slot+4||!Array.isArray(result.value)||
    !result.value.length||result.value.length>5000)return null;
  const mint=data(accounts[1]),vault=data(accounts[2]);
  if(!mint||mint.length<82||!vault||vault.length<165)return null;
  const supply=mint.readBigUInt64LE(36),expected=vault.readBigUInt64LE(64);
  const owners=new Map(),seen=new Set();
  let total=0n;
  for(const row of result.value){
    const a=row?.account,b=data(a);
    if(!pubkey(row?.pubkey)||seen.has(row.pubkey)||a?.owner!==accounts[1].owner||
      !b||b.length!==109||pk(b,0)!==candidate.mint||![1,2].includes(b[108]))return null;
    seen.add(row.pubkey);
    const owner=pk(b,32),amount=b.readBigUInt64LE(64);
    total+=amount;
    if(row.pubkey===candidate.vault){
      if(amount!==expected||owner!==candidate.curve)return null;
    }else if(amount>0n)owners.set(owner,(owners.get(owner)??0n)+amount);
  }
  if(!supply||total!==supply||!seen.has(candidate.vault))return null;
  const top=[...owners.values()].sort((a,b)=>a===b?0:a>b?-1:1).slice(0,10).reduce((s,v)=>s+v,0n);
  return {owners:owners.size,share:Number((top*1000000n+supply-1n)/supply)/1e6,slot:result.context.slot};
}
