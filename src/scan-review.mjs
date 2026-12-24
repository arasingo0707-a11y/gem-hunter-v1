// Board hints affect scheduling only. Only verified snapshots enter the engine.
import {pubkey} from './forensics.mjs';
import {entryFloorUsd,maxEntryAgeMs,inWatchBand} from './entry-policy.mjs';
import {label} from './report-tr.mjs';
const minute=60_000;
const time=ts=>new Date(ts).toLocaleTimeString('tr-TR',{timeZone:'Europe/Istanbul'});
const message={
  dispatched:'İncelemeye gönderildi',queued:'Sırada',held:'Açık pozisyon izleniyor',busy:'Başka kontrolde',old:'60 dk aşıldı',
  complete:'Eğri tamamlandı',expired:'Sıra gelmeden liste süresi doldu',absent:'Yeni ön seçimde yok',
  started:'İnceleme başladı',replaced:'Yeni tarama geldi',stale:'SOL fiyatı güncel değil',
  'creation-unverified':'Oluşturma işlemi doğrulanamadı','outside-entry-window':'Giriş yaşı uygun değil',
  'mayhem-excluded':'Mayhem','rpc-state-missing':'Zincir verisi alınamadı','mode-unverified':'Mod doğrulanamadı',
  'state-unavailable':'Rezervler doğrulanamadı','chain-time-unknown-or-stale':'Zincir saati eksik veya eski',
  limited:'RPC beklemesi',buy:'Sanal alım',hold:'Pozisyon açık',partial:'Kısmi satış',sell:'Sanal satış'
};
const status=(p,now)=>p.code==='queued'&&now>=p.until?'expired':p.code;
const eligible=x=>x.age>=60&&x.cap>=entryFloorUsd;
const validVolume=x=>Number.isFinite(x)&&x>=0;
export class ScanReview{
  constructor(details=false){
    this.rows=new Map();
    this.history=details?new Map():null;
  }
  track(mint,p){
    if(!this.history)return;
    const list=this.history.get(mint)??[];
    list.push(p);this.history.set(mint,list);
  }
  // Interleave previously unserved candidates and new candidates in each
  // eligibility group. Compare fresh board hints, never reuse an old proof.
  rank(info,ts){
    const groups=[[],[]];
    for(const e of info.entries){
      const old=this.rows.get(e.mint),dt=ts-this.ts;
      e.retry=!!old&&status(old,ts)==='expired';
      e.rate=old&&dt>=minute&&dt<=maxEntryAgeMs&&validVolume(e.volume)&&
        validVolume(old.volume)&&e.volume>=old.volume?(e.volume-old.volume)*minute/dt:null;
      groups[eligible(e)?0:1].push(e);
    }
    const sorted=[];
    for(const group of groups){
      group.sort((a,b)=>(b.rate??0)-(a.rate??0)||Number(b.age>=60)-Number(a.age>=60)||
        Number(inWatchBand(b.cap))-Number(inWatchBand(a.cap))||b.cap-a.cap);
      const retry=group.filter(e=>e.retry),other=group.filter(e=>!e.retry);
      while(retry.length||other.length){
        if(retry.length)sorted.push(retry.shift());
        if(other.length)sorted.push(other.shift());
      }
    }
    info.entries=sorted;
  }
  // Compact tuples keep the seven-day journal bounded. IDs never contain API credentials.
  pack(info,direct,held,inFlight){
    return {until:info.expiresAt,oldMints:info.oldMints,review:info.entries.map(e=>[
      e.mint,direct.has(e.mint)?'queued':held.has(e.mint)?'held':inFlight.has(e.mint)?'busy':'old',
      e.age,e.cap,e.volume??null,e.rate??null,e.retry])};
  }
  scan(r){
    if(!Number.isSafeInteger(r.until)||r.until<r.ts||r.until>r.ts+minute||
       !Array.isArray(r.review)||r.review.length!==r.shortlist||!Array.isArray(r.oldMints)||
       r.oldMints.length!==r.tooOld||r.ts<=this.ts)throw Error('Invalid V1.19 review');
    const rows=new Map();
    for(const tuple of r.review){
      if(!Array.isArray(tuple)||tuple.length!==7)throw Error('Invalid review item');
      const [mint,code,age,cap,volume,rate,retry]=tuple;
      if(!pubkey(mint)||rows.has(mint)||!['queued','old','busy','held'].includes(code)||
         !Number.isFinite(age)||!Number.isFinite(cap)||![volume,rate].every(x=>x===null||validVolume(x))||
         typeof retry!=='boolean')throw Error('Invalid review candidate');
      rows.set(mint,{ts:r.ts,until:r.until,rank:rows.size+1,code,volume,rate,retry,age,cap});
    }
    if([...rows.values()].filter(p=>p.code==='queued').length!==r.queued||
      !r.oldMints.every(pubkey)||new Set([...rows.keys(),...r.oldMints,...r.graduates]).size!==r.total)
      throw Error('Invalid review coverage');
    for(const [mint,p] of this.rows){
      if(p.code==='queued'){
        p.code=r.ts>=p.until?'expired':'replaced';
        if(p.record)p.record.code=p.code;
        if(!rows.has(mint)&&!r.oldMints.includes(mint)&&!r.graduates.includes(mint))this.track(mint,{ts:r.ts,code:'absent'});
      }
    }
    this.ts=r.ts;this.until=r.until;this.rows=rows;
    for(const [mint,p] of rows){
      if(this.history){
        p.record={...p};
        this.track(mint,p.record);
      }
    }
    for(const mint of r.oldMints)this.track(mint,{ts:r.ts,code:'old'});
    for(const mint of r.graduates)this.track(mint,{ts:r.ts,code:'complete'});
  }
  event({mint,ts,code}){
    if(!pubkey(mint)||!Number.isSafeInteger(ts)||!Object.hasOwn(message,code))throw Error('Invalid review event');
    const p=this.rows.get(mint);
    if(p&&ts>=p.ts&&!(p.code==='queued'&&ts>=p.until)){
      if(p.record?.code==='queued')p.record.code='dispatched';
      if(code==='started')p.attempted=true;
      p.code=code;
    }
    this.track(mint,{ts,code});
  }
  decision(s,decisions){
    const d=decisions.find(a=>a.name==='GEM Avcısı');
    if(!d)return;
    const p=this.rows.get(s.mint);
    if(p&&s.ts>=p.ts&&!(p.code==='queued'&&s.ts>=p.until)){
      if(p.record?.code==='queued')p.record.code='dispatched';
      p.code=d.action;p.checked=true;
    }
    this.track(s.mint,{ts:s.ts,code:d.action,reason:d.reason});
  }
  summary(now=Date.now()){
    if(!this.ts)return 'V1.19 • İlk liste taraması bekleniyor';
    const list=[...this.rows.values()],count=f=>list.filter(f).length;
    return 'Son tarama • Ön seçim '+list.length+' • İnceleme başladı '+count(p=>p.attempted)+
      ' • GEM kararı '+count(p=>p.checked)+' • Sıra bekleyen '+count(p=>status(p,now)==='queued')+
      ' • Süresi dolan '+count(p=>status(p,now)==='expired')+' • Yeniden listede '+count(p=>p.retry);
  }
  explain(prices,bought,query,now=Date.now()){
    const groups=this.history,lines=[this.summary(now)];
    const peaks=new Map();
    for(const [mint,p] of prices.rows){
      const first=p.values.get(0);
      if(first)peaks.set(mint,Math.max(...[...p.values.values()].map(x=>x.price/first.price)));
    }
    let ids;
    if(query){
      const all=new Set([...groups.keys(),...prices.rows.keys()]);
      ids=all.has(query)?[query]:[...all].filter(m=>query.length>=5&&m.startsWith(query));
      if(ids.length!==1)return lines.concat('Tek eşleşme bulunamadı. Tam coin adresini kullanın.').join('\n');
    }else{
      ids=[...peaks.keys()].filter(m=>peaks.get(m)>=2&&!bought.has(m)).sort((a,b)=>peaks.get(b)-peaks.get(a));
      if(!ids.length)ids=[...this.rows.keys()].slice(0,5);
      else lines.push('Sanal alım olmadan 2x görülenler • '+ids.length+' adres • İlk 10 gösteriliyor');
    }
    if(prices.paused)lines.push(prices.paused);
    for(const mint of ids.slice(0,10)){
      const p=prices.rows.get(mint);
      lines.push('',mint);
      if(p)lines.push(time(p.ts)+' TSİ • '+(p.eligible?'Liste eşiğinde':'Ön seçim')+
        (peaks.has(mint)?' • En yüksek ölçüm '+peaks.get(mint).toFixed(3)+'x':''));
      const events=groups.get(mint)??[];
      if(!events.length)lines.push('Karar kaydı yok. V1.19 öncesinde kuyruk nedeni kaydedilmedi.');
      const recent=query?events:events.slice(-6);
      if(recent.length<events.length)lines.push('Son 6 kayıt');
      for(const e of recent){
        const code=status(e,now);
        const what=e.reason?label(e.reason):message[code]??code;
        const hint=e.rank?(' • Liste yaşı '+(e.age>=0?Math.floor(e.age)+' sn':'bilinmiyor')+
          ' • MCAP '+(e.cap>0?Math.round(e.cap)+' $':'bilinmiyor')):'';
        lines.push(new Date(e.ts).toLocaleDateString('tr-TR',{timeZone:'Europe/Istanbul'})+' '+time(e.ts)+' • '+(e.rank?'Sıra '+e.rank+(e.retry?' • Yeniden listede':'')+
          (e.rate!=null?' • Hacim artışı '+Math.round(e.rate)+' $/dk':'')+' • ':'')+what+hint);
      }
      if(events.at(-1)?.code==='started')lines.push('Henüz sonuç kaydı yok.');
    }
    return lines.join('\n');
  }
}
