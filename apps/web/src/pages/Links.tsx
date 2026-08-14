import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, opgemaakt, type Share, type User } from '../api.js'
import { Schil } from '../components/Schil.js'
import { IcoonDelen } from '../components/Icons.js'

/**
 * Alles wat er op dit moment gedeeld is. Zonder deze pagina kun je een link die
 * je een half jaar geleden hebt gemaakt alleen terugvinden door de map te
 * onthouden waar hij op stond.
 */
export function Links({ user }: { user: User }) {
  const [shares, setShares] = useState<Share[]>([])
  const [alles, setAlles] = useState(false)
  const [fout, setFout] = useState<string | null>(null)

  const laden = useCallback(
    () =>
      api
        .get<{ shares: Share[] }>(`/api/shares${alles ? '?all=true' : ''}`)
        .then((antwoord) => setShares(antwoord.shares))
        .catch((probleem) => {
          setShares([])
          setFout(probleem instanceof ApiError ? probleem.message : 'Laden mislukt')
        }),
    [alles],
  )

  useEffect(() => {
    void laden()
  }, [laden])

  async function trekIn(id: string) {
    setFout(null)
    try {
      await api.del(`/api/shares/${id}`)
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Intrekken mislukt')
    }
  }

  const beperkingen = (share: Share) =>
    [
      share.hasPassword ? 'wachtwoord' : null,
      share.expiresAt ? `tot ${opgemaakt.format(new Date(share.expiresAt))}` : null,
      share.level === 'editor' ? 'uploaden mag' : null,
    ]
      .filter(Boolean)
      .join(', ') || 'geen'

  return (
    <Schil user={user} actief="links">
      {fout && <p className="fout">{fout}</p>}

      <div className="paginakop">
        <div>
          <h1>Gedeelde links</h1>
          <p>Elke link is in te trekken; daarna doet hij het meteen niet meer.</p>
        </div>
        {user.isAdmin && (
          <div className="acties">
            <label className="aanvinken">
              <input type="checkbox" checked={alles} onChange={(e) => setAlles(e.target.checked)} />
              Ook die van anderen
            </label>
          </div>
        )}
      </div>

      <section className="paneel">
        <header>
          <h2>Actieve links</h2>
        </header>
        <table>
          <thead>
            <tr>
              <th>Wat</th>
              <th>Door</th>
              <th>Downloads</th>
              <th>Beperkingen</th>
              <th>Gemaakt</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shares.map((share) => (
              <tr key={share.id}>
                <td className="naam">
                  <a href={`/f/${share.nodeId}`}>
                    <IcoonDelen size={17} />
                    {share.name}
                  </a>
                </td>
                <td className="grijs">{share.creator ?? 'onbekend'}</td>
                <td>
                  <span className="chip">
                    {share.downloads}
                    {share.maxDownloads ? ` van ${share.maxDownloads}` : ''}
                  </span>
                </td>
                <td className="grijs">{beperkingen(share)}</td>
                <td className="grijs">{opgemaakt.format(new Date(share.createdAt))}</td>
                <td className="gereedschap">
                  <button className="tekstknop" onClick={() => void trekIn(share.id)}>
                    Intrekken
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shares.length === 0 && (
          <p className="leeg">
            {alles ? 'Er staat niets open.' : 'Je hebt op dit moment niets gedeeld.'}
          </p>
        )}
      </section>
    </Schil>
  )
}
