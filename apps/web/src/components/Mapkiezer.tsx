import { useEffect, useState } from 'react'
import { api, type Folder } from '../api.js'
import { IcoonMap, IcoonPijlRechts } from './Icons.js'

/**
 * Een map aanwijzen om iets naartoe te verplaatsen of te kopieren. Loopt door
 * dezelfde boom als de bestandslijst, dus je ziet alleen waar je mag komen.
 */
export function Mapkiezer({
  begin,
  verboden,
  actie,
  onKies,
}: {
  begin: string
  /** Knopen die je niet als doel mag kiezen, meestal de selectie zelf. */
  verboden: Set<string>
  actie: string
  onKies: (id: string, naam: string) => void
}) {
  const [id, setId] = useState(begin)
  const [map, setMap] = useState<Folder | null>(null)
  const [fout, setFout] = useState<string | null>(null)

  useEffect(() => {
    void api
      .get<Folder>(`/api/nodes/${id}`)
      .then((antwoord) => {
        setMap(antwoord)
        setFout(null)
      })
      .catch(() => setFout('Deze map kan niet geopend worden'))
  }, [id])

  const naam = map?.node.name || 'Hoofdmap'
  const mag = map?.node.level === 'editor' || map?.node.level === 'manager'

  return (
    <div className="kiezer">
      <nav className="pad">
        {map?.path.map((deel, index) => (
          <span key={deel.id}>
            {index > 0 && <span className="scheiding">/</span>}
            <button onClick={() => setId(deel.id)}>{deel.name || 'Hoofdmap'}</button>
          </span>
        ))}
      </nav>

      {fout && <p className="fout">{fout}</p>}

      <ul className="kiezerlijst">
        {map?.children
          .filter((kind) => kind.kind === 'folder')
          .map((kind) => (
            <li key={kind.id}>
              <button disabled={verboden.has(kind.id)} onClick={() => setId(kind.id)}>
                <IcoonMap size={17} />
                {kind.name}
                <span className="rek" />
                <IcoonPijlRechts size={14} />
              </button>
            </li>
          ))}
        {map?.children.every((kind) => kind.kind !== 'folder') && (
          <li className="leeg">Geen submappen.</li>
        )}
      </ul>

      <div className="kiezervoet">
        <p>
          {mag
            ? `${actie} naar ${naam}.`
            : `Je hebt geen schrijfrecht in ${naam}; kies een andere map.`}
        </p>
        <button className="knop donker" disabled={!mag} onClick={() => onKies(id, naam)}>
          {actie}
        </button>
      </div>
    </div>
  )
}
