#!/usr/bin/env bash
# Maakt een backup van de database en de bestandsopslag.
#
#   scripts/backup.sh [doelmap]
#
# De stack mag blijven draaien. pg_dump geeft een consistente momentopname van
# de database; de bestanden worden nooit overschreven, alleen bijgemaakt, dus
# een bestand dat tijdens de backup binnenkomt ontbreekt hooguit in deze
# backup en raakt niet half mee.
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

DOEL=${1:-backups/$(date +%Y%m%d-%H%M%S)}
COMPOSE=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} --env-file "${ENV_FILE:-.env}")

mkdir -p "$DOEL"
DOEL=$(cd "$DOEL" && pwd)

echo "backup: database"
"${COMPOSE[@]}" exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$DOEL/database.dump"

echo "backup: bestanden"
"${COMPOSE[@]}" run --rm --no-deps -v "$DOEL:/backup" --user root --entrypoint sh api \
  -c "tar czf /backup/files.tar.gz -C '$STORAGE_PATH' ."

# Een merkje in de opslag, zodat de statuspagina kan laten zien wanneer er
# voor het laatst een geslaagde backup was. Zonder dat weet niemand of het
# nachtelijke script nog draait, tot de dag dat je hem nodig hebt.
GROOTTE=$(du -sk "$DOEL" | cut -f1)
"${COMPOSE[@]}" run --rm --no-deps --user root --entrypoint sh api -c \
  "mkdir -p '$STORAGE_PATH/state' && printf '%s' '{\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"path\":\"$DOEL\",\"kilobytes\":$GROOTTE}' > '$STORAGE_PATH/state/laatste-backup.json'"

echo "backup: klaar in $DOEL"
ls -lh "$DOEL"
