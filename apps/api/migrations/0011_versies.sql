-- Een versie een naam geven en hem tegen opschonen beschermen.
--
-- Het opschonen houdt per bestand de laatste tien versies en die van de laatste
-- negentig dagen. Dat is voor bijna alles goed, maar niet voor de versie die je
-- naar de klant hebt gestuurd: die wil je over drie jaar nog kunnen laten zien.
-- Een vastgezette versie telt niet mee bij het opschonen en gaat er dus nooit
-- uit; alleen het bestand zelf weggooien laat hem verdwijnen.

ALTER TABLE file_versions
  ADD COLUMN label  text,
  ADD COLUMN pinned boolean NOT NULL DEFAULT false;
