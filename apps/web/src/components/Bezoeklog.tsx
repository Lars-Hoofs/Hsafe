import { useEffect, useState } from 'react'
import { api, opgemaakt } from '../api.js'

type Bezoek = {
  id: number
  action: 'bekeken' | 'gedownload' | 'geupload'
  at: string
  name: string | null
  /** Een volgnummer, geen adres: genoeg om dezelfde bezoeker te herkennen. */
  visitor: number
}

type Ontvanger = {
  id: string
  email: string
  sentAt: string | null
  firstUse: string | null
  revokedAt: string | null
}

/** Wie wanneer wat deed met een link, en wie er een eigen code kreeg. */
export function Bezoeklog({ shareId }: { shareId: string }) {
  const [bezoeken, setBezoeken] = useState<Bezoek[]>([])
  const [bezoekers, setBezoekers] = useState(0)
  const [ontvangers, setOntvangers] = useState<Ontvanger[]>([])

  const laden = () => {
    void api
      .get<{ visits: Bezoek[]; visitors: number }>(`/api/shares/${shareId}/bezoeken`)
      .then((antwoord) => {
        setBezoeken(antwoord.visits)
        setBezoekers(antwoord.visitors)
      })
      .catch(() => setBezoeken([]))

    void api
      .get<{ recipients: Ontvanger[] }>(`/api/shares/${shareId}/ontvangers`)
      .then((antwoord) => setOntvangers(antwoord.recipients))
      .catch(() => setOntvangers([]))
  }

  useEffect(laden, [shareId])

  return (
    <div className="bezoeklog">
      <h4>
        Bezoeken ({bezoekers} {bezoekers === 1 ? 'bezoeker' : 'verschillende bezoekers'})
      </h4>
      <p className="uitleg">
        Bezoekers worden herkend zonder hun adres te bewaren, dus de nummers zeggen alleen of het
        dezelfde was.
      </p>

      <table>
        <tbody>
          {bezoeken.map((bezoek) => (
            <tr key={bezoek.id}>
              <td className="grijs">{opgemaakt.format(new Date(bezoek.at))}</td>
              <td>bezoeker {bezoek.visitor}</td>
              <td>{bezoek.action}</td>
              <td className="grijs">{bezoek.name ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {bezoeken.length === 0 && <p className="leeg">Nog niemand langs geweest.</p>}

      {ontvangers.length > 0 && (
        <>
          <h4>Ontvangers met een eigen code</h4>
          <table>
            <tbody>
              {ontvangers.map((ontvanger) => (
                <tr key={ontvanger.id}>
                  <td>{ontvanger.email}</td>
                  <td className="grijs">
                    {ontvanger.revokedAt
                      ? 'ingetrokken'
                      : ontvanger.firstUse
                        ? `voor het eerst gebruikt ${opgemaakt.format(new Date(ontvanger.firstUse))}`
                        : 'nog niet gebruikt'}
                  </td>
                  <td className="gereedschap">
                    {!ontvanger.revokedAt && (
                      <button
                        className="tekstknop"
                        onClick={() =>
                          void api
                            .del(`/api/shares/${shareId}/ontvangers/${ontvanger.id}`)
                            .then(laden)
                        }
                      >
                        Intrekken
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
