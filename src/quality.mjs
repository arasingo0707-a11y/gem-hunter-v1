// Counters are process-local. No endpoint, address, transaction or RPC body is logged here.
export class RpcStats {
  methods={};
  outcomes={};
  calls=0;
  totalMs=0;
  slowestMs=0;
  record(method,outcome,ms){
    this.calls++;
    this.outcomes[outcome]=(this.outcomes[outcome]??0)+1;
    const row=this.methods[method]??={calls:0,failures:0,ms:0};
    row.calls++;row.ms+=ms;
    if(outcome!=='ok')row.failures++;
    this.totalMs+=ms;this.slowestMs=Math.max(this.slowestMs,ms);
  }
  report(){
    return {calls:this.calls,outcomes:{...this.outcomes},meanMs:Math.round(this.totalMs/(this.calls||1)),
      slowestMs:this.slowestMs,methods:Object.fromEntries(Object.entries(this.methods).map(([key,r])=>
        [key,{calls:r.calls,failures:r.failures,meanMs:Math.round(r.ms/r.calls)}]))};
  }
}

export function explainSkip(s,decision,config,measured,history){
  const risk=s.risk??{},observed=[],unknown=[];
  const check=(value,flag)=>{if(value===false)observed.push(flag);else if(value!==true)unknown.push(flag);};
  if(decision.reason==='outside boards')observed.push('outsideBoards');
  else if(decision.reason==='boards unavailable')unknown.push('missingBoards');
  else if(decision.reason==='mcap below floor')observed.push('lowCap');
  else if(decision.reason==='mcap unavailable')unknown.push('missingCap');
  else if(decision.reason==='risk unknown/high'){
    check(risk.mintAuthorityDisabled,'mint');
    check(risk.freezeAuthorityDisabled,'freeze');
    check(risk.supportedTokenProgram,'program');
    if(!Number.isFinite(risk.top10Share)||risk.top10Share<0||risk.top10Share>1)unknown.push('share');
    else if(risk.top10Share>config.maxTop10Share){
      if(measured)observed.push(config.maxTop10Share===.49?'top10v115':'top10');
      else unknown.push(config.maxTop10Share===.49?'upperv115':'upper');
    }
    if(risk.creatorDump===true)observed.push('creator');
    else if(risk.creatorDump!==false&&!(config.hunter&&risk.creatorDump==null&&!s.activity))unknown.push(history||'history');
  }else if(decision.reason==='adverse flow/liquidity'){
    if(!Number.isFinite(s.realSol))unknown.push('reserve');
    else if(s.realSol<config.minLiquiditySol)observed.push('thin');
    if(s.mevRisk===true||(config.hunter&&(s.volatility>.10||s.activity?.sellSol>2*s.activity?.buySol)))observed.push('flow');
    else if(!config.hunter&&s.mevRisk!==false)unknown.push(s.volatility==null?'comparison':'flow');
  }else if(['missing price','stale quote','invalid quote inputs','unverified source'].includes(decision.reason)){
    unknown.push('quote');
  }
  return {observed,unknown,reserve:s.realSol,share:risk.top10Share,measured,
    comparisonReady:Number.isFinite(s.volatility),activityReady:!!s.activity,group:observed.length?(unknown.length?'mixed':'observed'):unknown.length?'unknown':'other'};
}
