import { useEffect, useState } from 'react'
import { api, type Entry, type Folder } from '../api.js'
import { IcoonBestand, IcoonChevronRechts, IcoonMap } from './Icons.js'

type Kolom = { id: string; kinderen: Entry[] }

/**
 * Mappen naast elkaar, zoals de kolommen in Finder.
 *
 * De winst is dat je pad zichtbaar blijft terwijl je rondkijkt: je ziet waar je
 * vandaan komt en wat er nog meer op elk niveau staat. Dat is precies wat een
 * kruimelbalk niet laat zien.
 */
export function Kolomweergave({
  begin,
  onOpenBestand,
  onKiesMap,
}: {
  begin: string
  onOpenBestand: (entry: Entry) => void
  /** De map waar de gebruiker in blijft hangen; de rest van de pagina volgt. */
  onKiesMap: (id: string) => void
}) {
  const [pad, setPad] = useState<string[]>([begin])
  const [kolommen, setKolommen] = useState<Kolom[]>([])
  const [gekozen, setGekozen] = useState<string | null>(null)

  // Een klik in de kolommen verplaatst ook de rest van de pagina, en dat komt
  // hier terug als een nieuwe `begin`. Ligt die al in het pad, dan is het onze
  // eigen klik en blijven de kolommen staan; anders is er elders genavigeerd en
  // beginnen we opnieuw.
  useEffect(() => setPad((oud) => (oud.includes(begin) ? oud : [begin])), [begin])

  useEffect(() => {
    let afgebroken = false
    void Promise.all(
      pad.map((id) =>
        api
          .get<Folder>(`/api/nodes/${id}`)
          .then((antwoord) => ({ id, kinderen: antwoord.children }))
          .catch(() => ({ id, kinderen: [] as Entry[] })),
      ),
    ).then((geladen) => {
      if (!afgebroken) setKolommen(geladen)
    })
    return () => {
      afgebroken = true
    }
  }, [pad])

  function kies(niveau: number, entry: Entry) {
    setGekozen(entry.id)
    if (entry.kind === 'folder') {
      setPad([...pad.slice(0, niveau + 1), entry.id])
      onKiesMap(entry.id)
    } else {
      onOpenBestand(entry)
    }
  }

  return (
    <div className="kolomweergave">
      {kolommen.map((kolom, niveau) => (
        <div key={kolom.id} className="kolom">
          {kolom.kinderen.map((entry) => (
            <button
              key={entry.id}
              className={`kolomrij${
                gekozen === entry.id || pad[niveau + 1] === entry.id ? ' aan' : ''
              }`}
              onClick={() => kies(niveau, entry)}
            >
              {entry.icon ? (
                <span className={`teken${entry.color ? ` ${entry.color}` : ''}`}>{entry.icon}</span>
              ) : entry.kind === 'folder' ? (
                <IcoonMap size={16} className={entry.color ?? undefined} />
              ) : (
                <IcoonBestand size={16} />
              )}
              <span className="naam">{entry.name}</span>
              {entry.kind === 'folder' && <IcoonChevronRechts size={13} />}
            </button>
          ))}
          {kolom.kinderen.length === 0 && <p className="leeg">Leeg</p>}
        </div>
      ))}
    </div>
  )
}
