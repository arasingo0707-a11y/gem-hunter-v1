#!/bin/sh
# Run on your own VPS after installing Docker and Compose. No wallet or paid API.
set -eu
cd "$(dirname "$0")"
command -v docker >/dev/null 2>&1 || { echo "Docker kurulu değil. Önce Docker kurun."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose bulunamadı."; exit 1; }
umask 077
if [ ! -f .env ]; then cp .env.example .env; fi
chmod 600 .env
# Force paper-only and enable live-paper research, preserve all unrelated user settings.
tmp=$(mktemp .env.tmp.XXXXXX)
trap 'rm -f "$tmp"' EXIT HUP INT TERM
awk '!/^PAPER_TRADING=/ && !/^PAPER_LIVE=/ && !/^X_API_ENABLED=/ && !/^BUBBLE_API_ENABLED=/' .env > "$tmp"
printf '\nPAPER_TRADING=true\nPAPER_LIVE=true\nX_API_ENABLED=false\nBUBBLE_API_ENABLED=false\n' >> "$tmp"
mv "$tmp" .env
docker compose up -d --build
echo "Sanal pilot başlatma isteği gönderildi. Durum kontrolü:"
docker compose ps
echo "Log: docker compose logs -f --tail 50"
