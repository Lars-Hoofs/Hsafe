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
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (soort === 'uitnodiging') {
        await api.post('/api/invitations/accept', { token, displayName, password })
        location.href = '/'
        return
      }
      await api.post('/api/auth/reset', { token, password })
      setKlaar(true)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Er ging iets mis')
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <div className="gate">
        <h1>Ongeldige link</h1>
        <p className="lead">Er staat geen token in deze link. Vraag om een nieuwe.</p>
      </div>
    )
  }

  if (klaar) {
    return (
      <div className="gate">
        <h1>Gelukt</h1>
        <p className="lead">Je wachtwoord is gewijzigd.</p>
        <a href="/">Naar aanmelden</a>
      </div>
    )
  }

  return (
    <div className="gate">
      <h1>{soort === 'uitnodiging' ? 'Account aanmaken' : 'Nieuw wachtwoord'}</h1>
      <p className="lead">
        {soort === 'uitnodiging'
          ? 'Je bent uitgenodigd. Kies een naam en een wachtwoord.'
          : 'Kies een nieuw wachtwoord van minstens twaalf tekens.'}
      </p>
      {error && <p className="notice">{error}</p>}
      <form onSubmit={submit}>
        {soort === 'uitnodiging' && (
          <label>
            <span>Naam</span>
            <input value={displayName} required onChange={(e) => setDisplayName(e.target.value)} />
          </label>
        )}
        <label>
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
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Bezig...' : 'Opslaan'}
        </button>
      </form>
    </div>
  )
}
