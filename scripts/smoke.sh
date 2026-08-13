#!/usr/bin/env bash
# Bouwt de volledige stack op een schone state en controleert dat hij leeft.
# Wordt per fase uitgebreid met de functies die dan bestaan.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=.env.smoke
PROJECT=kluis-smoke
COMPOSE=(docker compose -p "$PROJECT" --env-file "$ENV_FILE")

cleanup() {
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$ENV_FILE"
}
trap cleanup EXIT

cat > "$ENV_FILE" <<EOF
APP_HOST=app.localhost
FILES_HOST=files.localhost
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
CLAMAV_HOST=
EOF

echo "smoke: schone state"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true

echo "smoke: bouwen"
"${COMPOSE[@]}" build

echo "smoke: starten"
"${COMPOSE[@]}" up -d --wait --wait-timeout 180

app() {
  local path=$1
  shift
  curl -sS -k --resolve "app.localhost:443:127.0.0.1" "https://app.localhost${path}" "$@"
}

echo "smoke: health"
test "$(app /api/health | tr -d '[:space:]')" = '{"status":"ok"}'

echo "smoke: SPA wordt geserveerd"
app / | grep -q '<div id="root">'

echo "smoke: geslaagd"
