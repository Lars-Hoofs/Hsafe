-- Opslagruimte per gebruiker.
--
-- NULL betekent: gebruik de standaard uit de configuratie. Nul betekent
-- onbeperkt, zowel hier als in de standaard, zodat een installatie die er niets
-- mee wil doen niets hoeft in te stellen.

ALTER TABLE users ADD COLUMN quota_bytes bigint CHECK (quota_bytes IS NULL OR quota_bytes >= 0);

-- Wie hoeveel in gebruik heeft. Een kopie deelt zijn opslagsleutel met het
-- origineel, dus tellen we per gebruiker elke sleutel een keer: je betaalt voor
-- bytes, niet voor verwijzingen.
CREATE INDEX file_versions_created_by_idx ON file_versions (created_by);
