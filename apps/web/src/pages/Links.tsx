import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, opgemaakt, type Share, type User } from '../api.js'

/**
 * Alles wat er op dit moment gedeeld is. Zonder deze pagina kun je een link die
 * je een half jaar geleden hebt gemaakt alleen terugvinden door de map te
 * onthouden waar hij op stond.
 */
export function Links({ user }: { user: User }) {
  const [shares, setShares] = useState<Share[]>([])
  const [alles, setAlles] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const laden = useCallback(
    () =>
      api
        .get<{ shares: Share[] }>(`/api/shares${alles ? '?all=true' : ''}`)
        .then((antwoord) => setShares(antwoord.shares))
        .catch((probleem) => {
          setShares([])
          setError(probleem instanceof ApiError ? probleem.message : 'Laden mislukt')
        }),
    [alles],
  )

  useEffect(() => {
    void laden()
  }, [laden])

  async function trekIn(id: string) {
    setError(null)
    try {
      await api.del(`/api/shares/${id}`)
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Intrekken mislukt')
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
        <h1>Gedeelde links</h1>
        {user.isAdmin && (
          <label className="aanvinken">
            <input type="checkbox" checked={alles} onChange={(e) => setAlles(e.target.checked)} />
            Ook de links van anderen tonen
          </label>
        )}
        {error && <p className="notice">{error}</p>}

        <table>
          <thead>
            <tr>
              <th>Wat</th>
              <th>Door</th>
              <th>Gemaakt</th>
              <th>Beperkingen</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shares.map((share) => (
              <tr key={share.id}>
                <td className="name">
                  <a href={`/f/${share.nodeId}`}>{share.name}</a>
                </td>
                <td>{share.creator ?? 'onbekend'}</td>
                <td className="when">{opgemaakt.format(new Date(share.createdAt))}</td>
                <td className="size">
                  {[
                    share.hasPassword ? 'wachtwoord' : null,
                    share.expiresAt ? `tot ${opgemaakt.format(new Date(share.expiresAt))}` : null,
                    share.maxDownloads
                      ? `${share.downloads} van ${share.maxDownloads} downloads`
                      : `${share.downloads} downloads`,
                    share.level === 'editor' ? 'uploaden toegestaan' : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </td>
                <td className="tools">
                  <button className="link" onClick={() => void trekIn(share.id)}>
                    Intrekken
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shares.length === 0 && (
          <p className="empty">
            {alles ? 'Er staat niets open.' : 'Je hebt op dit moment niets gedeeld.'}
          </p>
        )}
      </main>
    </>
  )
}
