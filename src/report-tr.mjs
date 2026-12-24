// Plain-text Telegram report. Formatting only; never changes trading decisions.
import {entryFloorUsd,hunterExit} from './engine.mjs';
const num=(n,d=0)=>Number.isFinite(n)?new Intl.NumberFormat('tr-TR',{minimumFractionDigits:d,maximumFractionDigits:d}).format(n):'—';
const signed=(n,d=2)=>Number.isFinite(n)?`${n>0?'+':''}${num(n,d)}`:'—';
const date=s=>{const d=new Date(s);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d):'—';};
const duration=h=>{if(!Number.isFinite(h)||h<0)return '—';const m=Math.floor(h*60);return `${Math.floor(m/60)} sa ${m%60} dk`;};
const reasons={
  'entry window expired':'60 dakikalık giriş süresi doldu',
  'outside boards':'Dönemin liste koşulu sağlanmadı',
  'boards unavailable':'Liste verisi doğrulanamadı',
  'mcap below floor':'MCAP '+num(entryFloorUsd)+' $ altında',
  'mcap unavailable':'MCAP hesaplanamadı',
  'already sampled':'Bu coinde deneme tamamlandı',
  'no round trip':'Anında satış fiyatı alınamadı',
  'round trip cost':'Alım ve hemen satış kaybı %15 üzerinde',
  'mayhem or unknown mode':'Mayhem veya doğrulanamayan mod',
  'risk unknown/high':'Risk yüksek veya doğrulanamadı',
  'adverse flow/liquidity':'Likidite veya olumsuz fiyat hareketi',
  'context concentration/liquidity risk':'Bağlam riski veya giriş süresi doldu',
  'too early/unknown block':'Çok erken / blok belirsiz',
  'stale quote':'Fiyat verisi eski',
  'weak signal':'Sinyal puanı yetersiz',
  'slippage/liquidity':'Fiyat kayması / likidite sınırı',
  'net hurdle / sellability':'Masraf sonrası hedef / satış yapılabilirliği',
  'invalid quote inputs':'Fiyat hesaplama verisi yetersiz',
  'unsupported venue/migration':'Desteklenmeyen piyasa / göç',
  'unverified source':'Kaynak doğrulanamadı',
  'missing price':'Fiyat verisi yok',
  'portfolio halt':'Portföy zarar limiti',
  'cooldown':'Yeniden giriş bekleme süresi',
  'position cap':'Açık pozisyon sınırı',
  'insufficient cash':'Sanal bakiye yetersiz',
  'duplicate/out-of-order':'Tekrarlı / sırasız kayıt',
  'token cap':'Coin kayıt sınırı',
  'unverified exit':'Çıkış verisi doğrulanamadı',
  'exit unfillable':'Çıkış fiyatı hesaplanamadı',
  'partial unfillable':'Kısmi çıkış fiyatı hesaplanamadı',
  'recovered exit':'Ayrı izlenen pozisyon için satış koşulları sağlandı',
  'risk exit':'Risk nedeniyle çıkış',
  'loss threshold':'Zarar eşiği',
  'trailing exit':'Takip eden zarar eşiği',
  'time exit':'Bekleme süresi doldu',
  'low activity':'İşlem sayısı ve hacim düşük',
  'partial profit':'Kısmi kâr alma',
  'weak momentum profit':'Zayıflayan hareketle kâr alma',
};
export const label=k=>Object.hasOwn(reasons,k)?reasons[k]:'Diğer / tanımsız neden';
export function formatPositions(r){
  return 'Aktif '+num(r.activeOpen??r.open)+' • Ayrı izlenen '+num(r.parked??0)+
    ' • Ayrı izlenen maliyet '+num(r.parkedCostSol??0,6)+' SOL';
}
export function formatParked(rows){
  return ['GEM Hunter V1.19 | SANAL • AYRI İZLEME',
    'En az 5 dk geçerli satış fiyatı alınamadı. Aktif yer açıldı.',
    'Değer 0 SOL. Satış kaydedilmedi, nakit eklenmedi. Yaklaşık 10 dk sonra tekrar kontrol edilecek.',
    ...rows.map(r=>r.name+' • Maliyet '+num(r.cost,6)+' SOL • '+r.mint)].join('\n');
}
export function formatPaperReport(r,kind='hourly'){
  const title={hourly:'📊 GEM HUNTER | SAATLİK RAPOR',stopped:'⏸ GEM HUNTER | TEST DURDURULDU',finished:'🏁 GEM HUNTER | 7 GÜNLÜK TEST SONU'}[kind]??'📊 GEM HUNTER | RAPOR';
  const delta=Number.isFinite(r.markedEquityUsd)&&Number.isFinite(r.startingUsd)?r.markedEquityUsd-r.startingUsd:NaN;
  const rejected=Object.entries(r.rejected??{}).filter(([,v])=>Number.isFinite(v)&&v>0).sort((a,b)=>b[1]-a[1]);
  const rejectTotal=rejected.reduce((sum,[,v])=>sum+v,0);
  const lines=[title,'🧪 SANAL TEST — gerçek işlem yok',`Başlangıç: ${date(r.startedAt)} (Türkiye saati)`,`Geçen süre: ${duration(r.elapsedHours)} / 7 gün`,'',
    '💰 SANAL PORTFÖY',`Başlangıç: ${num(r.startingUsd,2)} $`, `Güncel tahmini değer: ${num(r.markedEquityUsd,2)} $`,
    `Dolar bazında toplam değişim: ${signed(delta)} $`, `SOL bazında toplam değişim: %${signed(r.solReturn*100)}`,`Gerçekleşmiş sanal kâr/zarar: ${signed(r.realizedPnlSol,6)} SOL`,`Tahmini işlem masrafı: ${num(r.feesSol,6)} SOL`,
    '', '📈 İŞLEMLER (test toplamı)',`Alım: ${num(r.buyCount)} | Tam satış: ${num(r.fullSales)} | Kısmi satış: ${num(r.partialSales)}`,`Açık pozisyon: ${num(r.open)}`,formatPositions(r),`Kârlı çıkış: ${num(r.winningLegs)} / ${num(r.exitLegs)}`,`En büyük düşüş (SOL): %${num(r.maxDrawdown*100,2)}`,
    '', '🔎 PİYASA VE RİSK',`Doğrulanmış veri örneği: ${num(r.verifiedSnapshots)} (aynı coin tekrar incelenebilir)`,`Reddedilen karar: ${num(rejectTotal)}`];
  for(const [reason,count] of rejected.slice(0,8))lines.push(`• ${label(reason)}: ${num(count)}`);
  if(rejected.length>8)lines.push(`• Diğer nedenler: ${num(rejected.slice(8).reduce((s,[,v])=>s+v,0))}`);
  lines.push('', '📡 BAĞLANTI (son başlatmadan beri)',`Piyasa akışı: ${r.websocketConnected?'🟢 Bağlı':'🔴 Bağlı değil'}`,`Kuyruğa alınan yeni coin: ${num(r.acceptedCreations)} | Bekleyen: ${num(r.queued)}`,`Eksik gözlem: ${num(r.skips)} | Bağlantı/işleme hatası: ${num(r.networkErrors)}`);
  if(r.halted)lines.push('⚠️ Portföy zarar limiti etkin; yeni girişler durduruldu.');
  if(r.unpriced>0)lines.push(`⚠️ ${num(r.unpriced)} pozisyon fiyatlanamıyor; portföy değeri tahminidir.`);
  if(r.buyCount===0&&r.exitLegs===0)lines.push('ℹ️ Henüz sanal işlem yok. Dolar değeri SOL fiyatıyla değişebilir.');
  if(kind==='finished')lines.push('ℹ️ Test bitişi kârlılık kanıtı değildir; veri kapsamı da değerlendirilmeli.');
  return lines.join('\n');
}
export const flowRule='GEM Avcısı • Alımdan '+hunterExit.afterMs/60000+' dk sonra son 60 sn içinde '+
  hunterExit.minTrades+'’ten az işlem ve '+hunterExit.minVolumeSol+' SOL altında hacim varsa satış';
