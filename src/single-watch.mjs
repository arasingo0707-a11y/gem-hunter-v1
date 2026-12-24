// Observations only. Never create orders, reprice a fill or request a quote.
import {boardStatus} from './boards.mjs';
const minute=60_000;
const date=ts=>new Date(ts).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'});
const group=source=>source==='movers'?'Hareketliler':'Popülerler';
const ratio=n=>n.toLocaleString('tr-TR',{maximumFractionDigits:3})+'x';

export class SingleWatch{
  records=new Map();
  legacy=new Map();
  bought=new Set();
  scan(row){
    for(const {mint,source} of row.singles){
      if(!this.records.has(mint))this.records.set(mint,{mint,source,ts:row.ts,bought:this.bought.has(mint)});
    }
  }
  observe(s,r,decisions){
    const hunter=decisions.find(d=>d.name==='GEM Avcısı');
    const {mint,ts}=s;
    if(hunter?.action==='buy')this.bought.add(mint);
    // V1.15 scans stored counts only. A separate on-chain observation
    // with both flags can still identify a single-list rejection.
    if(r?.version===115&&hunter?.reason==='outside boards'){
      const source=boardStatus(r.boards,mint,ts,116);
      if((source==='movers'||source==='trending')&&!this.legacy.has(mint)){
        this.legacy.set(mint,{mint,source,ts,legacy:true,bought:this.bought.has(mint)});
      }
    }
    this.update(this.legacy.get(mint),s);
    this.update(this.records.get(mint),s);
  }
  update(p,s){
    const {mint,ts,quoteTs}=s;
    if(!p)return;
    if(this.bought.has(mint))p.bought=true;
    if(s.source!=='observed-snapshot'||s.venue!=='pump-sol-curve'||s.migrated!==false||
       s.mayhem!==false||s.sameCreationBlock!==false||!Number.isFinite(quoteTs)||quoteTs<=0||
       ts<quoteTs||ts-quoteTs>30000||!(s.vSol>0&&s.vToken>0))return;
    const price=s.vSol/s.vToken;
    if(!Number.isFinite(price)||price<=0)return;
    if(!p.price){
      if(p.legacy?ts!==p.ts:quoteTs<p.ts||quoteTs>p.ts+minute)return;
      Object.assign(p,{price,at:quoteTs,last:quoteTs,decisionAt:ts});
      return;
    }
    if(quoteTs<=p.last||quoteTs<=p.decisionAt||quoteTs>p.at+10*minute)return;
    const change=price/p.price;
    if(!Number.isFinite(change)||change<=0)return;
    p.last=quoteTs;
    if(!p.high||change>p.high){p.high=change;p.highAt=quoteTs;}
    p.low=Math.min(p.low??Infinity,change);
  }
  report(details=false){
    const rows=[...this.legacy.values(),...this.records.values()];
    const lines=['Tek liste takibi • GEM Avcısı • İlk fiyattan sonraki 10 dk (SOL)'];
    for(const legacy of [true,false]){
      const all=rows.filter(p=>!!p.legacy===legacy);
      const skipped=all.filter(p=>!p.bought),seen=skipped.filter(p=>p.high);
      lines.push((legacy?'V1.15 tek liste reddi':'V1.16 tek liste adayı')+' '+all.length+
        ' • Sanal alım kaydı olan '+(all.length-skipped.length)+' • Alınmayanlarda ölçülen '+seen.length+
        ' • Ölçülemeyen '+(skipped.length-seen.length)+' • 2x veya üzeri '+seen.filter(p=>p.high>=2).length+
        ' • Yarıya düşen '+seen.filter(p=>p.low<=.5).length);
    }
    if(details)for(const p of rows){
      lines.push([p.legacy?'V1.15':'V1.16',date(p.ts)+' TSİ',group(p.source),p.mint,
        p.bought?'Sanal alım kaydı var':'Sanal alım kaydı yok',
        p.high?'Gözlenen en yüksek '+ratio(p.high)+' ('+date(p.highAt)+') • En düşük '+ratio(p.low):
          p.price?'Sonraki fiyat yok':'Başlangıç fiyatı yok'].join(' • '));
    }
    lines.push('V1.15 yalnız adresi doğrulanabilen retleri içerir. Gözlenen fiyatlar net kazancı göstermez.');
    return lines.join('\n');
  }
}
