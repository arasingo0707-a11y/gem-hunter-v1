// Reconstructed only from the paper ledger. A sale leg has its own baseline.
// No references to an engine, positions or order methods are retained.
import {quote} from './engine.mjs';
import {label} from './report-tr.mjs';
import {pubkey} from './forensics.mjs';

export const horizons=[5,10,15,30,60,180];
export const minute=60000, grace=45000;
export const target=(p,k)=>p.ts+k*minute;
export const stamp=t=>new Date(t).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'});
export const signed=n=>(n>0?'+':'')+n.toLocaleString('tr-TR',{maximumFractionDigits:6});
export const multiple=n=>n.toLocaleString('tr-TR',{maximumFractionDigits:4})+'x';
const band=cap=>!(cap>0)?'bilinmiyor':cap<11000?'11 bin $ altı':cap<=20000?'11–20 bin $':'20 bin $ üstü';
const outcome=p=>p.pnl<0?'zarar':p.pnl>0?'kâr':'başabaş';
const positive=n=>Number.isFinite(n)&&n>0;
const median=a=>{
  const sorted=[...a].sort((x,y)=>x-y),mid=Math.floor(a.length/2);
  return a.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
};

// Re-price only the sold quantity. Hold the original fee and adverse-move
// assumptions fixed. No inferred exit when liquidity or the slip cap fails.
export function scenario(p,reserves){
  const q=quote({...reserves,...p.assumptions},'sell',p.units);
  if(!q.ok)return null;
  return {pnl:q.proceeds-p.cost,delta:q.proceeds-p.proceeds,relative:q.proceeds/p.proceeds-1};
}