export function formatFlow(flow){
  if(!flow)return 'İşlem geçmişi eksik • Yeni ölçüm bekleniyor';
  const seconds=Math.floor(flow.heldMs/1000);
  const volume=flow.volumeSol.toLocaleString('tr-TR',{maximumFractionDigits:9});
  return 'Alımdan sonra '+Math.floor(seconds/60)+' dk '+seconds%60+' sn • Son 60 sn içinde '+flow.count+' işlem • '+volume+' SOL hacim';
}
export function formatPaperTrade(mint,r){
  const title=r.action==='buy'?'🟢 SANAL ALIM':r.action==='partial'?'🟠 SANAL KISMİ SATIŞ':'🔴 SANAL SATIŞ';
  const lines=[`GEM HUNTER | ${title}`, 'Gerçek işlem yok', `Coin adresi: ${mint}`];
  if(r.action==='buy')lines.push(`Tahmini maliyet (masraflar dahil): ${num(r.costSol,6)} SOL`,`Tahmini fiyat kayması: %${num(r.slippage*100,2)}`);
  else lines.push(`Sanal gerçekleşmiş kâr/zarar: ${signed(r.pnlSol,6)} SOL`,`Neden: ${label(r.reason)}`);
  if(r.flow)lines.push(formatFlow(r.flow));
  if(r.sourceBoard==='movers')lines.push('Pump.fun • Sadece Hareketliler');
  if(r.sourceBoard==='trending')lines.push('Pump.fun • Sadece Popülerler');
  if(r.bothBoards)lines.push('Pump.fun • Hareketliler ve Popülerler doğrulandı');
  if(r.entryCapUsd&&!r.entry)lines.push('MCAP '+num(r.entryCapUsd,2)+' $');
  if(r.entry){
    const e=r.entry;
    lines.push('MCAP '+num(e.cap)+' $ • Rezerv '+num(e.reserve,3)+' SOL',
      (e.measured?'İlk 10 payı':'Arz üst sınırı')+' %'+num(e.upper*100,2)+' • İşlem geçmişi '+(e.missingHistory?'eksik':'tam'),
      (e.assumed?'İlk fiyat, hareket varsayımı %2':'Fiyat kıyası var')+' • Hemen satışta tahmini kayıp %'+num(100*r.roundTripLoss,2));
  }
  return lines.join('\n');
}

