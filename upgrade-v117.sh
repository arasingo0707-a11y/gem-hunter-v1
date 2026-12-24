#!/bin/sh
# In-place upgrade only. Keep the original project, env, named volume and session.
set -eu
cd "$(dirname "$0")"
umask 077
old=$(docker compose ps -q gem-hunter)
[ -n "$old" ] && [ -f .env ] || { echo 'Çalışan pilot ve .env bulunamadı. Güncelleme yapılmadı.'; exit 1; }
docker exec "$old" node -e 'if(process.env.PAPER_LIVE!=="true"||process.env.PAPER_TRADING!=="true")process.exit(1)'
vol=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{.Name}}{{end}}{{end}}' "$old")
[ -n "$vol" ] || { echo 'Pilot veri birimi bulunamadı.'; exit 1; }
docker compose build gem-hunter
# Read only from the terminal. Never put the value in command arguments.
if [ -t 0 ] && { [ "${1:-}" = "--key" ] || ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?PUMPFOMO_API_KEY[[:space:]]*=[[:space:]]*pf_live_[a-zA-Z0-9_-]{8,}' .env; }; then
  tty_state=$(stty -g)
  trap 'stty "$tty_state"' EXIT
  trap 'exit 1' HUP INT TERM
  stty -echo
  echo 'Ücretsiz PumpFomo read:pump anahtarını yapıştırıp Enter tuşuna basın. Yazı görünmez.'
  echo 'Boş Enter mevcut ayarı korur. Anahtar yoksa yeni sanal alımlar kapalı kalır.'
  IFS= read -r boardkey || exit 1
  stty "$tty_state"
  trap - EXIT HUP INT TERM
  echo
  if [ -n "$boardkey" ]; then
    case "$boardkey" in
      *[!a-zA-Z0-9_-]*) echo 'Geçersiz anahtar biçimi, güncelleme yapılmadı.'; exit 1 ;;
      pf_live_????????*) ;;
      *) echo 'Geçersiz anahtar biçimi, güncelleme yapılmadı.'; exit 1 ;;
    esac
    tmp=$(mktemp .env.tmp.XXXXXXXX)
    trap 'rm -f "$tmp"' EXIT
    awk '!/^[[:space:]]*(export[[:space:]]+)?PUMPFOMO_API_KEY[[:space:]]*=/' .env > "$tmp"
    printf '\nPUMPFOMO_API_KEY=%s\n' "$boardkey" >> "$tmp"
    unset boardkey
    mv "$tmp" .env
    trap - EXIT
  fi
fi
# Preflight uses the new image with no stream, no writes to the session.
docker compose run --rm -T --no-deps gem-hunter node -e 'if(process.env.PAPER_LIVE!=="true"||process.env.PAPER_TRADING!=="true"||!["data","/app/data",undefined].includes(process.env.DATA_DIR))process.exit(1)'
docker compose run --rm -T --no-deps gem-hunter node src/paper-live.mjs --validate
lists=ok
docker compose run --rm -T --no-deps gem-hunter node src/paper-live.mjs --boards-check || lists=paused
backup=$(mktemp -d "$HOME/gem-hunter-backup.XXXXXXXX")
echo "Yedek dizini $backup"
docker compose stop -t 25 gem-hunter
trap 'docker start "$old" >/dev/null || echo "Eski süreç yeniden başlatılamadı. Veri birimini koruyun."' EXIT
docker cp "$old:/app/data/paper-live.jsonl" "$backup/paper-live.jsonl"
test -s "$backup/paper-live.jsonl"
docker compose run --rm -T --no-deps gem-hunter sh -ec 'test ! -e /app/data/paper-live.lock && node src/paper-live.mjs --validate'
trap - EXIT
docker compose up -d --no-build --force-recreate --no-deps gem-hunter
new=$(docker compose ps -q gem-hunter)
test -n "$new"
test "$vol" = "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{.Name}}{{end}}{{end}}' "$new")"
for i in $(seq 1 30); do
  if docker logs --tail 40 "$new" 2>&1 | grep -q 'GEM Hunter V1.17 | SANAL TEST'; then
    echo 'V1.17 açıldı. Bağımsız fiyat takibi açık. Ölçümler 1, 5, 10, 15 ve 30. dakikalarda denenir. Gerçek işlem kapalı. İlk oturum ve sanal hesaplar korundu.'
    [ "$lists" = ok ] || echo 'Liste kontrolü başarısız. Liste verisi doğrulanana kadar yeni alım yapılamaz.'
    docker exec "$new" node src/paper-live.mjs --brief || echo 'Kısa rapor henüz alınamadı. Bir dakika sonra tekrar kontrol edin.'
    echo 'İlk fiyat için yaklaşık bir dakika bekleyin. Kısa fiyat raporu için docker exec '"$new"' npm run paper:prices'
    exit 0
  fi
  sleep 1
done
echo 'Başlangıç doğrulanamadı. Yedeği koruyun ve docker compose logs --tail 10 gem-hunter çıktısını kontrol edin.'
exit 1
