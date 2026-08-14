-- Een kopie deelt zijn opslagsleutel met het origineel: dezelfde bytes, twee
-- knopen. De unieke index op storage_key stond dat in de weg, want die ging er
-- vanuit dat een sleutel bij precies een versie hoort.
--
-- Dat klopt niet met hoe kopieren en opruimen zijn bedoeld: bij het legen van
-- de prullenbak wordt geteld hoeveel versies er nog naar een sleutel wijzen, en
-- pas bij nul verdwijnen de bytes. Een gewone index is wat we nodig hebben.

ALTER TABLE file_versions DROP CONSTRAINT file_versions_storage_key_key;
CREATE INDEX file_versions_storage_key_idx ON file_versions (storage_key);
