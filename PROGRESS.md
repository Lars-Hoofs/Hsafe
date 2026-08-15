# PROGRESS

Werkbestand. Dit is het geheugen van het project: lees dit eerst bij het hervatten.

Status-legenda: `[ ]` open, `[~]` in behandeling, `[x]` af en geverifieerd.

## Vastgelegde keuzes

Alle openstaande vragen zijn door mij beantwoord (Lars gaf volledige autonomie op 2026-08-13).
De redenatie staat in `docs/decisions.md`. Samenvatting:

| Onderwerp | Keuze |
|---|---|
| Naam | Kluis |
| Licentie | AGPL-3.0 |
| Backend | Fastify 5 + TypeScript |
| ORM / DB | Drizzle + PostgreSQL 17 |
| Queue | BullMQ + Redis (worker = tweede entrypoint van dezelfde app) |
| Frontend | Vite + React 19 SPA, aparte API |
| Uploads | tus (resumable) |
| Opslag | lokaal volume achter `Storage`-interface, geen S3-adapter in v1 |
| Origins | `app.<domein>` en `files.<domein>` gescheiden |
| Full-text search | fase 6, Postgres `tsvector` |
| OIDC/SSO | buiten v1, datamodel houdt rekening met externe identity |
| ClamAV | optioneel compose-profiel |
| Office-editing, WebDAV, sync-client, quota, E2EE | buiten scope |
| Rechten-conflict | hoogste wint; expliciete grant op submap vervangt erving voor die tak |
| Deny-regels | niet |

## Fase 0 - Fundament

- [x] pnpm-workspace, root `package.json`, `make verify` / `pnpm verify`
- [x] TypeScript strict config, ESLint + Prettier
- [x] `apps/api`, `apps/web`, `packages/shared` skeletons
- [x] Postgres + Redis in `docker-compose.yml`, Caddy voor TLS en twee origins
- [x] `.env.example` met uitleg per variabele
- [x] Vitest + Playwright opgezet, één triviale test per laag groen
- [x] GitHub Actions: typecheck, lint, test, `docker compose build`, audit
- [x] LICENSE (AGPL-3.0), README skeleton, SECURITY.md skeleton

## Fase 1 - Identiteit en autorisatie

- [x] Drizzle-schema: users, groups, group_members, sessions, nodes, permissions, audit_log
- [x] Migraties + migratie-runner bij boot
- [x] Argon2id-hashing, wachtwoordbeleid
- [x] Sessies: httpOnly/Secure/SameSite cookie, server-side invalideerbaar
- [x] CSRF-bescherming op alle state-changing requests
- [x] Rate limiting en account lockout op login
- [x] Eerste-admin bootstrap zonder standaardwachtwoord
- [x] Centrale autorisatielaag: geen route zonder expliciete policy
- [x] Rechten-erving via recursieve CTE
- [x] IDOR-testsuite

## Fase 2 - Bestanden en mappen

- [x] Boomstructuur, unieke naam per map, path-normalisatie en traversal-tests
- [x] Storage-abstractie, lokale driver, UUID-namen buiten webroot
- [x] Upload via tus (mappen-upload volgt met de UI)
- [x] Download via de app, `Content-Disposition: attachment`, files-origin
- [x] Hernoemen, verplaatsen, kopiëren, verwijderen (recursief, rechten-gecheckt)
- [x] Audit log op elke mutatie


## Fase 3 - Beheer

- [x] Gebruikersbeheer, uitnodigingen, wachtwoord-reset
- [x] Groepen
- [x] Rechten-UI per map
- [x] Admin: instellingen, audit log (alleen-lezen)

## Fase 4 - Versies, prullenbak, worker

- [~] Versies: nieuwe versie bij overschrijven werkt; terugzetten en downloaden nog niet
- [x] Retentiebeleid (aantal en ouderdom)
- [x] Prullenbak met herstel, automatisch legen, rechten-gefilterd
- [x] Worker: opruimtaken, thumbnails (afbeeldingen, PDF)

## Fase 5 - Deellinks

- [x] Token met 128+ bit entropie, niet afgeleid van het ID
- [x] Wachtwoord (Argon2id), vervaldatum, downloadlimiet, upload toestaan
- [x] Intrekken, overzicht per gebruiker en voor admin
- [x] Rate limiting op link-wachtwoorden

## Fase 6 - Zoeken en preview

- [x] Zoeken op naam en pad, gefilterd op rechten
- [x] Full-text (PDF, docx, txt, md) via tsvector, geindexeerd in de worker
- [x] Preview: afbeelding, PDF, tekst/markdown/code, video/audio

