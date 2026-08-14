import { useEffect, useState } from 'react'
import { api, ApiError } from '../api.js'

/**
 * Zolang de beheerder tweefactor verplicht heeft gesteld en deze gebruiker het
 * nog niet heeft ingesteld, weigert de api al het andere. Deze pagina is dan
 * het enige dat er te doen valt.
 */
export function Tweefactorplicht({ onKlaar }: { onKlaar: () => void }) {
  const [qr, setQr] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void api
      .post<{ qr: string; secret: string }>('/api/auth/totp/setup')
      .then((antwoord) => {
        setQr(antwoord.qr)
        setSecret(antwoord.secret)
      })
      .catch(() => setError('Instellen kon niet worden gestart'))
  }, [])

  async function bevestig() {
    setError(null)
    try {
      const antwoord = await api.post<{ recoveryCodes: string[] }>('/api/auth/totp/enable', {
        code,
      })
      setCodes(antwoord.recoveryCodes)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Code klopt niet')
    }
  }

  if (codes) {
    return (
      <div className="gate">
        <h1>Bewaar je herstelcodes</h1>
        <p className="lead">
          Hiermee kom je binnen als je je toestel kwijt bent. Ze zijn hierna niet meer op te vragen.
        </p>
        <pre>{codes.join('\n')}</pre>
        <button className="primary" onClick={onKlaar}>
          Ik heb ze bewaard
        </button>
      </div>
    )
  }

  return (
    <div className="gate">
      <h1>Tweefactor instellen</h1>
      <p className="lead">
        De beheerder heeft tweefactor verplicht gesteld. Scan de code met je authenticator-app.
      </p>
      {error && <p className="notice">{error}</p>}
      {qr && <img src={qr} alt="QR-code voor je authenticator" />}
      {secret && <p className="size">Handmatig invoeren: {secret}</p>}
      <label>
        <span>Code uit de app</span>
        <input value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <button className="primary" onClick={() => void bevestig()}>
        Aanzetten
      </button>
    </div>
  )
}
