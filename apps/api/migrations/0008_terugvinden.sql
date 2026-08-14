-- Wat je nodig hebt om iets terug te vinden: recent, favorieten, opgeslagen
-- zoekopdrachten en snelkoppelingen.

-- Wat je onlangs opende. Een rij per gebruiker per knoop, die bij elk bezoek
-- wordt bijgewerkt in plaats van aangevuld: anders groeit dit met elke klik en
-- staat dezelfde map twintig keer in je lijstje.
CREATE TABLE node_views (
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  node_id   uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, node_id)
);
CREATE INDEX node_views_recent_idx ON node_views (user_id, opened_at DESC);

CREATE TABLE favorites (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  node_id    uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, node_id)
);

-- Een bewaarde zoekopdracht met zijn filters. De filters staan als jsonb omdat
-- ze meegroeien met de zoekfunctie; de route valideert ze bij het uitvoeren, dus
-- een oude opgeslagen opdracht met een filter dat niet meer bestaat wordt
-- geweigerd en niet half uitgevoerd.
CREATE TABLE saved_searches (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text NOT NULL,
  filters    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

-- Een snelkoppeling is een knoop van soort 'link' die naar een andere knoop
-- wijst. Hij geeft zelf geen enkel recht: hem volgen is een gewone navigatie
-- die opnieuw getoetst wordt. Wie een snelkoppeling ziet naar een map waar hij
-- niet bij mag, ziet dus de snelkoppeling en verder niets.
--
-- De boom loopt over parent_id en nooit over target_id, dus een snelkoppeling
-- kan geen lus in de boom maken en wordt bij kopieren, inpakken en opruimen
-- gewoon als bladknoop behandeld.
ALTER TABLE nodes DROP CONSTRAINT nodes_kind_check;
ALTER TABLE nodes ADD CONSTRAINT nodes_kind_check CHECK (kind IN ('folder', 'file', 'link'));
ALTER TABLE nodes ADD COLUMN target_id uuid REFERENCES nodes (id) ON DELETE CASCADE;
ALTER TABLE nodes ADD CONSTRAINT nodes_link_heeft_doel
  CHECK ((kind = 'link') = (target_id IS NOT NULL));