function trialLines(a){
  const t=a.trial;
  const rows=['GEM Avcısı • '+date(t.startedAt)+' itibarıyla • '+a.events+' gözlem',
    'Alımlarda ilk fiyat varsayımı '+t.assumed+' • Arz üst sınırı '+t.upper+' • 10–20 bin $ MCAP '+t.inBand];
  for(const [name,g] of [['Geçmiş tam',t.groups.complete],['Geçmiş eksik',t.groups.missing]]){
    rows.push(name+' • Alım '+g.buys+' • Kârlı/kapanan '+g.wins+'/'+g.closed+' • Kapanan net '+signed(g.pnl,6)+' SOL');
  }
  const skips=Object.entries(t.skips).sort((a,b)=>b[1]-a[1]).slice(0,3);
  if(skips.length)rows.push('En sık pas geçme nedenleri',...skips.map(([k,n])=>'• '+label(k)+' '+n));
  return rows;
}

export function formatPreview(a){
  const lines=['GEM Avcısı | V1.10 geçmiş denemesi • SANAL'];
  if(!a)return lines.concat('Mayhem dışında doğrulanmış V1.10 gözlemi bulunamadı.').join('\n');
  return lines.concat('Alım '+a.buys+' • Tam satış '+a.fullSales+' • Kısmi '+a.partialSales+' • Açık '+a.open+' • Fiyatsız '+a.unpriced,
    'Net SOL değişimi %'+signed(100*a.solReturn)+' • Masraf '+num(a.feesSol,6)+' SOL • Başarısız çıkış '+a.failedExitQuotes,
    ...trialLines(a),'Yalnız kayıtlı gözlemler kullanıldı. Sonuçlar yeni hesaba aktarılmaz.').join('\n');
}

export function formatCapWindow(w,historical=false){
  const title=historical?'V1.11 geçmiş taraması • Yalnızca gözlem':'V1.12 ve sonrası • Tüm hesaplarda yeni alım sınırı';
  return [title+' • MCAP en az '+num(w.floor)+' $',
    'Giriş süresinde eşiğe ulaşan '+w.reached+'/'+w.seen+' coin',
    'Gözlemler • Eşik altı '+w.below+' • Eşikte veya üstünde '+w.above+' • Hesaplanamadı '+w.unknown].join('\n');
}

