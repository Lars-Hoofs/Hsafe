import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../api.js'

export function Setup({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [fout, setFout] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setFout(null)
    try {
      await api.post('/api/setup', { email, displayName, password })
      onDone()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Aanmaken mislukt')
      setBusy(false)
    }
  }

  return (
    <div className="poort">
      <div className="poortkaart">
        <span className="merk">K</span>
        <h1>Eerste beheerder</h1>
        <p className="lead">
          Deze installatie is nog leeg. Maak het beheerdersaccount aan; daarna sluit deze pagina
          zichzelf.
        </p>
        {fout && <p className="fout">{fout}</p>}
        <form onSubmit={submit}>
          <label className="veld">
            <span>Naam</span>
            <input value={displayName} required onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="veld">
            <span>E-mailadres</span>
            <input
              type="email"
              value={email}
              autoComplete="username"
              required
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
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
            {busy ? 'Bezig...' : 'Aanmaken'}
          </button>
        </form>
      </div>
    </div>
  )
}
