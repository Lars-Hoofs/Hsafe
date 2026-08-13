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
set -a
# shellcheck source=/dev/null
. "${ENV_FILE:-.env}"
set +a

DOEL=${1:-backups/$(date +%Y%m%d-%H%M%S)}
COMPOSE=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} --env-file "${ENV_FILE:-.env}")

mkdir -p "$DOEL"
DOEL=$(cd "$DOEL" && pwd)

echo "backup: database"
"${COMPOSE[@]}" exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$DOEL/database.dump"

echo "backup: bestanden"
"${COMPOSE[@]}" run --rm --no-deps -v "$DOEL:/backup" --user root --entrypoint sh api \
  -c "tar czf /backup/files.tar.gz -C '$STORAGE_PATH' ."

echo "backup: klaar in $DOEL"
ls -lh "$DOEL"
