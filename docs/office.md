# Documenten bewerken in de browser

Kluis kan Word-, Excel- en PowerPoint-bestanden in de browser laten bewerken via
OnlyOffice Document Server. Dat is een apart programma dat naast Kluis draait.

## Aanzetten

```sh
openssl rand -base64 32   # vul in bij ONLYOFFICE_JWT_SECRET
$EDITOR .env              # zet OFFICE_HOST en ONLYOFFICE_URL=https://<OFFICE_HOST>
docker compose --profile onlyoffice up -d --build
```

De Document Server krijgt een eigen hostnaam, dus je hebt een derde dns-record
nodig dat naar dezelfde machine wijst. Dat is geen keuze: hij gaat ervan uit dat
hij op de wortel van zijn host staat en vraagt zijn eigen bestanden op als
`/web-apps/...`, zonder voorvoegsel. Zet je hem achter een pad, dan krijgt hij
daar de SPA van Kluis terug en blijft de editor eeuwig laden.

**Die drie hostnamen moeten onder hetzelfde registreerbare domein vallen.** Dus
`app.example.org`, `files.example.org` en `office.example.org`, en niet drie
losse domeinen. De editor draait in een iframe; hoort die bij een ander domein,
dan ziet de browser hem als een derde partij en blokkeert hij daar de opslag.
De editor blijft dan hangen op zijn laadskelet, zonder foutmelding.

Dat is ook waarom de voorbeeldconfiguratie lokaal `app.kluis.localhost`
gebruikt en niet `app.localhost`: bij dat laatste telt `localhost` als
topniveaudomein, en dan zijn `app.localhost` en `office.localhost` twee
verschillende sites.

De `--build` is nodig omdat de Caddy-configuratie in het image zit.

Reken op ongeveer 4 GB geheugen extra en een image van een paar gigabyte.
Vandaar dat het niet standaard meedraait.

## Hoe het samenwerkt

1. De browser vraagt Kluis om een editorconfiguratie voor een bestand.
2. Kluis geeft die terug met een link naar de files-origin waarmee de Document
   Server het bestand zelf ophaalt, en een terugschrijf-adres.
3. De browser laadt het script van de Document Server en start de editor.
4. Bij opslaan stuurt de Document Server het resultaat naar het
   terugschrijf-adres. Kluis haalt het bestand op en legt het vast als nieuwe
   versie.

## Wat het afschermt

- **De configuratie is ondertekend.** Zonder het gedeelde geheim accepteert de
  Document Server hem niet, en accepteert Kluis zijn terugmelding niet.
- **Het terugschrijf-adres is aan een knoop en een gebruiker gebonden** en
  verloopt na twaalf uur, zodat een oud bewerkingsvenster niet eeuwig kan
  blijven schrijven.
- **Het recht wordt bij het opslaan opnieuw getoetst.** Tussen het openen en het
  opslaan kan iemands recht zijn ingetrokken.
- **Een viewer krijgt een configuratie zonder schrijfrecht en zonder
  terugschrijf-adres.** De knoppen uitzetten in de browser is niet waar de
  beveiliging zit.

Vul `ONLYOFFICE_JWT_SECRET` altijd in. Zonder gedeeld geheim is het adres van de
terugschrijf-route het enige bewijs, en dan kan iedereen die het adres in handen
krijgt de inhoud van dat bestand vervangen.

## Lokaal testen

Twee dingen die op een echte installatie vanzelf goed gaan, moet je lokaal
regelen.

De Document Server haalt bestanden op via de publieke hostnamen. In de
compose-stack krijgt Caddy die namen als netwerkalias, dus dat werkt overal;
dat zit in `docker-compose.yml`.

Maar lokaal gebruikt Caddy zijn eigen certificaatautoriteit, en die vertrouwt de
Document Server niet. Haal het certificaat eruit en start met de extra
configuratie:

```sh
mkdir -p certs
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt certs/caddy-root.crt
docker compose -f docker-compose.yml -f docker-compose.localtls.yml \
  --profile onlyoffice up -d --build
```

Vertrouw dat certificaat ook in je eigen systeem, of open eenmalig
`https://<OFFICE_HOST>/healthcheck` en accepteer de waarschuwing. De editor komt
in een iframe te staan, en in een iframe kun je een certificaatwaarschuwing niet
wegklikken: je ziet dan alleen een pagina die blijft laden.

Op een installatie met een certificaat van Let's Encrypt is dat allemaal niet
nodig; daar gebruik je gewoon `docker compose --profile onlyoffice up -d`.

Let op dat `curl` binnen een container alles wat op `.localhost` eindigt naar
127.0.0.1 stuurt zonder naar dns te kijken. Test de verbinding dus met
`--resolve`, anders meet je iets anders dan je denkt.

## Wat wel en niet werkt

Bewerken: docx, xlsx, pptx, odt, ods, odp. Alleen lezen: doc, xls, ppt, rtf,
csv, txt. Alles daarbuiten blijft downloaden.

## Geverifieerd

De hele weg is een keer met de hand doorlopen tegen een draaiende Document
Server 9.4: document openen, tekst typen, de editor verlaten, en daarna staat
de wijziging als versie 2 in de versiegeschiedenis, met de getypte zin erin.

Wat daarbij naar boven kwam en nu goed staat: alle drie de hostnamen moeten
zowel voor de browser als binnen het compose-netwerk kloppen. De Document
Server haalt het bestand op bij de files-origin, en de api haalt het opgeslagen
resultaat weer op bij de office-host. Caddy draagt die drie namen daarom als
netwerkalias.
