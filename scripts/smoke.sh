#!/usr/bin/env bash
# Bouwt de volledige stack op een schone state en doorloopt de weg die het
# ertoe doet: eerste beheerder aanmaken, inloggen, map maken, bestand uploaden,
# terugdownloaden, verwijderen.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=.env.smoke
JAR=$(mktemp)
PAYLOAD=$(mktemp)
PROJECT=kluis-smoke
COMPOSE=(docker compose -p "$PROJECT" --env-file "$ENV_FILE")

cleanup() {
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$ENV_FILE" "$JAR" "$PAYLOAD"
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

WACHTWOORD='smoketest wachtwoord 2026'
INHOUD='hallo vanuit de smoketest'

echo "smoke: schone state"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true

echo "smoke: bouwen"
"${COMPOSE[@]}" build

echo "smoke: starten"
"${COMPOSE[@]}" up -d --wait --wait-timeout 240

app() {
  local method=$1 path=$2
  shift 2
  curl -sS -k --resolve 'app.kluis.localhost:443:127.0.0.1' --resolve 'files.kluis.localhost:443:127.0.0.1' \
    -b "$JAR" -c "$JAR" -X "$method" -H 'origin: https://app.kluis.localhost' \
    -H "x-csrf-token: $(csrf)" "https://app.kluis.localhost${path}" "$@"
}

csrf() {
  awk '/kluis_csrf/ { print $7 }' "$JAR" | tail -1
}

json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);console.log(process.argv[1].split(".").reduce((a,k)=>a?.[k],v)??"")})' "$1"
}

echo "smoke: wachten tot Caddy zijn certificaat heeft"
for poging in $(seq 1 60); do
  if [ "$(app GET /api/health -o /dev/null -w '%{http_code}' || true)" = "200" ]; then break; fi
  if [ "$poging" = "60" ]; then
    echo "smoke: Caddy antwoordt niet" >&2
    "${COMPOSE[@]}" logs caddy | tail -30 >&2
    exit 1
  fi
  sleep 1
done

echo "smoke: health"
test "$(app GET /api/health | tr -d '[:space:]')" = '{"status":"ok"}'

echo "smoke: SPA wordt geserveerd"
app GET / | grep -q '<div id="root">'

echo "smoke: eerste beheerder aanmaken"
test "$(app GET /api/setup/status | json needed)" = 'true'
app POST /api/setup -H 'content-type: application/json' \
  -d "{\"email\":\"beheer@example.org\",\"displayName\":\"Beheer\",\"password\":\"$WACHTWOORD\"}" \
  | grep -q '"ok":true'
test "$(app GET /api/setup/status | json needed)" = 'false'

echo "smoke: inloggen"
app POST /api/auth/login -H 'content-type: application/json' \
  -d "{\"email\":\"beheer@example.org\",\"password\":\"$WACHTWOORD\"}" | grep -q 'beheer@example.org'

echo "smoke: map aanmaken"
MAP=$(app POST /api/nodes/root/folders -H 'content-type: application/json' \
  -d '{"name":"Smoketest"}' | json node.id)
test -n "$MAP"

echo "smoke: bestand uploaden"
printf '%s' "$INHOUD" > "$PAYLOAD"
META="parentId $(printf '%s' "$MAP" | base64),filename $(printf 'notitie.txt' | base64),filetype $(printf 'text/plain' | base64)"
LOCATIE=$(app POST /api/uploads -D - -o /dev/null \
  -H 'tus-resumable: 1.0.0' -H "upload-length: $(wc -c < "$PAYLOAD" | tr -d ' ')" \
  -H "upload-metadata: $META" | awk 'tolower($1) == "location:" { print $2 }' | tr -d '\r')
test -n "$LOCATIE"
app PATCH "${LOCATIE#https://app.kluis.localhost}" \
  -H 'tus-resumable: 1.0.0' -H 'upload-offset: 0' \
  -H 'content-type: application/offset+octet-stream' --data-binary "@$PAYLOAD" >/dev/null

BESTAND=$(app GET "/api/nodes/$MAP" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);console.log(v.children.find(c=>c.name==="notitie.txt")?.id??"")})')
test -n "$BESTAND"

echo "smoke: downloaden via de files-origin"
URL=$(app GET "/api/nodes/$BESTAND/download-url" | json url)
test "${URL#https://files.kluis.localhost/}" != "$URL"
TERUG=$(curl -sS -k --resolve 'files.kluis.localhost:443:127.0.0.1' "$URL")
test "$TERUG" = "$INHOUD"

echo "smoke: dezelfde link levert geen inhoud op de app-origin"
# Caddy stuurt op de app-host alleen /api door naar de api; /d/... valt terug op
# de SPA. Wat er ook terugkomt, het zijn niet de bytes van het bestand.
OP_APP=$(curl -sS -k --resolve 'app.kluis.localhost:443:127.0.0.1' \
  "https://app.kluis.localhost/${URL#https://files.kluis.localhost/}")
test "$OP_APP" != "$INHOUD"

echo "smoke: webdav door Caddy"
APPWW=$(app POST /api/app-passwords -H 'content-type: application/json' \
  -d '{"name":"smoketest"}' | json password)
test -n "$APPWW"

dav() {
  local method=$1 pad=$2
  shift 2
  curl -sS -k --resolve 'app.kluis.localhost:443:127.0.0.1' -u "beheer@example.org:$APPWW" \
    -X "$method" "https://app.kluis.localhost/dav${pad}" "$@"
}

dav PROPFIND / -H 'depth: 1' | grep -q '<D:multistatus'
dav PUT /Smoketest/via-webdav.txt --data-binary 'hallo via webdav' -o /dev/null
test "$(dav GET /Smoketest/via-webdav.txt)" = 'hallo via webdav'
test "$(dav GET /Smoketest/via-webdav.txt -o /dev/null -w '%{http_code}' -u 'beheer@example.org:fout')" = '401'

echo "smoke: verwijderen"
ANTWOORD=$(app DELETE "/api/nodes/$BESTAND")
echo "$ANTWOORD" | grep -q '"trashed"' || { echo "onverwacht antwoord: $ANTWOORD" >&2; exit 1; }
test "$(app GET "/api/nodes/$BESTAND" -o /dev/null -w '%{http_code}')" = '404'

echo "smoke: geslaagd"
