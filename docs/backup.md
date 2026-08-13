# Backup en restore

Er zijn twee dingen om te bewaren: de database (gebruikers, mappen, rechten,
versiegeschiedenis, audit log) en de bestandsopslag (de inhoud zelf). Een van
de twee zonder de andere is waardeloos.

## Backup maken

```sh
scripts/backup.sh                 # schrijft naar backups/<datum>-<tijd>/
scripts/backup.sh /pad/naar/doel  # of waar je wilt
```

De stack mag blijven draaien. `pg_dump` geeft een consistente momentopname van
de database. Bestanden worden nooit overschreven, alleen bijgemaakt, dus een
upload die tijdens de backup binnenkomt ontbreekt hooguit in deze backup en
raakt niet half mee.

Een backup bestaat uit twee bestanden:

- `database.dump` (custom format van `pg_dump`)
- `files.tar.gz` (de inhoud van `STORAGE_PATH`)

Zet ze op een andere machine. Een backup naast de server is geen backup.

## Terugzetten

```sh
scripts/restore.sh backups/20260813-2312
```

Dit stopt de api en de worker, gooit de database weg, zet de dump terug,
vervangt de bestandsopslag en start alles weer. Het overschrijft dus wat er nu
staat.

## Is het getest?

Ja, en niet met de hand:

```sh
scripts/backup-restore-test.sh
```

Dat script zet een verse stack op, maakt een beheerder, upload een bestand,
maakt een backup, gooit alle volumes weg, start opnieuw, zet de backup terug en
controleert dat het bestand daarna nog te downloaden is met dezelfde inhoud.
Een backupprocedure die nooit is teruggezet is geen backupprocedure.

## Wat niet in de backup zit

- De `.env`. Daar staan je geheimen in; bewaar die apart en veilig. Zonder
  `SESSION_SECRET` is iedereen uitgelogd, zonder `SIGNED_URL_SECRET` zijn
  openstaande downloadlinks ongeldig. Beide zijn hinderlijk, geen dataverlies.
- De TLS-certificaten van Caddy. Die haalt hij zelf opnieuw op.

## Aanbevolen ritme

Dagelijks, met een bewaartermijn die past bij je organisatie, plus een test-
restore per kwartaal op een aparte machine. Draai die test-restore echt; het is
de enige manier om te weten dat de backups leesbaar zijn.
