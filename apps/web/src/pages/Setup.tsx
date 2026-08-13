import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api.js'

export function Setup({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post('/api/setup', { email, displayName, password })
      onDone()
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'Aanmaken mislukt')
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <h1>Eerste beheerder</h1>
      <p className="lead">
        Deze installatie is nog leeg. Maak het beheerdersaccount aan; daarna sluit deze pagina
        zichzelf.
      </p>
      {error && <p className="notice">{error}</p>}
      <form onSubmit={submit}>
        <label>
          <span>Naam</span>
          <input value={displayName} required onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label>
          <span>E-mailadres</span>
          <input
            type="email"
            value={email}
            autoComplete="username"
            required
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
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
          {busy ? 'Bezig...' : 'Aanmaken'}
        </button>
      </form>
    </div>
  )
}