export function formatLab(lab){
  if(!lab)return 'V1.19 ilk yeni gözlemi bekliyor.';
  const lines=['GEM Hunter V1.19 | Sanal karşılaştırma',date(lab.startedAt)+' itibarıyla • Her hesap 1.000 $',
    ...(lab.filtered?['Analiz V1.10 itibarıyla • Mayhem hariç • GEM Avcısı V1.11 ile başlar']:[]),
    lab.uniqueMints+' coin • '+lab.samples+' gözlem • Uygun zaman '+lab.eligibleAge,
    'Doğrulanan dağılım '+lab.actualDistribution+' • Üst sınır kullanılan '+lab.upperBound,
    'Eksik işlem geçmişi '+lab.missingActivity+' • Fiyat kıyası yok '+lab.missingPriceChange,
    'Eşleşen cüzdan işlemi '+lab.walletPairs+' • Geçmiş başarı sinyali '+lab.provenSignals];
  lines.push('V1.19 • En az bir liste • Yeni alım yaşı 1–60 dk • İlk 10 payı en fazla %49');
  if(lab.capWindow)lines.push(formatCapWindow(lab.capWindow));
  const b=lab.boardCounts;
  if(b)lines.push('V1.13 ve sonrası liste kontrolleri • İkisinde '+b.both+' • Sadece Hareketliler '+b.movers+' • Sadece Popülerler '+b.trending+' • Liste koşulunu geçemeyen '+b.outside+' • Doğrulanamadı '+b.unavailable);
  for(const a of lab.arms){
    const m=a.missed;
    lines.push('',a.name+' | Alım '+a.buys+' • Tam satış '+a.fullSales+' • Kısmi '+a.partialSales,
      formatPositions(a),
      'Açık '+a.open+' • Fiyatsız '+a.unpriced+' • Başarısız çıkış '+a.failedExitQuotes,
      'Net SOL değişimi %'+signed(100*a.solReturn)+' • En büyük düşüş %'+num(100*a.maxDrawdown,2),
      'Kapanan kâr/zarar '+signed(a.realizedPnlSol,6)+' SOL • Masraf '+num(a.feesSol,6)+' SOL',
      'Likiditeyi geçen '+a.liquid+' • Arzı da geçen '+a.both,
      'Ret sonrası izlenen '+m.followed+'/'+m.rejectedMints+' • 2x '+m.x2+' • 5x '+m.x5+' • 10x '+m.x10+' • Yarıya düşen '+m.halved);
    if(a.halted||a.dailyHalt)lines.push('Zarar limiti etkin.');
    if(a.trial)lines.push(...trialLines(a));
  }
  lines.push('Ret sonrası oranlar gözlenen fiyat hareketidir. Satış veya gerçekleşmiş getiri sayılmaz.');
  return lines.join('\n');
}

const detailLabels={
  outsideBoards:reasons['outside boards'],missingBoards:reasons['boards unavailable'],
  lowCap:reasons['mcap below floor'],missingCap:reasons['mcap unavailable'],
  mint:'yeni token basma yetkisi',freeze:'dondurma yetkisi',program:'token programı',
  top10v115:'ölçülen ilk 10 payı %49 üzerinde',upperv115:'dağılım bilinmiyor, üst sınır %49 üzerinde',
  top10:'ölçülen ilk 10 payı %35 üzerinde',upper:'dağılım bilinmiyor, üst sınır %35 üzerinde',
  share:'dağılım verisi',creator:'kurucu satışı',history:'işlem geçmişi',thin:'düşük SOL rezervi',
  quote:'geçerli fiyat',comparison:'fiyat karşılaştırması',reserve:'rezerv verisi',flow:'işlem akışı göstergesi',
  signatures:'imza sorgusu eksik',secondPage:'ikinci sayfa eksik',noRecords:'imza yok',
  malformed:'kayıt tutarsız',truncated:'bir dakikalık geçmiş sığmadı',missingTx:'işlem alınamadı',
  unparsed:'işlem türü veya bakiye doğrulanamadı',changedHead:'tarama sonunda işlem listesi değişti veya doğrulanamadı'
};
const translated=k=>Object.hasOwn(detailLabels,k)?detailLabels[k]:'belirsiz';
export function formatHit(hits,social){
  const first=hits[0];
  const lines=['GEM Hunter V1.19 | Ret sonrası fiyat hareketi',first.mint,
    'Gözlem '+date(first.ts)+' • Türkiye saati'];
  for(const h of hits){
    const {observed,unknown,reserve,share,measured,activityReady,comparisonReady}=h.detail;
    const parts=[];
    if(observed.length)parts.push('Gözlenen koşul — '+observed.map(translated).join(', '));
    if(unknown.length)parts.push('Belirsiz — '+unknown.map(translated).join(', '));
    if(!parts.length)parts.push(label(h.reason));
    lines.push(h.name+' • '+h.levels.map(k=>k+'x').join(', ')+' • İlk ret '+date(h.rejectedAt),
      parts.join(' / ')+(h.bought?' • Daha sonra sanal alım oldu':''),
      'Ret anı • '+num(reserve,3)+' SOL • '+(measured?'İlk 10':'Arz üst sınırı')+' %'+num(100*share,2)+
      ' • Geçmiş '+(activityReady?'tam':'eksik')+' • Fiyat kıyası '+(comparisonReady?'var':'yok'));
  }
  lines.push(formatSocialRow(social),'İlk geçerli ret fiyatına göre ölçüldü. Satılabilirlik ve kâr belirsiz.');
  return lines.join('\n');
}

