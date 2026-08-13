# Upgraden

```sh
git pull
docker compose up -d --build
```

Meer is het niet. De api draait bij het opstarten de databasemigraties die nog
niet zijn toegepast, achter een advisory lock, zodat twee containers die
tegelijk opstarten elkaar niet in de weg zitten.

Maak eerst een backup: `scripts/backup.sh`.

## Hoe migraties werken

- Ze staan als genummerde SQL-bestanden in `apps/api/migrations/`.
- Toegepaste migraties staan in de tabel `schema_migrations`.
- Elke migratie draait in een transactie. Faalt hij, dan is er niets veranderd
  en start de api niet; de vorige versie blijft draaien tot je het oplost.
- Migraties worden nooit achteraf aangepast. Een fout in een migratie repareer
  je met een volgende migratie.

Er is geen `down`-migratie. Terugrollen doe je met een restore van de backup;
dat is eerlijker dan een half-getest afbraakscript.

## Bij een grote sprong

Sla geen versies over als de release-notes dat afraden. Migraties gaan ervan
uit dat ze op volgorde draaien, en een migratie die data verplaatst kan
aannames doen over wat de vorige heeft achtergelaten.

## Terug naar de vorige versie

```sh
git checkout <vorige-tag>
docker compose up -d --build
scripts/restore.sh backups/<de-backup-van-voor-de-upgrade>
```

De restore hoort erbij: als de nieuwe versie een migratie heeft gedraaid, kent
de oude code het schema niet meer.
