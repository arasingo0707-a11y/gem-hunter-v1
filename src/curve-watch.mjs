// Read-only cohort. A later board label never changes a prior decision.
import {marketCapUsd} from './engine.mjs';
import {pubkey} from './forensics.mjs';
import {inWatchBand} from './entry-policy.mjs';

export class CurveWatch{
  band=new Map();
  completed=new Map();
  observe(s,r,decisions){
    if(this.completed.has(s.mint)||!pubkey(s.mint)||s.source!=='observed-snapshot'||
       s.venue!=='pump-sol-curve'||s.migrated!==false||s.mayhem!==false||
       !Number.isFinite(s.quoteTs)||!(s.quoteTs>0)||s.ts<s.quoteTs||s.ts-s.quoteTs>30000||
       !Number.isFinite(s.ageMs)||s.ageMs<0)return;
    const cap=marketCapUsd(s,r?.supply);
    if(!inWatchBand(cap))return;
    const record=this.band.get(s.mint)??{ts:s.ts,cap,version:r.version};
    const hunter=decisions.find(d=>d.name==='GEM Avcısı');
    if(hunter?.action==='buy')record.bought=true;
    if(hunter?.reason==='outside boards')record.outside=true;
    if(hunter?.reason==='boards unavailable')record.unavailable=true;
    this.band.set(s.mint,record);
  }
  complete(mints,ts){
    for(const mint of mints){
      if(this.completed.has(mint))continue;
      const record=this.band.get(mint);
      this.completed.set(mint,record&&record.ts<ts?{...record,seenComplete:ts}:null);
    }
  }
  report(){
    const matches=[...this.completed.values()].filter(Boolean);
    return {band:this.band.size,completed:this.completed.size,matched:matches.length,
      bought:matches.filter(x=>x.bought).length,
      outside:matches.filter(x=>x.outside&&!x.bought).length,
      unavailable:matches.filter(x=>x.unavailable&&!x.bought).length};
  }
}
export function formatCurveWatch(w){
  return ['Eğri açıkken 10–20 bin $ • Tüm kayıtlar • '+w.band+' farklı coin',
    'V1.15 ortak listede tamamlandı işareti '+w.completed+' • Önceden bu aralıkta görülen '+w.matched,
    'Eşleşenlerde GEM Avcısı • Aralıkta sanal alım '+w.bought+' • Alınmayanlarda en az bir kez liste dışı '+w.outside+' • Liste teyidi eksik '+w.unavailable,
    'Ret nedenleri örtüşebilir. Görülmeyen fiyatlar bilinmiyor.'].join('\n');
}
