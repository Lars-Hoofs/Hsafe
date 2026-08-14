import { useEffect, useState } from 'react'
import { api, ApiError, opgemaakt, type Entry, type Share } from '../api.js'
import { Bezoeklog } from '../components/Bezoeklog.js'

/** Wat er per link te zien is als je hem uitklapt. */
type Uitgeklapt = { id: string; url: string } | null

export function Delen({ entry }: { entry: Entry }) {
  const [shares, setShares] = useState<Share[]>([])
  const [nieuweLink, setNieuweLink] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [verval, setVerval] = useState('')
  const [limiet, setLimiet] = useState('')
  const [bezoekers, setBezoekers] = useState('')
  const [uploaden, setUploaden] = useState(false)
  const [aanleveren, setAanleveren] = useState(false)
  const [melden, setMelden] = useState(false)
  const [watermerk, setWatermerk] = useState(false)
  const [naam, setNaam] = useState('')
  const [uitgeklapt, setUitgeklapt] = useState<Uitgeklapt>(null)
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
        level: uploaden || aanleveren ? 'editor' : 'viewer',
        uploadOnly: aanleveren,
        notify: melden,
        watermark: watermerk,
        ...(naam ? { slug: naam } : {}),
        ...(password ? { password } : {}),
        ...(verval ? { expiresAt: new Date(verval).toISOString() } : {}),
        ...(limiet ? { maxDownloads: Number(limiet) } : {}),
        ...(bezoekers ? { maxVisitors: Number(bezoekers) } : {}),
      })
      setNieuweLink(antwoord.url)
      setQr(null)
      setPassword('')
      setVerval('')
      setLimiet('')
      setBezoekers('')
      setNaam('')
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Delen mislukt')
    }
  }

  async function trekIn(id: string) {
    await api.del(`/api/shares/${id}`)
    await laden()
  }

  async function pauzeer(share: Share) {
    await api.patch(`/api/shares/${share.id}`, { paused: !share.pausedAt })
    await laden()
  }

  async function maakQr() {
    if (!nieuweLink) return
    try {
      const antwoord = await api.post<{ dataUrl: string }>('/api/shares/qr', { url: nieuweLink })
      setQr(antwoord.dataUrl)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'QR maken mislukt')
    }
  }

  async function mail(alleenEigenCodes: boolean) {
    if (!nieuweLink) return
    const adressen = prompt(
      alleenEigenCodes
        ? 'Naar welke adressen? Elk adres krijgt een eigen code.\nScheid ze met een komma.'
        : 'Naar welke adressen? Scheid ze met een komma.',
    )
    if (!adressen) return

    const lijst = adressen
      .split(',')
      .map((adres) => adres.trim())
      .filter(Boolean)
    const bericht = prompt('Een bericht erbij? Laat leeg voor niets.') ?? ''
    const share = shares[0]
    if (!share) return

    try {
      const pad = alleenEigenCodes ? 'ontvangers' : 'mailen'
      const veld = alleenEigenCodes ? { emails: lijst } : { to: lijst }
      await api.post(`/api/shares/${share.id}/${pad}`, { ...veld, url: nieuweLink, message: bericht })
      setError(null)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Versturen mislukt')
    }
  }

  const beperkingen = (share: Share) =>
    [
      share.pausedAt ? 'gepauzeerd' : null,
      share.hasPassword ? 'wachtwoord' : null,
      share.expiresAt ? `tot ${opgemaakt.format(new Date(share.expiresAt))}` : null,
      share.maxDownloads
        ? `${share.downloads} van ${share.maxDownloads} downloads`
        : `${share.downloads} downloads`,
      share.maxVisitors ? `max ${share.maxVisitors} bezoekers` : null,
      share.uploadOnly ? 'alleen aanleveren' : share.level === 'editor' ? 'uploaden mag' : null,
      share.watermark ? 'watermerk' : null,
      share.notify ? 'meldingen aan' : null,
    ]
      .filter(Boolean)
      .join(', ')

  return (
    <>
      {error && <p className="fout">{error}</p>}

      {nieuweLink && (
        <div className="melding">
          De link is aangemaakt. Hij is hierna niet meer op te vragen, dus kopieer hem nu.
          <input readOnly value={nieuweLink} onFocus={(e) => e.target.select()} />
          <div className="filterrij" style={{ marginTop: 10 }}>
            <button className="knop klein" onClick={() => void maakQr()}>
              QR-code
            </button>
            <button className="knop klein" onClick={() => void mail(false)}>
              Mailen
            </button>
            <button className="knop klein" onClick={() => void mail(true)}>
              Mailen met eigen codes
            </button>
          </div>
          {qr && <img className="qr" src={qr} alt="QR-code van de link" />}
        </div>
      )}

      <div className="veldrij">
        <label className="veld">
          <span>Naam in de link, optioneel</span>
          <input
            type="text"
            value={naam}
            placeholder={entry.name}
            onChange={(e) => setNaam(e.target.value)}
          />
        </label>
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
          <span>Max downloads</span>
          <input type="number" min={1} value={limiet} onChange={(e) => setLimiet(e.target.value)} />
        </label>
        <label className="veld">
          <span>Max bezoekers</span>
          <input
            type="number"
            min={1}
            value={bezoekers}
            onChange={(e) => setBezoekers(e.target.value)}
          />
        </label>
      </div>

      {entry.kind === 'folder' && (
        <>
          <label className="aanvinken">
            <input
              type="checkbox"
              checked={uploaden}
              onChange={(e) => {
                setUploaden(e.target.checked)
                if (!e.target.checked) setAanleveren(false)
              }}
            />
            Bezoekers mogen ook uploaden
          </label>
          <label className="aanvinken">
            <input
              type="checkbox"
              checked={aanleveren}
              onChange={(e) => {
                setAanleveren(e.target.checked)
                if (e.target.checked) setUploaden(true)
              }}
            />
            Alleen aanleveren: de bezoeker kan uploaden en ziet verder niets
          </label>
        </>
      )}

      <label className="aanvinken">
        <input type="checkbox" checked={melden} onChange={(e) => setMelden(e.target.checked)} />
        Mail me als iemand deze link gebruikt
      </label>

      {entry.mime === 'application/pdf' && (
        <label className="aanvinken">
          <input
            type="checkbox"
            checked={watermerk}
            onChange={(e) => setWatermerk(e.target.checked)}
          />
          Toon als pagina's met watermerk in plaats van als download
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
              <td className="grijs">{beperkingen(share)}</td>
              <td className="gereedschap">
                <button
                  className="tekstknop"
                  onClick={() =>
                    setUitgeklapt(
                      uitgeklapt?.id === share.id ? null : { id: share.id, url: '' },
                    )
                  }
                >
                  Bezoeken
                </button>
                <button className="tekstknop" onClick={() => void pauzeer(share)}>
                  {share.pausedAt ? 'Hervatten' : 'Pauzeren'}
                </button>
                <button className="tekstknop" onClick={() => void trekIn(share.id)}>
                  Intrekken
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {shares.length === 0 && <p className="leeg">Nog geen links.</p>}

      {uitgeklapt && <Bezoeklog shareId={uitgeklapt.id} />}
    </>
  )
}
