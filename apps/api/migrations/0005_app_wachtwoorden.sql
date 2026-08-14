-- Losse wachtwoorden voor WebDAV-clients.
--
-- Een client als Verkenner of rclone bewaart inloggegevens in platte tekst en
-- kan niet met tweefactor overweg. Je accountwachtwoord daar invullen zou
-- betekenen dat een gelekte configuratie ook toegang geeft tot de webapplicatie
-- en het beheer. Een app-wachtwoord geeft alleen toegang tot WebDAV en is los
-- in te trekken.
--
-- Ze worden gehasht bewaard met SHA-256 in plaats van Argon2id: het zijn door
-- ons gegenereerde tokens van 256 bit, dus niet te raden, en WebDAV doet veel
-- verzoeken achter elkaar.

CREATE TABLE app_passwords (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX app_passwords_user_idx ON app_passwords (user_id);
