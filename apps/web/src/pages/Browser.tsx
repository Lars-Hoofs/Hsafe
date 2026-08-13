import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import * as tus from 'tus-js-client'
import { api, ApiError, type Entry, type Folder, type User } from '../api.js'

const opgemaakt = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'short' })

function grootte(bytes: number | null): string {
  if (bytes === null) return ''
  const eenheden = ['B', 'kB', 'MB', 'GB', 'TB']
  let waarde = bytes
  let index = 0
  while (waarde >= 1000 && index < eenheden.length - 1) {
    waarde /= 1000
    index++
  }
  return `${index === 0 ? waarde : waarde.toFixed(1)} ${eenheden[index]}`
}

export function Browser({ user, onLoggedOut }: { user: User; onLoggedOut: () => void }) {
  const [folderId, setFolderId] = useState(() => location.pathname.slice(3) || 'root')
  const [folder, setFolder] = useState<Folder | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [sleept, setSleept] = useState(false)
  const bestandKiezer = useRef<HTMLInputElement>(null)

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
    history.replaceState(null, '', `/f/${folderId}`)
    void laden(folderId)
  }, [folderId, laden])

  useEffect(() => {
    const terug = () => setFolderId(location.pathname.slice(3) || 'root')
    addEventListener('popstate', terug)
    return () => removeEventListener('popstate', terug)
  }, [])

  const mag = (niveau: 'editor' | 'manager') =>
    folder?.node.level === 'manager' || (niveau === 'editor' && folder?.node.level === 'editor')

  async function probeer(actie: () => Promise<unknown>) {
    try {
      await actie()
      await laden(folderId)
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

  const uploaden = useCallback(
    (bestanden: FileList | File[]) => {
      const lijst = [...bestanden]
      if (!lijst.length) return

      let klaar = 0
      const volgende = (index: number) => {
        const bestand = lijst[index]
        if (!bestand) {
          setBezig(null)
          void laden(folderId)
          return
        }

        setBezig(`${bestand.name} (${klaar + 1} van ${lijst.length})`)
        const upload = new tus.Upload(bestand, {
          endpoint: '/api/uploads',
          retryDelays: [0, 1000, 3000, 5000],
          metadata: {
            parentId: folder?.node.id ?? folderId,
            filename: bestand.name,
            filetype: bestand.type || 'application/octet-stream',
          },
          onError: (probleem) => {
            setError(`Uploaden van ${bestand.name} mislukt: ${probleem.message}`)
            setBezig(null)
          },
          onSuccess: () => {
            klaar++
            volgende(index + 1)
          },
        })
        upload.start()
      }

      volgende(0)
    },
    [folder, folderId, laden],
  )

  function loslaten(event: DragEvent) {
    event.preventDefault()
    setSleept(false)
    if (mag('editor')) uploaden(event.dataTransfer.files)
  }

  return (
    <>
      <header className="top">
        <span className="brand">Kluis</span>
        <span className="spacer" />
        <span className="who">{user.displayName}</span>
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

        <nav className="crumbs">
          {folder?.path.map((deel, index) => (
            <span key={deel.id}>
              {index > 0 && <span className="sep"> / </span>}
              <button onClick={() => setFolderId(deel.id)}>{deel.name || 'Hoofdmap'}</button>
            </span>
          ))}
        </nav>

        {mag('editor') && (
          <div className="actions">
            <button onClick={nieuweMap}>Nieuwe map</button>
            <button onClick={() => bestandKiezer.current?.click()}>Bestanden uploaden</button>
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
            {folder?.children.map((entry) => (
              <tr className="entry" key={entry.id}>
                <td className="name">
                  {entry.kind === 'folder' ? (
                    <button onClick={() => setFolderId(entry.id)}>{entry.name}/</button>
                  ) : (
                    <button onClick={() => void download(entry)}>{entry.name}</button>
                  )}
                </td>
                <td className="size">{grootte(entry.size)}</td>
                <td className="when">{opgemaakt.format(new Date(entry.updatedAt))}</td>
                <td className="tools">
                  {entry.kind === 'file' && (
                    <button className="link" onClick={() => void download(entry)}>
                      Downloaden
                    </button>
                  )}
                  {mag('editor') && (
                    <>
                      <button className="link" onClick={() => hernoem(entry)}>
                        Hernoemen
                      </button>
                      <button className="link" onClick={() => verwijder(entry)}>
                        Verwijderen
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {folder?.children.length === 0 && <p className="empty">Deze map is leeg.</p>}

        {mag('editor') && (
          <div className={sleept ? 'dropzone over' : 'dropzone'}>
            Sleep bestanden hierheen om ze te uploaden.
          </div>
        )}
      </main>
    </>
  )
}
