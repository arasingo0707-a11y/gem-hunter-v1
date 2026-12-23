# GEM Hunter V1.5 — araştırma / paper trading

**Gerçek işlem göndermez, cüzdan veya özel anahtar istemez.** Bu sürüm iki bağımsız moddan oluşur:

- **Ücretsiz canlı keşif:** PumpPortal üzerinden yeni token ve migration bildirimlerini kaydeder. Saatlik Telegram durum raporu (isteğe bağlı). Alım/satım verilerine abone olmaz; gerçek veya sanal işlem açmaz.
- **Paper replay:** kronolojik rezerv, risk ve maliyet snapshot'larını kullanarak $1000 başlangıç sanal sermayesiyle karşı-olgusal fill tahmini yapar. Bir demo veri dosyası dahildir; demo gerçek piyasa verisi değildir.

## Hemen ücretsiz test

Node.js 22 (güncel 22.x) veya daha yeni:

```sh
npm run build
npm test
npm run demo
```

Bağımlılık yok, npm install gerekmez. Demo yalnızca yazılım kontrolüdür; geçmiş piyasa performansı değildir.

## VPS / Docker ile ücretsiz keşif

Docker ve Docker Compose kurulu sunucuda:

```sh
git clone https://github.com/arasingo0707-a11y/gem-hunter-v1.git
cd gem-hunter-v1
cp .env.example .env
docker compose up -d --build
docker compose logs -f
```

Node.js ile alternatif: `npm start`. Durmak için `docker compose down`.
Veriler Docker named volume içinde, güne göre JSONL dosyalarında saklanır. Günlük dosya sınırı 25 MB; limit üzeri olaylar düşürülür ve health raporunda sayılır. Bir haftalık kayıttan sonra disk kullanımını kontrol edin. VPS ve Telegram henüz bu repodan kurulmuş değildir. Telegram için BotFather'dan kendi botunuzu açıp chat ID ve token'ı yalnızca VPS'teki .env dosyasına yazın; GitHub'a veya sohbete göndermeyin. Secret içeren .env Git ve Docker build kapsamı dışındadır.

PumpPortal'ın güncel belgesinde newToken/migration ücretsiz; token/account trade akışı 10.000 mesaj başına 0.01 SOL ücretlidir ve API anahtarı gerektirir (23 Aralık 2026). Bu sürüm ücretli akışı içermez. Kaynak: https://pumpportal.fun/data-api/real-time/

## Model ve sınırlamalar

