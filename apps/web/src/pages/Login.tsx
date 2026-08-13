import { useState, type FormEvent } from 'react'
import { api, ApiError, type User } from '../api.js'

export function Login({ onLoggedIn }: { onLoggedIn: (user: User) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { user } = await api.post<{ user: User }>('/api/auth/login', { email, password })
      onLoggedIn(user)
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'Inloggen mislukt')
      setBusy(false)
    }
  }

  return (
    <div className="gate">
      <h1>Kluis</h1>
      <p className="lead">Meld je aan om verder te gaan.</p>
      {error && <p className="notice">{error}</p>}
      <form onSubmit={submit}>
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
          <span>Wachtwoord</span>
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            required
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Bezig...' : 'Aanmelden'}
        </button>
      </form>
    </div>
  )
}
