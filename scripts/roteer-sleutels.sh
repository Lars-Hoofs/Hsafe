#!/usr/bin/env bash
# Vervangt de geheimen van deze installatie.
#
#   scripts/roteer-sleutels.sh [sessie|download|beide]
#
# Wat er gebeurt en wat dat kost:
#
#   SESSION_SECRET  ondertekent sessiecookies, csrf-tokens, het bewijs dat een
#                   deelwachtwoord is ingevuld, en de herbevestiging. Vervangen
#                   betekent: iedereen is uitgelogd en moet opnieuw inloggen.
#
#   SIGNED_URL_SECRET  ondertekent downloadlinks, zip-bundels en de tokens naar
#                      de files-origin. Vervangen betekent: links die iemand nog
#                      open had staan doen het niet meer. Ze leven vijf minuten,
#                      dus dat is na een kop koffie voorbij.
#
# Wat niet verandert: wachtwoorden, deellinks en app-wachtwoorden. Die zijn
# gehasht en niet met deze sleutels ondertekend.
set -euo pipefail

cd "$(dirname "$0")/.."
WAT=${1:-beide}
ENV_FILE=${ENV_FILE:-.env}

[ -f "$ENV_FILE" ] || { echo "geen $ENV_FILE gevonden" >&2; exit 1; }

vervang() {
  naam=$1
  nieuw=$(openssl rand -base64 48)
  if grep -q "^$naam=" "$ENV_FILE"; then
    # Op zijn plek vervangen, met een reservekopie ernaast.
    tmp=$(mktemp)
    awk -v n="$naam" -v w="$nieuw" '
      $0 ~ "^" n "=" { print n "=" w; gevonden = 1; next }
      { print }
    ' "$ENV_FILE" > "$tmp"
    mv "$tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$naam" "$nieuw" >> "$ENV_FILE"
  fi
  echo "  $naam vervangen"
}

cp "$ENV_FILE" "$ENV_FILE.voor-rotatie-$(date +%Y%m%d-%H%M%S)"
echo "roteren: reservekopie van $ENV_FILE gemaakt"

case "$WAT" in
  sessie) vervang SESSION_SECRET ;;
  download) vervang SIGNED_URL_SECRET ;;
  beide) vervang SESSION_SECRET; vervang SIGNED_URL_SECRET ;;
  *) echo "gebruik: $0 [sessie|download|beide]" >&2; exit 1 ;;
esac

echo "roteren: containers opnieuw starten"
docker compose --env-file "$ENV_FILE" up -d api worker

if [ "$WAT" != "download" ]; then
  echo "roteren: bestaande sessies intrekken"
  docker compose --env-file "$ENV_FILE" exec -T db \
    psql -U "$(grep '^POSTGRES_USER=' "$ENV_FILE" | cut -d= -f2)" \
         -d "$(grep '^POSTGRES_DB=' "$ENV_FILE" | cut -d= -f2)" \
         -c "UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL"
fi

echo "roteren: klaar. Iedereen moet opnieuw inloggen."
