import { useEffect, useRef, useState } from 'react'
import { api, type SearchResult } from '../api.js'
import { IcoonBestand, IcoonMap, IcoonZoek } from './Icons.js'

type Actie = { naam: string; hint: string; doe: () => void }

/**
 * Springen naar een map of bestand, of een actie uitvoeren, zonder de muis.
 *
 * Zoekt terwijl je typt en toont de acties die op je invoer lijken. Cmd+K opent
 * hem, pijltjes lopen, Enter kiest.
 */
export function Palet({
  acties,
  onGaNaar,
  onSluit,
}: {
  acties: Actie[]
  onGaNaar: (resultaat: SearchResult) => void
  onSluit: () => void
}) {
  const [term, setTerm] = useState('')
  const [treffers, setTreffers] = useState<SearchResult[]>([])
  const [actief, setActief] = useState(0)
  const veld = useRef<HTMLInputElement>(null)

  useEffect(() => veld.current?.focus(), [])

  // Escape sluit hem ook als de focus onderweg ergens anders belandde.
  useEffect(() => {
    const luister = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onSluit()
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  }, [onSluit])

  useEffect(() => {
    if (term.trim().length < 2) {
      setTreffers([])
      return
    }
    const timer = setTimeout(() => {
      void api
        .get<{ results: SearchResult[] }>(
          `/api/search?q=${encodeURIComponent(term.trim())}&limit=8`,
        )
        .then((antwoord) => setTreffers(antwoord.results))
        .catch(() => setTreffers([]))
    }, 180)
    return () => clearTimeout(timer)
  }, [term])

  const passende = acties.filter((actie) =>
    actie.naam.toLowerCase().includes(term.trim().toLowerCase()),
  )
  const regels = [
    ...passende.map((actie) => ({ soort: 'actie' as const, actie })),
    ...treffers.map((treffer) => ({ soort: 'knoop' as const, treffer })),
  ]

  useEffect(() => setActief(0), [term])

  function kies(index: number) {
    const regel = regels[index]
    if (!regel) return
    onSluit()
    if (regel.soort === 'actie') regel.actie.doe()
    else onGaNaar(regel.treffer)
  }

  return (
    <div className="paletdek" onClick={onSluit}>
      <div className="palet" role="dialog" aria-label="Snel zoeken" onClick={(e) => e.stopPropagation()}>
        <div className="paletveld">
          <IcoonZoek size={17} />
          <input
            ref={veld}
            value={term}
            placeholder="Zoek een bestand of map, of typ een actie"
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActief((i) => Math.min(i + 1, regels.length - 1))
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActief((i) => Math.max(i - 1, 0))
              }
              if (event.key === 'Enter') kies(actief)
              if (event.key === 'Escape') onSluit()
            }}
          />
          <span className="hint">esc</span>
        </div>

        <ul>
          {regels.map((regel, index) => (
            <li key={regel.soort === 'actie' ? regel.actie.naam : regel.treffer.id}>
              <button
                className={index === actief ? 'aan' : undefined}
                onMouseEnter={() => setActief(index)}
                onClick={() => kies(index)}
              >
                {regel.soort === 'actie' ? (
                  <>
                    <span className="naam">{regel.actie.naam}</span>
                    <span className="grijs">{regel.actie.hint}</span>
                  </>
                ) : (
                  <>
                    {regel.treffer.kind === 'folder' ? (
                      <IcoonMap size={16} />
                    ) : (
                      <IcoonBestand size={16} />
                    )}
                    <span className="naam">{regel.treffer.name}</span>
                    <span className="grijs">{regel.treffer.path}</span>
                  </>
                )}
              </button>
            </li>
          ))}
          {regels.length === 0 && (
            <li className="leeg">{term.trim().length < 2 ? 'Typ om te zoeken.' : 'Niets gevonden.'}</li>
          )}
        </ul>
      </div>
    </div>
  )
}
