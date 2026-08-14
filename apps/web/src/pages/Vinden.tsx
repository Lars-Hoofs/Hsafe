import { useEffect, useState } from 'react'
import { api, grootte, opgemaakt, type User } from '../api.js'
import { IcoonBestand, IcoonGeschiedenis, IcoonMap, IcoonSchild } from '../components/Icons.js'
import { Schil } from '../components/Schil.js'

type Item = {
  id: string
  kind: 'folder' | 'file' | 'link'
  name: string
  parentId: string | null
  size: number | null
  updatedAt: string
  at: string
  by: string | null
}

const TABBLADEN = [
  { sleutel: 'recent', naam: 'Recent geopend', pad: '/api/recent' },
  { sleutel: 'anderen', naam: 'Gewijzigd door anderen', pad: '/api/recent/anderen' },
  { sleutel: 'favorieten', naam: 'Favorieten', pad: '/api/favorites' },
] as const

/**
 * Recent, van anderen en favorieten op een pagina. Drie lijstjes met dezelfde
 * vorm; ze verdienen geen drie pagina's.
 */
export function Vinden({ user, begin }: { user: User; begin: (typeof TABBLADEN)[number]['sleutel'] }) {
  const [tab, setTab] = useState(begin)
  const [items, setItems] = useState<Item[]>([])
  const [fout, setFout] = useState<string | null>(null)

  useEffect(() => {
    const blad = TABBLADEN.find((b) => b.sleutel === tab)!
    void api
      .get<{ results: Item[] }>(blad.pad)
      .then((antwoord) => {
        setItems(antwoord.results)
        setFout(null)
      })
      .catch(() => setFout('Laden mislukt'))
  }, [tab])

  const naar = (item: Item) =>
    item.kind === 'folder' ? `/f/${item.id}` : `/f/${item.parentId ?? 'root'}`

  return (
    <Schil user={user} actief="vinden">
      {fout && <p className="fout">{fout}</p>}

      <div className="paginakop">
        <div>
          <h1>Terugvinden</h1>
          <p>Waar je laatst was, wat collega's veranderden, en wat je hebt vastgezet.</p>
        </div>
      </div>

      <div className="tabbladen">
        {TABBLADEN.map((blad) => (
          <button
            key={blad.sleutel}
            className={tab === blad.sleutel ? 'aan' : undefined}
            onClick={() => setTab(blad.sleutel)}
          >
            {blad.sleutel === 'recent' && <IcoonGeschiedenis size={15} />}
            {blad.sleutel === 'anderen' && <IcoonSchild size={15} />}
            {blad.sleutel === 'favorieten' && <IcoonMap size={15} />}
            {blad.naam}
          </button>
        ))}
      </div>

      <section className="paneel">
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Grootte</th>
              <th>{tab === 'anderen' ? 'Door' : 'Wanneer'}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td className="naam">
                  <a href={naar(item)}>
                    {item.kind === 'folder' ? <IcoonMap size={17} /> : <IcoonBestand size={17} />}
                    {item.name}
                  </a>
                </td>
                <td className="grijs">{grootte(item.size)}</td>
                <td className="grijs">
                  {tab === 'anderen' ? (item.by ?? 'onbekend') : opgemaakt.format(new Date(item.at))}
                </td>
                <td className="gereedschap">
                  {tab === 'favorieten' && (
                    <button
                      className="tekstknop"
                      onClick={() =>
                        void api
                          .del(`/api/favorites/${item.id}`)
                          .then(() => setItems(items.filter((i) => i.id !== item.id)))
                      }
                    >
                      Losmaken
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 && (
          <p className="leeg">
            {tab === 'favorieten'
              ? 'Je hebt nog niets vastgezet. Gebruik de ster in de bestandslijst.'
              : 'Nog niets te tonen.'}
          </p>
        )}
      </section>
    </Schil>
  )
}
