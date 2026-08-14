import { useEffect, useState } from 'react'
import { api, ApiError, opgemaakt, type Entry, type Share } from '../api.js'

export function Delen({ entry }: { entry: Entry }) {
  const [shares, setShares] = useState<Share[]>([])
  const [nieuweLink, setNieuweLink] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [verval, setVerval] = useState('')
  const [limiet, setLimiet] = useState('')
  const [uploaden, setUploaden] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ shares: Share[] }>(`/api/nodes/${entry.id}/shares`)
      .then((antwoord) => setShares(antwoord.shares))
      .catch(() => setShares([]))

  useEffect(() => {
    void laden()
  }, [entry.id])

  async function maak() {
    setError(null)
    try {
      const antwoord = await api.post<{ url: string }>(`/api/nodes/${entry.id}/shares`, {
        level: uploaden ? 'editor' : 'viewer',
        ...(password ? { password } : {}),
        ...(verval ? { expiresAt: new Date(verval).toISOString() } : {}),
        ...(limiet ? { maxDownloads: Number(limiet) } : {}),
      })
      setNieuweLink(antwoord.url)
      setPassword('')
      setVerval('')
      setLimiet('')
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Delen mislukt')
    }
  }

  async function trekIn(id: string) {
    await api.del(`/api/shares/${id}`)
    await laden()
  }

  return (
    <>
      {error && <p className="fout">{error}</p>}

      {nieuweLink && (
        <p className="melding">
          De link is aangemaakt. Hij is hierna niet meer op te vragen, dus kopieer hem nu.
          <input readOnly value={nieuweLink} onFocus={(e) => e.target.select()} />
        </p>
      )}

      <div className="veldrij">
        <label className="veld">
          <span>Wachtwoord, optioneel</span>
          <input
            type="text"
            value={password}
            minLength={8}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="veld">
          <span>Vervalt op</span>
          <input type="datetime-local" value={verval} onChange={(e) => setVerval(e.target.value)} />
        </label>
        <label className="veld">
          <span>Maximaal aantal downloads</span>
          <input type="number" min={1} value={limiet} onChange={(e) => setLimiet(e.target.value)} />
        </label>
      </div>

      {entry.kind === 'folder' && (
        <label className="aanvinken">
          <input
            type="checkbox"
            checked={uploaden}
            onChange={(e) => setUploaden(e.target.checked)}
          />
          Bezoekers mogen ook uploaden
        </label>
      )}

      <p>
        <button className="knop donker" onClick={() => void maak()}>
          Link maken
        </button>
      </p>

      <table>
        <thead>
          <tr>
            <th>Gemaakt</th>
            <th>Door</th>
            <th>Beperkingen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shares.map((share) => (
            <tr key={share.id}>
              <td className="grijs">{opgemaakt.format(new Date(share.createdAt))}</td>
              <td>{share.creator ?? 'onbekend'}</td>
              <td className="grijs">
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
                <button className="tekstknop" onClick={() => void trekIn(share.id)}>
                  Intrekken
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {shares.length === 0 && <p className="leeg">Nog geen links.</p>}
    </>
  )
}
