// Research signals only: no order endpoints.
import {LiquidityBook,collectBubble,bubbleFlags,severeRisk} from './risk-context.mjs';
import {analyzeEvidence} from './forensics.mjs';
export const WSOL='So11111111111111111111111111111111111111112';
export const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const n=x=>typeof x==='number'&&Number.isFinite(x);
const nonneg=x=>n(x)&&x>=0?x:null;
const price=x=>typeof x==='string'&&x.trim()!==''&&Number.isFinite(Number(x))&&Number(x)>0?Number(x):null;
const metric=x=>n(x)?x:null;
export function validMint(x){return typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);}
export function marketSummary(mint,pairs,quoteMint=null){
  if(!validMint(mint)||!Array.isArray(pairs))return {status:'unavailable'};
  // Only the exact Solana base token. Do not invert price or add overlapping pools.
  const poolSnapshots=pairs.filter(p=>p?.chainId==='solana'&&p.baseToken?.address===mint&&
    (!quoteMint||p.quoteToken?.address===quoteMint)&&validMint(p.pairAddress)&&validMint(p.quoteToken?.address)&&
    n(p.liquidity?.usd)&&p.liquidity.usd>=0)
    .map(p=>({pair:p.pairAddress,quote:p.quoteToken.address,liquidityUsd:p.liquidity.usd,
      baseReserve:nonneg(p.liquidity.base),quoteReserve:nonneg(p.liquidity.quote)}))
    .sort((a,b)=>b.liquidityUsd-a.liquidityUsd).slice(0,20);
  const eligible=pairs.filter(p=>p?.chainId==='solana'&&p.baseToken?.address===mint&&
    (!quoteMint||p.quoteToken?.address===quoteMint)&&validMint(p.pairAddress)&&
    n(p.liquidity?.usd)&&p.liquidity.usd>0&&price(p.priceUsd)!==null)
    .sort((a,b)=>b.liquidity.usd-a.liquidity.usd);
  if(!eligible.length)return {status:'no-indexed-pool',poolSnapshots};
  const p=eligible[0], buys=nonneg(p.txns?.m5?.buys),sells=nonneg(p.txns?.m5?.sells);
  return {status:'observed',pair:p.pairAddress,dex:typeof p.dexId==='string'?p.dexId.slice(0,80):null,
    priceUsd:price(p.priceUsd),liquidityUsd:p.liquidity.usd,marketCap:nonneg(p.marketCap),
    volume5mUsd:nonneg(p.volume?.m5),volume1hUsd:nonneg(p.volume?.h1),
    buys5m:buys,sells5m:sells,buyShare5m:buys!==null&&sells!==null&&buys+sells>0?buys/(buys+sells):null,
    change5mPct:metric(p.priceChange?.m5),change1hPct:metric(p.priceChange?.h1),
    activeBoosts:nonneg(p.boosts?.active),poolCount:eligible.length,poolSnapshots,
    caveat:'Largest indexed base pool; not executable quote or independently confirmed liquidity.'};
}
const base58='[1-9A-HJ-NP-Za-km-z]';
export function socialSummary(mint,response,now){
  if(!validMint(mint)||!response||!n(now))return {status:'unavailable'};
  // API errors with absent data are not zero interest.
  if(response.errors?.length||(!Array.isArray(response.data)&&response.meta?.result_count!==0))return {status:'unavailable'};
  const exact=new RegExp('(?<!'+base58+')'+mint+'(?!'+base58+')');
  const rows=response.data??[],ids=new Set(),authors=new Set(),texts=new Set(),freshAuthors=new Set();
  let posts=0,recent=0,earlier=0,repeated=0,engagement=0,missing=0,riskWords=0;
  for(const p of rows){
    const t=Date.parse(p?.created_at??'');
    if(typeof p?.id!=='string'||ids.has(p.id)||!n(t)||t<=now-3600000||t>now||
       typeof p.text!=='string'||!exact.test(p.text))continue;
    ids.add(p.id);posts++;
    if(/\b(rug(?:pull)?|honeypot|scam|fake)\b|dolandırıcılık|sahte/iu.test(p.text))riskWords++;
    if(typeof p.author_id==='string'&&p.author_id){authors.add(p.author_id);if(t>now-900000)freshAuthors.add(p.author_id);}else missing++;
    const normalized=p.text.toLowerCase().replace(/https?:\/\/\S+/g,' ').replace(/@[a-z0-9_]+/g,' ').replace(/\s+/g,' ').trim();
    if(texts.has(normalized))repeated++;else texts.add(normalized);
    if(t>now-900000)recent++;else earlier++;
    for(const key of ['like_count','retweet_count','reply_count','quote_count']){
      const x=nonneg(p.public_metrics?.[key]);if(x!==null)engagement+=x;
    }
  }
  const truncated=!!response.meta?.next_token;
  const complete=!truncated&&missing===0;
  return {status:complete?'observed':'partial',sampledPosts:posts,uniqueAuthors:authors.size,
    recent15mPosts:recent,previous45mPosts:earlier,recentAuthors:freshAuthors.size,
    // Unavailable if prior window has no baseline or API results are truncated.
    attentionRatio:complete&&earlier>=3?recent/(earlier/3):null,
    duplicateTextShare:posts?repeated/posts:null,engagementTotal:engagement,
    truncated,missingAuthorCount:missing,riskKeywordPosts:riskWords,
    caveat:'Exact mint mentions in sampled hour; engagement, repeated text and authors are not proof of organic demand.'};
}
export function contextFlags(market,sol,social){
  const flags=[];
  if(market?.status!=='observed')flags.push('MARKET_UNKNOWN');
  else{
    if(n(market.liquidityUsd)&&market.liquidityUsd<5000)flags.push('THIN_INDEXED_LIQUIDITY');
    if(n(market.change5mPct)&&market.change5mPct<=-15)flags.push('SHARP_PRICE_DROP');
    if(n(market.buyShare5m)&&market.buyShare5m<.35)flags.push('SELL_PRESSURE');
    if(n(market.activeBoosts)&&market.activeBoosts>0)flags.push('PAID_VISIBILITY');
  }
  if(sol?.status!=='observed')flags.push('SOL_CONTEXT_UNKNOWN');
  else if(n(sol.change1hPct)&&sol.change1hPct<=-3)flags.push('SOL_WEAKNESS');
  if(social?.status!=='observed')flags.push('SOCIAL_UNKNOWN_OR_PARTIAL');
  else{
    if(n(social.riskKeywordPosts)&&social.riskKeywordPosts>=2)flags.push('RISK_KEYWORD_MENTIONS');
    if(social.sampledPosts>=5&&social.duplicateTextShare>=.4)flags.push('REPETITIVE_PROMOTION');
    if(social.sampledPosts>=5&&social.uniqueAuthors/social.sampledPosts<.4)flags.push('CONCENTRATED_POSTING');
    if(n(social.attentionRatio)&&social.attentionRatio>=2&&social.recentAuthors>=3)flags.push('RISING_ATTENTION');
    if(n(social.attentionRatio)&&social.attentionRatio<=.4)flags.push('FADING_ATTENTION');
  }
  return flags;
}
async function json(url,fetcher,headers={}){
  try{
    const r=await fetcher(url,{headers,signal:AbortSignal.timeout(10000),redirect:'error'});
    if(!r.ok)return {ok:false,status:'http-'+r.status};
    const raw=await r.text();
    if(raw.length>2_000_000)return {ok:false,status:'response-too-large'};
    return {ok:true,data:JSON.parse(raw)};
  }catch{return {ok:false,status:'unavailable'};}
}
// Called manually by CLI, or later by a bounded, separately authorized position monitor.
// X can bill per retrieved resource. A bearer token alone NEVER enables it.
export async function collectContext(mint,{fetcher=fetch,now=Date.now(),requestX=false,xEnabled=false,xToken='',requestBubble=false,bubbleEnabled=false,bubbleKey='',clock=Date.now}={}){
  if(!validMint(mint))throw Error('Invalid Solana mint address');
  const poolUrl='https://api.dexscreener.com/token-pairs/v1/solana/';
  const [gem,sol]=await Promise.all([json(poolUrl+mint,fetcher),json(poolUrl+WSOL,fetcher)]);
  const market=gem.ok?marketSummary(mint,gem.data):{status:gem.status};
  const solMarket=sol.ok?marketSummary(WSOL,sol.data,USDC):{status:sol.status};
  let social={status:'disabled'};
  if(requestX){
    if(!xEnabled||!xToken)social={status:'not-authorized-or-configured'};
    else{
      const url=new URL('https://api.x.com/2/tweets/search/recent');
      // One bounded search, no pagination/retries. Exclude retweets; post-filter exact CA.
      url.searchParams.set('query','"'+mint+'" -is:retweet');
      url.searchParams.set('start_time',new Date(now-3600000).toISOString());
      url.searchParams.set('max_results','30');
      url.searchParams.set('post.fields','created_at,author_id,public_metrics');
      const r=await json(url.toString(),fetcher,{Authorization:'Bearer '+xToken});
      social=r.ok?socialSummary(mint,r.data,now):{status:r.status};
    }
  }
  const bubble=await collectBubble(mint,{fetcher,request:requestBubble,enabled:bubbleEnabled,apiKey:bubbleKey,clock});
  return {type:'context',source:'observed-snapshot',ts:Math.max(now,clock()),mint,market,sol:solMarket,social,bubble,
    flags:[...contextFlags(market,solMarket,social),...bubbleFlags(bubble)],
    note:'Research only. Not a safety audit, price quote, sentiment prediction or order instruction.'};
}
// Chronological replay may consume context known at the decision time only.
export class ContextBook{
  constructor(maxAgeMs=300000){this.maxAgeMs=maxAgeMs;this.items=new Map();this.forensics=new Map();this.liquidity=new LiquidityBook();}
  add(r){
    if(r?.type!=='context'||typeof r.mint!=='string'||!n(r.ts)||!['synthetic','observed-snapshot'].includes(r.source))return false;
    const previous=this.items.get(r.mint);
    if(previous&&r.ts<=previous.ts)return false;
    if(!previous&&this.items.size>=10000)return false;
    // Recompute flags; never trust incoming advisory labels.
    const liquidity=this.liquidity.observe(r);
    const b=r.bubble;
    const clusterValid=b?.status==='observed'&&n(b.providerTs)&&b.providerTs<=r.ts&&r.ts-b.providerTs<=600000;
    // A free market-only refresh is not evidence a recently observed cluster vanished.
    const keepPrevious=!clusterValid&&previous?.source===r.source&&n(previous.clusterTs)&&r.ts-previous.clusterTs<=600000;
    const clusterFlags=clusterValid?bubbleFlags(b):keepPrevious?previous.clusterFlags:bubbleFlags(null);
    this.items.set(r.mint,{ts:r.ts,source:r.source,
      flags:[...contextFlags(r.market,r.sol,r.social),...liquidity.flags,...clusterFlags],
      liquidity,clusterFlags,clusterTs:clusterValid?b.providerTs:keepPrevious?previous.clusterTs:null,
      marketStatus:r.market?.status??'unknown',socialStatus:r.social?.status??'unknown'});
    return true;
  }
  addForensics(r){
    if(r?.type!=='forensics'||typeof r.mint!=='string'||!n(r.ts)||!['synthetic','observed-snapshot'].includes(r.source))return false;
    const old=this.forensics.get(r.mint);
    if(old&&(old.source!==r.source||r.ts<=old.ts))return false;
    if(!old&&this.forensics.size>=10000)return false;
    const list=x=>Array.isArray(x)?x.slice(0,100):[];
    const funding=[...list(r.sharedFunders).flatMap(g=>list(g?.transfers)),...list(r.creatorFunding)];
    const e=analyzeEvidence({sales:list(r.sales),funding,withdrawals:list(r.withdrawals),migrations:list(r.migrations),creator:r.creator},r.ts);
    const flags=r.status==='bounded-sample'?e.flags:['ONCHAIN_SAMPLE_UNKNOWN'];
    this.forensics.set(r.mint,{ts:r.ts,source:r.source,flags,status:r.status,coverage:r.coverage});return true;
  }
  at(mint,ts,source){
    const x=this.items.get(mint),f=this.forensics.get(mint);
    const fresh=r=>r&&r.source===source&&ts>=r.ts&&ts-r.ts<=this.maxAgeMs;
    if(!fresh(x)&&!fresh(f))return {status:'unknown-or-stale',flags:[]};
    const flags=fresh(x)?(x.clusterTs!==null&&ts-x.clusterTs>600000?
      [...x.flags.filter(z=>!x.clusterFlags.includes(z)),'CLUSTER_DATA_UNKNOWN']:x.flags):[];
    const merged=[...new Set([...flags,...(fresh(f)?f.flags:[])])];
    return {...(fresh(x)?x:{}),status:'available',ageMs:ts-Math.max(fresh(x)?x.ts:0,fresh(f)?f.ts:0),
      flags:merged,forensics:fresh(f)?f:null,riskBlock:severeRisk(merged)};
  }
}
