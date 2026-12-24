# GEM Hunter V1.20 | Satış sonrası takip ve karar karşılaştırması

Yalnızca simülasyon çalışır. Program emir göndermez, özel anahtar istemez ve ücretli veri akışı açmaz. Güncelleme mevcut yedi günlük pilotun başlangıç ve bitiş tarihlerini, bakiyelerini ve işlem geçmişini korur.

## Satıştan sonra ne oldu?

VPS’te son sekiz satışı ve GEM Avcısı özetini görmek için aşağıdaki komutu çalıştırın.

```sh
cd ~/gem-hunter-v1 && docker compose exec -T gem-hunter npm run paper:after
```

Bir coin için komutun sonuna ` -- ` ve tam adresini veya en az beş karakterli benzersiz adres başlangıcını ekleyin. Bu rapor yalnız kayıtları okur. Beş sanal hesabın işlemleri ayrı tutulur. Aynı coin için kısmi ve tam satışın saati, miktarı ve karşılaştırma fiyatı farklı olabilir.

- Bot her satıştan **5, 10, 15, 30, 60 ve 180 dakika** sonra SOL fiyatına bakar. Satış anındaki sanal rezerv oranını başlangıç fiyatı kabul eder. Fiyat ilk kez 2x, 5x veya 10x eşiğine ulaşmış olarak ölçüldüğünde Telegram bildirimi oluşturur. Tek ölçümde geçilen eşikler birleştirilir. Bu kontroller arasındaki hareketler kaçabilir.
- Telegram’da GEM Avcısı için 30. dakika ölçümü de bildirilir. Satış anında elden çıkarılan miktarın daha sonra satıldığı bir senaryo hesaplanır. Yeni rezervler, ilk satışın ücret, gecikme ve fiyat hareketi varsayımları, %7 kayma sınırı ve aynı miktara düşen alım maliyeti kullanılır. **Bekleme farkı** tahmini yeni satış gelirinden ilk satış gelirinin çıkarılmasıyla bulunur. Pozitif fark, zararın azalması anlamına da gelebilir. Rezerv ya da kayma kontrolü geçmezse net tahmin verilmez.
- Senaryo, ara risk çıkışlarını, değişen işlem maliyetlerini ve satışın gerçekten gerçekleşip gerçekleşmeyeceğini modellemez. Sanal hesapta ikinci bir satış veya nakit hareketi oluşturmaz. Yalnızca doğrulanabilen açık SOL eğrileri izlenir. Mayhem, desteklenmeyen eğri veya eğrinin tamamlanması takibi sonlandırır. PumpSwap’a geçilmez.
- Ölçüm için hedef zamandan itibaren 45 saniyelik zincir zamanı aralığı ve en fazla 30 saniyelik veri yaşı kabul edilir. Aynı adresteki eşzamanlı ölçümler birleştirilir. En fazla 50 adreslik grup başına iki genel RPC çağrısı yapılır. Mevcut ortak hız sınırı korunur. Ek PumpFomo sorgusu gerekmez.
- Eski satışların henüz gelmeyen hedefleri izlenir. Kaçan ölçümler boş kalır. Yedi günlük test sona erdiğinde yeni ölçüm yapılmaz. Aynı veri birimindeki `paper-after-*.jsonl` dosyası ölçümleri ve onaylanmış Telegram bildirimlerini saklar. Gönderim hatası tekrar denenir. Gönderim ile onay kaydı arasındaki kesinti aynı mesajın tekrarlanmasına yol açabilir. Dosya okunamazsa veya 32 MiB sınırına ulaşırsa bu ek takip durur ve rapor uyarır.

## Geçmiş sonuçlar sonraki kararları nasıl etkiler?

Alım mesajında aynı sanal hesabın benzer girişleri gösterilir. Gruplar girişteki piyasa değeri aralığına (11 bin $ altı, 11–20 bin $, 20 bin $ üzeri veya bilinmeyen) ve işlem geçmişinin tamlığına göre ayrılır. Satış mesajı ayrıca satış nedenini, tam veya kısmi satışı ve kâr, başabaş veya zarar durumunu eşleştirir. Aynı coin kendi geçmişine göre puanlanmaz. Her farklı adres yalnız bir kez, son uygun örneğiyle sayılır. Karar anından sonra gelen ölçümler önceki kararlara taşınmaz.

Deneme eşikleri en az 5 farklı ölçülmüş adres ve zamanı gelmiş benzer satışların en az %80’inde geçerli net tahmindir. Bu örneklerin en az %70’inde 30 dakika beklemek daha iyi görünür ve satış geliri farkının ortancası en az %5 olursa bot yeni benzer satışta ayrı bir bekleme denemesi seçer. Kural yalnız düşük etkinlik veya zayıflayan hareketle kâr alma nedeniyle yapılan tam satışlar için geçerlidir. Seçilen denemelerin sonraki 30 dakika sonuçları ayrı puanlanır. Ölçüm yoksa başarı veya zarar yazılmaz. Bu eşikler deney amaçlıdır ve kârlılık kanıtı oluşturmaz.

Ana stratejinin satış zamanı, risk çıkışları ve bakiyesi değişmez. Seçim bir sonraki sanal kararın yanında raporlanır. Kayıtlar aynı oturum içinde yeniden başlatmadan sonra korunur.

## Hangi coin neden alınmadı?

VPS’te önce aşağıdaki kısa raporu açın. Bu komut yalnız mevcut kayıtları okur.

```sh
cd ~/gem-hunter-v1 && docker compose exec -T gem-hunter npm run paper:why
```

GEM Avcısı’nın sanal alım kaydı bulunmayan ve ölçümlerden birinde ilk fiyatının en az iki katına ulaşan coinlerden en yüksek oranlı 10 aday görünür. Böyle aday yoksa son taramadaki ilk beş adres gösterilir. Özet her adres için son altı olayı gösterir. Tüm geçmişi görmek için komutun sonuna boşluk, `--` ve tam coin adresi ekleyin. En az beş karakterli benzersiz adres başlangıcı da kullanılabilir.

Liste sırası, tahmini yaş ve piyasa değeri, sıra gelmeden süre dolması, veri doğrulama sorunları ve GEM Avcısı kararları ayrı gösterilir. Zamanlar Türkiye saatidir. İlk fiyat sonrasındaki oranlar işlem yapılabilirliğini veya net kârı göstermez. V1.18 ve öncesinin mevcut kararları okunur. Kaydedilmemiş eski kuyruk olayları için gerekçe tahmin edilmez.

## Taramada ne değişti?

