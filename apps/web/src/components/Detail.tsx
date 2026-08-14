import { useEffect, useState } from 'react'
import {
  api,
  grootte,
  opgemaakt,
  toonbaar,
  type Entry,
  type Permission,
  type Version,
} from '../api.js'
import { IcoonBestand, IcoonMap, IcoonSluiten } from './Icons.js'
import { Activiteit, Akkoorden, Omschrijving, Opmerkingen } from './Samenwerken.js'

type Omvang = { bytes: number; files: number; folders: number }

function beschrijf({ bytes, files, folders }: Omvang): string {
  const stukken = [`${files} ${files === 1 ? 'bestand' : 'bestanden'}`]
  if (folders > 0) stukken.push(`in ${folders} ${folders === 1 ? 'submap' : 'submappen'}`)
  return `${stukken.join(' ')}, samen ${grootte(bytes)}`
}

/**
 * Wat er over een bestand of map te vertellen valt, naast de lijst. Haalt zijn
 * gegevens pas op als het paneel openstaat en per onderdeel apart, zodat een
 * gebruiker zonder recht op de rechtenlijst de rest gewoon ziet.
 */
export function Detail({ entry, onSluit }: { entry: Entry; onSluit: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [versies, setVersies] = useState<Version[] | null>(null)
  const [rechten, setRechten] = useState<Permission[] | null>(null)
  const [omvang, setOmvang] = useState<Omvang | null>(null)

  useEffect(() => {
    setUrl(null)
    setVersies(null)
    setRechten(null)
    setOmvang(null)

    if (entry.kind === 'folder') {
      void api
        .get<Omvang>(`/api/nodes/${entry.id}/omvang`)
        .then(setOmvang)
        .catch(() => setOmvang(null))
    } else {
      void api
        .get<{ versions: Version[] }>(`/api/nodes/${entry.id}/versions`)
        .then((antwoord) => setVersies(antwoord.versions))
        .catch(() => setVersies([]))

      if (toonbaar(entry.mime)) {
        void api
          .get<{ url: string }>(`/api/nodes/${entry.id}/download-url?inline=true`)
          .then((antwoord) => setUrl(antwoord.url))
          .catch(() => setUrl(null))
      }
    }

    void api
      .get<{ permissions: Permission[] }>(`/api/nodes/${entry.id}/permissions`)
      .then((antwoord) => setRechten(antwoord.permissions))
      .catch(() => setRechten(null))
  }, [entry])

  const type = entry.mime?.split(';')[0]?.trim() ?? ''

  return (
    <aside className="detail">
      <header>
        <h2>Details</h2>
        <button className="rond" aria-label="Details sluiten" onClick={onSluit}>
          <IcoonSluiten size={14} />
        </button>
      </header>

      <div className="detailkop">
        {entry.hasThumbnail ? (
          <img src={`/api/nodes/${entry.id}/thumbnail`} alt="" />
        ) : url && type.startsWith('image/') ? (
          <img src={url} alt="" />
        ) : (
          <span className={`vlakje${entry.color ? ` ${entry.color}` : ''}`}>
            {entry.icon ? (
              <span className="teken">{entry.icon}</span>
            ) : entry.kind === 'folder' ? (
              <IcoonMap size={26} />
            ) : (
              <IcoonBestand size={26} />
            )}
          </span>
        )}
        <h3>{entry.name}</h3>
      </div>

      <dl>
        <dt>Soort</dt>
        <dd>{entry.kind === 'folder' ? 'Map' : (entry.mime ?? 'bestand')}</dd>
        <dt>Gewijzigd</dt>
        <dd>{opgemaakt.format(new Date(entry.updatedAt))}</dd>
        <dt>Eigenaar</dt>
        <dd>{entry.owner ?? 'onbekend'}</dd>
        <dt>Jouw recht</dt>
        <dd>{entry.level ?? 'doorgang'}</dd>
        {entry.kind === 'folder' ? (
          <>
            <dt>Inhoud</dt>
            <dd>{omvang ? beschrijf(omvang) : 'wordt geteld'}</dd>
          </>
        ) : (
          <>
            <dt>Grootte</dt>
            <dd>{grootte(entry.size)}</dd>
          </>
        )}
      </dl>

      {entry.tags.length > 0 && (
        <>
          <h4>Labels</h4>
          <p className="labelrij">
            {entry.tags.map((tag) => (
              <span key={tag.id} className={`label ${tag.color}`}>
                {tag.name}
              </span>
            ))}
          </p>
        </>
      )}

      {versies && versies.length > 0 && (
        <>
          <h4>Geschiedenis</h4>
          <ul className="detaillijst">
            {versies.slice(0, 5).map((versie) => (
              <li key={versie.id}>
                <span>versie {versie.version}</span>
                <span className="grijs">{opgemaakt.format(new Date(versie.createdAt))}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <Omschrijving entry={entry} />
      <Opmerkingen entry={entry} />
      {entry.kind === 'file' && <Akkoorden entry={entry} />}
      <Activiteit entry={entry} />

      {rechten && rechten.length > 0 && (
        <>
          <h4>Wie mag hier bij</h4>
          <ul className="detaillijst">
            {rechten.map((recht) => (
              <li key={recht.id}>
                <span>{recht.name}</span>
                <span className="chip">{recht.level}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
