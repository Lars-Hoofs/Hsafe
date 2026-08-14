import { useEffect, useState } from 'react'
import { api, ApiError, type Tag } from '../api.js'

export type Filters = {
  soort?: string
  minBytes?: number
  maxBytes?: number
  van?: string
  tot?: string
  gedeeld?: 'ja' | 'nee'
  label?: string
  /** Beperkt tot de map waar je staat en alles eronder. */
  in?: string
}

export type BewaardeZoekopdracht = { id: string; name: string; filters: Record<string, unknown> }

const SOORTEN = [
  { waarde: '', naam: 'Alles' },
  { waarde: 'folder', naam: 'Mappen' },
  { waarde: 'file', naam: 'Bestanden' },
  { waarde: 'afbeelding', naam: 'Afbeeldingen' },
  { waarde: 'document', naam: 'Documenten' },
  { waarde: 'video', naam: "Video's" },
  { waarde: 'audio', naam: 'Audio' },
]

const OMVANG = [
  { waarde: '', naam: 'Elke grootte' },
  { waarde: '0-1000000', naam: 'tot 1 MB' },
  { waarde: '1000000-100000000', naam: '1 MB tot 100 MB' },
  { waarde: '100000000-', naam: 'meer dan 100 MB' },
]

/** Zet de filters om in de querystring die de zoekroute verwacht. */
export function alsQuery(term: string, filters: Filters): string {
  const delen = new URLSearchParams({ q: term })
  for (const [sleutel, waarde] of Object.entries(filters)) {
    if (waarde !== undefined && waarde !== '') delen.set(sleutel, String(waarde))
  }
  return delen.toString()
}

export function Zoekfilters({
  filters,
  zet,
  term,
  huidigeMap,
  mapnaam,
}: {
  filters: Filters
  zet: (nieuw: Filters) => void
  term: string
  huidigeMap: string
  mapnaam: string
}) {
  const [labels, setLabels] = useState<Tag[]>([])
  const [bewaard, setBewaard] = useState<BewaardeZoekopdracht[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laadBewaard = () =>
    api
      .get<{ searches: BewaardeZoekopdracht[] }>('/api/searches')
      .then((antwoord) => setBewaard(antwoord.searches))
      .catch(() => setBewaard([]))

  useEffect(() => {
    void api
      .get<{ tags: Tag[] }>('/api/tags')
      .then((antwoord) => setLabels(antwoord.tags))
      .catch(() => setLabels([]))
    void laadBewaard()
  }, [])

  const omvangWaarde = filters.minBytes || filters.maxBytes
    ? `${filters.minBytes ?? 0}-${filters.maxBytes ?? ''}`
    : ''

  async function bewaar() {
    const naam = prompt('Onder welke naam wil je deze zoekopdracht bewaren?')
    if (!naam) return
    try {
      await api.post('/api/searches', { name: naam, filters: { ...filters, q: term } })
      await laadBewaard()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Bewaren mislukt')
    }
  }

  return (
    <div className="zoekfilters">
      {fout && <p className="fout">{fout}</p>}

      <div className="filterrij">
        <label className="aanvinken">
          <input
            type="checkbox"
            checked={filters.in !== undefined}
            onChange={(e) => zet({ ...filters, in: e.target.checked ? huidigeMap : undefined })}
          />
          Alleen in {mapnaam}
        </label>

        <select
          aria-label="Soort"
          value={filters.soort ?? ''}
          onChange={(e) => zet({ ...filters, soort: e.target.value || undefined })}
        >
          {SOORTEN.map((optie) => (
            <option key={optie.waarde} value={optie.waarde}>
              {optie.naam}
            </option>
          ))}
        </select>

        <select
          aria-label="Grootte"
          value={omvangWaarde}
          onChange={(e) => {
            const [min, max] = e.target.value.split('-')
            zet({
              ...filters,
              minBytes: min ? Number(min) : undefined,
              maxBytes: max ? Number(max) : undefined,
            })
          }}
        >
          {OMVANG.map((optie) => (
            <option key={optie.waarde} value={optie.waarde}>
              {optie.naam}
            </option>
          ))}
        </select>

        <label className="datumveld">
          Van
          <input
            type="date"
            value={filters.van ?? ''}
            onChange={(e) => zet({ ...filters, van: e.target.value || undefined })}
          />
        </label>
        <label className="datumveld">
          Tot
          <input
            type="date"
            value={filters.tot ?? ''}
            onChange={(e) => zet({ ...filters, tot: e.target.value || undefined })}
          />
        </label>

        <select
          aria-label="Gedeeld"
          value={filters.gedeeld ?? ''}
          onChange={(e) =>
            zet({ ...filters, gedeeld: (e.target.value || undefined) as 'ja' | 'nee' | undefined })
          }
        >
          <option value="">Gedeeld of niet</option>
          <option value="ja">Met een link gedeeld</option>
          <option value="nee">Niet gedeeld</option>
        </select>

        {labels.length > 0 && (
          <select
            aria-label="Label"
            value={filters.label ?? ''}
            onChange={(e) => zet({ ...filters, label: e.target.value || undefined })}
          >
            <option value="">Elk label</option>
            {labels.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        )}

        <span className="rek" />
        <button className="tekstknop" onClick={() => zet({})}>
          Filters wissen
        </button>
        <button className="knop klein" onClick={() => void bewaar()}>
          Bewaren
        </button>
      </div>

      {bewaard.length > 0 && (
        <div className="filterrij">
          <span className="grijs">Bewaard:</span>
          {bewaard.map((opdracht) => (
            <span key={opdracht.id} className="bewaardechip">
              <button onClick={() => zet(opdracht.filters as Filters)}>{opdracht.name}</button>
              <button
                aria-label={`${opdracht.name} verwijderen`}
                onClick={() => void api.del(`/api/searches/${opdracht.id}`).then(laadBewaard)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Het fragment uit de zoekindex met de gevonden woorden erin gemarkeerd.
 * Postgres levert ze tussen [[ en ]]; die zetten we om in echte opmaak in
 * plaats van de tekst als html te vertrouwen.
 */
export function Fragment({ tekst }: { tekst: string }) {
  return (
    <span className="fragment">
      {tekst.split(/(\[\[.*?\]\])/g).map((stuk, index) =>
        stuk.startsWith('[[') && stuk.endsWith(']]') ? (
          <mark key={index}>{stuk.slice(2, -2)}</mark>
        ) : (
          stuk
        ),
      )}
    </span>
  )
}