- $1000 / varsayımsal başlangıç SOL/USD 150 = 6.6667 sanal SOL. Pozisyon boyutu anlık snapshot SOL/USD ile $20, maksimum 5 açık işlem. Sermaye SOL olarak muhasebeleştirilir. USD değerleri son bildirilen SOL/USD ile gösterilir. Başlangıç kuru canlı bir fiyat değildir.
- Sadece SOL eşli, migration öncesi varsayımsal sabit çarpım bonding curve modeli: virtual rezervlerden fiyat etkisi, real rezervlerden satış/alım kapasitesi kontrolü. Market cap fiyat olarak kullanılmaz. PumpSwap/migration, diğer token programları ve farklı pair'ler desteklenmez.
- Curve, sağlayıcı, network, priority, tip ve token account maliyetlerinin her biri açıkça girilir; alış/satış ayrı. Demo curve %1.25, sağlayıcı %0.5 yalnızca örnek varsayımdır; kaynağın gerçek ücretini ve blok-0 ücretini doğrulamak gerekir. Güncel ücretler: https://pump.fun/docs/fees ve https://pumpportal.fun/fees/. Ücretli veri akışı eklenirse tüketim bedeli ayrıca araştırma performansına düşülmelidir.
- Volatilite ve gecikmeyle değişen fiyat kayması + rezerv bazlı fiyat etkisi; gereken tolerans %7'yi aşarsa fill yok. Satış yapılamıyorsa açık pozisyonu kârla kapanmış saymaz. Eksik/taze olmayan quote ile alım yok.
- En az 60 saniyelik token, oluşturma bloğu dışında olduğuna dair veri, mint/freeze yetkileri, token programı, top-10 konsantrasyon ve yaratıcı satış riski için olumlu snapshot gerekir. Yüksek risk veya bilinmeyen veri yeni pozisyonu engeller. Bu alanlar henüz RPC'den otomatik toplanmaz, hiçbir token güvenli ilan edilmez.
- Puan: alıcı sayısı, alış/satış hacmi, momentum, erken cüzdan hareketi, geçmiş kapanmış pozisyon örnekleri. WalletBook yalnız kronolojik, ücret dahil kapalı örneklerden geçmiş skoru oluşturur. Aynı mint tekrar sayılmaz, henüz sonlanmamış örnekler sayılmaz. Canlı cüzdan P&L ve cluster analizi yoktur.
- Hipotetik %30 fiyat artışında masraflar sonrası en az %8 potansiyel eşiği. Bu gelecek getiri tahmini değildir. %100 net artışta yarı pozisyon örneği, kalan için momentum ve trailing kontrolü. Zarar eşiği, günlük/toplam portföy düşüşü ve yeniden giriş beklemesi. %35 zarar eşiği veya portföy limiti gerçekleşen zararı garanti etmez; likidite yoksa satış yapılamayabilir.
- MEV riski input'tan gelir. Riskli/bilinmeyen veride alım yok; açık pozisyonda tahmini satış denenir. Bu MEV tespiti değildir; gerçek emir, özel relay, sandwich önleme veya atomik işlem yok.
- Rezervler sonraki satırda piyasa gözlemi olarak kabul edilir, simülasyonun kendi önceki fill'lerinin tüm piyasa üzerindeki etkisi taşınmaz. Fee, rezerv, quote ve risk alanları bağımsız biçimde on-chain doğrulanmadığı sürece replay gerçek piyasa performansı diye raporlanamaz.
- Açık pozisyon fiyatı 120 saniye boyunca güncellenmezse sonraki piyasa olayı geldiğinde mark sıfıra indirilir; bu muhafazakâr muhasebe, gerçek zarar/kapanış değildir.

## Veri sözleşmesi / replay

`npm run replay -- /path/to/snapshots.jsonl`

`fixtures/demo.jsonl` format örneğidir. Her satırın ts alanı epoch ms, sıralı olmalı. `source` ya `synthetic` ya `observed-snapshot`; ikisi aynı çalışmada karıştırılmaz. observed-snapshot etiketi tek başına doğrulama değildir.

Snapshot alanları: mint, ts, quoteTs, solUsd, venue, migrated, sameCreationBlock, ageMs, vSol/vToken (virtual reserves, SOL ve token), realSol/realToken (gerçek rezerv), volatility/adverseMove (oran, ör. .02), latencyMs, mevRisk; fees (curve/provider oran, diğerleri SOL); risk; activity (uniqueBuyers, uniqueSellers, buySol, sellSol, momentum). Wallet-buy ve wallet-sample kayıtları için örnek format ve doğrulama `src/wallets.mjs` içindedir. fee ve risk alanlarını uydurmayın. Raw discovery kayıtları replay snapshot'ı değildir.

## Yedi günlük doğrulama kapısı — HENÜZ BAŞLAMADI

1. Ücretsiz keşif akışının bağlantı, kayıt ve Telegram kontrolü.
2. İşlem akışı, mint/pool doğrulama, doğrulanmış fee/quote ve cüzdan geçmişi entegrasyonu; her servis için ayrı bütçe/onay. Quote/migration kapsamı olmadan paper testi başlamaz.
3. 7 tam gün kronolojik paper kayıtları: işlem ve ret sayısı, net SOL/USD sonuç, ücret/veri maliyeti, max drawdown, başarısız çıkış, unpriced pozisyonlar, veri kapsaması, gecikme.
4. Ücret/gecikme/slippage stres testi ve görülmemiş ikinci örneklem. 7 gün tek başına kârlılık kanıtı değildir.

Bu sürüm gerçek para ile işlem açamaz. Canlı quote/RPC cüzdan ve güvenlik adaptörleri ile uzun ömürlü paper hesap durumu henüz yok; replay tekrar çalıştırılabilir, keşif kayıtları kalıcıdır. Bu aşamada cüzdana para yatırmayın.

## V1.3 — Sosyal medya ve piyasa bağlamı

