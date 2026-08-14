import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { IcoonChevronOnder, IcoonMap } from './Icons.js'
import type { Tak } from './Boom.js'

/**
 * Het pad naar deze map, waarbij elk stuk uitklapt naar de mappen die ernaast
 * liggen. Een kruimelbalk toont waar je bent; dit laat je ook zien wat er nog
 * meer op dat niveau staat, zonder eerst terug te moeten.
 */
export function Kruimels({
  pad,
  onGaNaar,
}: {
  pad: { id: string; name: string }[]
  onGaNaar: (id: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [buren, setBuren] = useState<Tak[]>([])
  const houder = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!open) return
    void api
      .get<{ folders: Tak[] }>(`/api/nodes/${open}/mappen`)
      .then((antwoord) => setBuren(antwoord.folders))
      .catch(() => setBuren([]))

    const buiten = (event: MouseEvent) => {
      if (!houder.current?.contains(event.target as Node)) setOpen(null)
    }
    addEventListener('mousedown', buiten)
    return () => removeEventListener('mousedown', buiten)
  }, [open])

  return (
    <nav className="pad" ref={houder}>
      {pad.map((deel, index) => (
        <span key={deel.id} className="kruimeldeel">
          {index > 0 && <span className="scheiding">/</span>}
          <button onClick={() => onGaNaar(deel.id)}>{deel.name || 'Hoofdmap'}</button>
          <button
            className="klapper"
            aria-label={`Mappen naast ${deel.name || 'Hoofdmap'}`}
            aria-expanded={open === deel.id}
            onClick={() => setOpen(open === deel.id ? null : deel.id)}
          >
            <IcoonChevronOnder size={12} />
          </button>

          {open === deel.id && (
            <div className="menu">
              {buren.map((buur) => (
                <button
                  key={buur.id}
                  onClick={() => {
                    setOpen(null)
                    onGaNaar(buur.id)
                  }}
                >
                  {buur.icon ? (
                    <span className={`teken${buur.color ? ` ${buur.color}` : ''}`}>{buur.icon}</span>
                  ) : (
                    <IcoonMap size={15} className={buur.color ?? undefined} />
                  )}
                  {buur.name}
                </button>
              ))}
              {buren.length === 0 && <p className="menuvoet">Hier staan geen submappen.</p>}
            </div>
          )}
        </span>
      ))}
    </nav>
  )
}
