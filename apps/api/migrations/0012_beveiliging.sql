-- De laatste laag: passkeys, adresbeperking, bewaartermijn en signalering.

-- Een passkey naast of in plaats van tweefactor met een code.
--
-- Wat er bewaard wordt is de publieke sleutel; daar valt niets mee in te loggen
-- als de database uitlekt. De teller telt hoe vaak de sleutel gebruikt is en is
-- er om een gekloonde sleutel te herkennen: gaat hij omlaag of blijft hij
-- gelijk terwijl hij hoort op te lopen, dan zijn er twee exemplaren in omloop.
CREATE TABLE passkeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  credential_id  text NOT NULL UNIQUE,
  public_key     text NOT NULL,
  counter        bigint NOT NULL DEFAULT 0,
  transports     text NOT NULL DEFAULT '',
  name           text NOT NULL DEFAULT 'Passkey',
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);
CREATE INDEX passkeys_user_idx ON passkeys (user_id);

-- Lopende passkey-uitdagingen. Kortlevend en eenmalig: een uitdaging die twee
-- keer bruikbaar is, is een antwoord dat herhaald kan worden.
CREATE TABLE webauthn_challenges (
  challenge  text PRIMARY KEY,
  user_id    uuid REFERENCES users (id) ON DELETE CASCADE,
  soort      text NOT NULL CHECK (soort IN ('registratie', 'aanmelden')),
  expires_at timestamptz NOT NULL
);

-- Vanaf welke adressen dit account mag inloggen. Leeg betekent overal vandaan.
--
-- Bewust per account en niet globaal: een beheerder die zichzelf buitensluit
-- door een tikfout in een netwerkmasker kan er niet meer bij, en dan is de hele
-- installatie dicht. Zo raakt hooguit een account klem, en een andere beheerder
-- kan het weer openzetten.
CREATE TABLE login_networks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  cidr       cidr NOT NULL,
  note       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, cidr)
);

-- Een bewaartermijn op een map: hierbinnen kan niets weg, ook niet door een
-- beheerder. Dat laatste is het punt; een bewaarplicht die de beheerder kan
-- omzeilen stelt tegenover een auditor niets voor.
ALTER TABLE nodes ADD COLUMN retain_until timestamptz;

-- Sessies krijgen een naam voor de gebruiker, zodat "dit ben ik nu" te zien is.
ALTER TABLE sessions ADD COLUMN label text;
