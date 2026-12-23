// Read-only research: detected patterns are evidence for review, not proof of common ownership or fraud.
const n=x=>typeof x==='number'&&Number.isFinite(x);
const positive=x=>n(x)&&x>0;
const share=x=>n(x)&&x>=0&&x<=1?x:null;
const mintLike=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x);
const pct=(before,after)=>positive(before)&&n(after)&&after>=0?100*(before-after)/before:null;
// Only comparable, same-pair reserve/valuation samples. No fill price or direct LP withdrawal proof.
export class LiquidityBook {
  constructor(windowMs=300000){this.windowMs=windowMs;this.items=new Map();}
  observe(report){
    const m=report?.market, ts=report?.ts, mint=report?.mint, source=report?.source;
    if(typeof mint!=='string'||!positive(ts)||!['synthetic','observed-snapshot'].includes(source))return {status:'unavailable',flags:['LIQUIDITY_HISTORY_UNKNOWN']};
    let old=this.items.get(mint);
    if(old&&old.source!==source)return {status:'source-mismatch',flags:['LIQUIDITY_HISTORY_UNKNOWN']};
    if(old&&ts<=old.ts)return {status:'out-of-order',flags:['LIQUIDITY_HISTORY_UNKNOWN']};
    if(!old&&this.items.size>=10000)return {status:'capacity',flags:['LIQUIDITY_HISTORY_UNKNOWN']};
    const points=Array.isArray(m?.poolSnapshots)?m.poolSnapshots.filter(p=>typeof p?.pair==='string'&&typeof p?.quote==='string'&&n(p.liquidityUsd)&&p.liquidityUsd>=0).slice(0,20):[];
    // Do not assume missing index records mean zero liquidity.
    const flags=[], comparisons=[];
    const history=(old?.history??[]).filter(h=>ts-h.ts<=this.windowMs);
    if(m?.status!=='observed'&&!points.length)flags.push('LIQUIDITY_DATA_UNKNOWN');
    if(old?.primary&&m?.pair!==old.primary&&m?.status==='observed')flags.push('PRIMARY_POOL_CHANGED');
    const selected=new Set([old?.primary,m?.pair].filter(Boolean));
    if(old?.primary&&!points.some(p=>p.pair===old.primary))flags.push('PREVIOUS_POOL_UNOBSERVED');
    for(const p of points){
      if(!selected.has(p.pair))continue;
      const candidates=history.filter(h=>h.pair===p.pair&&h.quote===p.quote&&positive(h.liquidityUsd));
      if(!candidates.length)continue;
      // Compare to recent high water mark of exactly this pool, not another pool's USD value.
      const base=candidates.reduce((a,b)=>b.liquidityUsd>a.liquidityUsd?b:a);
      const usdDropPct=pct(base.liquidityUsd,p.liquidityUsd),baseDropPct=pct(base.baseReserve,p.baseReserve),quoteDropPct=pct(base.quoteReserve,p.quoteReserve);
      comparisons.push({pair:p.pair,previousTs:base.ts,elapsedMs:ts-base.ts,previousUsd:base.liquidityUsd,currentUsd:p.liquidityUsd,usdDropPct,baseDropPct,quoteDropPct});
      if(usdDropPct>=25){
        flags.push('RAPID_USD_LIQUIDITY_DROP');
        if(baseDropPct!==null&&quoteDropPct!==null&&baseDropPct>=20&&quoteDropPct>=20)flags.push('BOTH_POOL_RESERVES_DROP');
        else flags.push('WITHDRAWAL_NOT_CONFIRMED');
      }
    }
    if(!comparisons.length)flags.push('LIQUIDITY_BASELINE_UNKNOWN');
    // Retain missing previous primary for a short data outage; allow migration when next pool is observed.
    const primary=m?.status==='observed'?m.pair:old?.primary;
    this.items.set(mint,{source,ts,primary,history:history.concat(points.map(p=>({...p,ts}))).slice(-240)});
    return {status:comparisons.length?'compared':'insufficient-data',flags:[...new Set(flags)],comparisons,
      note:'USD value can decline from price moves; simultaneous reserve decline is suspicious but not direct LP-removal evidence.'};
  }
}
// Provider clusters already hide known CEX/DEX/contracts in the default map calculation.
// The map groups relationships; it cannot establish shared control or malicious intent.
export function bubbleSummary(raw,now,maxAgeMs=600000){
  if(!raw||!Array.isArray(raw.clusters)||!raw.metrics?.supply_stats)return {status:'unavailable'};
  // Provider timestamps are seconds; do not substitute arrival time for missing cache age.
  const ts=n(raw.metadata?.ts_update)?raw.metadata.ts_update*1000:Date.parse(raw.metadata?.dt_update??'');
  if(!positive(ts)||!positive(now)||ts>now||now-ts>maxAgeMs)return {status:'stale-or-unknown',providerTs:positive(ts)?ts:null};
  const stats=raw.metrics.supply_stats,seen=new Set(),clusters=[];
  let invalid=false;
  for(const c of raw.clusters.slice(0,500)){
    if(!Array.isArray(c?.holders)||share(c.share)===null||!Number.isInteger(c.holder_count)||c.holder_count<1){invalid=true;continue;}
    const holders=[...new Set(c.holders.filter(mintLike))].sort();
    // Invalid, duplicated or overlapping cluster members should not be double counted.
    if(holders.length!==c.holder_count||holders.some(w=>seen.has(w))){invalid=true;continue;}
    holders.forEach(w=>seen.add(w));
    if(holders.length<2)continue; // standalone holder is not a connected cluster
    clusters.push({share:c.share,holderCount:holders.length,holders});
  }
  clusters.sort((a,b)=>b.share-a.share);
  const largest=clusters[0]??null;
  const sum=clusters.reduce((a,c)=>a+c.share,0);
  if(sum>1.000001)invalid=true;
  const adjustedTop10=share(stats.top_10_adjusted),freshWalletShare=share(stats.fresh_wallets),bundleShare=share(stats.bundles);
  return {status:invalid||adjustedTop10===null||freshWalletShare===null||bundleShare===null?'partial':'observed',
    providerTs:ts,ageMs:now-ts,largestClusterShare:largest?.share??0,largestClusterHolders:largest?.holderCount??0,
    topClusters:clusters.slice(0,5),clusterCount:clusters.length,adjustedTop10,freshWalletShare,bundleShare,
    note:'Provider-ranked holder clusters; bundles metric is supply in top ten clusters, not confirmed launch-time transaction bundles. Connections do not prove common ownership.'};
}
export function bubbleFlags(b){
  if(b?.status!=='observed')return ['CLUSTER_DATA_UNKNOWN'];
  const out=[];
  if(n(b.largestClusterShare)&&b.largestClusterShare>=.15)out.push('LARGE_CONNECTED_CLUSTER');
  if(n(b.adjustedTop10)&&b.adjustedTop10>=.35)out.push('HIGH_ADJUSTED_CONCENTRATION');
  if(n(b.freshWalletShare)&&b.freshWalletShare>=.25)out.push('HIGH_FRESH_WALLET_SHARE');
  if(n(b.bundleShare)&&b.bundleShare>=.30)out.push('HIGH_LINKED_CLUSTER_SHARE');
  return out;
}
export async function collectBubble(mint,{fetcher=fetch,request=false,enabled=false,apiKey='',clock=Date.now}={}){
  if(!mintLike(mint))throw Error('Invalid Solana mint address');
  if(!request)return {status:'disabled'};
  if(!enabled||!apiKey)return {status:'not-authorized-or-configured'};
  // One base map call (25 credits at time of implementation). No automatic calls, refresh, pagination or payment.
  const url=new URL('https://api.bubblemaps.io/v0/tokens/map/solana/'+mint);
  url.searchParams.set('limit','80');
  url.searchParams.set('return_nodes','false');
  url.searchParams.set('return_relationships','false');
  url.searchParams.set('return_clusters','true');
  try{
    const res=await fetcher(url.toString(),{headers:{'X-ApiKey':apiKey},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!res.ok)return {status:'http-'+res.status};
    const raw=await res.text();
    if(raw.length>2_000_000)return {status:'response-too-large'};
    return bubbleSummary(JSON.parse(raw),clock());
  }catch{return {status:'unavailable'};}
}
export const severeRisk=flags=>Array.isArray(flags)&&flags.some(f=>['BOTH_POOL_RESERVES_DROP','LARGE_CONNECTED_CLUSTER','HIGH_ADJUSTED_CONCENTRATION','HIGH_LINKED_CLUSTER_SHARE','LARGE_VERIFIED_WITHDRAWAL','FUNDED_WALLETS_SELL_NEAR_TIME'].includes(f));
