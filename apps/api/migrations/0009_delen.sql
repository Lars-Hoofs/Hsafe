-- Wat een deellink meer moet kunnen dan alleen bestaan.

ALTER TABLE share_links
  -- Een leesbaar stuk voor in de URL. Puur versiering: de link is
  -- /gedeeld/<slug>/<token> en alleen het token telt. Het slug wordt bij het
  -- openen genegeerd, dus raden helpt niet.
  ADD COLUMN slug text,
  -- Een aanleverlink: de bezoeker kan uploaden en ziet verder niets. Een gewone
  -- editor-link laat de map ook zien, en dat is precies wat je niet wilt als je
  -- een klant om documenten vraagt.
  ADD COLUMN upload_only boolean NOT NULL DEFAULT false,
  -- Tijdelijk uit, zonder de link weg te gooien.
  ADD COLUMN paused_at timestamptz,
  -- Grens op het aantal verschillende bezoekers in plaats van op downloads.
  ADD COLUMN max_visitors integer,
  -- De maker een mail sturen zodra iemand de link gebruikt.
  ADD COLUMN notify boolean NOT NULL DEFAULT false,
  -- Een pdf niet als bestand tonen maar als afbeeldingen met de naam van de
  -- kijker erover. Houdt niemand tegen die wil overtypen, maar maakt wel
  -- traceerbaar wiens exemplaar er rondslingert.
  ADD COLUMN watermark boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX share_links_slug_key ON share_links (slug) WHERE slug IS NOT NULL;

-- Wie wanneer wat deed met een link. Dit is het antwoord op "wie heeft dit
-- gedownload" en tegelijk de teller voor het aantal verschillende bezoekers.
--
-- De bezoeker wordt herkend aan een hash van zijn adres met een geheim erbij,
-- niet aan het adres zelf: we hoeven niet te weten wie het was, alleen of het
-- dezelfde was. Zo staat er geen lijst met ip-adressen van klanten in de
-- database die daar bij een lek uit rolt.
CREATE TABLE share_visits (
  id           bigserial PRIMARY KEY,
  share_id     uuid NOT NULL REFERENCES share_links (id) ON DELETE CASCADE,
  node_id      uuid REFERENCES nodes (id) ON DELETE SET NULL,
  action       text NOT NULL CHECK (action IN ('bekeken', 'gedownload', 'geupload')),
  visitor_hash text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX share_visits_share_idx ON share_visits (share_id, at DESC);
CREATE INDEX share_visits_bezoeker_idx ON share_visits (share_id, visitor_hash);

-- Een link die naar een lijst adressen gaat, waarbij elk adres zijn eigen code
-- krijgt. Zo weet je wie er binnen was, en kun je een enkele ontvanger
-- intrekken zonder de rest te storen.
CREATE TABLE share_recipients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id   uuid NOT NULL REFERENCES share_links (id) ON DELETE CASCADE,
  email      text NOT NULL,
  code_hash  text NOT NULL,
  sent_at    timestamptz,
  first_use  timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (share_id, email)
);