export class SaleBook{
  rows=new Map();
  entries=new Map();
  active=new Set();
  observe(s,r,d){
    if(!['buy','partial','sell'].includes(d.action)||!pubkey(s.mint))return;
    const account=d.name??'Pilot',key=account+'/'+s.mint;
    if(d.action==='buy'){
      const entry={mint:s.mint,account,opened:s.ts,entry:s.vSol/s.vToken,cap:band(d.entryCapUsd),history:!!s.activity};
      this.entries.set(key,entry);
      return entry;
    }
    const entry=this.entries.get(key);
    if(d.action==='sell')this.entries.delete(key);
    if(!entry||![d.unitsSold,d.costSol,d.proceedsSol,s.vSol,s.vToken].every(positive)||!Number.isFinite(d.pnlSol))return;
    const id=key+'/'+s.ts;
    if(this.rows.has(id))return this.rows.get(id);
    const p={...entry,id,ts:s.ts,version:r?.version,price:s.vSol/s.vToken,partial:d.action==='partial',
      reason:d.reason,pnl:d.pnlSol,units:d.unitsSold,cost:d.costSol,proceeds:d.proceedsSol,
      assumptions:{fees:{...s.fees},volatility:s.volatility,adverseMove:s.adverseMove,latencyMs:s.latencyMs},
      values:new Map(),attempts:new Map(),stop:s.mayhem!==false?'mayhem':null};
    this.rows.set(id,p);
    if(!p.stop)this.active.add(id);
    return p;
  }
  // One prior mint per group. The decision cutoff is receipt time, not the
  // earlier chain timestamp. Unobserved outcomes count against coverage.
  compare(p){
    const cutoff=p.ts??p.opened,atExit=p.ts!=null,seen=new Map();
    for(const old of this.rows.values()){
      if(old.mint===p.mint||old.account!==p.account||old.cap!==p.cap||old.history!==p.history||
        old.partial!==(p.partial??false)||target(old,30)+grace>=cutoff)continue;
      if(atExit&&(old.reason!==p.reason||outcome(old)!==outcome(p)))continue;
      seen.set(old.mint,old);
    }
    const results=[];
    for(const old of seen.values()){
      const v=old.values.get(30);
      if(v?.ts<cutoff&&v.model)results.push(v.model.relative);
    }
    const n=results.length,total=seen.size,better=results.filter(x=>x>0).length;
    const middle=n?median(results):null;
    const ready=n>=5&&n/total>=.8;
    // An independent benchmark only. Never defer a protective exit.
    const testWait=!!(ready&&atExit&&p.version>=120&&!p.partial&&
      ['low activity','weak momentum profit'].includes(p.reason)&&better/n>=.7&&middle>=.05);
    return {n,total,better,middle,ready,testWait};
  }
  note(p){
    if(!p)return '';
    const x=this.compare(p);
    const lines=['Benzer '+(p.ts?'çıkışlar':'girişler')+' • '+p.cap+' • Geçmiş '+(p.history?'tam':'eksik')+
      ' • 30 dk kıyası '+x.n+'/'+x.total];
    if(x.n)lines.push('Bekleme daha iyi '+x.better+'/'+x.n+' • Ortanca fark '+(x.middle<0?'-':'')+'%'+
      (Math.abs(x.middle)*100).toLocaleString('tr-TR',{maximumFractionDigits:2}));
    if(!x.ready)lines.push('Henüz yeterli benzer ölçüm yok.');
    else if(x.testWait)lines.push('Ayrı deneme • 30 dk bekleme sonucu ayrıca puanlanacak. Sanal satış değişmedi.');
    return lines.join('\n');
  }
  report(now,query,ended=false,brief=false){
    const all=[...this.rows.values()];
    let rows=all;
    if(query){
      const ids=new Set(all.map(p=>p.mint).filter(m=>query.length>=5&&m.startsWith(query)));
      if(ids.size!==1)return 'Tek eşleşme yok. Satılan coinin tam adresini kullanın.';
      rows=all.filter(p=>ids.has(p.mint));
    }
    const gems=rows.filter(p=>p.account==='GEM Avcısı');
    const lines=['V1.20 • Satış sonrası • SANAL • '+rows.length+' satış, '+new Set(rows.map(p=>p.mint)).size+' coin',
      'GEM Avcısı • Tam '+gems.filter(p=>!p.partial).length+' • Kısmi '+gems.filter(p=>p.partial).length];
    if(!rows.length)return lines.concat('Satış bekleniyor.').join('\n');
    const group=query?rows:gems;
    const compared=group.filter(p=>p.values.get(30)?.model);
    const better=compared.filter(p=>p.values.get(30).model.delta>0);
    lines.push((query?'Seçili coin':'GEM Avcısı')+' • 30 dk bekleme tahmini daha iyi '+better.length+'/'+compared.length+
      ' • Zarardan kâra '+better.filter(p=>p.pnl<0&&p.values.get(30).model.pnl>0).length);
    if(brief)return lines.join('\n');
    for(const k of horizons){
      const due=group.filter(p=>target(p,k)<=now),values=due.map(p=>p.values.get(k)).filter(Boolean);
      lines.push(k+' dk • Ölçülen '+values.length+'/'+due.length+' • 2x ve üstü '+values.filter(v=>v.ratio>=2).length+
        ' • Yarıya inen '+values.filter(v=>v.ratio<=.5).length);
    }
    for(const reason of new Set(group.map(p=>p.reason))){
      const byReason=compared.filter(p=>p.reason===reason);
      lines.push(label(reason)+' • 30 dk bekleme daha iyi '+byReason.filter(p=>p.values.get(30).model.delta>0).length+'/'+byReason.length);
    }
    const trials=group.filter(p=>p.version>=120&&this.compare(p).testWait);
    const scored=trials.map(p=>p.values.get(30)?.model).filter(Boolean);
    lines.push('Geçmişe göre seçilen bekleme denemesi '+trials.length+' • Daha iyi '+scored.filter(x=>x.delta>0).length+'/'+scored.length+
      ' • Toplam tahmini fark '+signed(scored.reduce((a,x)=>a+x.delta,0))+' SOL');
    const recent=rows.slice().reverse();
    if(!query)lines.push('Son 8 satış • Tüm sanal hesaplar');
    for(const p of query?recent:recent.slice(0,8)){
      lines.push('',stamp(p.ts)+' TSİ • '+p.account+' • '+(p.partial?'Kısmi':'Tam')+' • '+label(p.reason),p.mint,
        'Süre '+Math.floor((p.ts-p.opened)/1000)+' sn • Sanal sonuç '+signed(p.pnl)+' SOL',
        'Giriş '+p.entry.toPrecision(6)+' • Satış anı '+p.price.toPrecision(6)+' SOL');
      const measured=[...p.values.entries()].sort((a,b)=>a[1].ratio-b[1].ratio);
      if(measured.length){
        const [low,high]=[measured[0],measured.at(-1)];
        lines.push('Ölçülen en düşük '+multiple(low[1].ratio)+' ('+low[0]+' dk) • En yüksek '+multiple(high[1].ratio)+' ('+high[0]+' dk)');
      }
      if(query)lines.push(this.note(p));
      for(const k of horizons){
        const v=p.values.get(k);
        const missing=p.stop&&k>=(p.stopAt??0)?errors[p.stop]:ended?'test bitti':now>target(p,k)+grace?
          errors[p.attempts.get(k)?.error]??'ölçülemedi':'bekliyor';
        lines.push(k+' dk • '+(v?multiple(v.ratio)+' ('+Math.round((v.at-p.ts)/1000)+' sn) • '+
          (v.model?'Tahmini net '+signed(v.model.pnl)+' SOL • Bekleme farkı '+signed(v.model.delta)+' SOL':'Net tahmin yok'):missing));
      }
    }
    return lines.concat('Oranlar satış anındaki SOL fiyatına göredir. Bekleme tahminleri bakiyeye eklenmez.').join('\n');
  }
}
export const errors={complete:'eğri tamamlandı',mayhem:'Mayhem',unsupported:'desteklenmeyen eğri',account:'hesap belirsiz',
  reserve:'rezerv eksik',rpc:'veri alınamadı',limit:'RPC beklemesi',time:'zaman doğrulanamadı'};
