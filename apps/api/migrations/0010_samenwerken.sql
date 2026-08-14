-- Wat er nodig is om met meer mensen aan dezelfde map te werken.

-- Een korte omschrijving bij een knoop. Vaak is de bestandsnaam het enige wat
-- er over een bestand te vinden is, en die is meestal door een ander bedacht.
ALTER TABLE nodes ADD COLUMN description text;

CREATE TABLE comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id    uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  author_id  uuid REFERENCES users (id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at  timestamptz,
  deleted_at timestamptz
);
CREATE INDEX comments_node_idx ON comments (node_id, created_at);

-- Wie er in een opmerking genoemd is. Apart van de tekst, zodat "wat staat er
-- voor mij open" een index kan gebruiken in plaats van elke opmerking te lezen.
CREATE TABLE mentions (
  comment_id uuid NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  read_at    timestamptz,
  PRIMARY KEY (comment_id, user_id)
);
CREATE INDEX mentions_open_idx ON mentions (user_id) WHERE read_at IS NULL;

-- Een bestand vergrendelen terwijl je eraan werkt.
--
-- Adviserend en niet dwingend: het houdt een collega tegen die per ongeluk
-- hetzelfde bestand opent, en het verloopt vanzelf. Een slot dat blijft hangen
-- omdat iemand zijn laptop dichtklapte is erger dan geen slot, dus er staat een
-- vervaltijd op die vernieuwd wordt zolang er echt gewerkt wordt.
CREATE TABLE node_locks (
  node_id     uuid PRIMARY KEY REFERENCES nodes (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

-- Wie er op dit moment in een map kijkt. Een hartslag per bezoeker; wat ouder
-- is dan een minuut telt niet meer mee en wordt bij de volgende hartslag
-- opgeruimd.
CREATE TABLE presence (
  node_id  uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (node_id, user_id)
);
CREATE INDEX presence_seen_idx ON presence (seen_at);

-- Akkoord vragen op een document.
--
-- Het akkoord hangt aan een versie en niet aan het bestand: wie tekent, tekent
-- voor wat hij gezien heeft. Komt er daarna een nieuwe versie, dan staat het
-- akkoord er nog, maar wel zichtbaar bij de oude versie.
CREATE TABLE approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id      uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  version_id   uuid NOT NULL REFERENCES file_versions (id) ON DELETE CASCADE,
  requested_by uuid REFERENCES users (id) ON DELETE SET NULL,
  note         text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz
);
CREATE INDEX approvals_node_idx ON approvals (node_id, created_at DESC);

CREATE TABLE approval_responses (
  approval_id uuid NOT NULL REFERENCES approvals (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  decision    text NOT NULL CHECK (decision IN ('akkoord', 'niet akkoord')),
  note        text NOT NULL DEFAULT '',
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (approval_id, user_id)
);
