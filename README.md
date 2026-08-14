# Kluis

Self-hosted bestandsplatform voor een organisatie. Mappen met rechten per map,
resumable uploads, versiegeschiedenis, prullenbak, deellinks met wachtwoord en
vervaldatum, zoeken door namen en door de inhoud van documenten, voorbeelden
van afbeeldingen en pdf's, tweefactor, quota, WebDAV en een audit log.

Een installatie bedient een organisatie: geen tenants, geen
organisatie-scoping, geen subdomein-routing. Wie een tweede organisatie wil,
draait een tweede installatie.

Kluis is klein met opzet. Het doel is een platform dat je in een middag kunt
lezen en waarvan je het rechtenmodel kunt uitleggen zonder diagram.

## Installeren

Vereist: een VPS met Docker en twee DNS-records die naar die machine wijzen.

```sh
git clone <repo> kluis && cd kluis
cp .env.example .env
openssl rand -base64 48   # vul in bij SESSION_SECRET
openssl rand -base64 48   # vul in bij SIGNED_URL_SECRET
openssl rand -base64 24   # vul in bij POSTGRES_PASSWORD
$EDITOR .env              # zet APP_HOST, FILES_HOST en ACME_EMAIL
docker compose up -d
```

Caddy regelt TLS automatisch. Zet je bewerken in de browser aan, dan komt daar
een derde record bij; zie `docs/office.md`. Houd die namen onder hetzelfde
domein, dus `app.example.org` en `files.example.org` en niet twee losse
domeinen. Ga daarna naar `https://<APP_HOST>/setup` om de
eerste beheerder aan te maken. Die pagina werkt eenmalig en sluit zichzelf zodra
er een gebruiker bestaat; er is geen standaardwachtwoord.

### Twee hostnames

`APP_HOST` serveert de applicatie, `FILES_HOST` uitsluitend bestandsinhoud. Dat
is een beveiligingseis en geen voorkeur: zou bestandsinhoud vanaf de app-origin
komen, dan is elk geupload HTML- of SVG-bestand een stored-XSS met toegang tot
de sessie van iedereen die het opent. Beide records wijzen naar dezelfde
machine. Zie `SECURITY.md`.

Lokaal werken `app.kluis.localhost` en `files.kluis.localhost` met het interne
certificaat van Caddy.

### Virusscan (optioneel)

```sh
docker compose --profile clamav up -d
```

Zet daarna `CLAMAV_HOST=clamav` in `.env` en herstart de api. ClamAV vraagt
ongeveer 1,5 GB geheugen, vandaar dat het niet standaard aan staat. Uploads
worden asynchroon gescand; een besmet bestand gaat in quarantaine.

## Ontwikkelen

```sh
pnpm install
docker compose -f docker-compose.dev.yml up -d   # postgres en redis
pnpm --filter @kluis/api dev
pnpm --filter @kluis/web dev
```

Verificatie voor het committen:

```sh
pnpm verify        # typecheck, lint, 174 tests, build, stub-scan
pnpm verify:full   # bovenstaande, plus drie keer de hele stack in Docker:
                   #   scripts/smoke.sh                 de weg van setup tot download
                   #   scripts/e2e.sh                   Playwright door de browser
                   #   scripts/backup-restore-test.sh   backup, alles wissen, terugzetten
```

De drie scripts bouwen elk een verse stack en ruimen zichzelf op. Ze draaien
tegen Caddy met beide origins, dus ook de reverse proxy en de worker worden
getest.

## Documentatie

- `SECURITY.md` - dreigingsmodel en wat expliciet niet beschermd wordt
- `docs/decisions.md` - gemaakte keuzes en waarom
- `docs/backup.md` - backup en restore
- `docs/webdav.md` - koppelen met Verkenner, Cyberduck of rclone
- `docs/office.md` - documenten bewerken in de browser
- `docs/upgrade.md` - upgraden en databasemigraties
- `PROGRESS.md` - stand van zaken

## Licentie

AGPL-3.0-only. Zie `LICENSE`.
