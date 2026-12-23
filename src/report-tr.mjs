// Plain-text Telegram report. Formatting only; never changes trading decisions.
const num=(n,d=0)=>Number.isFinite(n)?new Intl.NumberFormat('tr-TR',{minimumFractionDigits:d,maximumFractionDigits:d}).format(n):'—';
const signed=(n,d=2)=>Number.isFinite(n)?`${n>0?'+':''}${num(n,d)}`:'—';
const date=s=>{const d=new Date(s);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d):'—';};
const duration=h=>{if(!Number.isFinite(h)||h<0)return '—';const m=Math.floor(h*60);return `${Math.floor(m/60)} sa ${m%60} dk`;};
const reasons={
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
  'risk exit':'Risk nedeniyle çıkış',
  'loss threshold':'Zarar eşiği',
  'trailing exit':'Takip eden zarar eşiği',
  'time exit':'Bekleme süresi doldu',
  'partial profit':'Kısmi kâr alma',
  'weak momentum profit':'Zayıflayan hareketle kâr alma',
};
const label=k=>Object.hasOwn(reasons,k)?reasons[k]:'Diğer / tanımsız neden';
export function formatPaperReport(r,kind='hourly'){
  const title={hourly:'📊 GEM HUNTER | SAATLİK RAPOR',stopped:'⏸ GEM HUNTER | TEST DURDURULDU',finished:'🏁 GEM HUNTER | 7 GÜNLÜK TEST SONU'}[kind]??'📊 GEM HUNTER | RAPOR';
  const delta=Number.isFinite(r.markedEquityUsd)&&Number.isFinite(r.startingUsd)?r.markedEquityUsd-r.startingUsd:NaN;
  const rejected=Object.entries(r.rejected??{}).filter(([,v])=>Number.isFinite(v)&&v>0).sort((a,b)=>b[1]-a[1]);
  const rejectTotal=rejected.reduce((sum,[,v])=>sum+v,0);
  const lines=[title,'🧪 SANAL TEST — gerçek işlem yok',`Başlangıç: ${date(r.startedAt)} (Türkiye saati)`,`Geçen süre: ${duration(r.elapsedHours)} / 7 gün`,'',
    '💰 SANAL PORTFÖY',`Başlangıç: ${num(r.startingUsd,2)} $`, `Güncel tahmini değer: ${num(r.markedEquityUsd,2)} $`,
    `Dolar bazında toplam değişim: ${signed(delta)} $`, `SOL bazında toplam değişim: %${signed(r.solReturn*100)}`,`Gerçekleşmiş sanal kâr/zarar: ${signed(r.realizedPnlSol,6)} SOL`,`Tahmini işlem masrafı: ${num(r.feesSol,6)} SOL`,
    '', '📈 İŞLEMLER (test toplamı)',`Alım: ${num(r.buyCount)} | Tam satış: ${num(r.fullSales)} | Kısmi satış: ${num(r.partialSales)}`,`Açık pozisyon: ${num(r.open)}`,`Kârlı çıkış: ${num(r.winningLegs)} / ${num(r.exitLegs)}`,`En büyük düşüş (SOL): %${num(r.maxDrawdown*100,2)}`,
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
export function formatPaperTrade(mint,r){
  const title=r.action==='buy'?'🟢 SANAL ALIM':r.action==='partial'?'🟠 SANAL KISMİ SATIŞ':'🔴 SANAL SATIŞ';
  const lines=[`GEM HUNTER | ${title}`, 'Gerçek işlem yok', `Coin adresi: ${mint}`];
  if(r.action==='buy')lines.push(`Tahmini maliyet (masraflar dahil): ${num(r.costSol,6)} SOL`,`Tahmini fiyat kayması: %${num(r.slippage*100,2)}`);
  else lines.push(`Sanal gerçekleşmiş kâr/zarar: ${signed(r.pnlSol,6)} SOL`,`Neden: ${label(r.reason)}`);
  return lines.join('\n');
}

export function formatLab(lab){
  if(!lab)return 'V1.7 ilk yeni gözlemi bekliyor.';
  const lines=['GEM Hunter V1.7 | Sanal karşılaştırma',date(lab.startedAt)+' itibarıyla • Her hesap 1.000 $',
    lab.uniqueMints+' coin • '+lab.samples+' gözlem • Uygun zaman '+lab.eligibleAge,
    'Doğrulanan dağılım '+lab.actualDistribution+' • Üst sınır kullanılan '+lab.upperBound,
    'Eksik işlem geçmişi '+lab.missingActivity+' • Fiyat kıyası yok '+lab.missingPriceChange,
    'Eşleşen cüzdan işlemi '+lab.walletPairs+' • Geçmiş başarı sinyali '+lab.provenSignals];
  for(const a of lab.arms){
    const m=a.missed;
    lines.push('',a.name+' | Alım '+a.buys+' • Tam satış '+a.fullSales+' • Kısmi '+a.partialSales,
      'Açık '+a.open+' • Fiyatsız '+a.unpriced+' • Başarısız çıkış '+a.failedExitQuotes,
      'Net SOL değişimi %'+signed(100*a.solReturn)+' • En büyük düşüş %'+num(100*a.maxDrawdown,2),
      'Kapanan kâr/zarar '+signed(a.realizedPnlSol,6)+' SOL • Masraf '+num(a.feesSol,6)+' SOL',
      'Likiditeyi geçen '+a.liquid+' • Arzı da geçen '+a.both,
      'Ret sonrası izlenen '+m.followed+'/'+m.rejectedMints+' • 2x '+m.x2+' • 5x '+m.x5+' • 10x '+m.x10+' • Yarıya düşen '+m.halved);
    if(a.halted||a.dailyHalt)lines.push('Zarar limiti etkin.');
  }
  lines.push('Ret sonrası oranlar gözlenen fiyat hareketidir. Satış veya gerçekleşmiş getiri sayılmaz.');
  return lines.join('\n');
}
