# Beslissingen

Lars heeft de openstaande vragen niet beantwoord en volledige autonomie gegeven
(13 augustus 2026). Hieronder wat ik heb gekozen en waarom. Elke keuze is
omkeerbaar zolang er geen data op productie staat; de keuzes die dat later niet
meer zijn, staan gemarkeerd met **hard**.

## Naam en licentie

**Kluis.** Nederlands voor een brandkast, kort, en niet bezet in de
self-hosted-hoek (Nextcloud, Seafile, Pydio, Filestash).

**AGPL-3.0** (hard voor bijdragers). Een self-hosted bestandsplatform is precies
het soort software dat iemand als dienst wil aanbieden zonder wijzigingen terug
te geven. MIT laat dat toe, AGPL niet. Het nadeel (bedrijven met een
AGPL-verbod in hun inkoopbeleid) weegt hier niet op tegen het doel.

## Backend: Fastify, niet NestJS

De prompt eist een centrale autorisatielaag die je niet kunt vergeten aan te
roepen. In NestJS is dat een globale guard, in Fastify een `preHandler`-hook.
Beide werken. Doorslag: NestJS voegt DI, decorators, modules en een tweede
mentaal model toe aan een applicatie met misschien veertig endpoints. Dat is
ceremonie zonder opbrengst.

De borging zit niet in het framework maar in het typesysteem: routes worden
geregistreerd via een eigen `route()`-helper die een `policy` **verplicht**
stelt. Een route zonder policy compileert niet. Zie `docs/authorization.md`
zodra fase 1 loopt.

## ORM: Drizzle, niet Prisma

Rechten-erving over een boom van onbepaalde diepte is een recursieve CTE. In
Prisma schrijf je die als `$queryRaw` en verlies je typing precies op de plek
waar het het meest telt. Drizzle laat SQL SQL zijn en houdt de types.

Nadeel: Drizzle's migratietooling is minder volwassen. Ondervangen met
gecommitte SQL-migraties die bij boot draaien.

## Frontend: Vite + React SPA, geen Next.js

"Server-rendered waar het kan" uit de prompt levert hier weinig op. Een
bestandsmanager is achter een login, dus geen SEO; de eerste render is
onvermijdelijk een API-call voor de mapinhoud, dus geen TTFB-winst; en de
interactie (drag-and-drop, upload-queue, virtualized tree, optimistische
hernoem-acties) is volledig client-side. Wat je wel wint met een aparte SPA: een
harde API-grens waar de autorisatietests op aangrijpen, en geen framework dat
server- en clientcode in dezelfde bestanden mengt.

Kosten: geen SSR-fallback zonder JavaScript. Voor een tool achter een login
acceptabel.

## Twee origins (hard)

- `app.<domein>` serveert de SPA en de API, met sessiecookie.
- `files.<domein>` serveert uitsluitend bestandsinhoud, zonder cookies, met
  `Content-Disposition: attachment` en een CSP die alles blokkeert.

Zonder deze scheiding is elke inline preview van HTML of SVG een stored-XSS op
de app-origin, en helpt geen enkele hoeveelheid sanitizing daar structureel
tegen. Toegang tot `files.` loopt via kortlevende signed URLs (HMAC, 5 minuten,
gebonden aan node-id plus versie), niet via de sessie.

In de standaard `.env.example` staat dit als `app.localhost` en
`files.localhost` zodat het lokaal met een self-signed certificaat werkt.

## Uploads: tus

Resumable uploads zelf bouwen is een chunk-index, een offset-protocol,
een opruimtaak voor halve uploads en een handvol edge cases rond
gelijktijdigheid. `@tus/server` doet dat, is klein, en heeft een bestaande
browser-client. De tus-endpoint zit achter dezelfde autorisatielaag als de rest.

## Opslag

Lokaal volume, bestanden onder een random UUID, buiten de webroot, nooit
rechtstreeks door de webserver geserveerd. Achter een `Storage`-interface met
alleen de vier operaties die we nodig hebben (`put`, `getStream`, `delete`,
`stat`). Geen S3-adapter tot iemand erom vraagt: een interface met één
implementatie is genoeg om later een tweede toe te voegen, meer bouwen we nu niet.

## Rechten-model (hard)

- Niveaus: `viewer` < `editor` < `manager`, plus systeemrol `admin`.
- Toekenning aan gebruiker of groep, op een map.
- Erving naar submappen. Een expliciete toekenning op een submap **vervangt**
  de geërfde rechten voor die tak; er wordt niet gestapeld over niveaus heen.
- Binnen één niveau (dezelfde map) wint het hoogste recht uit alle toekenningen
  die op de gebruiker van toepassing zijn, direct of via een groep.
- **Geen deny-regels.** Een expliciete "geen toegang" maakt het model
  exponentieel lastiger te redeneren en te testen, en de vervangende erving
  hierboven dekt de praktijkgevallen af.
- Doorgangsmappen: heb je recht op `/A/B/C` maar niet op `/A`, dan zie je `/A`
  en `/A/B` wel in het pad, zonder hun overige inhoud. Anders is je eigen map
  onbereikbaar.
- Delen mag vanaf `editor`, en nooit met meer rechten dan de deler zelf heeft.
- Elke gebruiker krijgt `/Home/<gebruikersnaam>` waar hij `manager` is, naast
  de gedeelde boom onder `/`.

## Buiten scope

Office-bewerking (OnlyOffice/Collabora), WebDAV, desktop-sync, quota per
gebruiker, multi-tenancy, en end-to-end encryptie.

Over E2EE: de server ziet dan geen sleutels, en verliest daarmee ook
thumbnails, full-text indexering, server-side preview en virusscan. Alles
daarvan moet naar de client. Daarbovenop komt sleutelbeheer: een contentsleutel
per bestand, gewrapt per gebruiker en per groep, opnieuw wrappen bij elke
rechtenwijziging, rotatie bij het verwijderen van een gebruiker, wachtwoord-reset
die niet alle data onleesbaar maakt, en deellinks met de sleutel in het
URL-fragment. Het dreigingsmodel verschuift bovendien: E2EE beschermt tegen een
gecompromitteerde server, maar de frontend komt van diezelfde server. Dat is een
eigen project, geen feature.

## Encryptie at rest

Schijfencryptie op VPS-niveau, verantwoordelijkheid van de beheerder,
gedocumenteerd in `SECURITY.md`. Applicatie-laag encryptie zonder E2EE geeft
schijnveiligheid: de sleutel staat dan naast de data op dezelfde machine.
