import type { MouseEvent } from 'react'
import { grootte, type Entry } from '../api.js'
import { IcoonBestand, IcoonMap } from './Icons.js'

/**
 * Raster en galerij. Twee weergaven, een component: het verschil is de maat van
 * de tegel en of de naam eronder of eroverheen staat. Dat rechtvaardigt geen
 * tweede bestand.
 */
export function Raster({
  kinderen,
  galerij,
  gekozen,
  onKlik,
  onOpen,
}: {
  kinderen: Entry[]
  galerij: boolean
  gekozen: Set<string>
  onKlik: (event: MouseEvent, id: string) => void
  onOpen: (entry: Entry) => void
}) {
  return (
    <div className={galerij ? 'galerij' : 'raster'}>
      {kinderen.map((entry) => (
        <div
          key={entry.id}
          data-id={entry.id}
          className={`tegelkaart${gekozen.has(entry.id) ? ' gekozen' : ''}`}
        >
          <input
            type="checkbox"
            aria-label={entry.name}
            checked={gekozen.has(entry.id)}
            onClick={(event) => onKlik(event, entry.id)}
            onChange={() => undefined}
          />
          <button className="opening" onClick={() => onOpen(entry)}>
            <span className={`vlakje${entry.color ? ` ${entry.color}` : ''}`}>
              {entry.hasThumbnail ? (
                <img src={`/api/nodes/${entry.id}/thumbnail`} alt="" loading="lazy" />
              ) : entry.icon ? (
                <span className="teken">{entry.icon}</span>
              ) : entry.kind === 'folder' ? (
                <IcoonMap size={galerij ? 30 : 26} />
              ) : (
                <IcoonBestand size={galerij ? 30 : 26} />
              )}
            </span>
            <span className="tegelnaam">{entry.name}</span>
            {!galerij && (
              <span className="tegelmeta">
                {entry.kind === 'folder' ? 'map' : grootte(entry.size)}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  )
}