export function formatQuality(lab,rpc,skips={}){
  const lines=['GEM Hunter V1.19 | Veri kalitesi'];
  const q=lab?.quality;
  if(q){
    lines.push((lab.filtered?'V1.10 ve sonrası gözlem ':'V1.8 ve sonrası gözlem ')+q.samples+' • Genişletilen tarama '+q.expanded+' • Tamamlanan '+q.recovered,
      'Fiyat kıyası yok • İlk ölçüm '+q.first+' • Önceki ölçüm kullanılamadı '+q.expired);
    for(const [k,v] of Object.entries(q.issues))lines.push('• '+translated(k)+' '+v);
    lines.push(lab.filtered?'Giriş retleri • V1.10 itibarıyla • GEM Avcısı V1.11 itibarıyla':'Giriş retleri • V1.7 başlangıcından bu yana');
    for(const arm of lab.arms){
      const g=arm.groups;
      lines.push(arm.name+' • Eksik veri '+g.unknown+' • Gözlenen koşul '+g.observed+' • İkisi '+g.mixed+' • Diğer '+g.other);
    }
    const causes=lab.arms.find(a=>a.name==='Agresif')?.causes??{};
    const main=Object.entries(causes).sort((a,b)=>b[1]-a[1]).slice(0,4);
    if(main.length)lines.push('Agresif • Birlikte görülebilen nedenler',...main.map(([k,v])=>translated(k)+' '+v));
  }
  if(rpc){
    const o=rpc.outcomes;
    lines.push('Son başlatmadan bu yana • Mayhem hariç tutulan '+(skips['mayhem-excluded']??0)+
      ' • Mod doğrulanamayan gözlem '+(skips['mode-unverified']??0),
      'Solana RPC • Son başlatmadan bu yana',
      'İstek '+rpc.calls+' • Başarılı yanıt '+(o.ok??0)+' • Boş '+(o.empty??0),
      'Ortalama '+rpc.meanMs+' ms • En yavaş '+rpc.slowestMs+' ms',
      'Hız sınırı '+(o.limited??0)+' • Erişim reddi '+(o.forbidden??0)+' • Zaman aşımı '+(o.timeout??0),
      'Diğer hatalar '+['network','invalid','rpc','http'].reduce((n,k)=>n+(o[k]??0),0),
      'Hesap yanıtı alınamadı '+(skips['rpc-state-missing']??0)+' • Durum doğrulanamadı '+(skips['state-unavailable']??0));
  }
  return lines.join('\n');
}

