-- Kluis, eerste schema.
--
-- Uitgangspunten:
--  * Een installatie bedient een organisatie. Er is geen tenant-kolom en die
--    komt er niet; wie een tweede organisatie wil, draait een tweede installatie.
--  * De mappenboom is een enkele boom met een rootknoop. Rechten hangen aan
--    knopen en erven naar beneden tot een nakomeling een eigen toekenning heeft.
--  * Bestandsinhoud staat op schijf onder een random UUID. De database kent
--    alleen die sleutel, nooit een pad dat van gebruikersinvoer afhangt.

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL,
  display_name   text NOT NULL,
  password_hash  text,
  is_admin       boolean NOT NULL DEFAULT false,
  is_active      boolean NOT NULL DEFAULT true,
  totp_secret    text,
  totp_enabled   boolean NOT NULL DEFAULT false,
  -- Ruimte voor OIDC later, zonder dat we er nu iets voor bouwen.
  auth_provider  text NOT NULL DEFAULT 'local',
  external_id    text,
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT users_local_has_password CHECK (auth_provider <> 'local' OR password_hash IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE recovery_codes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz
);
CREATE INDEX recovery_codes_user_idx ON recovery_codes (user_id);

CREATE TABLE invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  is_admin    boolean NOT NULL DEFAULT false,
  invited_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitations_email_lowercase CHECK (email = lower(email))
);

CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  group_id uuid NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user_idx ON group_members (user_id);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  ip           inet,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- De mappenboom. kind='folder' of 'file'; alleen mappen mogen kinderen hebben.
CREATE TABLE nodes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES nodes (id) ON DELETE RESTRICT,
  kind        text NOT NULL CHECK (kind IN ('folder', 'file')),
  name        text NOT NULL,
  owner_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  deleted_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Wortel: precies een knoop zonder ouder, met lege naam.
  CONSTRAINT nodes_root_shape CHECK ((parent_id IS NULL) = (name = '')),
  CONSTRAINT nodes_root_is_folder CHECK (parent_id IS NOT NULL OR kind = 'folder'),
  -- Postgres-tekst kan sowieso geen null-byte bevatten; separators sluiten we
  -- hier uit zodat een naam nooit als pad geinterpreteerd kan worden.
  CONSTRAINT nodes_name_no_separators
    CHECK (position('/' in name) = 0 AND position('\' in name) = 0),
  CONSTRAINT nodes_name_not_dots CHECK (name <> '.' AND name <> '..')
);

-- Een naam is uniek binnen een map, maar alleen onder de levende knopen: in de
-- prullenbak mogen meerdere versies van dezelfde naam naast elkaar bestaan.
CREATE UNIQUE INDEX nodes_sibling_name_key
  ON nodes (parent_id, name)
  WHERE deleted_at IS NULL;

-- Precies een wortel.
CREATE UNIQUE INDEX nodes_single_root_key ON nodes ((parent_id IS NULL)) WHERE parent_id IS NULL;

CREATE INDEX nodes_parent_idx ON nodes (parent_id) WHERE deleted_at IS NULL;
CREATE INDEX nodes_deleted_idx ON nodes (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE file_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id     uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  version     integer NOT NULL,
  storage_key uuid NOT NULL UNIQUE,
  size        bigint NOT NULL CHECK (size >= 0),
  mime        text NOT NULL DEFAULT 'application/octet-stream',
  checksum    text,
  scan_status text NOT NULL DEFAULT 'skipped'
              CHECK (scan_status IN ('skipped', 'pending', 'clean', 'infected')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (node_id, version)
);
CREATE INDEX file_versions_node_idx ON file_versions (node_id, version DESC);

-- Wijst naar de huidige versie van een bestand. Losse kolom zodat "huidig"
-- een expliciete keuze is en niet "hoogste versienummer", wat na terugzetten
-- van een oude versie niet meer klopt.
ALTER TABLE nodes ADD COLUMN current_version_id uuid REFERENCES file_versions (id) ON DELETE SET NULL;
ALTER TABLE nodes ADD CONSTRAINT nodes_version_only_on_files
  CHECK (kind = 'file' OR current_version_id IS NULL);

CREATE TABLE permissions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id      uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'group')),
  subject_id   uuid NOT NULL,
  level        text NOT NULL CHECK (level IN ('viewer', 'editor', 'manager')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (node_id, subject_type, subject_id)
);
CREATE INDEX permissions_node_idx ON permissions (node_id);
CREATE INDEX permissions_subject_idx ON permissions (subject_type, subject_id);

CREATE TABLE share_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id       uuid NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  token_hash    text NOT NULL UNIQUE,
  password_hash text,
  level         text NOT NULL DEFAULT 'viewer' CHECK (level IN ('viewer', 'editor')),
  expires_at    timestamptz,
  max_downloads integer CHECK (max_downloads IS NULL OR max_downloads > 0),
  downloads     integer NOT NULL DEFAULT 0,
  created_by    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz
);
CREATE INDEX share_links_node_idx ON share_links (node_id);
CREATE INDEX share_links_creator_idx ON share_links (created_by);

CREATE TABLE audit_log (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor_id  uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_ip  inet,
  action    text NOT NULL,
  node_id   uuid REFERENCES nodes (id) ON DELETE SET NULL,
  detail    jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX audit_log_node_idx ON audit_log (node_id);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id);

CREATE TABLE settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

-- De wortel bestaat altijd; alles hangt eraan.
INSERT INTO nodes (id, parent_id, kind, name)
VALUES ('00000000-0000-0000-0000-000000000001', NULL, 'folder', '');
