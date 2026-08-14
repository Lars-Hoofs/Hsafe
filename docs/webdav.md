# Koppelen via WebDAV

Kluis heeft geen eigen desktopprogramma. In plaats daarvan spreekt het WebDAV,
zodat je de bestanden kunt benaderen met wat je al hebt: Verkenner, Cyberduck,
rclone. Dat is bewust: een sync-client is een apart product met eigen
installers, updates en ondertekening, en dat kan Kluis niet waarmaken.

## Eerst een app-wachtwoord

Ga naar Instellingen en maak er een aan onder "App-wachtwoorden". Gebruik daar
niet je gewone wachtwoord: een WebDAV-programma bewaart inloggegevens in platte
tekst en kan niet met tweefactor overweg. Een app-wachtwoord geeft alleen
toegang tot WebDAV en trek je los weer in.

Het serveradres is `https://<APP_HOST>/dav`.

## Windows Verkenner

Rechtermuisknop op Deze pc, Netwerklocatie toevoegen, en vul het adres in.
Windows vraagt daarna om de gebruikersnaam (je e-mailadres) en het
app-wachtwoord.

Verkenner weigert soms te koppelen over een verbinding die het niet vertrouwt.
Zorg dat je certificaat geldig is; met het interne certificaat van Caddy op een
testopstelling werkt het niet.

## macOS Finder

Finder verwacht een WebDAV-server met locking (klasse 2), en die heeft Kluis
niet. Finder koppelt daarom alleen-lezen. Wil je vanaf een Mac schrijven, dan
werkt Cyberduck of Mountain Duck wel.

Dat locking ontbreekt is een keuze: een lock die alleen doet alsof zou erger
zijn dan geen lock, want dan denkt de ene gebruiker beschermd te zijn terwijl
de andere gewoon overschrijft.

## Cyberduck en rclone

Cyberduck: nieuwe verbinding, type WebDAV (HTTPS), server `<APP_HOST>`, pad
`/dav`, gebruikersnaam je e-mailadres, wachtwoord het app-wachtwoord.

rclone:

```sh
rclone config create kluis webdav \
  url=https://<APP_HOST>/dav vendor=other \
  user=<jouw e-mailadres> pass="$(rclone obscure '<app-wachtwoord>')"

rclone ls kluis:
rclone sync ~/Documenten kluis:Werk/Documenten --progress
```

## Wat je moet weten

- **Rechten gelden ook hier.** Je ziet en schrijft precies wat je in de
  webapplicatie ook zou mogen. Een map waar je geen recht op hebt bestaat voor
  jouw client niet.
- **Verwijderen gaat naar de prullenbak,** niet meteen weg. Een client die per
  ongeluk een map leeggooit richt dus geen onherstelbare schade aan.
- **Overschrijven maakt een nieuwe versie,** net als in de webapplicatie. De
  vorige inhoud blijft in de versiegeschiedenis staan.
- **Je quotum telt mee.** Een PUT die er niet meer bij past wordt geweigerd met
  507.
- **Geen delta-sync.** rclone vergelijkt bij elke run de hele boom. Voor
  duizenden bestanden is dat merkbaar, voor een gewone werkmap niet.