- İki ek görev taze listedeki farklı adayları eşzamanlı inceler. Ana döngü açık pozisyon ve diğer gözlemlere devam eder. Aynı adres aynı anda iki kez incelenmez. Gelen sonuçlar sırayla kaydedilir. Satış kontrolleri ilk boş RPC isteğinde önceliklidir.
- Solana sorgu başlangıçları arasında tüm görevlerde ortak en az 350 ms bulunur. Gözlem başına en fazla 36, bağımsız fiyat grubu başına en fazla iki RPC isteği yapılır. 403 veya 429 durumunda yeni sorgular en az bir dakika bekler. Her adayın bir dakikada inceleneceği garanti edilmez.
- 60 saniyelik liste süresi dolduğunda eski üyelik kanıtı kullanılmaz. Planlı taramada sıra gelmeyenler için kota uygunsa bir ek tarama denenir. Aksi halde sonraki tarama beklenir. Aynı adres güncel listede yeniden görünürse kendi grubundaki diğer adaylarla dönüşümlü sıraya girer. PumpFomo için 1.200 istek sınırı korunur.
- Listeye göre en az 60 saniye yaş ve 11.000 $ eşiğini geçen grup önce incelenir. [PumpFomo liste verisinde](https://pumpfomo.com/docs/pump-board) aynı adresin iki ardışık ölçümündeki 24 saatlik USD hacim farkı, aradan geçen dakikaya bölünür. Ölçümler arasında 1–60 dakika olmalıdır. Önceki değer eksikse veya sayaç gerilemişse artış varsayılmaz. Bu yaklaşık hız yalnız sıralamada kullanılır. Doğrulanmış alım kuralları ve 10. dakikada başlayan düşük hareket kontrolü korunur.
- Kısa rapordaki `İnceleme başladı` verisi sorguya alınan adresleri, `GEM kararı` ise GEM Avcısı kararına ulaşanları sayar. `Süresi dolan` adresler için o taramada sıra gelmemiştir. Bir sonraki tarama ayrı sayılır. Kapasiteyi gerçek sunucuda bu sayaçlarla değerlendirin.

## GEM Avcısı ne zaman satar?

Alımdan 10 dakika sonra, geçerli satış fiyatı bulunan her gözlemde son 60 saniyenin doğrulanmış alım ve satımlarına bakılır. **Toplam işlem sayısı 5’ten az ve toplam hacim 1 SOL’den düşükse** kalan pozisyon sanal olarak kapatılır. Bunlar deneme eşikleridir. Hacim alım ve satım tutarlarının toplamıdır. Aynı cüzdanın farklı işlemleri ayrı sayılır.

Örneğin 4 işlem ve 0,8 SOL hacim bu çıkışı tetikler. 5 işlem veya 1 SOL hacim varsa izleme sürer. Eksik geçmiş sıfır işlem sayılmaz. Geçerli bir gözlem gelene kadar bu kural satış başlatmaz. Tarama aralığı ve veri gecikmesi nedeniyle kontrol tam 10. dakikaya denk gelmeyebilir. Düşük hareket nedeniyle satışta Telegram mesajı süreyi, işlem sayısını ve hacmi gösterir.

Risk, zarar, takip eden stop ve kâr alma kuralları ilk andan itibaren çalışır. Diğer sanal hesaplar değişmez. V1.17 ve önceki kayıtlar eski kuralla okunur. Güncelleme sırasında açık olan GEM Avcısı pozisyonları ilk V1.18 gözleminden itibaren yeni kuralı kullanır. Süre ilk alımdan hesaplanır.

## V1.20 giriş kuralları

Beş sanal hesap için **Hareketliler veya Popülerler listelerinden en az birinde görünmek yeterli**. İki listede de görünen aynı Solana adresi tarama başına bir kez kuyruğa girer. Listelerden birinin bile güncel verisi alınamadığında, eksik veriyi üyelik kanıtı saymamak için yeni sanal alımlar durur. V1.13–V1.15 kayıtlarında iki listeye birlikte girme şartı korunur.

Beş sanal hesap yeni alımlar için oluşturma işleminden itibaren 1–60 dakikayı kabul eder. Tam 60 dakika kabul edilir. Bir saat dolması satış emri oluşturmaz. Doğrulanmış eğri kasası hariç en büyük on cüzdanın toplam payı en fazla %49 olabilir. Bu ölçüm farklı cüzdanların aynı kişiye ait olduğunu tespit edemez.

Sahip dağılımı doğrulanamadığında kasa dışındaki arzın üst sınırı kullanılır. Bu sınır %49 üzerinde kalırsa alım yapılmaz. 11.000 $ MCAP, Mayhem dışlama, bağımsız bağlam kontrolleri ve %7 kayma kuralları korunur. Eski işlemler kendi kurallarıyla yüklenir. Açık pozisyonlar alındıkları dönemin yoğunlaşma sınırını korur.

Kısa rapor, tamamlanmış eğrileri önce ayırır. Kalan adreslerden bir saati geçenleri ve ön seçime giren 10–60 dakikalık adayları ayrı sayar. Sayılar liste verisine dayanır, aynı coin tekrar sayılabilir. Alım için yaş ayrıca zincirden doğrulanır. Son taramada listeye göre 1–60 dakika yaşında, en az 11.000 $ ve eğrisi açık görünen tek liste ve ortak liste adresleri ayrıca sayılır. Ön seçim, iki listeden gelen farklı adresler üzerinden hesaplanır. Bu aşamada piyasa değeri ve asgari yaş tahminleri önceliklendirme içindir. Bu sayım ek API isteği kullanmaz.

### 10–20 bin $ erken izleme

Aynı grupta hacim artışları eşitse giriş yaşına ulaşmış 10–20 bin $ aralığındaki coinler öncelik alır. Yeni coin akışında SOL cinsinden piyasa değeri varsa güncel SOL fiyatıyla tahmini bu aralıkta olan adaylar öncelikli incelenir. Bu tahmin alım başlatmaz. Aralıkta doğrulanan aday için bir hızlı tekrar planlanır. Liste dışında kalmışsa mevcut listenin süresi geçtikten sonra bir kez daha kontrol için sıraya alınabilir. Kota ve kuyruk sınırları geçerlidir. İzleme tabanı 10.000 $, sanal alım tabanı 11.000 $ kalır. 20.000 $ üzeri için yeni bir yasak yoktur.

Bot V1.16 ile listelerden herhangi birinde tamamlanmış işareti taşıyan adresleri günlüğe kaydeder. Bir adres ilk kez bu şekilde görüldüğünde daha önce kaydedilen taze, Mayhem dışı, açık eğri gözlemleriyle eşleştirilir. 10–20 bin $ aralığında görülenler ve o aralıkta GEM Avcısı tarafından alınanlar ayrı sayılır. Alınmayanlarda liste dışı ve teyitsiz retler örtüşebilir. Bu, tüm piyasanın tarandığını veya kazanç elde edilebileceğini göstermez. V1.14 liste taramalarında tamamlanan adresler saklanmadığı için eski taramaların eşleşmesi geriye dönük kurulamaz.

## V1.19 kullanıyorsanız

Çalışan pilotun sunucusunda tek komut yeterli.

```sh
cd ~/gem-hunter-v1 && git pull --ff-only origin main && sh upgrade-v120.sh
```

Geçerli biçimde kayıtlı PumpFomo anahtarı korunur. Başlangıçta otomatik kısa rapor alınır. Sonradan tekrar görmek için `docker exec gem-hunter-v1-gem-hunter-1 npm run paper:brief` çalıştırın. Rapor dosyadan okunur. Tarama ve alım sayıları V1.20 dönemine, pozisyonlar tüm döneme aittir. Bir adres farklı taramalarda tekrar sayılabilir. İlk tarama henüz bitmemiş olabilir.

### Ön seçimden sonra fiyatlar nasıl hareket etti?

Telefonda son altı adayı ve tüm adayların özetini görmek için aşağıdaki komutu kullanın. Komut her dizinde çalışır.

```sh
cd ~/gem-hunter-v1 && docker compose exec -T gem-hunter node src/paper-live.mjs --prices | fold -s -w 55
```

- V1.17 her başarılı taramada Hareketliler veya Popülerler listesinden ön seçime giren farklı adresleri bağımsız olarak izler. 1–60 dakika ve en az 11.000 $ tahminini sağlayanlar önceliklidir. Bu grup raporda “Liste eşiğinde” olarak görünür. İzlemeye girmek sanal alım başlatmaz.
- İlk fiyat için taramadan sonraki 90 saniye içinde kesinleşmiş ilk geçerli SOL rezerv fiyatı aranır. İlk fiyat alınamazsa yeni bir taramada tekrar denenebilir. İlk geçerli fiyatı olan adres tekrar sayılmaz. Önceki sürümlerde eksik kalan fiyatlar geriye dönük doldurulmaz.
- **1, 5, 10, 15 ve 30. dakikalar** ilk fiyatın zincir zamanından hesaplanır. Her hedefte o andan itibaren en fazla 45 saniyelik aralık kabul edilir. Ekranda gerçek zaman farkı saniye olarak yer alır. Liste dışına çıkmak takibi kesmez. Mayhem veya eğri tamamlanması halinde ölçüm sona erer. PumpSwap fiyatı ile devam edilmez.
- Kısa rapor ve saatlik Telegram özeti ilk fiyatları, eksikleri ve GEM Avcısı hesabında alım kaydı olmayan coinlerin sonuçlarını gösterir. Her satırdaki kesir o süreye ulaşan kaç coinin ölçüldüğünü gösterir. Örneğin 3/5 için iki ölçüm eksiktir. 2x ve yarıya inme sayaçları ilgili anda görülen fiyatlara aittir. Ara zirveler ve işlem maliyetlerinden sonraki kazanç bu ölçümlerden çıkarılamaz.
- Fiyatlar mevcut veri biriminde oturum başına ayrı bir `paper-prices-*.jsonl` dosyasında tutulur. Yeniden başlatmada kalan ölçümler devam eder. Dosya okunamazsa veya 64 MiB sınırına gelirse fiyat takibi durur ve raporda uyarı görünür. Sanal hesaplar kendi günlüklerini kullanır.
- [Pump eğrisi](https://github.com/pump-fun/pump-public-docs/blob/main/docs/PUMP_PROGRAM_README.md) için [Solana program adresi](https://solana.com/docs/core/pda/pda-derivation) hesaplanır. [Toplu hesap okuması](https://solana.com/docs/rpc/http/getmultipleaccounts) her grupta en fazla 50 eğri ve 50 mint içerir. Grup başına en fazla iki genel Solana RPC isteği yapılır. Hedef başına en fazla dört deneme vardır. 403 veya 429 yanıtı fiyat takibini bir dakika bekletir. Ek PumpFomo isteği yapılmaz. 30 saniyeden eski, gelecekteki veya doğrulanamayan veriler fiyat olarak kullanılmaz.

### Tüm adresler ve eski tek liste sonuçları

```sh
cd ~/gem-hunter-v1 && docker compose exec -T gem-hunter npm run paper:moves
```

Komut mevcut günlüğü okur. Ek API isteği veya emir oluşturmaz. Kısa raporda ve Telegram’da özet, bu komutun çıktısında adres ve gözlenen fiyat oranları bulunur. Sanal alım durumu GEM Avcısı hesabındaki tüm kayıtlara göre gösterilir. Aynı adres her dönem için bir kez sayılır.

- V1.15 taramasında tek listedeki adayların yalnızca sayısı saklandı. Başka bir gözlemde iki listenin durumu doğrulanmış ve GEM Avcısı liste koşulu nedeniyle reddetmişse, ilk böyle reddin fiyatı kullanılabilir. Adresin belirli bir eski taramadaki adaylardan biri olduğu yalnız sayaçtan anlaşılamaz.
- V1.16 taramalarında tek listede temel koşulları sağlayan adres ve kaynak saklanır. İlk görülmeden sonraki 60 saniyede alınabilen ilk geçerli zincir fiyatı başlangıçtır. İzleyen 10 dakika içinde kaydedilen daha yeni fiyatlar, coin listeden çıksa bile kullanılır. Mayhem, tamamlanmış eğri ve 30 saniyeden eski fiyatlar dışarıda tutulur.
- Oranlar SOL cinsinden gözlenen rezerv fiyatına göredir. Örneğin 2x ve 0,5x aynı coinde görülebilir. Örnekleme aralığında kaçan hareketler, satış olanağı, komisyon ve kayma sonrası getiri bilinmez. Yetersiz fiyat verisi ayrı gösterilir. Bu ölçümler kararlara girmez.

### Satış fiyatı alınamazsa

Beş hesapta da geçerli bir tam satış fiyatının ilk alınamadığı andan itibaren beş dakika geçerse pozisyon ayrı izlemeye taşınır. Arada geçerli bir fiyat gelirse süre sıfırlanır. Veri kesintisi de fiyat alınamamasına yol açabilir. Başlangıçta eski kayıtlar kendi kurallarıyla oynatılır. Süreyi doldurmuş pozisyonlar için ayrı izleme olayı günlüğe eklenir. Tamamlanmış test değişmez.

- Aktif kapasite açılır. Pozisyon açık kalır ve portföyde sıfır SOL değerle izlenir. Maliyeti ve kalan adedi saklanır. Nakit eklenmez, satış veya gerçekleşmiş kâr/zarar kaydedilmez. Zarar limitleri geçerlidir.
- Bot yaklaşık on dakikada bir tekrar bakar. Başka bir hesap aynı coini aktif izliyorsa o ölçümler de kullanılır. Rezerv yeterli görünürse ve fiyat kıyası eskimişse ikinci ölçüm için kısa bir ek deneme yapılır. Ağ gecikmeleri kontrolü erteleyebilir.
- Rezerv, %7 kayma sınırı, masraflar ve veri geçerliliği dahil tam satış koşulları sağlanırsa kalan miktarın tamamı sanal olarak kapatılır. Telegram ayrı izlemeye geçişi ve sonradan gerçekleşen sanal satışı ayrı bildirir.

## İlk anahtar kurulumu ve liste kontrolü

1. [PumpFomo](https://pumpfomo.com/signin) üzerinden Telegram ile giriş yapın. Ücretsiz planda kalın. Cüzdan, para yatırma veya abonelik gerekmez.
2. Panelde yeni bir API anahtarı oluşturun. Yalnızca `read:pump` yetkisini seçin. Anahtarı güvenle saklayın, sohbet veya ekran görüntüsünde paylaşmayın. [Anahtar bilgileri](https://pumpfomo.com/docs/account-keys-create)
3. Çalışan pilotun sunucusunda `cd ~/gem-hunter-v1 && git pull --ff-only origin main && sh upgrade-v120.sh` çalıştırın.
4. Terminal anahtarı istediğinde yapıştırıp Enter tuşuna basın. Girdi görünmez. Değer sunucudaki `.env` dosyasında kalır. Boş Enter mevcut ayarı korur. Geçersiz biçimde yükseltme başlamaz.
5. `Listeler okundu` ve ardından `V1.20 açıldı` satırlarını kontrol edin. Görülen ortak sayı, o andaki iki listede de bulunan Solana Pump adreslerinin sayısıdır. Sıfır olabilir. Liste isteği başarısız olsa bile V1.20 kurulabilir. Listeler doğrulanamazsa yeni sanal alım olmaz. Anahtarı değiştirmek için proje klasöründe `sh upgrade-v120.sh --key` çalıştırılabilir.

Beş sanal hesapta alım için Solana mint adresi Hareketliler (Movers) veya Popülerler (Trending) listelerinden en az birinde bulunmalıdır. [Pump.fun Explore](https://pump.fun/explore) verisi için [bağımsız PumpFomo liste servisi](https://pumpfomo.com/docs/pump-board) kullanılır. Bot, PumpPortal yeni coin örneklemesine ek olarak iki listedeki benzersiz adresleri öncelikli kuyruğa alır. Listede mezun olmuş veya bir saatten eski görünen adresleri atlar. Liste yaşı ve piyasa değeri ön seçim içindir. Akıştan imza alınamadıysa en fazla iki sayfa Solana işlem imzası taranır. Oluşturma işlemi, Pump programı ve adres doğrulanamazsa adayla işlem yapılmaz. 1–60 dakika aralığı, 11.000 $ MCAP, Mayhem ve mevcut risk kuralları korunur. Bu şartların birleşimi hiç alım üretmeyebilir.

İlk otomatik tarama açılışta yapılır. Sonrasında iki liste için hedef aralık 20 dakikadır. Kalan kota azaldığında süre uzayabilir. Kota elverdiğinde giriş süresi ve MCAP koşullarını geçen adaylar ek tarama başlatabilir. Sınırlı sürede tüm adresler incelenemeyebilir ve kısa hareketler kaçabilir. Her iki liste için en fazla 60 saniyelik veri kabul edilir. Kanıt eksikse, kota dolarsa veya listeye erişilemezse yeni alım yoktur. Açık pozisyonların satışları listeye bağlı değildir. Önceki kayıtlar kendi kurallarıyla geri yüklenir. Raporun liste sayaçları V1.13 ve sonraki giriş kontrollerini gösterir. Aynı coin birden fazla kez sayılabilir.

[Ücretsiz kota](https://pumpfomo.com/docs) aylık 2.500 kredidir. Yalnızca ücretsiz, başka uygulamalarla paylaşılmayan bir anahtar kullanın. Program bakiye yüklemez, ücretli abonelik açmaz. Servisin maliyetleri değişebilir. Bu pilotta tanılama dahil toplam 1.200 liste isteği sınırı vardır. İstek zamanları kalıcı veri biriminde tutulur. Bu sayaç otomatik sıfırlanmaz. Durum için `docker compose exec -T gem-hunter npm run paper:status` çalıştırın. İki listeye erişimi tekrar denemek için `docker compose exec -T gem-hunter node src/paper-live.mjs --boards-check` çalıştırabilirsiniz. Bu kontrol kota kullanır.

## V1.12 giriş kuralı

İlk pilot, Mevcut, Dengeli, Agresif ve GEM Avcısı yeni sanal alım için **en az 11.000 $ MCAP** arar. Bot bu tahmini her gözlemde sanal SOL rezervini sanal token rezervine bölerek, çıkan fiyatı toplam token arzı ve SOL/USD değeriyle çarparak hesaplar. Karar öncesinde değer yuvarlanmaz. Hesap yapılamıyorsa yeni alım yoktur. Eşiğe ulaşan coin diğer risk, süre ve satış kontrollerinden de geçmelidir.

Eşik altındaki coinler mevcut tarama sırasına göre izlenir. Aynı coin sonraki bir gözlemde en az 11.000 $ değerindeyse yeniden değerlendirilebilir. Önceki bir zirve giriş izni sağlamaz. Tüm fiyat hareketleri örnekleme aralarına sığmayabilir. Bu sınır açık pozisyonların satışlarını engellemez veya tek başına satış başlatmaz. V1.11 ve öncesinin işlemleri ilk kurallarıyla geri yüklenir.

Saatlik raporun MCAP satırı V1.12 ve sonraki sürümleri kapsar. Sayım, zamanı ve bağlamı uygun standart coinlerin taze fiyat gözlemlerini kullanır. Eşiğe ulaşan aynı coin bir kez sayılır. Alttaki gözlem sayıları tekrarları içerir. Bu sayılar alım veya kâr tahmini vermez.

## GEM Avcısı nasıl çalışır?

Yeni hesap, modunun standart olduğu doğrulanmış ilk V1.11 veya sonraki sürüm gözleminde 1.000 $ karşılığı sanal SOL ile başlar. İlk pilot, Mevcut, Dengeli ve Agresif hesapları kendi kurallarıyla devam eder. Açık pozisyonlar takipte önceliklidir. Bu yüzden yeni alımlar yeni coin taramasını yavaşlatabilir.

- **Giriş** için en az 0,25 SOL gerçek rezerv gerekir. Coin 1–60 dakika yaşında olmalıdır. Her coin için tek sanal alım, alım başına 10 $ artı sabit giderler ve aynı anda en fazla iki aktif pozisyon sınırı vardır. Puan eşiği ve fiyatın %30 yükseleceği senaryoya dayalı koşul bu hesapta kullanılmaz. Sosyal medya bilgisi giriş şartı değildir. V1.12 ile bu hesapta da 11.000 $ alt sınırı geçerlidir.
- **Eksik kanıt** kabul edildiğinde alım işaretlenir. Eksik işlem geçmişinde kurucu satışı ve olumsuz akış gözden kaçabilir. Yalnızca ilk karşılaştırmada hareket bilinmiyorsa maliyet hesabı için %2 varsayılır. Süresi dolmuş kıyas ve çıkışlar için bu varsayım kullanılmaz. Yeni satış fiyatı hesaplanamazsa pozisyon açık ve fiyatsız kalır, değeri sıfır sayılır.
- **Korunan kontroller** arasında Mayhem ve belirsiz modun elenmesi, yetkiler, gözlenen kurucu satışı ve olumsuz akış, ilk 10 payı veya üst sınırı için %49 sınırı, taze veri, bağlam riski, zarar limitleri ve işlem başına %7 kayma tavanı bulunur. Alımdan hemen sonra satış hem güncel hem de alımla değişecek rezervlerde hesaplanır. İki tahminden birinde satış yapılamazsa veya masraflar dahil tahmini kayıp %15'i aşarsa alım yapılmaz. Bu kontrol sonraki satışın gerçekleşmesini garanti etmez.
- **Çıkış** için mevcut risk, zarar, takip ve kâr kuralları çalışır. Alımdan 10 dakika sonra düşük işlem sayısı ve hacim de birlikte değerlendirilir. Sonraki fiyatlar gözlenen rezervlere dayanır. Sanal alımın eklediği SOL sonraki ölçümlere taşınmaz.
- **Sonuçlar** Telegram bildirimlerinde ve durum raporunda görünür. Alım anında geçmişi eksik ve tam olan gruplar ayrı gösterilir. Kârlı sayısı ve grup net sonucu yalnız tamamen kapanmış pozisyonların tüm satışlarını içerir. Toplam portföy değişimi açık pozisyonları da içerir. 10–20 bin $ piyasa değeri aralığındaki alımlar ayrıca sayılır.

Eski V1.11 stratejisinin V1.10 gözlemleriyle geçmiş denemesi ayrı bir komutla yapılabilir. Bu eski denemede 11.000 $ filtresi yoktur. Bu okuma Telegram bildirimi göndermez ve pilot hesabına ya da yeni hesaba işlem eklemez. O dönemde bazı coinler sonraki dakikalarda izlenmediği için geçmiş denemesinde açık kalan pozisyonlar olabilir. Tekrar görmek için sunucuda proje dizininde `docker compose exec -T gem-hunter npm run paper:preview` çalıştırın.

## V1.10 ile değişenler

- **Mayhem filtresi** pilotu ve tüm sanal profilleri kapsar. Doğrulanan Pump oluşturma işleminde Mayhem açıksa aday doğrudan elenir. Diğer adaylarda kesinleşmiş Pump eğri hesabının `is_mayhem_mode` alanı kontrol edilir. Yalnızca açıkça kapalı olduğu doğrulanan coinler değerlendirilir. Arz büyüklüğü veya coin adı ile karar verilmez. Mod okunamıyorsa yeni giriş yapılmaz. Mayhem coinleri için yeni alım, ret sonrası fiyat bildirimi, sosyal sorgu, cüzdan puanı veya davranış takibi yapılmaz. Eski bir açık sanal pozisyon varsa sadece doğrulanabilen risk çıkışı denenir. Çıkış hesaplanamazsa pozisyon fiyatsız kalır.
- **Geçmiş** dosyada korunur. V1.9 ve öncesi mod bilgisi taşımadığı için o dönemin istatistiklerini doğrulanmış verilerle karıştırmıyoruz. Cüzdan geçmişi, ret sonrası hareketler, dağılım, veri kalitesi ve erken davranış araştırması V1.10 gözlemleriyle yeniden başlar. Normal yeniden başlatmalar V1.10 verilerini de geri yükler. Portföy toplamları tüm dönemi içerir. Saatlik Telegram mesajında son başlatmadan beri elenen Mayhem sayısı ayrıca gösterilir.
- **Sosyal medya** kontrolü her uygun coinin ilk gözleminden sonra arka planda bir kez yapılır. Oluşturma işlemindeki IPFS veya Arweave bağlantısından erişilebilen coin bilgilerinde X ve Telegram alanları aranır. Yalnız desteklenen açık profil, X gönderisi, topluluk veya Telegram bağlantıları sınırlı sürede kontrol edilir. Harici proje siteleri ziyaret edilmez. Bu özellik ücretli X API'sini etkinleştirmez. Hesap açmaya, mesaj göndermeye veya bir gruba katılmaya çalışmaz.
- **Sonuçları okuma** Bağlantı eklenmiş olması, sayfanın görülebilmesi ve açık sayfa içeriğinde aynı büyük/küçük harflerle tam mint adresinin bulunması ayrı ölçülür. Hesabın gerçekten kurucuya ait olduğu kanıtlanamaz. Giriş ekranı, erişim engeli, hız sınırı veya zaman aşımı doğrulanamadı olarak gösterilir. Okunamayan coin bilgisi ile bağlantı eklenmemiş olması ayrıdır. Bu ölçüm tek başına alım puanını etkilemez. Kontrol bitmeden giden ilk bildirimde sonuç henüz görünmeyebilir. Saatlik özette toplamlar, `paper:status` çıktısında ayrıca son beş sonuç yer alır. Tek coin için `npm run paper:status -- MINT_ADRESI` kullanılabilir.

Teknik kaynaklar [Pump hesap şeması](https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json), [oluşturma alanları](https://github.com/pump-fun/pump-public-docs/blob/main/docs/instructions/COIN_CREATION.md) ve [Pump coin bilgileri](https://github.com/pump-fun/pump-fun-skills/blob/main/create-coin/references/METADATA.md).

## Çalışan Docker pilotunu güncelleme

Sunucuda proje klasöründen çalıştırın.

```sh
git pull --ff-only origin main && sh upgrade-v120.sh
```

Komut imajı oluşturur, mevcut kayıtları kontrol eder ve liste erişimini sınar. Sonra pilotu kısa süre durdurur, ana dizininizde gem-hunter-backup ile başlayan özel bir klasöre günlük yedeği alır ve aynı veri biriminden yeniden başlatır. Bu sırada Telegram durdurma mesajı gelebilir. Eski ve yeni botu aynı anda açmayın. Hata olursa kayıtları, .env dosyasını ve kilidi silmeyin. Durumu kontrol etmek için aşağıdaki komutları kullanın.

```sh
docker compose ps
docker compose logs --tail 10 gem-hunter
```

Güncelleme sonrasında geçmişi yeniden incelemek için `docker compose exec -T gem-hunter npm run paper:compare` komutunu kullanın. Komut dosyaya yazmaz. Eski raporlardaki eksik cüzdan verilerini geriye dönük üretmez. Geçmişte yalnızca o sırada izlenen coinlerden alınmış örnekler vardır. Takibi kesilen pozisyonların çıkışları belirsiz kalabilir.

## Erken davranış raporu

Saatlik Telegram özetlerine erken davranış analizi eklenir. Tüm grupları ve karşılaştırmaları görmek için şu komutu kullanın.

```sh
docker exec gem-hunter-v1-gem-hunter-1 npm run paper:status
```

Araştırmada V1.10 ile doğrulanan gözlemler kullanılır. Eski sürümlerde eksik olan alanlar tahmin edilmez. Ek RPC isteği, özel anahtar veya ücretli hizmet gerekmez. Bu analiz sanal hesapların puanlarını ve limitlerini değiştirmez.

### Hangi zamanlar karşılaştırılır?

Her grupta coin başına tek başlangıç fiyatı saklanır. Bir coin birkaç grupta bulunabilir. Grupların sayılarını toplamayın.

- **İlk 120 saniye** içinde alınan ilk geçerli gözlem, işlem geçmişi eksik olsa bile sayılır.
- **15–20 bin dolar** aralığına V1.15 ile ilk 60 dakikada denk gelen ilk geçerli gözlem alınır. Tahmini MCAP, SOL cinsinden anlık token fiyatının toplam arz ve SOL/USD kuru ile çarpımıdır. İki gözlem arasında atlanan fiyatlar tahmin edilmez.
- **İlk erken alıcı grubu** ilk 120 saniyede karşılaşılan, bir dakikalık işlem verisi tam olan ve kurucu dışında en az bir doğrulanan alıcı içeren ilk gözlemdir. Aynı adres bir kez sayılır. Alım anındaki gerçekleşmiş maliyet bilinmez. Fiyat referansı grubun gözlendiği andır.

Yalnızca Pump SOL eğrisinde, oluşturma bloğundan sonraki en fazla 30 saniyelik fiyatlar kullanılır. Başlangıçtan sonraki altı dakikada örneklenen 2x, 5x, 10x ve 50x seviyeleri iç içedir. Sonuç için 3–6 dakika arasındaki ilk geçerli fiyatın başlangıç fiyatına oranı sabitlenir. Bir coin önce 2x görüp ölçüm anında başlangıcın altına inebilir veya en az %20 düşüp başlangıca dönebilir. Sonuçtan sonra gelen fiyatlar bu iki sınıfı değiştirmez. Tüm oranlar SOL cinsindendir. Ölçülemeyen sonuçlar ayrı tutulur. Yoğun işlem gören coinlerde veri kesintileri, kısa izleme süresi ve PumpSwap geçişi sonuçları yanlı hale getirebilir.

### Cüzdanlar ve davranışlar

En az beş farklı coinde zamanlı sonucu bulunan ve bunların en az %60'ında sonuç ölçümünde 2x veya üzeri fiyat gözlenen erken alıcılar izleme adayıdır. Aday listesinde ilk üç adres gösterilir. Yeni coin için yalnız o coin oluşturulmadan önce öğrenilen sonuçlar geçerlidir. Geçmiş başarı durumu her yeni başlangıç gözleminde sabitlenir. Sonradan adaylıktan çıkan cüzdanın eski etiketleri değişmez. Yeni adayların sonraki coinlerde nasıl sonuç verdiği aday gözlenmeyen grupla karşılaştırılır. İki gruptan herhangi birinde 30'dan az ölçüm varken örnek az uyarısı görünür. Bu deneme eşikleri başarı kanıtı sağlamaz ve otomatik alım açmaz.

Ayrıntılı rapor ayrıca farklı alıcı sayısını, SOL alım ve satım hacimlerini, fiyat yönünü, kurucu satışını, doğrulanmış ilk on adres payını ve kurucunun daha önceki bir coinindeki en az %50 düşüşü inceler. Her koşul için **Var** ve **Yok** yanında sonuç anında en az 2x görülen coin sayısı ve toplam ölçüm sayısı bulunur. Örneğin 2/12, ölçülen 12 coinin ikisinin o anda en az 2x olmasıdır. Eksik veri **Belirsiz** olarak gösterilir. Sonraki satırlarda ara zirveler ve kayıplar da ayrılır. Birden fazla adres tek kişiye ait olabilir. Cüzdanın gerçekten sattığı, kâr ettiği veya sosyal ilgiyi temsil ettiği varsayılmaz. Kapanmış işlemlere dayanan eski cüzdan sayacı bağımsızdır.

## V1.8 raporlarını okuma

Telegram saatlik portföy mesajını ayrı bir veri kalitesi mesajı izler. İsterseniz sunucuda aşağıdaki komutla hesapları ve son ret örneklerini görüntüleyebilirsiniz. Komut veri dosyasını değiştirmez ve Telegram mesajı göndermez.

```sh
docker exec gem-hunter-v1-gem-hunter-1 npm run paper:status
```

- **Kapsam** V1.7 sanal hesapları ve ilk pilotun başlangıcı korunur. Güncel veri kalitesi sayımları V1.10 ile başlar. RPC sayaçları süreç yeniden başlatıldığında sıfırlanır ve saatlik Telegram mesajı ile Docker günlüklerinde gösterilir. Yöntem bazında süreler JSON günlüklerindedir.
- **Tarama** Bir dakikalık aralık ilk 16 imzaya sığmazsa son imzadan geriye 12 kayıt daha istenir. Yeni sayfanın kayıp, tekrarlı veya yetersiz olması, tarama sırasında listenin başının değişmesi ve doğrulanamayan başarılı işlemler eksik veri sayılır. Bir gözlem en fazla 36 RPC isteği kullanır. İstekler arasında en az 350 ms hedeflenir. 403 veya 429 yanıtı bir dakikalık bekleme başlatır. Ücretli hizmet kullanılmaz.
- **Hesap doğrulama** Yeni alıcı hesabında önceki token bakiyesi yoksa aynı işlemde token programının doğrulanmış hesap açılışı, başlangıçta sıfır lamport, doğru sahip ve mint, eşleşen kasa azalışı gerekir. Bu hareket cüzdanın kârlı kapanış örneği sayılmaz.
- **Yeniden kontrol** Açık pozisyonlar önceliğini korur. En az 1 SOL rezervli adaylar, yeni adaylar ve gecikmiş kontroller arasında sırasıyla iki, bir ve bir sıra paylaşılır. Boş sıralar atlanır. En fazla dört aday öncelikli kuyrukta tutulur. Fiyat kıyası için önceki gözlem en çok 120 saniyelik olabilir.
- **Ret nedeni** İlk engelde gözlenen koşul, eksik veri veya ikisinin aynı anda bulunması ayrı sayılır. Diğer retler puan, kayma ve portföy sınırlarını da kapsar. Arz üst sınırı tek başına gerçek yoğunlaşma kanıtı sayılmaz. V1.7 kayıtlarında yer almayan geçmiş ayrıntıları bilinmiyor olarak kalır.
- **Ret sonrası hareket** İlk geçerli ret fiyatından sonraki on dakikada gözlenen 2x, 5x ve 10x geçişlerinde her profil ve seviye için bir kez bildirim denenir. Aynı gözlemdeki geçişler birlikte gösterilir. Eski bildirimler açılışta tekrar gönderilmez. Fiyat hareketi satış yapılabileceğini veya kâr elde edileceğini göstermez. Konsol özeti ilk geçişi ve en son beş gözlemi içerir.

Teknik kaynaklar [Solana işlem geçmişi](https://solana.com/docs/rpc/http/getsignaturesforaddress), [işlem yapıları](https://solana.com/docs/rpc/json-structures) ve [token hesapları](https://solana.com/docs/tokens/basics/create-token-account).

## V1.7 ile başlayan karşılaştırma

İlk yeni gözlemde, aynı SOL/USD kuru ve 1.000'er sanal dolarla bağımsız üç hesap açılır. Her hesap aynı sırayla aynı anlık verileri alır. Karşılaştırma ilk pilot ile aynı anda biter. Her yeni başlatmada hesaplar kayıtlı gözlemlerden yeniden oluşturulur.

| Profil | En az SOL rezervi | En az puan | İşlem büyüklüğü |
| --- | ---: | ---: | ---: |
| Mevcut | 5 | 70 | 20 USD |
| Dengeli | 2 | 65 | 15 USD |
| Agresif | 1 | 60 | 10 USD |

Her hesap aynı anda en fazla iki aktif pozisyon taşır. Fiyat kayması sınırı %7, ilk on sahip için eşik %49. Satış kapasitesi, tahmini masraflar, eksik veya eski veri ve zarar sınırları korunur. Telegram raporunun ilk bölümü ilk pilotu, ikinci bölümü güncelleme sonrası üç hesabı gösterir. Bunların bakiyelerini toplamayın. Mevcut profili de yeni dağılım ve cüzdan verilerini kullanır. Kıyaslamada birkaç parametre birlikte değişir. Sonuç farkı tek başına bir değişkene bağlanamaz.

- **Veri toplama** Tek ücretsiz yeni token bağlantısı kullanılır. Yeni coin kuyruğu altı aday alır. Ortak adresler ve gecikmeli takipler ayrı kuyruklara girer. 12 saniyelik tarama hedefi, gerektiğinde 28 imzaya kadar inceleme ve açık pozisyonlar için dönüşümlü öncelik vardır. RPC sınırlaması ve hatalar gerçek hızı etkiler. Başarısız bir gözlem, satış yapıldığı anlamına gelmez. Günlük dosyası 160 MiB sınırında durur.
- **Dağılım** En az 1 SOL olan uygun eğrilerde Solana getProgramAccounts ile mint filtresi uygulanır. En fazla 5.000 hesapta aynı sahip adresinin bakiyeleri toplanır. Doğrulanan eğri kasası sıralama dışında tutulur. Toplam arz, kasa ve yakın finalized slot kontrol edilir. Tek kişi birden fazla adrese sahip olabilir. Servis yanıt vermezse on dakika beklenir. Eksik veya tutarsız veride kasa dışındaki tüm arzı kapsayan ihtiyatlı üst sınır korunur.
- **Cüzdan geçmişi** Yalnızca örnekte görülen, tek imzalı, sıfır bakiyeden başlayıp aynı token hesabında aynı miktarı satarak kapanan basit işlem çiftleri kaydedilir. Ödeyenin SOL bakiye farkı kullanılır. Eksik pencere, kısmi satış ve belirsiz hareketler dışlanır. Son 30 günde mevcut coin dışında en az 10 farklı kapanmış örnek, pozitif toplam net sonuç ve en az %60 kârlı örnek aranır. Geçmiş otomatik olarak birikir. Bu kısıtlı örnek hesabın tam geçmişini temsil etmez.
- **Reddedilen coinler** İlk geçerli ret fiyatından sonraki on dakikada gözlenebilen en yüksek ve düşük rezerv fiyatları izlenir. 2x, 5x ve 10x sayaçları iç içedir. Aynı coin yarıya da düşmüş olabilir. Takip edilen coin sayısı ayrıca gösterilir. Göç sonrası, eski ve eksik fiyatlar sayılmaz. Bu istatistikler portföye girmez.
- **Sınırlar** Ücretler hâlâ tahminidir. PumpSwap sonrasında satış simülasyonu yoktur. Kamu RPC erişimi garanti edilemez. Hiç işlem olmaması mümkündür. Fiyatı alınamayan pozisyonlar portföyde ihtiyatlı şekilde sıfır değerle izlenebilir.

Teknik kaynaklar [Solana getProgramAccounts](https://solana.com/developers/docs/rpc/http/getprogramaccounts), [RPC sınırları](https://solana.com/docs/references/clusters) ve [PumpPortal](https://pumpportal.fun/data-api/real-time/).

## Önceki sürümlerin kurulum ve model notları

Alttaki V1.6 metnindeki kuyruk, örnekleme, dosya sınırı ve karşılaştırma özelliklerinin güncel değerleri yukarıdadır. Yeni kurulum için aşağıdaki Docker yönergeleri geçerlidir.

# GEM Hunter V1.6 — araştırma / paper trading

**Gerçek işlem göndermez, cüzdan veya özel anahtar istemez.** Bu sürüm üç bağımsız moddan oluşur:

- **Ücretsiz canlı keşif:** PumpPortal üzerinden yeni token ve migration bildirimlerini kaydeder. Saatlik Telegram durum raporu (isteğe bağlı). Alım/satım verilerine abone olmaz; gerçek veya sanal işlem açmaz.
- **Canlı paper pilot (V1.6):** ücretsiz keşif akışından sınırlı token örnekleri, public Solana RPC ve sanal hesap. Varsayılan kapalı. Gerçek emir yok.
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

## V1.6 — Canlı piyasa ile sanal pilot ve kolay kurulum

**Sıfır gerçek sermaye, özel anahtar yok, gerçek işlem yok.** VPS maliyeti, kullanıcı seçerse ayrıca. Pilot, canlı veri entegrasyonu araştırmasıdır; başarılı işlem/kârlılık kanıtı değildir.

### İlk kurulum (Docker yüklü kendi VPS'iniz)

1. GitHub deposunu kendi sunucunuza klonlayın. Yeni hesap veya ödeme yapmadan önce aylık fiyat ve vergi kontrolü.
2. Proje klasöründe sh setup-paper.sh komutu .env dosyasını oluşturur/günceller, PAPER_TRADING=true ve PAPER_LIVE=true yapar, ücretli X/Bubblemaps'ı kapatır, Docker Compose başlatır. Önceden girilen Telegram ayarlarını korur. No real trade.
3. docker compose logs -f --tail 50 ile durum; docker compose ps ile süreç. docker compose down durdurur; named volume kayıtları kalır. --volumes kullanmayın.
4. Telegram'da resmi @BotFather üzerinden /newbot; bot tokenını yalnız sunucunuzdaki .env dosyasına yazın (asla sohbete/GitHub'a değil). Kendi botunuza /start gönderin. Docker'a env yeniden yükleme için docker compose up -d --force-recreate; ardından docker compose exec gem-hunter npm run telegram:check -- --find-chat ile özel sohbet ID listesini bulun. TELEGRAM_CHAT_ID değerini kendi sohbet ID'niz olarak .env'e yazın, yeniden oluşturun ve docker compose exec gem-hunter npm run telegram:check ile test mesajını gönderin. Telegram yapılandırması tamamlanana kadar stdout logları çalışır.
5. Tek sunucu/tek pilot instance. Journal kilidi beklenmeyen kill/crash durumunda kalabilir; aktif süreç olmadığı kesinleşmeden lock dosyasını silmeyin. Journal dosyalarını silmeyin; tekrar başlatıldığında aynı session yeniden oluşturulur.

Node.js güncel 22.x ile VPS dışında: npm run paper:live -- --check ayar kontrolü; npm run paper:live açık bir test başlatır. Çalıştırmak için ücretli RPC, X veya PumpPortal işlem anahtarı gerekmez.

### Pilotun kapsamı

- Yeni token akışı ücretsiz PumpPortal subscribeNewToken. En çok üç bekleyen candidate ve iki açık sanal pozisyon; yaklaşık 20 saniyelik sıralı örneklem, yaratılış işlemine finalized olabilmesi için en az 45 saniye, en çok 60 dakika yeni giriş penceresi. Akışın tamamı değil.
- Pump create/create_v2 işlemi exact mint + program + signer ile doğrulanır. Curve, mint, curve token vault aynı getMultipleAccounts çağrısında okunur; hesap sahibi ve state doğrulanır. Yalnız SOL quote bonding curve. SPL Token ve Token-2022 yalnız metadata pointer/metadata + immutable owner gibi açıkça izin verilen uzantılar; transfer fee/hook/unknown extension yok.
- Top holders kamu RPC metodu kapalı olduğundan toplam arz eksi doğrulanmış curve vault bakiyesinin toplam arza oranı kullanılır. Bu, curve dışı arzın tamamının tek cüzdanda olabileceği varsayımıyla top-10 için **muhafazakâr üst sınır**, gerçek holder/cluster analizi değildir. Finalized block time en fazla 30sn eski olmalı (pilot engine). Gecikme ve volatilite buffer, %7 maksimum. Coinbase SOL/USD indicative spot ile başlangıç 1000 USD SOL karşılığı; fiyat güncellenemezse yeni işlem yok.
- Yakın 8 curve signature içinden 60sn trade örneği; program ve mint, signer, base token ve SOL hareketi uyumlu tek buy/sell instruction. Eksik, parse edilemeyen, yeni oluşturulan ve pre-balance bulunmayan veya kırpılmış örnekte sinyal bilinmiyor, giriş yok. Başarılı cüzdan skorları için gerçek ücret dahil tarihsel kapanmış veri henüz otomatik toplanmaz; provenWallets=0. Creator dump ve MEV risk alanları sınırlı örnekleme dayalı proxy, gerçek ortak sahiplik veya MEV koruması değil. Birden fazla işlem veya hesap değişimi blok zamanı arasında kaçabilir.
- Ücret varsayımları: curve %1.25, ek sağlayıcı stres varsayımı %0.5, network/priority/tip/account SOL tahminleri (gerçek sağlayıcı tahsilatı yoktur). Erken/oluşturulduğu blokta işlem alınmaz.
- Açık pozisyonlarda ücretsiz DEX Screener bağlamı gelecekteki snapshot için ayrı zaman damgasıyla toplanabilir. Veri yoksa uydurulmaz. Ücretli X/Bubblemaps ve tam wallet geçmişi henüz canlı pilotta otomatik bağlanmaz; V1.5 forensic taraması ayrı araştırma komutudur. Migration sonrası PumpSwap fill modeli henüz yok; göçmüş/fiyatlanamayan pozisyon satılmış sayılmaz. Pozisyonun fiyatı alınamazsa unpriced işaretlenir.
- Kayıt: paper-live.jsonl (özel Docker volume). Header başlangıç kuru ve zamanı; her snapshot, sonuçların yeniden üretilebilmesi için append-only kaydedilir. Restart kaldığı yerden replay; 160 MiB günlük sınırında durur, üzerine yazmaz. 7 gün sonunda yeni gözlem durur, açık pozisyonlar otomatik kârlı satış sayılmaz. Yedi gün takvim süresi tek başına yeterli veri demek değildir: doğrulanmış snapshot sayısı, retler, kapsama, masraf ve unpriced pozisyonları değerlendirin. Sınırlı/boş örneklem başarısız veya yetersiz deneydir.
- Doğrulama: test ortamında ücretsiz create WebSocket olayı ve Coinbase spot yanıtı alındı; kısa smoke testte yeni tokenlar görüldü ama geçerli snapshot/kapanış elde edilmedi. Uçtan uca canlı veri ve VPS ağ performansı ayrıca gözlenmelidir. 7 günlük test henüz başlatılmadı.

### V1.6.1 — Türkçe Telegram raporları

Telegram saatlik, durdurma, 7 günlük bitiş ve sanal işlem bildirimleri okunabilir Türkçe düz metindir. JSON ayrıntıları Docker loglarına yazılmaya devam eder. Açık pozisyon ve tam/kısmi çıkışlardan toplam sanal alım sayısı hesaplanır. Birikimli portföy ve doğrulanmış snapshot sayıları journal ile korunur; kuyruk/bağlantı/eksik gözlem sayaçları son başlatmadan itibaren tutulur. Dolar bazındaki değer SOL/USD kuruna bağlıdır; işlem PnL'si ve masraflar SOL olarak ayrıca gösterilir. Aynı coin birden fazla snapshot oluşturabilir. Bu güncelleme strateji, journal biçimi veya 7 günlük başlangıç zamanını değiştirmez; yeni Docker imajı uygulanırken kısa bir kesinti olabilir. Veri volume'unu silmeyin.
