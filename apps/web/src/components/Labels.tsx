import { useEffect, useState } from 'react'
import { api, ApiError, type Tag } from '../api.js'

const KLEUREN = ['grijs', 'blauw', 'groen', 'roze', 'amber'] as const

/**
 * Labels op de selectie zetten of eraf halen. Labels zijn persoonlijk, dus deze
 * lijst is die van jou; wat een collega op hetzelfde bestand plakt zie je niet.
 */
export function Labels({
  ids,
  alGezet,
  onKlaar,
}: {
  ids: string[]
  /** Labels die nu al op minstens een van de gekozen knopen staan. */
  alGezet: Set<string>
  onKlaar: () => void
}) {
  const [labels, setLabels] = useState<Tag[]>([])
  const [nieuw, setNieuw] = useState('')
  const [kleur, setKleur] = useState<(typeof KLEUREN)[number]>('blauw')
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ tags: Tag[] }>('/api/tags')
      .then((antwoord) => setLabels(antwoord.tags))
      .catch(() => setFout('Labels laden mislukt'))

  useEffect(() => {
    void laden()
  }, [])

  async function schakel(tag: Tag) {
    const eraf = alGezet.has(tag.id)
    try {
      await api.post('/api/bulk/tags', {
        ids,
        add: eraf ? [] : [tag.id],
        remove: eraf ? [tag.id] : [],
      })
      onKlaar()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Labelen mislukt')
    }
  }

  async function maak() {
    const naam = nieuw.trim()
    if (!naam) return
    try {
      const { tag } = await api.post<{ tag: Tag }>('/api/tags', { name: naam, color: kleur })
      setNieuw('')
      await laden()
      await api.post('/api/bulk/tags', { ids, add: [tag.id] })
      onKlaar()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Label maken mislukt')
    }
  }

  return (
    <div className="labelkiezer">
      {fout && <p className="fout">{fout}</p>}

      <p className="uitleg">
        {ids.length === 1 ? 'Dit item' : `Deze ${ids.length} items`} labelen. Klik een label aan of
        uit.
      </p>

      <ul>
        {labels.map((tag) => (
          <li key={tag.id}>
            <button
              className={`label ${tag.color}${alGezet.has(tag.id) ? ' aan' : ''}`}
              onClick={() => void schakel(tag)}
            >
              {tag.name}
              <span className="aantal">{tag.count}</span>
            </button>
          </li>
        ))}
        {labels.length === 0 && <li className="leeg">Je hebt nog geen labels.</li>}
      </ul>

      <div className="labelnieuw">
        <input
          value={nieuw}
          placeholder="Nieuw label"
          maxLength={40}
          onChange={(e) => setNieuw(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void maak()}
        />
        <div className="kleuren">
          {KLEUREN.map((optie) => (
            <button
              key={optie}
              className={`kleur ${optie}${kleur === optie ? ' aan' : ''}`}
              aria-label={optie}
              onClick={() => setKleur(optie)}
            />
          ))}
        </div>
        <button className="knop donker" onClick={() => void maak()}>
          Toevoegen
        </button>
      </div>
    </div>
  )
}
