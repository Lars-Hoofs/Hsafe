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

### Nog open in fase 2

- Mappen-upload (webkitdirectory) in de UI
- Kopieren van grote mappen doet nu een query per knoop; zie de ponytail-notitie
  in `apps/api/src/files/tree.ts`

## Fase 3 - Beheer

- [ ] Gebruikersbeheer, uitnodigingen, wachtwoord-reset
- [ ] Groepen
- [ ] Rechten-UI per map
- [ ] Admin: instellingen, audit log (alleen-lezen)

## Fase 4 - Versies, prullenbak, worker

- [~] Versies: nieuwe versie bij overschrijven werkt; terugzetten en downloaden nog niet
- [ ] Retentiebeleid (aantal en ouderdom)
- [ ] Prullenbak met herstel, automatisch legen, rechten-gefilterd
- [ ] Worker: opruimtaken, thumbnails (afbeeldingen, PDF)

## Fase 5 - Deellinks

- [ ] Token met 128+ bit entropie, niet afgeleid van het ID
- [ ] Wachtwoord (Argon2id), vervaldatum, downloadlimiet, upload toestaan
- [ ] Intrekken, overzicht per gebruiker en voor admin
- [ ] Rate limiting op link-wachtwoorden

## Fase 6 - Zoeken en preview

- [ ] Zoeken op naam en pad, gefilterd op rechten
- [ ] Full-text (PDF, docx, txt, md) via tsvector, geindexeerd in de worker
- [ ] Preview: afbeelding, PDF, tekst/markdown/code, video/audio

## Fase 7 - Hardening en oplevering

- [ ] TOTP-2FA, recovery codes, admin kan afdwingen
- [ ] Security headers, CSP, HSTS
- [ ] ClamAV-profiel
- [x] Backup en restore gedocumenteerd en getest (`scripts/backup-restore-test.sh`)
- [x] SECURITY.md met dreigingsmodel (bijwerken bij elke nieuwe fase)
- [x] Upgrade-pad en migratiebeleid (`docs/upgrade.md`)
- [ ] Volledige verificatiesuite op schone state

## Stand van zaken op 14 augustus 2026

Groen: `pnpm verify` (typecheck, lint, 64 tests, build, stub-scan) en
`scripts/smoke.sh`, die de hele Docker-stack over TLS doorloopt: eerste
beheerder, inloggen, map maken, uploaden, downloaden via de files-origin,
verwijderen. Ook `scripts/backup-restore-test.sh` slaagt.

Wat er nog niet is: Playwright-e2e (er is een config, geen specs), de hele
fase 3 tot en met 7. De frontend kan bladeren, uploaden, downloaden, hernoemen
en verwijderen; hij kent nog geen rechtenbeheer, prullenbak, versies,
deellinks, zoeken of preview.

Volgende stap bij hervatten: fase 3, te beginnen bij groepen en de rechten-UI,
want die maakt het rechtenmodel dat er al ligt eindelijk bruikbaar.

## Openstaande vragen voor Lars

- Domeinnaam voor de test-deployment (nu: `localhost` met self-signed TLS).
- SMTP-gegevens. Zonder SMTP toont de admin-UI de uitnodigingslink om te kopieren.
- GitHub-remote aanmaken en de repo pushen (doet Lars zelf).
