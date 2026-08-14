import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { IcoonChevronOnder, IcoonChevronRechts, IcoonMap } from './Icons.js'

export type Tak = {
  id: string
  name: string
  color: string | null
  icon: string | null
  hasFolders: boolean
}

/**
 * De mappenboom in de zijbalk, per niveau uitklapbaar.
 *
 * Laadt alleen wat je openklapt. De hele boom in een keer ophalen zou bij een
 * installatie met tienduizenden mappen een antwoord van megabytes opleveren
 * waarvan je er drie ziet.
 */
export function Boom({
  id,
  actief,
  onKies,
  diepte = 0,
}: {
  id: string
  actief: string
  onKies: (id: string) => void
  diepte?: number
}) {
  const [takken, setTakken] = useState<Tak[] | null>(null)

  useEffect(() => {
    void api
      .get<{ folders: Tak[] }>(`/api/nodes/${id}/mappen`)
      .then((antwoord) => setTakken(antwoord.folders))
      .catch(() => setTakken([]))
  }, [id])

  if (!takken?.length) return null

  return (
    <ul className="boom">
      {takken.map((tak) => (
        <Knoop key={tak.id} tak={tak} actief={actief} onKies={onKies} diepte={diepte} />
      ))}
    </ul>
  )
}

function Knoop({
  tak,
  actief,
  onKies,
  diepte,
}: {
  tak: Tak
  actief: string
  onKies: (id: string) => void
  diepte: number
}) {
  const [open, setOpen] = useState(false)

  return (
    <li>
      <div className={`tak${actief === tak.id ? ' aan' : ''}`} style={{ paddingLeft: 8 + diepte * 13 }}>
        <button
          className="klap"
          aria-label={open ? 'Inklappen' : 'Uitklappen'}
          aria-expanded={open}
          disabled={!tak.hasFolders}
          onClick={() => setOpen((o) => !o)}
        >
          {tak.hasFolders &&
            (open ? <IcoonChevronOnder size={13} /> : <IcoonChevronRechts size={13} />)}
        </button>
        <button className="naam" onClick={() => onKies(tak.id)}>
          {tak.icon ? (
            <span className={`teken${tak.color ? ` ${tak.color}` : ''}`}>{tak.icon}</span>
          ) : (
            <IcoonMap size={15} className={tak.color ?? undefined} />
          )}
          {tak.name}
        </button>
      </div>
      {open && <Boom id={tak.id} actief={actief} onKies={onKies} diepte={diepte + 1} />}
    </li>
  )
}
