#!/usr/bin/env bash
# Zet een stack op, vult hem, maakt een backup, gooit alles weg en zet de
# backup terug. Slaagt alleen als het bestand daarna nog te downloaden is.
#
# Dit is de test achter de belofte in docs/backup.md. Een backupprocedure die
# nooit is teruggezet is geen backupprocedure.
set -euo pipefail

cd "$(dirname "$0")/.."

export ENV_FILE=.env.backuptest
export COMPOSE_PROJECT=kluis-backuptest
JAR=$(mktemp)
BACKUP=$(mktemp -d)
COMPOSE=(docker compose -p "$COMPOSE_PROJECT" --env-file "$ENV_FILE")

cleanup() {
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$ENV_FILE" "$JAR" "$BACKUP"
}
trap cleanup EXIT

cat > "$ENV_FILE" <<EOF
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
CLAMAV_HOST=
EOF

WACHTWOORD='backuptest wachtwoord 2026'
INHOUD='deze regel moet de restore overleven'

csrf() { awk '/kluis_csrf/ { print $7 }' "$JAR" | tail -1; }

app() {
  local method=$1 path=$2
  shift 2
  curl -sS -k --resolve 'app.kluis.localhost:443:127.0.0.1' -b "$JAR" -c "$JAR" -X "$method" \
    -H 'origin: https://app.kluis.localhost' -H "x-csrf-token: $(csrf)" \
    "https://app.kluis.localhost${path}" "$@"
}

json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);console.log(process.argv[1].split(".").reduce((a,k)=>a?.[k],v)??"")})' "$1"
}

aanmelden() {
  for _ in $(seq 1 60); do
    [ "$(app GET /api/health -o /dev/null -w '%{http_code}' || true)" = "200" ] && break
    sleep 1
  done
  app POST /api/auth/login -H 'content-type: application/json' \
    -d "{\"email\":\"beheer@example.org\",\"password\":\"$WACHTWOORD\"}" > /dev/null
}

echo "backuptest: stack starten"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 240

echo "backuptest: vullen"
for _ in $(seq 1 60); do
  [ "$(app GET /api/health -o /dev/null -w '%{http_code}' || true)" = "200" ] && break
  sleep 1
done
app POST /api/setup -H 'content-type: application/json' \
  -d "{\"email\":\"beheer@example.org\",\"displayName\":\"Beheer\",\"password\":\"$WACHTWOORD\"}" > /dev/null
aanmelden

MAP=$(app POST /api/nodes/root/folders -H 'content-type: application/json' \
  -d '{"name":"Backuptest"}' | json node.id)
PAYLOAD=$(mktemp)
printf '%s' "$INHOUD" > "$PAYLOAD"
META="parentId $(printf '%s' "$MAP" | base64),filename $(printf 'bewaren.txt' | base64)"
LOCATIE=$(app POST /api/uploads -D - -o /dev/null -H 'tus-resumable: 1.0.0' \
  -H "upload-length: $(wc -c < "$PAYLOAD" | tr -d ' ')" -H "upload-metadata: $META" \
  | awk 'tolower($1) == "location:" { print $2 }' | tr -d '\r')
app PATCH "${LOCATIE#https://app.kluis.localhost}" -H 'tus-resumable: 1.0.0' -H 'upload-offset: 0' \
  -H 'content-type: application/offset+octet-stream' --data-binary "@$PAYLOAD" > /dev/null
rm -f "$PAYLOAD"

echo "backuptest: backup maken"
bash scripts/backup.sh "$BACKUP/kopie" > /dev/null

echo "backuptest: alles weggooien"
"${COMPOSE[@]}" down -v > /dev/null
"${COMPOSE[@]}" up -d --wait --wait-timeout 240 > /dev/null

echo "backuptest: terugzetten"
bash scripts/restore.sh "$BACKUP/kopie" > /dev/null

echo "backuptest: controleren"
rm -f "$JAR"
JAR=$(mktemp)
aanmelden

BESTAND=$(app GET "/api/nodes/$MAP" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);console.log(v.children.find(c=>c.name==="bewaren.txt")?.id??"")})')
test -n "$BESTAND"

URL=$(app GET "/api/nodes/$BESTAND/download-url" | json url)
TERUG=$(curl -sS -k --resolve 'files.kluis.localhost:443:127.0.0.1' "$URL")
test "$TERUG" = "$INHOUD"

echo "backuptest: geslaagd, database en bestanden zijn terug"
