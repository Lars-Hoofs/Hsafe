#!/usr/bin/env bash
# Zet de volledige stack op een schone state neer en draait Playwright ertegen.
# Niet tegen een dev-server: dit test ook Caddy, de twee origins en de worker.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=.env.e2e
PROJECT=kluis-e2e
COMPOSE=(docker compose -p "$PROJECT" --env-file "$ENV_FILE")

cleanup() {
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$ENV_FILE"
}
trap cleanup EXIT

cat > "$ENV_FILE" <<EOF2
APP_HOST=app.kluis.localhost
FILES_HOST=files.kluis.localhost
ACME_EMAIL=
SESSION_SECRET=$(openssl rand -base64 48)
SIGNED_URL_SECRET=$(openssl rand -base64 48)
POSTGRES_USER=kluis
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=kluis
STORAGE_PATH=/var/lib/kluis/data
MAX_UPLOAD_BYTES=5368709120
TRASH_RETENTION_DAYS=30
VERSION_RETENTION_COUNT=10
VERSION_RETENTION_DAYS=90
SMTP_URL=
MAIL_FROM=kluis@localhost
REQUIRE_TOTP=false
# In de e2e komt al het verkeer van een adres, dus de limieten per ip zouden
# daar de suite raken in plaats van een aanvaller.
RATE_LIMIT_PER_MINUTE=5000
LOGIN_ATTEMPTS_PER_5MIN=500
CLAMAV_HOST=
EOF2

echo "e2e: schone state"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true

echo "e2e: bouwen en starten"
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 300

echo "e2e: wachten tot Caddy antwoordt"
for _ in $(seq 1 60); do
  status=$(curl -sS -k -o /dev/null -w '%{http_code}' --resolve 'app.kluis.localhost:443:127.0.0.1' \
    https://app.kluis.localhost/api/health || true)
  [ "$status" = "200" ] && break
  sleep 1
done

echo "e2e: Playwright"
E2E_BASE_URL=https://app.kluis.localhost pnpm exec playwright test "$@"

echo "e2e: geslaagd"
