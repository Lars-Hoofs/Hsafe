# Beveiliging

Dit document beschrijft wat Kluis beschermt, hoe, en wat het uitdrukkelijk niet
beschermt. Lees vooral dat laatste deel voordat je Kluis in gebruik neemt.

## Kwetsbaarheid melden

Maak geen publieke issue aan. Mail de beheerder van deze installatie. Voor de
software zelf: open een private security advisory op de repository.

## Dreigingsmodel

Kluis is gebouwd tegen deze tegenstanders:

1. **Een ingelogde gebruiker die bij bestanden van een ander wil.** De
   belangrijkste. Elk verzoek wordt server-side getoetst op dit specifieke
   object; wat de client meestuurt over zijn eigen rechten telt nooit mee.
2. **Iemand met een deellink** die verder wil dan de link toestaat.
3. **Een bezoeker zonder account** die de app of de bestandsopslag probeert te
   bereiken.
4. **Een geuploade payload** die code probeert uit te voeren in de browser van
   een collega die het bestand bekijkt.

Buiten het model vallen: een aanvaller met root op de server, een aanvaller met
databasetoegang, en een gecompromitteerde beheerdersaccount. Wie een van die
drie heeft, heeft alles.

## Maatregelen

### Autorisatie

Rechten hangen aan mappen en erven naar beneden. Een expliciete toekenning op
een submap vervangt de geerfde rechten voor die tak. Binnen een knoop wint het
hoogste recht uit alle toekenningen die op de gebruiker slaan, direct of via
een groep. Er zijn geen deny-regels; zie `docs/decisions.md` voor waarom.

De toetsing zit in een centrale laag. Routes worden geregistreerd via een helper
die een policy verplicht stelt: een route zonder policy compileert niet. Dat is
bewust geen conventie maar een typefout, want een conventie kun je vergeten.

Er is een testsuite die expliciet probeert bij andermans bestanden te komen.

### Bestandsopslag

- Bestandsinhoud staat buiten de webroot en wordt nooit rechtstreeks door de
  webserver geserveerd.
- Elke versie krijgt een random UUID als opslagsleutel. De originele naam komt
  nooit in een pad voor, dus path traversal via een bestandsnaam bestaat niet:
  er is geen pad om te traverseren.
- Namen worden genormaliseerd en gevalideerd, en de database dwingt af dat een
  naam geen `/` of `\` bevat en niet `.` of `..` is.

### Twee origins

`APP_HOST` serveert de applicatie, `FILES_HOST` uitsluitend bestandsinhoud.
Zonder die scheiding is elk geupload HTML- of SVG-bestand dat je inline bekijkt
een stored-XSS op de origin waar het sessiecookie leeft. Sanitizen helpt daar
niet structureel tegen; een andere origin wel.

De files-origin krijgt geen cookies. Toegang loopt via kortlevende ondertekende
URL's (HMAC over node-id, versie-id en vervaltijd, vijf minuten geldig). Alles
gaat als `Content-Disposition: attachment` de deur uit, behalve de types
waarvan inline weergave veilig is.

De applicatie weigert te starten als `APP_ORIGIN` en `FILES_ORIGIN` dezelfde
origin hebben.

### Authenticatie

- Wachtwoorden met Argon2id.
- Sessies als httpOnly, Secure, SameSite cookie; server-side in te trekken.
- Rate limiting en account lockout op inloggen, tweefactor en
  deellink-wachtwoorden.
- TOTP-tweefactor met recovery codes; de beheerder kan het afdwingen.

### Overig

- CSRF-bescherming op elk verzoek dat iets wijzigt.
- Alle invoer door een Zod-schema.
- Audit log: wie, wat, wanneer, welk object, welk IP. Alleen-lezen voor
  beheerders.
- Security headers: HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy`.
- Geen secrets in de repository; alles via omgevingsvariabelen.
- Afhankelijkheden staan vast op een exacte versie en worden in CI gescand.

## Wat Kluis niet beschermt

- **Data at rest.** Bestanden staan onversleuteld op de schijf. Zorg zelf voor
  schijfencryptie op de host. Applicatie-encryptie zonder end-to-end zou de
  sleutel naast de data zetten en alleen schijnveiligheid geven.
- **Metadata.** Bestandsnamen, mappenstructuur, wie wat wanneer opende: dat
  staat leesbaar in de database.
- **De beheerder.** Een beheerder kan rechten toekennen aan zichzelf en zo bij
  alles. De audit log legt het vast, maar houdt het niet tegen.
- **End-to-end encryptie.** Buiten scope, met opzet. De server ziet de inhoud.
  De redenering staat in `docs/decisions.md`.
- **Uitgaande deellinks.** Een link die je deelt kan doorgestuurd worden. Een
  wachtwoord, vervaldatum en downloadlimiet beperken de schade; ze voorkomen
  niet dat de ontvanger de inhoud kopieert.
- **Beschikbaarheid.** Er is geen bescherming tegen een gerichte DoS voorbij de
  rate limiting op de gevoelige endpoints. Zet er een reverse proxy of CDN voor
  als dat een zorg is.
