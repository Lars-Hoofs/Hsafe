-- Zoeken op naam en op inhoud.
--
-- De tekst van een document wordt in de worker uit het bestand gehaald en hier
-- opgeslagen; de tsvector wordt door Postgres zelf bijgehouden. Nederlands als
-- taal, want daar is deze installatie voor; wie het anders wil, verandert de
-- configuratie hier en herindexeert.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE file_versions
  ADD COLUMN text_content  text,
  ADD COLUMN indexed_at    timestamptz,
  ADD COLUMN has_thumbnail boolean NOT NULL DEFAULT false;

ALTER TABLE file_versions
  ADD COLUMN search tsvector
  GENERATED ALWAYS AS (to_tsvector('dutch', coalesce(text_content, ''))) STORED;

CREATE INDEX file_versions_search_idx ON file_versions USING gin (search);

-- Zoeken op een deel van een naam is een LIKE met een joker aan beide kanten;
-- daar helpt een gewone index niet bij, een trigram-index wel.
CREATE INDEX nodes_name_trgm_idx ON nodes USING gin (name gin_trgm_ops);
