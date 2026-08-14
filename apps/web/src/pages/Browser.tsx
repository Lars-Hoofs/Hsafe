import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import * as tus from 'tus-js-client'
import {
  api,
  ApiError,
  grootte,
  opgemaakt,
  kantoorbestand,
  toonbaar,
  type Entry,
  type Folder,
  type SearchResult,
  type User,
} from '../api.js'
import { Dialog } from '../components/Dialog.js'
import { Delen } from './Delen.js'
import { Rechten } from './Rechten.js'
import { Versies } from './Versies.js'

type Dialoog =
  | { soort: 'delen'; entry: Entry }
  | { soort: 'rechten'; entry: Entry }
  | { soort: 'versies'; entry: Entry }
  | { soort: 'voorbeeld'; entry: Entry; url: string }
  | null

/** /f/<id> in de adresbalk, en alles anders betekent de hoofdmap. */
function mapUitPad(): string {
  return /^\/f\/(.+)$/.exec(location.pathname)?.[1] ?? 'root'
}

export function Browser({ user, onLoggedOut }: { user: User; onLoggedOut: () => void }) {
  const [folderId, setFolderId] = useState(mapUitPad)
  const [folder, setFolder] = useState<Folder | null>(null)
  const [zoekterm, setZoekterm] = useState('')
  const [treffers, setTreffers] = useState<SearchResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [sleept, setSleept] = useState(false)
  const [dialoog, setDialoog] = useState<Dialoog>(null)
  const [officeAan, setOfficeAan] = useState(false)
  const bestandKiezer = useRef<HTMLInputElement>(null)
  const mapKiezer = useRef<HTMLInputElement>(null)

  const laden = useCallback(async (id: string) => {
    try {
      setFolder(await api.get<Folder>(`/api/nodes/${id}`))
      setError(null)
    } catch (probleem) {
      setFolder(null)
      setError(probleem instanceof ApiError ? probleem.message : 'Laden mislukt')
    }
  }, [])

  useEffect(() => {
    if (location.pathname !== `/f/${folderId}`) history.pushState(null, '', `/f/${folderId}`)
    void laden(folderId)
  }, [folderId, laden])

  useEffect(() => {
    void api
      .get<{ office: boolean }>('/api/features')
      .then((antwoord) => setOfficeAan(antwoord.office))
      .catch(() => setOfficeAan(false))
  }, [])

  useEffect(() => {
    const terug = () => setFolderId(mapUitPad())
    addEventListener('popstate', terug)
    return () => removeEventListener('popstate', terug)
  }, [])

  useEffect(() => {
    if (zoekterm.trim().length < 2) {
      setTreffers(null)
      return
    }
    const timer = setTimeout(() => {
      void api
        .get<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(zoekterm.trim())}`)
        .then((antwoord) => setTreffers(antwoord.results))
        .catch(() => setTreffers([]))
    }, 250)
    return () => clearTimeout(timer)
  }, [zoekterm])

  const mag = (niveau: 'editor' | 'manager') =>
    folder?.node.level === 'manager' || (niveau === 'editor' && folder?.node.level === 'editor')

  async function probeer(actie: () => Promise<unknown>) {
    try {
      await actie()
      await laden(folderId)
      setError(null)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  function nieuweMap() {
    const naam = prompt('Naam van de nieuwe map')
    if (naam) void probeer(() => api.post(`/api/nodes/${folderId}/folders`, { name: naam }))
  }

  function hernoem(entry: Entry) {
    const naam = prompt('Nieuwe naam', entry.name)
    if (naam && naam !== entry.name) {
      void probeer(() => api.patch(`/api/nodes/${entry.id}`, { name: naam }))
    }
  }

  function verwijder(entry: Entry) {
    if (confirm(`${entry.name} naar de prullenbak?`)) {
      void probeer(() => api.del(`/api/nodes/${entry.id}`))
    }
  }

  async function download(entry: Entry) {
    const { url } = await api.get<{ url: string }>(`/api/nodes/${entry.id}/download-url`)
    location.href = url
  }

  async function openen(entry: Entry) {
    if (entry.kind === 'folder') {
      setFolderId(entry.id)
      return
    }
    if (officeAan && kantoorbestand(entry.name)) {
      location.href = `/bewerken/${entry.id}`
      return
    }
    if (!toonbaar(entry.mime)) {
      await download(entry)
      return
    }
    const { url } = await api.get<{ url: string }>(
      `/api/nodes/${entry.id}/download-url?inline=true`,
    )
    setDialoog({ soort: 'voorbeeld', entry, url })
  }

  const uploaden = useCallback(
    (bestanden: FileList | File[]) => {
      const lijst = [...bestanden]
      if (!lijst.length) return

      // Een mapupload levert bestanden met een relatief pad; die mappen maken we
      // aan voordat het bestand erin gaat.
      const mapVoorPad = new Map<string, Promise<string>>([['', Promise.resolve(folderId)]])
      const zorgVoorMap = (pad: string): Promise<string> => {
        const bestaand = mapVoorPad.get(pad)
        if (bestaand) return bestaand

        const stukken = pad.split('/')
        const naam = stukken.pop()!
        const gemaakt = zorgVoorMap(stukken.join('/')).then(async (ouderId) => {
          try {
            const { node } = await api.post<{ node: { id: string } }>(
              `/api/nodes/${ouderId}/folders`,
              { name: naam },
            )
            return node.id
          } catch {
            // Bestaat de map al, dan zoeken we hem gewoon op.
            const inhoud = await api.get<Folder>(`/api/nodes/${ouderId}`)
            const gevonden = inhoud.children.find((k) => k.name === naam && k.kind === 'folder')
            if (!gevonden) throw new Error(`map ${naam} kon niet worden aangemaakt`)
            return gevonden.id
          }
        })
        mapVoorPad.set(pad, gemaakt)
        return gemaakt
      }

      let klaar = 0
      const volgende = async (index: number) => {
        const bestand = lijst[index]
        if (!bestand) {
          setBezig(null)
          await laden(folderId)
          return
        }

        setBezig(`${bestand.name} (${klaar + 1} van ${lijst.length})`)
        const relatief =
          (bestand as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
        const map = relatief.includes('/') ? relatief.slice(0, relatief.lastIndexOf('/')) : ''

        let doelId: string
        try {
          doelId = await zorgVoorMap(map)
        } catch (probleem) {
          setError(probleem instanceof Error ? probleem.message : 'Map aanmaken mislukt')
          setBezig(null)
          return
        }

        const upload = new tus.Upload(bestand, {
          endpoint: '/api/uploads',
          retryDelays: [0, 1000, 3000, 5000],
          metadata: {
            parentId: doelId,
            filename: bestand.name,
            filetype: bestand.type || 'application/octet-stream',
          },
          onError: (probleem) => {
            setError(`Uploaden van ${bestand.name} mislukt: ${probleem.message}`)
            setBezig(null)
          },
          onSuccess: () => {
            klaar++
            void volgende(index + 1)
          },
        })
        upload.start()
      }

      void volgende(0)
    },
    [folderId, laden],
  )

  function loslaten(event: DragEvent) {
    event.preventDefault()
    setSleept(false)
    if (mag('editor')) uploaden(event.dataTransfer.files)
  }

  const rijen: Entry[] =
    treffers?.map((treffer) => ({
      id: treffer.id,
      kind: treffer.kind,
      name: treffer.name,
      size: treffer.size,
      mime: treffer.mime,
      updatedAt: new Date().toISOString(),
      level: null,
    })) ??
    folder?.children ??
    []

  return (
    <>
      <header className="top">
        <button className="brand" onClick={() => setFolderId('root')}>
          Kluis
        </button>
        <input
          className="zoek"
          type="search"
          placeholder="Zoek op naam of inhoud"
          value={zoekterm}
          onChange={(e) => setZoekterm(e.target.value)}
        />
        <span className="spacer" />
        <a href="/links">Gedeeld</a>
        <a href="/prullenbak">Prullenbak</a>
        {user.isAdmin && <a href="/beheer">Beheer</a>}
        <a href="/instellingen">Instellingen</a>
        <button
          className="link"
          onClick={() => void api.post('/api/auth/logout').then(onLoggedOut)}
        >
          Afmelden
        </button>
      </header>

      <main
        onDragOver={(e) => {
          e.preventDefault()
          setSleept(true)
        }}
        onDragLeave={() => setSleept(false)}
        onDrop={loslaten}
      >
        {error && <p className="notice">{error}</p>}

        {treffers ? (
          <p className="crumbs">
            {treffers.length} resultaten voor {zoekterm}{' '}
            <button className="link" onClick={() => setZoekterm('')}>
              terug naar de map
            </button>
          </p>
        ) : (
          <nav className="crumbs">
            {folder?.path.map((deel, index) => (
              <span key={deel.id}>
                {index > 0 && <span className="sep">/</span>}
                <button onClick={() => setFolderId(deel.id)}>{deel.name || 'Hoofdmap'}</button>
              </span>
            ))}
          </nav>
        )}

        {!treffers && mag('editor') && (
          <div className="actions">
            <button onClick={nieuweMap}>Nieuwe map</button>
            <button onClick={() => bestandKiezer.current?.click()}>Bestanden</button>
            <button onClick={() => mapKiezer.current?.click()}>Map uploaden</button>
            <input
              ref={bestandKiezer}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) uploaden(e.target.files)
                e.target.value = ''
              }}
            />
            <input
              ref={mapKiezer}
              type="file"
              multiple
              hidden
              // webkitdirectory staat niet in de React-typings maar werkt in
              // elke browser die mapupload ondersteunt.
              {...{ webkitdirectory: '' }}
              onChange={(e) => {
                if (e.target.files) uploaden(e.target.files)
                e.target.value = ''
              }}
            />
            {bezig && <span className="progress">Uploaden: {bezig}</span>}
          </div>
        )}

        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Grootte</th>
              <th>Gewijzigd</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rijen.map((entry, index) => (
              <tr className="entry" key={entry.id}>
                <td className="name">
                  <button onClick={() => void openen(entry)}>
                    {entry.kind === 'folder' ? `${entry.name}/` : entry.name}
                  </button>
                  {treffers?.[index]?.path && <div className="pad">{treffers[index]!.path}</div>}
                  {treffers?.[index]?.fragment && (
                    <div className="fragment">{treffers[index]!.fragment}</div>
                  )}
                </td>
                <td className="size">{grootte(entry.size)}</td>
                <td className="when">
                  {treffers ? '' : opgemaakt.format(new Date(entry.updatedAt))}
                </td>
                <td className="tools">
                  {entry.kind === 'file' && (
                    <>
                      <button className="link" onClick={() => void download(entry)}>
                        Downloaden
                      </button>
                      <button
                        className="link"
                        onClick={() => setDialoog({ soort: 'versies', entry })}
                      >
                        Versies
                      </button>
                    </>
                  )}
                  {!treffers && mag('editor') && (
                    <>
                      <button
                        className="link"
                        onClick={() => setDialoog({ soort: 'delen', entry })}
                      >
                        Delen
                      </button>
                      <button className="link" onClick={() => hernoem(entry)}>
                        Hernoemen
                      </button>
                      <button className="link" onClick={() => verwijder(entry)}>
                        Verwijderen
                      </button>
                    </>
                  )}
                  {!treffers && mag('manager') && entry.kind === 'folder' && (
                    <button
                      className="link"
                      onClick={() => setDialoog({ soort: 'rechten', entry })}
                    >
                      Rechten
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {rijen.length === 0 && (
          <p className="empty">{treffers ? 'Niets gevonden.' : 'Deze map is leeg.'}</p>
        )}

        {!treffers && mag('editor') && (
          <div className={sleept ? 'dropzone over' : 'dropzone'}>
            Sleep bestanden of mappen hierheen om ze te uploaden.
          </div>
        )}
      </main>

      {dialoog?.soort === 'delen' && (
        <Dialog title={`Delen: ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Delen entry={dialoog.entry} />
        </Dialog>
      )}
      {dialoog?.soort === 'rechten' && (
        <Dialog title={`Rechten op ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Rechten nodeId={dialoog.entry.id} />
        </Dialog>
      )}
      {dialoog?.soort === 'versies' && (
        <Dialog title={`Versies van ${dialoog.entry.name}`} onClose={() => setDialoog(null)}>
          <Versies
            nodeId={dialoog.entry.id}
            onTeruggezet={() => {
              setDialoog(null)
              void laden(folderId)
            }}
          />
        </Dialog>
      )}
      {dialoog?.soort === 'voorbeeld' && (
        <Dialog title={dialoog.entry.name} onClose={() => setDialoog(null)}>
          <Voorbeeld entry={dialoog.entry} url={dialoog.url} />
        </Dialog>
      )}
    </>
  )
}

function Voorbeeld({ entry, url }: { entry: Entry; url: string }) {
  const type = entry.mime?.split(';')[0]?.trim() ?? ''

  if (type.startsWith('image/')) return <img className="voorbeeld" src={url} alt={entry.name} />
  if (type.startsWith('video/')) return <video className="voorbeeld" src={url} controls />
  if (type.startsWith('audio/')) return <audio src={url} controls />
  return <iframe className="voorbeeld" src={url} title={entry.name} sandbox="" />
}
