import { useState } from 'react'
import { api, ApiError, type Entry } from '../api.js'
import { IcoonMap } from './Icons.js'

const KLEUREN = ['blauw', 'groen', 'roze', 'amber', 'paars', 'grijs'] as const

// Een handvol tekens die op een map slaan. Wie iets anders wil plakt zijn eigen
// emoji in het veld; deze rij is er om niet te hoeven zoeken.
const TEKENS = ['📁', '📄', '📷', '🎬', '🎧', '💰', '📊', '🧾', '⚖️', '🔒', '🚧', '⭐']

/**
 * Een kleur en een teken op een map. Puur om hem in een lange lijst terug te
 * vinden zonder te lezen. Het geldt voor iedereen die de map ziet, dus het is
 * geen persoonlijke ordening; daarvoor zijn de labels.
 */
export function Uiterlijk({ entry, onKlaar }: { entry: Entry; onKlaar: () => void }) {
  const [kleur, setKleur] = useState<string | null>(entry.color)
  const [teken, setTeken] = useState(entry.icon ?? '')
  const [fout, setFout] = useState<string | null>(null)

  async function bewaar() {
    try {
      await api.patch(`/api/nodes/${entry.id}`, { color: kleur, icon: teken || null })
      onKlaar()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Opslaan mislukt')
    }
  }

  return (
    <div className="uiterlijk">
      {fout && <p className="fout">{fout}</p>}

      <div className="proef">
        <span className={`vlakje${kleur ? ` ${kleur}` : ''}`}>
          {teken ? <span className="teken">{teken}</span> : <IcoonMap size={26} />}
        </span>
        <strong>{entry.name}</strong>
      </div>

      <p className="menukop">Kleur</p>
      <div className="kleuren">
        <button
          className={`kleur geen${kleur === null ? ' aan' : ''}`}
          aria-label="Geen kleur"
          onClick={() => setKleur(null)}
        />
        {KLEUREN.map((optie) => (
          <button
            key={optie}
            className={`kleur ${optie}${kleur === optie ? ' aan' : ''}`}
            aria-label={optie}
            onClick={() => setKleur(optie)}
          />
        ))}
      </div>

      <p className="menukop">Teken</p>
      <div className="tekens">
        <button
          className={`teken-keuze${teken === '' ? ' aan' : ''}`}
          aria-label="Geen teken"
          onClick={() => setTeken('')}
        >
          <IcoonMap size={17} />
        </button>
        {TEKENS.map((optie) => (
          <button
            key={optie}
            className={`teken-keuze${teken === optie ? ' aan' : ''}`}
            onClick={() => setTeken(optie)}
          >
            {optie}
          </button>
        ))}
      </div>

      <label className="veld">
        <span>Of iets anders</span>
        <input value={teken} maxLength={8} onChange={(e) => setTeken(e.target.value)} />
      </label>

      <button className="knop donker" onClick={() => void bewaar()}>
        Bewaren
      </button>
    </div>
  )
}
