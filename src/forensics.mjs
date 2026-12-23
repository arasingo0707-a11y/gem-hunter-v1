// Read-only Solana RPC forensics. Never signs, sends, or builds orders.
// Pinned Pump public IDLs: pump.json 62c20458667fe0f1e86bebb683ecb39984dd60b0,
// pump_amm.json d907b16a91f035aeb3c3182bfa0972a91bf23a86 (2026-12-23).
export const PUMP='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const AMM='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const SYSTEM='11111111111111111111111111111111';
export const RPC_URL='https://api.mainnet-beta.solana.com';
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const n=x=>typeof x==='number'&&Number.isFinite(x);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function decode58(s){
  if(typeof s!=='string'||!s.length||s.length>4096)throw Error('bad base58');
  let b=0n;for(const c of s){const i=B58.indexOf(c);if(i<0)throw Error('bad base58');b=b*58n+BigInt(i);}
  const tail=[];while(b){tail.unshift(Number(b&255n));b>>=8n;}
  const zeros=s.match(/^1*/)[0].length;return Buffer.from([...Array(zeros).fill(0),...tail]);
}
export function encode58(bytes){
  let v=0n;for(const b of bytes)v=v*256n+BigInt(b);
  let out='';while(v){out=B58[Number(v%58n)]+out;v/=58n;}
  let i=0;while(i<bytes.length&&bytes[i]===0)i++;
  return '1'.repeat(i)+out;
}
export function pubkey(x){try{return typeof x==='string'&&x.length>=32&&x.length<=44&&decode58(x).length===32;}catch{return false;}}
const sigOK=x=>{try{return typeof x==='string'&&x.length<=88&&decode58(x).length===64;}catch{return false;}};
const disc=bytes=>Buffer.from(bytes).toString('hex');
const SELL=disc([51,230,133,164,1,127,131,173]),SELL2=disc([93,246,130,60,231,233,64,178]);
const WITHDRAW=disc([183,18,70,156,148,109,161,34]),POOL=disc([241,154,109,4,17,177,109,188]);
const CURVE=disc([23,183,248,55,96,216,172,96]);
const MIGRATE=disc([155,234,231,146,236,158,162,30]),MIGRATE2=disc([187,203,18,31,206,237,254,41]);
// Decode the stable prefix of the documented Pool Borsh layout; don't guess trailing fields.
export function verifyPool(address,account,mint){
  if(!pubkey(address)||!pubkey(mint)||account?.owner!==AMM||account.executable!==false||
    !Array.isArray(account.data)||account.data[1]!=='base64')return null;
  const b=Buffer.from(account.data[0]??'','base64');
  if(b.length<203||b.subarray(0,8).toString('hex')!==POOL)return null;
  const key=o=>encode58(b.subarray(o,o+32));
  const out={address,creator:key(11),baseMint:key(43),quoteMint:key(75),lpMint:key(107),baseVault:key(139),quoteVault:key(171)};
  if(out.baseMint!==mint||new Set([out.baseMint,out.quoteMint,out.lpMint,out.baseVault,out.quoteVault]).size!==5)return null;
  if(b.length>=243){const k=key(211);if(k!==SYSTEM)out.coinCreator=k;}
  return out;
}
// Creator recorded in current BondingCurve state. Only called for a curve linked to
// the exact mint by a successfully decoded sell; not assumed to be original deployer.
export function curveCreator(account){
  if(account?.owner!==PUMP||account.executable!==false||!Array.isArray(account.data)||account.data[1]!=='base64')return null;
  const b=Buffer.from(account.data[0]??'','base64');
  if(b.length<81||b.subarray(0,8).toString('hex')!==CURVE)return null;
  const k=encode58(b.subarray(49,81));return k!==SYSTEM?k:null;
}
const keyOf=x=>typeof x==='string'?x:x?.pubkey;
function txInfo(tx,expectedSignature){
  if(!tx||tx.meta?.err!==null||!n(tx.blockTime)||!Array.isArray(tx.transaction?.message?.accountKeys)||
    !sigOK(expectedSignature)||tx.transaction.signatures?.[0]!==expectedSignature)return null;
  const keys=tx.transaction.message.accountKeys.map(keyOf);
  const signers=new Set(tx.transaction.message.accountKeys.filter(a=>a?.signer===true).map(keyOf));
  const top=tx.transaction.message.instructions??[];
  if(!Array.isArray(top))return null;
  const inner=Array.isArray(tx.meta.innerInstructions)?tx.meta.innerInstructions.flatMap(i=>Array.isArray(i.instructions)?i.instructions:[]):[];
  return {keys,signers,top,all:[...top,...inner],tx,signature:expectedSignature,ts:tx.blockTime*1000};
}
function amount(x){try{const a=x?.uiTokenAmount?.amount;return typeof a==='string'&&/^\d{1,40}$/.test(a)?BigInt(a):null;}catch{return null;}}
function balances(info,account,mint){
  const i=info.keys.indexOf(account);
  if(i<0||!Array.isArray(info.tx.meta.preTokenBalances)||!Array.isArray(info.tx.meta.postTokenBalances))return null;
  const pre=info.tx.meta.preTokenBalances.find(x=>x.accountIndex===i&&x.mint===mint);
  const post=info.tx.meta.postTokenBalances.find(x=>x.accountIndex===i&&x.mint===mint);
  const a=amount(pre),b=amount(post);
  if(a===null||b===null)return null;
  return {pre:a,post:b,delta:b-a,owner:pre.owner??post.owner??null};
}
const dropPct=b=>b&&b.pre>0n&&b.delta<0n?Number((-b.delta*10000n)/b.pre)/100:null;
function parsedIx(ix){
  try{const b=decode58(ix?.data);if(b.length<8||!Array.isArray(ix.accounts))return null;return {program:ix.programId,disc:b.subarray(0,8).toString('hex'),accounts:ix.accounts,data:b};}catch{return null;}
}
// Counts a sale only with the official program/discriminator + exact base mint + signer
// + observed loss of user tokens and increase in the named pool/curve vault.
export function inspectTransaction(tx,signature,mint,pool=null){
  const i=txInfo(tx,signature);if(!i||!pubkey(mint))return {sales:[],withdrawals:[],migrations:[]};
  const sales=[],withdrawals=[],migrations=[],seen=new Set();
  for(const raw of i.all){
    const x=parsedIx(raw);if(!x)continue;const a=x.accounts;
    if(x.program===PUMP&&[MIGRATE,MIGRATE2].includes(x.disc)&&a[2]===mint){
      if(!migrations.length)migrations.push({signature,ts:i.ts,curve:a[x.disc===MIGRATE?3:4],pool:a[x.disc===MIGRATE?9:10]});
      continue;
    }
    if((x.program===PUMP||x.program===AMM)&&[SELL,SELL2].includes(x.disc)){
      let base,user,userToken,vault,venue,pair;
      if(x.program===AMM){[pair,user,,base,,userToken,,vault]=a;venue='pumpswap';}
      else if(x.disc===SELL){[,,base,pair,vault,userToken,user]=a;venue='pump-curve';}
      else{base=a[1];pair=a[10];vault=a[11];user=a[13];userToken=a[14];venue='pump-curve';}
      if(base!==mint||!pubkey(user)||!i.signers.has(user)||!pubkey(pair)||!pubkey(userToken)||!pubkey(vault)||userToken===vault)continue;
      const u=balances(i,userToken,mint),v=balances(i,vault,mint);
      if(!u||!v||u.owner!==user||u.delta>=0n||v.delta<=0n)continue;
      const k=user+':'+mint;if(seen.has(k))continue;seen.add(k);
      sales.push({signature,ts:i.ts,wallet:user,venue,pair,netTokenDecreaseRaw:(-u.delta).toString()});
    }
    if(x.program===AMM&&x.disc===WITHDRAW&&pool&&!withdrawals.length&&x.data.length>=16){
      // Require verified pool account prefix, exact vaults/mints, signer and net reserve deltas.
      if(a[0]!==pool.address||a[3]!==mint||a[4]!==pool.quoteMint||a[5]!==pool.lpMint||
        a[9]!==pool.baseVault||a[10]!==pool.quoteVault||!i.signers.has(a[2])||x.data.readBigUInt64LE(8)===0n)continue;
      const b=balances(i,pool.baseVault,mint),q=balances(i,pool.quoteVault,pool.quoteMint),lp=balances(i,a[8],pool.lpMint);
      if(!b||!q||!lp||lp.owner!==a[2]||b.delta>=0n||q.delta>=0n||lp.delta>=0n)continue;
      withdrawals.push({signature,ts:i.ts,pool:pool.address,wallet:a[2],baseDropPct:dropPct(b),quoteDropPct:dropPct(q),
        baseNetOutRaw:(-b.delta).toString(),quoteNetOutRaw:(-q.delta).toString(),lpNetDecreaseRaw:(-lp.delta).toString()});
    }
  }
  return {sales,withdrawals,migrations};
}
// Direct, top-level, signed native SOL transfers only. Dust or rent/account creation not counted.
export function inspectFunding(tx,signature,wallet){
  const i=txInfo(tx,signature);if(!i||!pubkey(wallet))return [];
  const out=[];
  for(const ix of i.top){
    const p=ix?.parsed,info=p?.info;
    if(ix.programId!==SYSTEM||p?.type!=='transfer'||info?.destination!==wallet||info.source===wallet||
      !pubkey(info.source)||!i.signers.has(info.source)||!Number.isSafeInteger(info.lamports)||info.lamports<10_000_000)continue;
    out.push({signature,ts:i.ts,funder:info.source,wallet,lamports:info.lamports});
  }
  return out;
}
export function analyzeEvidence({sales=[],funding=[],withdrawals=[],migrations=[],creator=null},now,excluded=[]){
  const since=now-15*60000;
  const recent=sales.filter(x=>n(x.ts)&&x.ts>=since&&x.ts<=now&&pubkey(x.wallet)&&sigOK(x.signature));
  const sorted=[...recent].sort((a,b)=>a.ts-b.ts);
  let burst=[];
  for(let k=0;k<sorted.length;k++){
    const group=sorted.slice(k).filter(x=>x.ts-sorted[k].ts<=60000);
    const distinct=[...new Map(group.map(x=>[x.wallet,x])).values()];
    if(distinct.length>burst.length)burst=distinct;
  }
  const funders=new Map();
  for(const f of funding){
    if(!pubkey(f.funder)||!pubkey(f.wallet)||f.funder===f.wallet||excluded.includes(f.funder)||!sigOK(f.signature)||!n(f.ts)||f.ts<now-86400000||f.ts>now||
      !Number.isSafeInteger(f.lamports)||f.lamports<10000000)continue;
    if(!funders.has(f.funder))funders.set(f.funder,new Map());
    const peers=funders.get(f.funder);
    if(!peers.has(f.wallet)||f.ts<peers.get(f.wallet).ts)peers.set(f.wallet,f);
  }
  const shared=[...funders.entries()].filter(([,w])=>w.size>=2).map(([funder,w])=>({funder,transfers:[...w.values()]}));
  const linkedBursts=[];
  // Correlate even when a different, larger unlinked burst exists.
  for(const group of shared){
    const byWallet=new Map(group.transfers.map(f=>[f.wallet,f]));
    const eligible=sorted.filter(x=>byWallet.has(x.wallet)&&byWallet.get(x.wallet).ts<=x.ts);
    let best=[];
    for(let k=0;k<eligible.length;k++){
      const xs=[...new Map(eligible.slice(k).filter(x=>x.ts-eligible[k].ts<=60000).map(x=>[x.wallet,x])).values()];
      if(xs.length>best.length)best=xs;
    }
    if(best.length>=2)linkedBursts.push({funder:group.funder,sales:best,transfers:group.transfers.filter(f=>best.some(s=>s.wallet===f.wallet))});
  }
  const creatorFunding=pubkey(creator)?funding.filter(f=>f.funder===creator&&
    !excluded.includes(creator)&&sigOK(f.signature)&&Number.isSafeInteger(f.lamports)&&f.lamports>=10000000&&
    n(f.ts)&&f.ts>=now-86400000&&recent.some(s=>s.wallet===f.wallet&&f.ts<=s.ts)):[];
  const creatorShared=pubkey(creator)?shared.filter(g=>g.transfers.some(f=>f.wallet===creator)&&
    g.transfers.some(f=>recent.some(s=>s.wallet===f.wallet&&s.wallet!==creator&&f.ts<=s.ts))):[];
  const recentWithdrawals=withdrawals.filter(x=>n(x.ts)&&x.ts>=since&&x.ts<=now&&sigOK(x.signature));
  const flags=[];
  if(shared.length)flags.push('SHARED_DIRECT_SOL_FUNDER');
  if(burst.length>=3)flags.push('NEAR_TIME_MULTI_WALLET_SELLS');
  if(linkedBursts.length)flags.push('FUNDED_WALLETS_SELL_NEAR_TIME');
  if(creatorFunding.length||creatorShared.length)flags.push('CREATOR_FUNDING_LINK');
  if(recentWithdrawals.length)flags.push('OBSERVED_PUMPSWAP_WITHDRAWAL');
  if(recentWithdrawals.some(x=>x.baseDropPct>=20&&x.quoteDropPct>=20))flags.push('LARGE_VERIFIED_WITHDRAWAL');
  if(migrations.some(x=>n(x.ts)&&x.ts>=since&&x.ts<=now))flags.push('OBSERVED_PUMP_MIGRATION');
  return {flags,sales:recent,largestBurst:burst,sharedFunders:shared,linkedBursts,creatorFunding,creatorShared,withdrawals:recentWithdrawals,migrations:migrations.filter(x=>n(x.ts)&&x.ts>=since&&x.ts<=now)};
}
// Hard-bounded read-only RPC client. No retries; throttle calls to respect public RPC.
export class RpcReader{
  constructor({fetcher=fetch,delayMs=350,maxCalls=36,url=RPC_URL,stats=null}={}){
    if(url!==RPC_URL)throw Error('Only the public mainnet endpoint is enabled');
    this.stats=stats;this.fetcher=fetcher;this.delayMs=delayMs;this.maxCalls=Math.min(36,Math.max(1,maxCalls));this.calls=0;this.errors=0;this.last=0;this.stopped=false;this.started=Date.now();
  }
  async call(method,params){
    if(this.stopped||this.calls>=this.maxCalls||Date.now()-this.started>45000||this.errors>=3)return null;
    if(!['getAccountInfo','getSignaturesForAddress','getTransaction','getMultipleAccounts','getBlockTime','getProgramAccounts'].includes(method))throw Error('Unapproved RPC method');
    if(this.delayMs>0)await sleep(Math.max(0,this.delayMs-(Date.now()-this.last)));
    this.last=Date.now();
    const started=this.last,id=++this.calls;
    let outcome='network';
    try{
      const res=await this.fetcher(RPC_URL,{method:'POST',headers:{'content-type':'application/json'},redirect:'error',
        signal:AbortSignal.timeout(8000),body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
      if(!res.ok){
        outcome=res.status===429?'limited':res.status===403?'forbidden':'http';
        if(res.status===429||res.status===403)this.stopped=true;
        return null;
      }
      const raw=await res.text();
      outcome='invalid';
      if(raw.length>3_000_000)return null;
      const x=JSON.parse(raw);
      if(x?.id!==id)return null;
      if(x.error){outcome='rpc';return null;}
      if(!Object.hasOwn(x,'result'))return null;
      if(x.result===null){outcome='empty';return null;}
      outcome='ok';
      return x.result;
    }catch(error){
      if(error?.name==='TimeoutError'||error?.name==='AbortError')outcome='timeout';
      return null;
    }finally{
      if(outcome!=='ok'&&outcome!=='empty')this.errors++;
      this.stats?.record(method,outcome,Math.max(0,Date.now()-started));
    }
  }
  async signatures(address,limit,before){
    const options={limit,commitment:'finalized'};
    if(before!==undefined)options.before=before;
    return this.call('getSignaturesForAddress',[address,options]);
  }
  async transaction(sig){return this.call('getTransaction',[sig,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);}
}
export async function collectForensics(mint,{poolAddress=null,wallets=[],excluded=[],reader=new RpcReader(),clock=Date.now}={}){
  if(!pubkey(mint)||poolAddress!==null&&!pubkey(poolAddress)||wallets.some(w=>!pubkey(w))||wallets.length>4)throw Error('Invalid mint/pool/wallet selection');
  const start=clock(), scanned=new Map(), sales=[],withdrawals=[],migrations=[],funding=[];
  let pool=null,missingTx=0,signatureLists=0,limitedLists=0,scannedWallets=0;
  if(poolAddress){
    const r=await reader.call('getAccountInfo',[poolAddress,{encoding:'base64',commitment:'finalized'}]);
    pool=verifyPool(poolAddress,r?.value,mint);
  }
  const addresses=pool?[pool.address,mint]:[mint];
  const marketSigs=new Map();
  for(const address of addresses){
    const rows=await reader.signatures(address,12);
    if(!Array.isArray(rows))continue;signatureLists++;if(rows.length>=12)limitedLists++;
    for(const r of rows)if(sigOK(r?.signature)&&r.err===null&&n(r.blockTime)&&r.blockTime*1000>=start-900000&&r.blockTime*1000<=start)marketSigs.set(r.signature,r.blockTime);
  }
  const selected=[...marketSigs.entries()].sort((a,b)=>b[1]-a[1]).slice(0,12);
  for(const [sig] of selected){
    const tx=await reader.transaction(sig);scanned.set(sig,tx);if(!tx){missingTx++;continue;}
    const x=inspectTransaction(tx,sig,mint,pool);sales.push(...x.sales);withdrawals.push(...x.withdrawals);migrations.push(...x.migrations);
  }
  let creator=pool?.coinCreator??null,creatorSource=creator?'current-pumpswap-coin-creator':null;
  if(!creator){
    const curve=sales.find(x=>x.venue==='pump-curve')?.pair;
    if(curve){const a=await reader.call('getAccountInfo',[curve,{encoding:'base64',commitment:'finalized'}]);
      creator=curveCreator(a?.value);if(creator)creatorSource='current-bonding-curve-creator';}
  }
  const requested=[...new Set([...wallets,...(creator?[creator]:[]),...sales.map(x=>x.wallet)])].slice(0,4);
  for(const w of requested){
    const rows=await reader.signatures(w,4);if(!Array.isArray(rows))continue;
    scannedWallets++;signatureLists++;if(rows.length>=4)limitedLists++;
    for(const r of rows){
      if(!sigOK(r?.signature)||r.err!==null||!n(r.blockTime)||r.blockTime*1000<start-86400000||r.blockTime*1000>start)continue;
      let tx=scanned.get(r.signature);
      if(!scanned.has(r.signature)){tx=await reader.transaction(r.signature);scanned.set(r.signature,tx);if(!tx)missingTx++;}
      if(tx)funding.push(...inspectFunding(tx,r.signature,w));
    }
  }
  const ts=clock(),e=analyzeEvidence({sales,funding,withdrawals,migrations,creator},ts,excluded);
  return {type:'forensics',source:'observed-snapshot',mint,ts,status:signatureLists&&[...scanned.values()].some(Boolean)?'bounded-sample':'unknown',
    creator,creatorSource,poolStatus:pool?'verified-current-pumpswap-pool':poolAddress?'pool-unverified':'pool-not-supplied',
    coverage:{rpcCalls:reader.calls,rpcErrors:reader.errors,signatureLists,limitedLists,marketTxCandidates:marketSigs.size,marketTxSelected:selected.length,
      transactionsFetched:[...scanned.values()].filter(Boolean).length,missingTx,walletsRequested:requested.length,walletsScanned:scannedWallets},
    ...e,note:'Finalized public RPC bounded sample. Near-time sales/shared senders are not proof of collusion; no negative guarantee. Withdrawal detection covers verified PumpSwap pools only.'};
}
