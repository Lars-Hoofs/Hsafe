-- Labels op knopen, en bundels om een selectie als zip op te halen.
--
-- Labels zijn persoonlijk. Twee mensen die met dezelfde map werken hebben zelden
-- dezelfde ordening in hun hoofd, en een gedeelde labellijst wordt binnen een
-- maand een rommelbak waar niemand meer iets durft weg te halen. Daarom hangt
-- een label aan zijn maker, en ziet iedereen alleen zijn eigen labels. Wie het
-- label op een knoop zet, moet die knoop wel mogen zien; dat toetst de route.
--
-- Een bundel is de boodschappenlijst voor een zip-download. De selectie wordt
-- eenmalig omgezet naar concrete versies, met de rechten van de aanvrager, en
-- daarna vastgelegd. De files-origin die de zip uitserveert kent geen sessies en
-- hoeft dus niets meer te toetsen: de bundel is het bewijs, net als bij een
-- gewone ondertekende download. Bundels zijn kortlevend en worden opgeruimd.

CREATE TABLE tags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text NOT NULL,
  color      text NOT NULL DEFAULT 'grijs',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

CREATE TABLE node_tags (
  node_id uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  tag_id  uuid NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (node_id, tag_id)
);
CREATE INDEX node_tags_tag_idx ON node_tags (tag_id);

CREATE TABLE download_bundles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name        text NOT NULL,
  -- Parallelle arrays: storage_keys[i] hoort bij paths[i].
  storage_keys uuid[] NOT NULL,
  paths        text[] NOT NULL,
  -- Mappen die niets bevatten. Zonder deze zouden ze uit de zip verdwijnen.
  dir_paths    text[] NOT NULL DEFAULT '{}',
  total_bytes  bigint NOT NULL,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX download_bundles_expires_idx ON download_bundles (expires_at);
