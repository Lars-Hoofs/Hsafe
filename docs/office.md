# Documenten bewerken in de browser

Kluis kan Word-, Excel- en PowerPoint-bestanden in de browser laten bewerken via
OnlyOffice Document Server. Dat is een apart programma dat naast Kluis draait.

## Aanzetten

```sh
openssl rand -base64 32   # vul in bij ONLYOFFICE_JWT_SECRET
$EDITOR .env              # zet ook ONLYOFFICE_URL=https://<APP_HOST>/onlyoffice
docker compose --profile onlyoffice up -d
```

De Document Server draait achter dezelfde hostnaam op `/onlyoffice`, zodat er
geen tweede dns-record of certificaat nodig is.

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

## Wat wel en niet werkt

Bewerken: docx, xlsx, pptx, odt, ods, odp. Alleen lezen: doc, xls, ppt, rtf,
csv, txt. Alles daarbuiten blijft downloaden.

## Niet geverifieerd

De heen-en-weer met een draaiende Document Server is nooit uitgevoerd. De
handtekeningen, de tokens en de rechtencontrole zijn getest, het samenspel met
het echte programma niet. Probeer het uit op een testopstelling voordat je erop
gaat leunen.
