#!/usr/bin/env bash
# Zet een backup terug.
#
#   scripts/restore.sh <backupmap>
#
# Dit overschrijft de huidige database en bestandsopslag. De api en worker gaan
# eerst uit, zodat er niets meeschrijft tijdens het terugzetten.
set -euo pipefail

cd "$(dirname "$0")/.."
# Leest een env-bestand zonder het uit te voeren.
#
# `. .env` lijkt handig maar is het niet: een waarde met een spatie erin, zoals
# OIDC_BUTTON_LABEL=Inloggen met SSO, wordt dan een commando. Docker compose
# accepteert zo'n regel wel, dus het bestand is niet fout; de manier van lezen
# was dat.
lees_env() {
  while IFS='=' read -r sleutel waarde; do
    case "$sleutel" in '' | \#*) continue ;; esac
    waarde=${waarde%\"}
    waarde=${waarde#\"}
    waarde=${waarde%\'}
    waarde=${waarde#\'}
    export "$sleutel=$waarde"
  done < "$1"
}
lees_env "${ENV_FILE:-.env}"

BRON=${1:?geef de backupmap op}
BRON=$(cd "$BRON" && pwd)
test -f "$BRON/database.dump"
test -f "$BRON/files.tar.gz"

COMPOSE=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} --env-file "${ENV_FILE:-.env}")

echo "restore: api en worker stoppen"
"${COMPOSE[@]}" stop api worker

echo "restore: database"
"${COMPOSE[@]}" up -d db
"${COMPOSE[@]}" exec -T db dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB"
"${COMPOSE[@]}" exec -T db createdb -U "$POSTGRES_USER" "$POSTGRES_DB"
"${COMPOSE[@]}" exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$BRON/database.dump"

echo "restore: bestanden"
"${COMPOSE[@]}" run --rm --no-deps -v "$BRON:/backup" --user root --entrypoint sh api \
  -c "rm -rf '$STORAGE_PATH'/* && tar xzf /backup/files.tar.gz -C '$STORAGE_PATH' && chown -R node:node '$STORAGE_PATH'"

echo "restore: starten"
"${COMPOSE[@]}" up -d

echo "restore: klaar"
