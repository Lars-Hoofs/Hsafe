import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import * as tus from 'tus-js-client'
import {
  api,
  ApiError,
  grootte,
  kantoorbestand,
  opgemaakt,
  toonbaar,
  type Entry,
  type Folder,
  type SearchResult,
  type User,
} from '../api.js'
import { Dialog } from '../components/Dialog.js'
import { Schil } from '../components/Schil.js'
import {
  DuoBestand,
  DuoDelen,
  DuoMap,
  DuoNieuweMap,
  DuoOpslag,
  DuoSchild,
  DuoSleutel,
  DuoUpload,
  IcoonBestand,
  IcoonInfo,
  IcoonMap,
  IcoonNieuweMap,
  IcoonPijlRechts,
  IcoonUpload,
} from '../components/Icons.js'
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

const BAND_WEG = 'kluis.band-weg'

export function Browser({ user, onLoggedOut }: { user: User; onLoggedOut: () => void }) {
  const [folderId, setFolderId] = useState(mapUitPad)
  const [folder, setFolder] = useState<Folder | null>(null)
  const [zoekterm, setZoekterm] = useState('')
  const [treffers, setTreffers] = useState<SearchResult[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [sleept, setSleept] = useState(false)
  const [dialoog, setDialoog] = useState<Dialoog>(null)
  const [officeAan, setOfficeAan] = useState(false)
  const [bandWeg, setBandWeg] = useState(() => localStorage.getItem(BAND_WEG) === 'ja')
  const bestandKiezer = useRef<HTMLInputElement>(null)
  const mapKiezer = useRef<HTMLInputElement>(null)

  const laden = useCallback(async (id: string) => {
    try {
      setFolder(await api.get<Folder>(`/api/nodes/${id}`))
      setFout(null)
    } catch (probleem) {
      setFolder(null)
      setFout(probleem instanceof ApiError ? probleem.message : 'Laden mislukt')
    }
  }, [])

  useEffect(() => {
    void api
      .get<{ office: boolean }>('/api/features')
      .then((antwoord) => setOfficeAan(antwoord.office))
      .catch(() => setOfficeAan(false))
  }, [])

  useEffect(() => {
    if (location.pathname !== `/f/${folderId}`) history.pushState(null, '', `/f/${folderId}`)
    void laden(folderId)
  }, [folderId, laden])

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
      setFout(null)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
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
      setZoekterm('')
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
          setFout(probleem instanceof Error ? probleem.message : 'Map aanmaken mislukt')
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
            setFout(`Uploaden van ${bestand.name} mislukt: ${probleem.message}`)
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

  const kinderen = folder?.children ?? []
  const mappen = kinderen.filter((k) => k.kind === 'folder').length
  const bestanden = kinderen.length - mappen
  const omvang = kinderen.reduce((totaal, k) => totaal + (k.size ?? 0), 0)
  const huidigeNaam = folder?.node.name || 'Alle bestanden'

  const rijen: Entry[] = treffers
    ? treffers.map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        size: t.size,
        mime: t.mime,
        updatedAt: new Date().toISOString(),
        level: null,
      }))
    : kinderen

  return (
    <Schil
      user={user}
      actief="bestanden"
      kruimel={huidigeNaam}
      zoekterm={zoekterm}
      onZoek={setZoekterm}
    >
      {fout && <p className="fout">{fout}</p>}

      {treffers ? (
        <div className="paginakop">
          <div>
            <h1>Zoekresultaten</h1>
            <p>
              {treffers.length} {treffers.length === 1 ? 'resultaat' : 'resultaten'} voor{' '}
              {zoekterm.trim()}, alleen wat je mag zien.
            </p>
          </div>
          <div className="acties">
            <button className="knop" onClick={() => setZoekterm('')}>
              Terug naar de map
            </button>
          </div>
        </div>
      ) : (
        <>
          <nav className="pad">
            {folder?.path.map((deel, index) => (
              <span key={deel.id}>
                {index > 0 && <span className="scheiding">/</span>}
                <button onClick={() => setFolderId(deel.id)}>{deel.name || 'Hoofdmap'}</button>
              </span>
            ))}
          </nav>

          <div className="paginakop">
            <div>
              <h1>{huidigeNaam}</h1>
              <p>
                {folder?.node.level
                  ? `Je hebt hier ${folder.node.level}-rechten.`
                  : 'Doorgangsmap: je ziet alleen wat verderop met je gedeeld is.'}
              </p>
            </div>
            {mag('editor') && (
              <div className="acties">
                <button className="knop donker" onClick={nieuweMap}>
                  <IcoonNieuweMap size={16} />
                  Nieuwe map
                </button>
                <button className="knop" onClick={() => bestandKiezer.current?.click()}>
                  <IcoonUpload size={16} />
                  Bestanden
                </button>
                <button className="knop" onClick={() => mapKiezer.current?.click()}>
                  <IcoonMap size={16} />
                  Map uploaden
                </button>
              </div>
            )}
          </div>
        </>
      )}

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
        // webkitdirectory staat niet in de React-typings maar werkt in elke
        // browser die mapupload ondersteunt.
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          if (e.target.files) uploaden(e.target.files)
          e.target.value = ''
        }}
      />

      {!treffers && !bandWeg && mag('editor') && (
        <section className="band">
          <header>
            <h2>Aan de slag in deze map</h2>
            <button
              onClick={() => {
                localStorage.setItem(BAND_WEG, 'ja')
                setBandWeg(true)
              }}
            >
              Verbergen
            </button>
          </header>
          <div className="tegels">
            <button className="tegel" onClick={() => bestandKiezer.current?.click()}>
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel blauw">
                <DuoUpload size={20} />
              </span>
              <h3>Bestanden toevoegen</h3>
              <p>Slepen kan ook. Een onderbroken upload gaat verder waar hij bleef.</p>
            </button>
            <button className="tegel" onClick={nieuweMap}>
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel groen">
                <DuoNieuweMap size={20} />
              </span>
              <h3>Map maken</h3>
              <p>Rechten op een map gelden voor alles wat eronder staat.</p>
            </button>
            <button
              className="tegel"
              onClick={() =>
                folder &&
                setDialoog({
                  soort: 'delen',
                  entry: {
                    id: folder.node.id,
                    kind: 'folder',
                    name: huidigeNaam,
                    size: null,
                    mime: null,
                    updatedAt: new Date().toISOString(),
                    level: folder.node.level,
                  },
                })
              }
            >
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel roze">
                <DuoDelen size={20} />
              </span>
              <h3>Deze map delen</h3>
              <p>Een link met wachtwoord, vervaldatum en een limiet op downloads.</p>
            </button>
            <a className="tegel" href="/instellingen">
              <IcoonPijlRechts size={15} className="pijl" />
              <span className="icoontegel amber">
                <DuoSleutel size={20} />
              </span>
              <h3>Koppelen met je verkenner</h3>
              <p>Via WebDAV werken Verkenner, Cyberduck en rclone rechtstreeks.</p>
            </a>
          </div>
        </section>
      )}

      {!treffers && (
        <>
          <div className="strook">
            <div>
              <span className="icoontegel blauw" style={{ margin: 0 }}>
                <DuoMap size={20} />
              </span>
              <div>
                <div className="label">Mappen</div>
                <div className="waarde">{mappen}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel groen" style={{ margin: 0 }}>
                <DuoBestand size={20} />
              </span>
              <div>
                <div className="label">Bestanden</div>
                <div className="waarde">{bestanden}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel amber" style={{ margin: 0 }}>
                <DuoOpslag size={20} />
              </span>
              <div>
                <div className="label">
                  Omvang <IcoonInfo />
                </div>
                <div className="waarde">{omvang === 0 ? '0 B' : grootte(omvang)}</div>
              </div>
            </div>
            <div>
              <span className="icoontegel roze" style={{ margin: 0 }}>
                <DuoSchild size={20} />
              </span>
              <div>
                <div className="label">Jouw recht</div>
                <div className="waarde">{folder?.node.level ?? 'doorgang'}</div>
              </div>
            </div>
          </div>
          <p className="voetnoot">
            De omvang telt wat er in deze map staat, niet wat er in de submappen zit.
          </p>
        </>
      )}

      <section
        className="paneel"
        onDragOver={(e) => {
          e.preventDefault()
          setSleept(true)
        }}
        onDragLeave={() => setSleept(false)}
        onDrop={loslaten}
      >
        <header>
          <h2>{treffers ? 'Gevonden' : 'Inhoud'}</h2>
          <span className="rek" />
          {bezig && <span className="bol aan">Uploaden: {bezig}</span>}
        </header>

        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Toegang</th>
              <th>Grootte</th>
              <th>{treffers ? 'Pad' : 'Gewijzigd'}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rijen.map((entry, index) => (
              <tr key={entry.id}>
                <td className="naam">
                  <button onClick={() => void openen(entry)}>
                    {entry.kind === 'folder' ? <IcoonMap size={17} /> : <IcoonBestand size={17} />}
                    {entry.name}
                  </button>
                </td>
                <td>
                  {entry.level ? (
                    <span className="chip">{entry.level}</span>
                  ) : (
                    <span className="merkje-grijs">doorgang</span>
                  )}
                </td>
                <td className="grijs">{entry.size === null ? '' : grootte(entry.size)}</td>
                <td className="grijs">
                  {treffers ? treffers[index]?.path : opgemaakt.format(new Date(entry.updatedAt))}
                </td>
                <td className="gereedschap">
                  {entry.kind === 'file' && (
                    <>
                      <button className="tekstknop" onClick={() => void download(entry)}>
                        Downloaden
                      </button>
                      <button
                        className="tekstknop"
                        onClick={() => setDialoog({ soort: 'versies', entry })}
                      >
                        Versies
                      </button>
                    </>
                  )}
                  {!treffers && mag('editor') && (
                    <>
                      <button
                        className="tekstknop"
                        onClick={() => setDialoog({ soort: 'delen', entry })}
                      >
                        Delen
                      </button>
                      <button className="tekstknop" onClick={() => hernoem(entry)}>
                        Hernoemen
                      </button>
                      <button className="tekstknop" onClick={() => verwijder(entry)}>
                        Verwijderen
                      </button>
                    </>
                  )}
                  {!treffers && mag('manager') && entry.kind === 'folder' && (
                    <button
                      className="tekstknop"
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
          <p className="leeg">{treffers ? 'Niets gevonden.' : 'Deze map is leeg.'}</p>
        )}

        {!treffers && mag('editor') && (
          <div className="paneelvoet">
            <div>
              <h3>{sleept ? `Laat los om te uploaden naar ${huidigeNaam}` : 'Slepen werkt ook'}</h3>
              <p>
                Laat bestanden of een hele map los op deze tabel. Mappen worden aangemaakt zoals ze
                op je schijf staan.
              </p>
            </div>
            <button className="knop" onClick={() => mapKiezer.current?.click()}>
              Map kiezen
            </button>
          </div>
        )}
      </section>

      <p className="voetnoot" style={{ margin: '18px 0 0' }}>
        Aangemeld als {user.displayName}.{' '}
        <button
          className="tekstknop blauw"
          onClick={() => void api.post('/api/auth/logout').then(onLoggedOut)}
        >
          Afmelden
        </button>
      </p>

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
    </Schil>
  )
}

function Voorbeeld({ entry, url }: { entry: Entry; url: string }) {
  const type = entry.mime?.split(';')[0]?.trim() ?? ''

  if (type.startsWith('image/')) return <img className="voorbeeld" src={url} alt={entry.name} />
  if (type.startsWith('video/')) return <video className="voorbeeld" src={url} controls />
  if (type.startsWith('audio/')) return <audio src={url} controls />
  return <iframe className="voorbeeld" src={url} title={entry.name} sandbox="" />
}
