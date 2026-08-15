import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt, type TrashItem, type User } from '../api.js'
import { Schil } from '../components/Schil.js'
import { IcoonBestand, IcoonMap } from '../components/Icons.js'

export function Prullenbak({ user }: { user: User }) {
  const [items, setItems] = useState<TrashItem[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api.get<{ items: TrashItem[] }>('/api/trash').then((antwoord) => setItems(antwoord.items))

  useEffect(() => {
    void laden().catch(() => setItems([]))
  }, [])

  async function probeer(actie: () => Promise<unknown>) {
    setFout(null)
    try {
      await actie()
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  return (
    <Schil user={user} actief="prullenbak">
      {fout && <p className="fout">{fout}</p>}

      <Bewaartermijn isAdmin={user.isAdmin} />

      <div className="paginakop">
        <div>
          <h1>Prullenbak</h1>
          <p>
            Je ziet alleen wat je zelf mocht zien. Wat hier staat verdwijnt vanzelf na de ingestelde
            bewaartermijn.
          </p>
        </div>
      </div>

      <section className="paneel">
        <header>
          <h2>Weggegooid</h2>
        </header>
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
                <td className="naam">
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontWeight: 500,
                    }}
                  >
                    {item.kind === 'folder' ? <IcoonMap size={17} /> : <IcoonBestand size={17} />}
                    {item.name}
                  </span>
                </td>
                <td className="grijs">{item.size === null ? '' : grootte(item.size)}</td>
                <td className="grijs">{opgemaakt.format(new Date(item.deletedAt))}</td>
                <td className="gereedschap">
                  <button
                    className="tekstknop"
                    onClick={() => void probeer(() => api.post(`/api/trash/${item.id}/restore`))}
                  >
                    Terugzetten
                  </button>
                  {item.canPurge && (
                    <button
                      className="tekstknop"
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
        {items.length === 0 && <p className="leeg">De prullenbak is leeg.</p>}
      </section>
    </Schil>
  )
}

/** Hoe lang de prullenbak dingen bewaart, en voor een beheerder ook instelbaar. */
function Bewaartermijn({ isAdmin }: { isAdmin: boolean }) {
  const [dagen, setDagen] = useState<number | null>(null)

  const laden = () =>
    api
      .get<{ days: number }>('/api/trash/termijn')
      .then((antwoord) => setDagen(antwoord.days))
      .catch(() => setDagen(null))

  useEffect(() => {
    void laden()
  }, [])

  if (dagen === null) return null

  return (
    <p className="melding">
      Wat hier staat wordt na {dagen} {dagen === 1 ? 'dag' : 'dagen'} definitief verwijderd.
      {isAdmin && (
        <button
          className="tekstknop"
          onClick={() => {
            const nieuw = prompt('Na hoeveel dagen definitief verwijderen?', String(dagen))
            if (nieuw) void api.put('/api/trash/termijn', { days: Number(nieuw) }).then(laden)
          }}
        >
          Wijzigen
        </button>
      )}
    </p>
  )
}
