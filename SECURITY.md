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

- Wachtwoorden met Argon2id (19 MiB, 2 iteraties, 1 thread).
- Sessies als httpOnly, Secure, SameSite cookie; het token staat gehasht in de
  database en is server-side in te trekken.
- Rate limiting per ip en accountblokkade na tien mislukte pogingen, ook op
  tweefactor en deellink-wachtwoorden.
- TOTP-tweefactor met tien eenmalige herstelcodes. Met `REQUIRE_TOTP=true`
  weigert de api elke route behalve het instellen zelf, tot het is ingesteld;
  dat wordt in de routelaag afgedwongen en niet in de frontend.
- Inloggen met tweefactor levert geen sessie op maar een ondertekende uitdaging
  van vijf minuten. Pas de tweede stap maakt de sessie.
- Wachtwoord vergeten antwoordt altijd hetzelfde, of het adres bestaat of niet.

### Deellinks

Het token is 32 random bytes, staat alleen gehasht in de database en is niet
afgeleid van het bestands-id. Een link kan een wachtwoord, een vervaldatum en
een downloadlimiet hebben; die limiet wordt geteld met een voorwaardelijke
UPDATE, zodat twee gelijktijdige verzoeken er samen niet overheen gaan. Een
gedeelde map geeft toegang tot alles eronder en tot niets erbuiten.

Alles wat "deze link doet het niet" betekent geeft 404: verkeerd token,
ingetrokken, verlopen, limiet bereikt. Het antwoord verraadt dus niet hoe dicht
iemand erbij zat.

### Virusscan

Optioneel, via ClamAV in een apart compose-profiel. Uploads worden asynchroon
gescand. Kan de scanner niet bereikt worden, dan is de uitslag "onbekend" en
niet "schoon": een bestand dat niet gescand is hoort niet als schoon geboekt te
worden. Een besmette versie wordt niet geindexeerd, krijgt geen
voorbeeldplaatje en is niet te downloaden.

### Zoeken

Zoekresultaten worden in de database gefilterd op wat de zoeker mag zien, niet
achteraf. Wie geen recht heeft op een document, krijgt er ook geen fragment
van te zien; dat fragment zou de inhoud verraden die de rechten juist
afschermen.

### Voorbeeldplaatjes

Thumbnails worden door de worker opnieuw gecodeerd naar webp. Wat de browser
inline te zien krijgt is dus ons eigen plaatje en niet de bytes van de
uploader, en mag daarom wel van de app-origin komen.

### WebDAV

Inloggen gaat met een app-wachtwoord en niet met het accountwachtwoord. Zo'n
client bewaart inloggegevens in platte tekst en kan niet met tweefactor
overweg; je accountwachtwoord daar invullen zou betekenen dat een gelekte
configuratie ook de webapplicatie en het beheer opent. Een app-wachtwoord geeft
alleen toegang tot WebDAV en is los in te trekken.

Paden worden op de ruwe tekst gesplitst en niet door een URL-parser gehaald,
want die vouwt `..` stilletjes op. Elke naam wordt los opgezocht in de
database; er wordt nooit een pad op schijf gebouwd. Rechten, prullenbak,
versies en quota werken precies als in de webapplicatie.

### Bewerken in de browser

De configuratie voor OnlyOffice is ondertekend met een gedeeld geheim, en de
terugmelding van de Document Server wordt aan datzelfde geheim getoetst. Het
terugschrijf-adres is aan een knoop en een gebruiker gebonden en verloopt na
twaalf uur. Bij het opslaan wordt het recht opnieuw getoetst, want tussen
openen en opslaan kan het zijn ingetrokken.

Zonder `ONLYOFFICE_JWT_SECRET` is dat adres het enige bewijs. Vul het in.

### Inloggen via een identity provider

Koppelen op e-mailadres gebeurt alleen als de provider zegt dat hij dat adres
heeft geverifieerd. Zonder die eis kan iemand bij een slecht ingestelde provider
een adres opgeven en zo het account van een collega overnemen. Een al gekoppeld
extern account wint altijd van een e-mailadres, en een onbekend adres krijgt
standaard geen account.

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
- **Verlopen deellinks en oude uploads.** Een nachtelijke taak ruimt halve
  uploads, verlopen sessies en de prullenbak op. De audit log blijft standaard
  voor altijd staan; dat is met opzet, maar het groeit dus wel.
- **Beschikbaarheid.** Er is geen bescherming tegen een gerichte DoS voorbij de
  rate limiting op de gevoelige endpoints. Zet er een reverse proxy of CDN voor
  als dat een zorg is.
