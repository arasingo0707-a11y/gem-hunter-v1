# GEM Hunter V1

Solana / Pump.fun yeni token gözlemleyicisi. V1 güvenli başlangıç sürümüdür: yalnızca yeni token olaylarını izler ve Telegram'a bildirim gönderir. Gerçek alım-satım, cüzdan imzalama veya özel anahtar kullanımı YOKTUR.

## Gereksinimler
- Docker ve Docker Compose (önerilen) veya Node.js 20+
- Telegram bot token'ı ve bildirim gönderilecek chat ID

## Kurulum
1. Bu depoyu VPS'ye klonlayın: `git clone https://github.com/arasingo0707-a11y/gem-hunter-v1.git && cd gem-hunter-v1`
2. `.env.example` dosyasını `.env` olarak kopyalayın.
3. `.env` içinde `TELEGRAM_BOT_TOKEN` ve `TELEGRAM_CHAT_ID` değerlerini girin. Token'ı kimseyle paylaşmayın.
4. `docker compose up -d --build`
5. Logları kontrol edin: `docker compose logs -f`

## Telegram botu
Bot token'ını Telegram'da @BotFather üzerinden oluşturun. Chat ID'nizi botla konuşma başlattıktan sonra Telegram Bot API `getUpdates` yanıtından öğrenebilirsiniz. Token'ı GitHub'a ASLA yüklemeyin.

## Güvenlik / kapsam
- V1 yalnızca izleme ve Telegram bildirimi yapar.
- 7 günlük paper-trading değerlendirmesi için önce veri akışının sürekliliği, token olayları ve bildirim gecikmeleri kaydedilmelidir. Bu başlangıç sürümü otomatik paper emir/fill simülasyonu içermez.
- Seed phrase, private key veya cüzdan dosyası gerektirmez.
- `.env` Git tarafından yok sayılır.
- Bu yazılım yatırım tavsiyesi değildir. Meme token'lar aşırı risklidir.

## Veri kaynağı
PumpPortal WebSocket veri akışı (`wss://pumpportal.fun/api/data`) üzerinden `subscribeNewToken` aboneliği kullanılır. Servis/API davranışı değişebilir; bağlantı hatalarında logları kontrol edin.

## Geliştirme
`npm install`, `npm run build`, `npm start`.
