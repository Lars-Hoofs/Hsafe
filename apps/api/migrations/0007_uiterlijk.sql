-- Een kleur en een teken op een map.
--
-- Puur uiterlijk, en dat is precies de bedoeling: in een lijst van dertig
-- mappen die allemaal hetzelfde grijze mapje dragen vind je de jouwe alleen
-- door te lezen. Een kleur of een emoji laat je hem herkennen zonder te lezen.
--
-- Het staat op de knoop en niet per gebruiker: een map die voor de een rood is
-- en voor de ander blauw levert gesprekken op waar niemand iets aan heeft. Wie
-- de map mag wijzigen mag ook zijn uiterlijk wijzigen. Voor persoonlijke
-- ordening zijn er labels; die zijn wel per gebruiker.

ALTER TABLE nodes ADD COLUMN color text;
ALTER TABLE nodes ADD COLUMN icon  text;
