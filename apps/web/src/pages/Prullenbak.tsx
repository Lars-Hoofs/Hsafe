import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt, type TrashItem } from '../api.js'

export function Prullenbak() {
  const [items, setItems] = useState<TrashItem[]>([])
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api.get<{ items: TrashItem[] }>('/api/trash').then((antwoord) => setItems(antwoord.items))

  useEffect(() => {
    void laden().catch(() => setItems([]))
  }, [])

  async function probeer(actie: () => Promise<unknown>) {
    setError(null)
    try {
      await actie()
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  return (
    <>
      <header className="top">
        <a className="brand" href="/">
          Kluis
        </a>
        <span className="spacer" />
        <a href="/">Terug naar de bestanden</a>
      </header>

      <main>
        <h1>Prullenbak</h1>
        <p className="uitleg">
          Wat hier staat wordt na de ingestelde bewaartermijn vanzelf definitief verwijderd. Je ziet
          alleen wat je zelf mocht zien.
        </p>
        {error && <p className="notice">{error}</p>}

        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Grootte</th>
              <th>Verwijderd</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.kind === 'folder' ? `${item.name}/` : item.name}</td>
                <td className="size">{grootte(item.size)}</td>
                <td className="when">{opgemaakt.format(new Date(item.deletedAt))}</td>
                <td className="tools">
                  <button
                    className="link"
                    onClick={() => void probeer(() => api.post(`/api/trash/${item.id}/restore`))}
                  >
                    Terugzetten
                  </button>
                  {item.canPurge && (
                    <button
                      className="link"
                      onClick={() => {
                        if (confirm(`${item.name} definitief verwijderen? Dit kan niet terug.`)) {
                          void probeer(() => api.del(`/api/trash/${item.id}`))
                        }
                      }}
                    >
                      Definitief weg
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && <p className="empty">De prullenbak is leeg.</p>}
      </main>
    </>
  )
}