Sosyal medya modülü **analiz ve uyarı** içindir; sosyal sinyaller alış/satış motorunun kararlarını değiştirmez. V1.4 ek risk kuralları aşağıda. Fiyat/likidite tahmini, işlem quote'u veya güvenlik denetimi değildir.

- DEX Screener: mint adresini tam eşleştirir, Solana'daki geçerli en yüksek görünen USD likiditeli base pool'u seçer; fiyat, likidite, 5dk/1sa hacim ve değişim, alış/satış sayısı, paid boost kayıtları. WSOL/USDC havuzundan SOL trendi bağlamı. Henüz indekslenmemiş token = veri yok; sıfır fiyat kabul edilmez. Kaynak: https://docs.dexscreener.com/api/reference (halka açık ücretsiz API).
- X: exact mint adresini içeren son bir saatlik gönderiler, benzersiz yazar sayısı, 15dk ilgi hızının önceki 45dk ile karşılaştırılması, tekrar eden metin ve yoğunlaşmış paylaşım, risk kelime sayısı. Bunlar bot/sahte hesap, olumlu duygu veya dolandırıcılık tespiti değildir. Kısıtlı/eksik örneklerde hız oranı hesaplanmaz. Sembol/isim araması yapılmaz; kontrat adresi yazılmayan gönderiler kapsam dışı kalır.
- X API kullanım bazlı ücretlendirilir: https://docs.x.com/x-api/introduction . **Varsayılan X kapalı, anahtar olması bile tek başına yeterli değil.** Kullanıcı kendi X Developer Console bütçesini kontrol edip onaylamadan ücretli entegrasyonu açmayın. Tek manuel komut en çok 30 sonuçluk tek sorgu, sayfalama/otomatik retry yok. Bu bir dolar cinsinden harcama kotası değildir; kesin maliyet sağlayıcı tarafından belirlenir. Kimlik bilgileri .env içinde, asla GitHub'da değil.
- Örnek (mint'i kendi token adresinizle değiştirin):
  ```sh
  npm run context -- SOLANA_MINT --save
  # Yalnız kendi API kredisini harcamayı onayladıysanız, .env X_API_ENABLED=true + X_BEARER_TOKEN:
  npm run context -- SOLANA_MINT --x --save
  ```
  Docker ile `docker compose exec gem-hunter npm run context -- SOLANA_MINT --save`.
- Ücretsiz periyodik piyasa yoklaması: .env içinde `CONTEXT_WATCH_MINTS` (virgülle ayrılmış, en çok 5 tam mint adresi). Discovery servisi her 1 dakikada kontrol eder; uyarı bayrağı değişince Telegram'a yollar, raporu günlük kayıt dosyasına ekler. **Otomatik X çağrısı yok.** Canlı portföy henüz olmadığı için liste kullanıcı tarafından seçilir.
- Offline replay: `type: "context"`, aynı `source`, aynı mint ve kronolojik ts alanıyla snapshot kayıtları arasına yerleştirilebilir. Beş dakikadan eski/farklı kaynak/gelecekteki raporlar geçerli bağlam sayılmaz; açık simülasyon pozisyonuna gelen rapor `context-review` olarak yazılır. Sentetik demo bağlamı içerir. Gerçek ve sentetik veriler karıştırılmaz. Sosyal medya sinyalleri otomatik alım/satımda kullanılmaz. V1.4 ciddi likidite/küme risklerinin yeni sanal alımları engelleme kuralı ayrıca değerlendirilmelidir.

Canlı cüzdan/quote adaptörleri ve **otomatik olarak alınan tokenların canlı portföy takibi** henüz tamamlanmış değildir. API ağ erişimi ve Telegram gerçek hesap ile doğrulanmadan çalışıyor varsayılmamalıdır.

## V1.4 — Likidite ve Bubblemaps küme riskleri

- Seçilen en fazla beş token için ücretsiz piyasa gözlemi her 60 saniyede bir; aynı havuz (pair + quote mint) son 5 dakikalık likidite USD ve rezerv örnekleri ile karşılaştırılır. İlk çalıştırmada/restart sonrası geçmiş yoksa önce baseline biriktirir. Eşikler araştırma varsayımıdır: USD likiditesi %25 veya daha fazla düşmüşse uyarı, iki rezerv de en az %20 düşmüşse daha ciddi eşzamanlı rezerv düşüşü uyarısı. USD düşüşü tek başına LP çekimi değildir; iki rezerv düşüşü de zincir üzerindeki LP remove işlemine dair kanıt değildir.
- Havuz değişimi, kayıp index verisi, eski geçmiş, farklı quote varlığı ayrı ele alınır. Görülmeyen havuz sıfır likidite sayılmaz. En fazla 20 görünür havuzdan, önceki ve yeni ana havuzun karşılaştırması yapılır. Geçici değişimler iki örnek arasında kaçabilir.
- Bubblemaps resmi Data API: GET /v0/tokens/map/solana/{mint}. 80 holder varsayılan map; küme arz payı, en büyük küme ve holder sayısı, düzeltilmiş top-10 payı, 10 günden genç cüzdan payı, 10 büyük bağlı kümenin payı. Bilinen CEX/DEX/contract adresleri sağlayıcının varsayılan kümelendirmesinde hariç tutulur; kalan linkler tek kontrol veya manipülasyon ispatı değildir. bundles alanı gerçek launch-time aynı işlem demeti kanıtı değildir.
- Varsayımsal yeni giriş veto eşikleri: en büyük bağlı küme %15, kümelendirilmiş top 10 %35, bağlı ilk 10 küme %30; %25 fresh wallet payı uyarı (tek başına veto değil). Ciddi aynı-havuz iki rezerv düşüşü de veto. Yalnız taze bağlamla offline paper alımı engellenir. Açık pozisyonda uyarı kaydedilir, satış uydurulmaz; alış/satış motorunun mevcut çıkış kuralları ve geçerli quote gerekliliği değişmez. Eksik/eskimiş cluster verisi bilinmiyor olarak kalır, güvenli anlamına gelmez.
- B2B Data API 25 kredi temel map çağrısı (23 Aralık 2026 dokümanı); ücretli sorgu otomatik çalışmaz, key de tek başına yeterli değil. Manuel: hesabın API kredilerini kullanmayı onayladıysanız .env içinde BUBBLE_API_ENABLED=true ve BUBBLE_API_KEY ayarlayın. npm run context -- SOLANA_MINT --bubble --save. Bir çağrı, temel 80 limit, node metadata, refresh, history ve retry yok. Bu bir USD harcama limiti değildir. Kaynak: https://docs.bubblemaps.io/data/api/tokens/map ve https://docs.bubblemaps.io/data/api/tokens/metrics .
- Canlı takip servisi Bubble sorgusu göndermez. Manuel raporlar kayıt dosyasından offline replay içine kronolojik olarak dahil edilebilir. V1.5 zincir inceleme modülü aşağıda; tüm zincir/pool tiplerini kapsamaz. Bubble API ve DEX uçlarının gerçek VPS üzerinde canlı yanıt testi henüz yapılmadı.

## V1.5 — Zincir işlem incelemesi (ücretsiz kamu RPC)

Okuma dışında işlem yapmaz; özel anahtar, API anahtarı veya ödeme yok. Solana mainnet public RPC kullanır, rate-limit veya bağlantı reddinde retry yok. Gerçek işlem gönderen hiçbir metot yoktur.

- Pump bonding curve ve PumpSwap sell/sell_v2: resmî program ID, instruction discriminator ve account index eşleştirmesi; başarılı finalized işlem, exact base mint, signer, kullanıcı token hesabı net azalışı ve curve/pool base vault net artışı. Aynı işlemde aynı wallet/mint tekrar sayılmaz. CPI içi tanınan işlemler de taranır. Yalnız token transferi satış değildir. Programla uyumlu fakat eksik pre/post token balance olan işlemler bilinmiyor kabul edilir.
- PumpSwap withdraw: pool hesabının owner ve discriminator doğrulanması, base/quote/lp mint ve iki vault adresi eşleşmesi, başarılı withdraw instruction, pozitif LP giriş miktarı, kullanıcı LP ve her iki vault net azalması. Birden çok instruction bulunan işlemde net bakiye değişimi işlem seviyesindedir (tek instruction'a kesin miktar atfedilmez). Gösterilen ham miktarlar token minor units. İki rezerv de en az %20 azaldığında büyük doğrulanmış withdraw uyarısı. Bu bir rug-pull hükmü değildir. Pump migrate/migrate_v2 ayrı tanınır; LP withdraw ile karıştırılmaz.
- Ortak fonlama: en az 0.01 SOL tutarlı doğrudan, top-level, signer System Program transferleri; son 24 saat örnekleminde aynı gönderen iki veya daha çok cüzdanı fonlamışsa rapor. İlk fonlama, tüm fonlama yolları veya gerçek kimlik iddiası yoktur. Kullanıcı isterse bilinen servis/borsa adreslerini FORENSICS_EXCLUDED_FUNDERS ile hariç tutar.
- Satış kümesi: son 15 dakikada 60 saniyelik pencere içinde en az 3 farklı gerçek sell instruction sahibi uyarı; aynı örneklemde ortak doğrudan fonlayıcısı bulunan en az 2 satıcının yakın zamanda satış yapması ayrıca risk işareti. Ortak fonlayıcı borsa veya hizmet olabilir; bağlantı ve eşzamanlılık niyet/ortak kontrol kanıtı değildir.
- Creator: doğrulanmış PumpSwap pool hesabındaki coin_creator ya da exact mint sell instruction ile bağlantısı kurulmuş Pump bonding curve hesabındaki creator alanı. Güncel kayıtlı coin creator orijinal deployer/içeriden işlemci olmak zorunda değildir. Seçilen creator cüzdanı ve yakın satış yapan cüzdanların örnek transferleri karşılaştırılır. Doğrudan creator fonlaması ve ortak gönderen işaretlenir.
- Sınırlı örneklem: en çok 12 yakın piyasa işlemi, toplam 4 seçilmiş cüzdan, her biri en çok 4 yakın işlem imzası; 36 RPC çağrısı, 350 ms aralık; 45 saniye bütçe üstü yeni çağrı yok (devam eden çağrı en çok 8 saniye). 429/403 ve tekrar eden hatalarda durur. Hızlı memecoin trafiğinin tamamını kapsamaz. Raporda alınan/eksik işlem ve örneklem sayıları yer alır. Yokluk, güvenlik kanıtı değildir. Mevcut pool adresi verilmezse LP withdraw doğrulanmaz; başka DEX programları desteklenmez.
- Çalıştırmak için kendi token/havuz/cüzdan adreslerinizle:
  npm run forensics -- SOLANA_MINT --pool PUMPSWAP_POOL --wallet OPTIONAL_WALLET --save
  --pool ve --wallet isteğe bağlıdır; seçilen wallet sayısı en fazla 4. --save raporu data/forensics-*.jsonl içine yazar. Docker: docker compose exec gem-hunter npm run forensics -- SOLANA_MINT --pool PUMPSWAP_POOL --save
- Ücretsiz otomatik izleme için .env dosyasında FORENSICS_AUTO=true, FORENSICS_WATCH_MINT=seçilmiş tek mint (aynı zamanda CONTEXT_WATCH_MINTS içinde olmalı). 5 dakikada bir o tokenın sınırlı RPC örneği, bulunan başlıca havuzun on-chain doğrulaması; Telegram'da yeni risk bayrakları. Default kapalı. X/Bubblemaps API çağrısı veya ücretli RPC yoktur.
- Replay: kronolojik type=forensics satırları source ve mint ile aynı veri setine eklenir. Son 5 dakikada büyük doğrulanmış LP withdraw veya ortak fonlanmış yakın-zamanlı satış paterni yeni paper girişini engeller; açık pozisyonlar değerlendirme uyarısı alır, geçerli quote olmadan satılmaz. Raporun kaynağının gerçek on-chain kaydı olduğu offline replay tarafından kanıtlanmaz.

Resmî referanslar:
https://github.com/pump-fun/pump-public-docs/tree/main/idl (pump.json blob 62c20458667fe0f1e86bebb683ecb39984dd60b0, pump_amm.json blob d907b16a91f035aeb3c3182bfa0972a91bf23a86)
https://solana.com/docs/rpc/http/gettransaction
https://solana.com/docs/rpc/http/getsignaturesforaddress
https://solana.com/docs/rpc/http/getaccountinfo
https://solana.com/docs/references/clusters

Testler şema uyumlu sentetik JSON-RPC işlem fixture'larıyla gerçekleştirilir; canlı VPS bağlantısı ve gerçek piyasa paper testi ayrıca doğrulanacaktır.