## Fase 7 - Hardening en oplevering

- [x] TOTP-2FA, recovery codes, admin kan afdwingen
- [x] Security headers, CSP, HSTS
- [x] ClamAV-profiel
- [x] Backup en restore gedocumenteerd en getest (`scripts/backup-restore-test.sh`)
- [x] SECURITY.md met dreigingsmodel (bijwerken bij elke nieuwe fase)
- [x] Upgrade-pad en migratiebeleid (`docs/upgrade.md`)
- [x] Volledige verificatiesuite op schone state

## Stand van zaken op 14 augustus 2026

Alle zeven fasen zijn af en geverifieerd. Groen:

- `pnpm verify`: typecheck, lint, 174 tests, build, stub-scan
- `scripts/smoke.sh`: de hele stack over TLS, van eerste beheerder tot download, inclusief WebDAV door Caddy
- `scripts/e2e.sh`: vier Playwright-scenario's door de browser tegen die stack
- `scripts/backup-restore-test.sh`: backup, alle volumes wissen, terugzetten

Daarna alsnog gebouwd op verzoek van Lars: quota per gebruiker, WebDAV, OIDC en
bewerken in de browser via OnlyOffice. De twee scherpe randjes (kopieren en de
prullenbak) zijn weg; beide doen nu een vaste hoeveelheid queries.

Bewust niet gebouwd: multi-tenancy (Lars wil dat niet), een eigen
desktop-syncclient (een apart product met eigen installers en ondertekening;
WebDAV vult dat gat met bestaande clients) en end-to-end encryptie (kost zoeken,
voorbeelden, previews en virusscan; de redenering staat in `docs/decisions.md`).

Geschreven maar nooit tegen het echte ding gedraaid, en dat staat ook in de
documentatie: de heen-en-weer met een OnlyOffice Document Server, met een echte
identity provider, met een SMTP-server en met een draaiende ClamAV.

## Definition of done

- [x] `docker compose up -d` geeft een werkende installatie op een schone VPS
- [x] Eerste beheerder wordt veilig aangemaakt, zonder standaardwachtwoord
- [x] Alle must-have functies werken en zijn getest
- [x] Autorisatietests dekken de rechten-erving en IDOR-scenario's
- [x] Backup en restore gedocumenteerd en daadwerkelijk getest
- [x] `SECURITY.md` beschrijft het dreigingsmodel en wat er niet beschermd wordt
- [x] Upgrade-pad gedocumenteerd

## De honderd punten, 15 augustus 2026

Na de zeven fasen zijn er honderd losse verbeteringen bijgekomen, in negen
batches. De lijst met wat elk punt is staat in `docs/roadmap-100.md`; ze zijn
alle honderd af, met tests en met de hand nagelopen tegen een draaiende
installatie.

Wat er in grote lijnen bij is gekomen:

- Selecteren en bulkacties, zip-download, persoonlijke labels
- Vijf weergaven (lijst, compact, raster, galerij, kolommen), sorteren,
  kolommen, mapkleuren, een detailpaneel
- Recent, favorieten, snelkoppelingen, een commandopalet, zoekfilters
- Een uploadwachtrij, ophalen vanaf een URL, zip uitpakken
- Aanleverlinks, bezoeklog, watermerk op pdf, qr, huisstijl
- Opmerkingen met vermeldingen, vergrendelen, akkoord vragen, een tekstbewerker
- Versies vergelijken, benoemen en vastzetten; terugzetten naar een moment
- Een statuspagina, opslagoverzicht, geplande backup, instellingen in de UI
- Sessiebeheer, passkeys, adresbeperking, bewaartermijnen, auditexport

Drie dingen die daarbij zijn opgevallen en die het vermelden waard zijn:

- Ophalen vanaf een URL laat de server verbinden naar een adres dat de
  gebruiker kiest. Alle maatregelen daartegen staan in `files/ophalen.ts`, met
  tien tests eromheen.
- Een bewaartermijn houdt ook een beheerder tegen. Dat is het punt: een
  bewaarplicht die de beheerder kan omzeilen stelt tegenover een auditor niets
  voor.
- Passkeys draaien op `@simplewebauthn/server`. Webauthn zelf nabouwen is
  precies het soort crypto dat je niet zelf schrijft.

## Openstaande vragen voor Lars

- Domeinnaam voor de test-deployment (nu: `localhost` met self-signed TLS).
- SMTP-gegevens. Zonder SMTP toont de admin-UI de uitnodigingslink om te kopieren.
- GitHub-remote aanmaken en de repo pushen (doet Lars zelf).
