# De honderd

Alle honderd punten uit de brainstorm van 14 augustus 2026, in de volgorde
waarin ze gebouwd worden. De volgorde volgt afhankelijkheden: eerst wat een
tabel of endpoint nodig heeft dat de rest ook gebruikt, dan de rest.

Per batch geldt dezelfde lus als in PROGRESS.md: bouwen, `pnpm verify` draaien,
de output lezen, afvinken, committen. Een punt is pas af als het tegen de
draaiende stack werkt, niet alleen tegen een test met verzonnen data.

**Alle honderd staan.** 312 tests, dertien e2e-scenario's, en elke batch met de
hand tegen een draaiende installatie nagelopen.

## Batch 1 - Selecteren en bulk

- [x] 1. Aanvinkvakje per regel, plus een in de tabelkop voor alles in de map
- [x] 2. Shift-klik voor een reeks, Cmd-klik voor los toevoegen
- [x] 3. Selectiekader trekken met de muis over de lijst
- [x] 4. Cmd+A selecteert alles in de huidige map
- [x] 5. Actiebalk onderin zodra je iets aanvinkt, met het aantal erbij
- [x] 6. Meerdere bestanden tegelijk verwijderen
- [x] 7. Meerdere tegelijk verplaatsen via een mapkiezer
- [x] 8. Meerdere tegelijk kopieren
- [x] 9. Selectie downloaden als zip
- [x] 10. Selectie hernoemen met een patroon
- [x] 11. Selectie in een keer taggen
- [x] 12. Escape wist de selectie, selectie overleeft een stap terug

## Batch 2 - Hoe mappen eruitzien

- [x] 13. Rasterweergave met grote thumbnails
- [x] 14. Compacte lijst, meer regels op het scherm
- [x] 15. Galerijweergave voor mappen die vooral foto's bevatten
- [x] 16. Automatisch de galerij kiezen bij overwegend afbeeldingen
- [x] 17. Kolomweergave, mappen naast elkaar, pad blijft zichtbaar
- [x] 18. Uitklapbare boom in de zijbalk
- [x] 19. Weergavekeuze onthouden per map
- [x] 20. Sorteren op naam, grootte, datum, type of eigenaar
- [x] 21. Sorteervolgorde onthouden per map
- [x] 22. Mappen bovenaan of meesorteren, als voorkeur
- [x] 23. Kolommen kiezen, verslepen en breder maken
- [x] 24. Regelhoogte ruim of krap
- [x] 25. Werkelijke omvang van een map berekenen en tonen
- [x] 26. Kleurmarkering op een map
- [x] 27. Eigen icoon of emoji voor een map
- [x] 28. Detailpaneel rechts met preview, rechten en geschiedenis

## Batch 3 - Navigeren en terugvinden

- [x] 29. Recent geopend
- [x] 30. Recent gewijzigd door anderen
- [x] 31. Favorieten vastpinnen in de zijbalk
- [x] 32. Snelkoppeling naar een map elders, zonder te kopieren
- [x] 33. Kruimelpad waarin elk stuk uitklapt naar de mappen ernaast
- [x] 34. Terug en vooruit die de mapgeschiedenis volgen
- [x] 35. Commandopalet op Cmd+K
- [x] 36. Zoeken beperken tot de huidige map
- [x] 37. Zoekfilters op type, grootte, datum, eigenaar, gedeeld
- [x] 38. Opgeslagen zoekopdracht als slimme map
- [x] 39. Gevonden zin oplichten in de preview
- [x] 40. Tags aan bestanden hangen en erop filteren
- [x] 41. Toetsenbordnavigatie in de lijst
- [x] 42. Vanuit een zoekresultaat naar de map springen, regel opgelicht

## Batch 4 - Binnenhalen

- [x] 43. Een hele map uploaden met de structuur erin
- [x] 44. Slepen op een maprij in de lijst
- [x] 45. Uploadwachtrij met voortgang, pauzeren en hervatten
- [x] 46. Hervatten nadat de browser dicht is geweest
- [x] 47. Naamconflict: vervangen, als nieuwe versie, of hernoemen
- [x] 48. Plakken vanuit het klembord
- [x] 49. Uploaden vanaf een URL die de server ophaalt
- [x] 50. Een geuploade zip serverkant uitpakken
- [x] 51. Vooraf waarschuwen bij geweigerde bestandstypen
- [x] 52. Zichtbare nabewerking: thumbnail, index, virusscan

## Batch 5 - Delen

- [x] 53. Aanleverlink waarop alleen geupload kan worden
- [x] 54. Deellink met een eigen leesbaar stuk in de URL
- [x] 55. QR-code bij een deellink
- [x] 56. Deelpagina met eigen logo en kleuren
- [x] 57. Downloadlog per link
- [x] 58. Vervaldatum verlengen zonder nieuwe link
- [x] 59. De link vanuit Kluis mailen
- [x] 60. Link naar een lijst e-mailadressen, elk met een eigen code
- [x] 61. Melding als iemand je gedeelde map gebruikt
- [x] 62. Delen met een groep vanuit de bestandslijst
- [x] 63. Maximum op unieke bezoekers
- [x] 64. Link pauzeren in plaats van intrekken
- [x] 65. Watermerk met de naam van de kijker op een PDF-preview

## Batch 6 - Samenwerken en bewerken

- [x] 66. Opmerkingen bij een bestand, met @-vermelding
- [x] 67. Melding bij een vermelding
- [x] 68. Zien wie er nu in dezelfde map kijkt
- [x] 69. Een bestand vergrendelen tijdens het werken
- [x] 70. Activiteitenstroom per map
- [x] 71. Omschrijving of notitie bij een bestand
- [x] 72. Akkoord vragen op een document
- [x] 73. Markdown bewerken in de browser
- [x] 74. Tekst en code bewerken met kleuren en regelnummers

## Batch 7 - Versies, prullenbak, herstel

- [x] 75. Twee versies naast elkaar bekijken
- [x] 76. Een versie een naam geven
- [x] 77. Een versie vastzetten tegen opschonen
- [x] 78. Terugzetten maakt de originele map opnieuw aan
- [x] 79. Prullenbak automatisch legen na X dagen
- [x] 80. Een map terugzetten naar een datum
- [x] 81. Beheerder herstelt uit de prullenbak van iedereen

## Batch 8 - Beheer en draaien

- [x] 82. Statuspagina: database, Redis, worker, schijf, virusscanner
- [x] 83. Wachtrijlengte en achterstand van de worker
- [x] 84. Leeftijd van de laatste geslaagde backup
- [x] 85. Backup als geplande taak in de compose
- [x] 86. Opslag per gebruiker en per map, met verloop
- [x] 87. Grootste en dubbele bestanden opsporen
- [x] 88. Gebruiker uitschakelen zonder verwijderen
- [x] 89. Eigendom overdragen
- [x] 90. Uitnodiging opnieuw versturen, verlopen uitnodigingen zien
- [x] 91. Instellingen in de UI in plaats van alleen env

## Batch 9 - Beveiliging

- [x] 92. Actieve sessies zien en intrekken
- [x] 93. Mail bij nieuw apparaat, wachtwoordwijziging, 2FA uit
- [x] 94. Passkeys naast TOTP
- [x] 95. Inloggen beperken tot IP-reeksen per account
- [x] 96. Zware beheerdersacties achter een tweede wachtwoordbevestiging
- [x] 97. Audit log exporteren en naar syslog doorzetten
- [x] 98. Bewaartermijn op een map
- [x] 99. Sleutelrotatie met een commando
- [x] 100. Signalering van te ruime deellinks
