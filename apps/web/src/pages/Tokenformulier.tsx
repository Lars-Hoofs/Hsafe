import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api.js'

/**
 * Twee formulieren die op hetzelfde neerkomen: een token uit de URL plus een
 * wachtwoord. Het ene maakt een account aan, het andere zet er een nieuw
 * wachtwoord op.
 */
export function Tokenformulier({ soort }: { soort: 'uitnodiging' | 'herstel' }) {
  const token = new URLSearchParams(location.search).get('token') ?? ''
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [klaar, setKlaar] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setFout(null)
    try {
      if (soort === 'uitnodiging') {
        await api.post('/api/invitations/accept', { token, displayName, password })
        location.href = '/'
        return
      }
      await api.post('/api/auth/reset', { token, password })
      setKlaar(true)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Er ging iets mis')
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <span className="merk">K</span>
          <h1>Ongeldige link</h1>
          <p className="lead">Er staat geen token in deze link. Vraag om een nieuwe.</p>
        </div>
      </div>
    )
  }

  if (klaar) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <span className="merk">K</span>
          <h1>Gelukt</h1>
          <p className="lead">Je wachtwoord is gewijzigd.</p>
          <a className="knop donker" href="/" style={{ width: '100%', justifyContent: 'center' }}>
            Naar aanmelden
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="poort">
      <div className="poortkaart">
        <span className="merk">K</span>
        <h1>{soort === 'uitnodiging' ? 'Account aanmaken' : 'Nieuw wachtwoord'}</h1>
        <p className="lead">
          {soort === 'uitnodiging'
            ? 'Je bent uitgenodigd. Kies een naam en een wachtwoord.'
            : 'Kies een nieuw wachtwoord van minstens twaalf tekens.'}
        </p>
        {fout && <p className="fout">{fout}</p>}
        <form onSubmit={submit}>
          {soort === 'uitnodiging' && (
            <label className="veld">
              <span>Naam</span>
              <input
                value={displayName}
                required
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
          )}
          <label className="veld">
            <span>Wachtwoord, minstens twaalf tekens</span>
            <input
              type="password"
              value={password}
              autoComplete="new-password"
              minLength={12}
              required
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button className="knop donker" type="submit" disabled={busy}>
            {busy ? 'Bezig...' : 'Opslaan'}
          </button>
        </form>
      </div>
    </div>
  )
}
