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
  const [fout, setFout] = useState<string | null>(null)

  useEffect(() => {
    void api
      .post<{ qr: string; secret: string }>('/api/auth/totp/setup')
      .then((antwoord) => {
        setQr(antwoord.qr)
        setSecret(antwoord.secret)
      })
      .catch(() => setFout('Instellen kon niet worden gestart'))
  }, [])

  async function bevestig() {
    setFout(null)
    try {
      const antwoord = await api.post<{ recoveryCodes: string[] }>('/api/auth/totp/enable', {
        code,
      })
      setCodes(antwoord.recoveryCodes)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Code klopt niet')
    }
  }

  if (codes) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <span className="merk">K</span>
          <h1>Bewaar je herstelcodes</h1>
          <p className="lead">
            Hiermee kom je binnen als je je toestel kwijt bent. Ze zijn hierna niet meer op te
            vragen en elke code werkt een keer.
          </p>
          <div className="melding">
            <pre>{codes.join('\n')}</pre>
          </div>
          <button className="knop donker" onClick={onKlaar}>
            Ik heb ze bewaard
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="poort">
      <div className="poortkaart">
        <span className="merk">K</span>
        <h1>Tweefactor instellen</h1>
        <p className="lead">
          De beheerder heeft tweefactor verplicht gesteld. Scan de code met je authenticator-app.
        </p>
        {fout && <p className="fout">{fout}</p>}
        {qr && <img src={qr} alt="QR-code voor je authenticator" style={{ borderRadius: 8 }} />}
        {secret && <p className="uitleg">Handmatig invoeren: {secret}</p>}
        <label className="veld">
          <span>Code uit de app</span>
          <input value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <button className="knop donker" onClick={() => void bevestig()}>
          Aanzetten
        </button>
      </div>
    </div>
  )
}
