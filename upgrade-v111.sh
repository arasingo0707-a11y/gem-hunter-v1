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
# Preflight uses the new image with no stream, no writes to the session.
docker compose run --rm -T --no-deps gem-hunter node -e 'if(process.env.PAPER_LIVE!=="true"||process.env.PAPER_TRADING!=="true"||!["data","/app/data",undefined].includes(process.env.DATA_DIR))process.exit(1)'
docker compose run --rm -T --no-deps gem-hunter node src/paper-live.mjs --validate
docker compose run --rm -T --no-deps gem-hunter node src/paper-live.mjs --hunter-preview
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
  if docker logs --tail 40 "$new" 2>&1 | grep -q 'GEM Hunter V1.11 | SANAL TEST'; then
    echo 'V1.11 açıldı. GEM Avcısı ilk yeni standart gözlemle başlar. Gerçek işlem kapalı. İlk oturum ve sanal hesaplar korundu.'
    exit 0
  fi
  sleep 1
done
echo 'Başlangıç doğrulanamadı. Yedeği koruyun ve docker compose logs --tail 10 gem-hunter çıktısını kontrol edin.'
exit 1