const studyLabels={
  breadth:'En az 5 farklı alıcı',inflow:'Alım hacmi satışın 1,5 katını aştı',
  rising:'Fiyat yükseliyor',creatorSale:'Kurucu satışı',
  concentrated:'Ölçülen ilk 10 payı dönem sınırı üzerinde (V1.15 ve sonrası %49, önceki %35)',repeat:'Geçmişte öne çıkan alıcı',
  pastCrash:'Kurucunun önceki coininde en az %50 düşüş'
};
export function formatDiscovery(d,detail=false){
  const lines=['GEM Hunter V1.19 | Erken davranış analizi'];
  if(!d?.seen)return lines.concat('İlk uygun V1.10 gözlemi bekleniyor.').join('\n');
  lines.push('İzlenen '+d.seen+' coin • MCAP hesaplanan '+d.withSupply,
    'Sonuç ölçümü • 3–6 dk içindeki ilk SOL fiyatı');
  const ratio=g=>g.settled?g.doubled+'/'+g.settled:'—';
  const group=(title,g,keys)=>{
    lines.push('',title+' • '+g.total+' coin',
      'Ölçülen '+g.settled+' • Henüz ölçülemeyen '+g.unknown,
      'En az 2x '+g.doubled+' • Düşen '+g.down+' • En az %50 düşen '+g.halved,
      'Ara fiyat görülen '+g.followed+' • 2x / 5x / 10x / 50x gören '+g.peaks.join(' / '));
    if(g.total)lines.push('2x görüp başlangıcın altına inen '+g.faded+' • %20 düşüp toparlanan '+g.recovered);
    if(detail)lines.push('En az bir kez yarıya düşen '+g.hitHalf);
    if(!g.total)return;
    for(const k of keys){
      const x=g.parts[k];
      lines.push(studyLabels[k]+' • Var '+ratio(x.yes)+' • Yok '+ratio(x.no)+' • Belirsiz '+x.unknown);
      if(detail){
        for(const [label,row] of [['Var',x.yes],['Yok',x.no]]){
          if(row.total)lines.push('  '+label+' • İzlenen '+row.followed+'/'+row.total+' • 5x / 10x / 50x '+row.peaks.join(' / ')+
            ' • Ölçümde yarıya düşen '+(row.settled?row.halved+'/'+row.settled:'—')+' • Sonuç yok '+row.unknown);
        }
      }
    }
  };
  lines.push('Var ve Yok sütunları • Ölçümde en az 2x / ölçülen');
  group('İlk 120 saniye',d.early,detail?Object.keys(studyLabels):['breadth','inflow']);
  group('İlk 15–20 bin $ MCAP gözlemi',d.band,detail?Object.keys(studyLabels):['rising','concentrated']);
  group('İlk erken alıcı grubu',d.buyers,['repeat']);
  lines.push('Sonucu ölçülen cüzdan '+d.wallets+' • İzleme adayı '+d.candidates);
  for(const w of d.leaders)lines.push(w.wallet+' • 2x '+w.hits+'/'+w.n+' • Yarıya düşen '+w.halved);
  const x=d.buyers.parts.repeat;
  if(x.yes.settled<30||x.no.settled<30)lines.push('Cüzdan karşılaştırması için örnek az. Gözlem sürüyor.');
  lines.push('Gruplar örtüşebilir. Fiyat hareketi cüzdan kârını göstermez. Bu analiz alım başlatmaz.');
  return lines.join('\n');
}

const socialLabels={
  unread:'coin bilgisi okunamadı',absent:'bağlantı eklenmemiş',unsupported:'bağlantı desteklenmiyor',
  notFound:'sayfa bulunamadı',unknown:'doğrulanamadı',public:'sayfa görüldü, adres teyitsiz',
  mint:'sayfada coin adresi eşleşti'
};
export function formatSocialRow(row){
  if(!row)return 'Sosyal medya • Henüz sonuç yok';
  return 'X • '+socialLabels[row.x]+' | Telegram • '+socialLabels[row.telegram];
}
export function formatSocial(r){
  const line=(name,g)=>name+' • Ekli '+(r.checked-r.unread-(g.absent??0))+
    ' • Sayfa görüldü '+((g.public??0)+(g.mint??0))+' • Adres eşleşti '+(g.mint??0)+
    ' • Bulunamadı '+(g.notFound??0)+' • Teyitsiz '+((g.unknown??0)+(g.unsupported??0));
  return ['Pump.fun sosyal medya • '+r.checked+' coin • Bilgi okunamadı '+r.unread,
    line('X',r.x),line('Telegram',r.telegram),
    'Adres eşleşmesi hesap sahipliğini veya güvenilirliği kanıtlamaz.'].join('\n');
}
