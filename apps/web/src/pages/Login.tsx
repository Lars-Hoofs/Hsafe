import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type User } from '../api.js'

type LoginAntwoord = { totpRequired: true; challenge: string } | { totpRequired: false; user: User }

export function Login({ onLoggedIn }: { onLoggedIn: (user: User) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState<string | null>(null)
  const [vergeten, setVergeten] = useState(false)
  const [melding, setMelding] = useState<string | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sso, setSso] = useState<{ enabled: boolean; label: string } | null>(null)

  useEffect(() => {
    void api
      .get<{ oidc: { enabled: boolean; label: string } }>('/api/auth/providers')
      .then((antwoord) => setSso(antwoord.oidc))
      .catch(() => setSso(null))
  }, [])

  async function probeer(actie: () => Promise<void>) {
    setBusy(true)
    setFout(null)
    try {
      await actie()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Er ging iets mis')
    } finally {
      setBusy(false)
    }
  }

  const aanmelden = (event: FormEvent) => {
    event.preventDefault()
    void probeer(async () => {
      const antwoord = await api.post<LoginAntwoord>('/api/auth/login', { email, password })
      if (antwoord.totpRequired) setChallenge(antwoord.challenge)
      else onLoggedIn(antwoord.user)
    })
  }

  const tweedeStap = (event: FormEvent) => {
    event.preventDefault()
    void probeer(async () => {
      const { user } = await api.post<{ user: User }>('/api/auth/totp', { challenge, code })
      onLoggedIn(user)
    })
  }

  const herstel = (event: FormEvent) => {
    event.preventDefault()
    void probeer(async () => {
      await api.post('/api/auth/forgot', { email })
      setMelding(
        'Als dit adres een account heeft, staat er een e-mail onderweg met een link om een nieuw wachtwoord in te stellen.',
      )
    })
  }

  if (challenge) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <span className="merk">K</span>
          <h1>Tweede stap</h1>
          <p className="lead">Vul de code uit je authenticator-app in, of een herstelcode.</p>
          {fout && <p className="fout">{fout}</p>}
          <form onSubmit={tweedeStap}>
            <label className="veld">
              <span>Code</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                autoFocus
                required
              />
            </label>
            <button className="knop donker" type="submit" disabled={busy}>
              {busy ? 'Bezig...' : 'Doorgaan'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (vergeten) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <span className="merk">K</span>
          <h1>Wachtwoord vergeten</h1>
          <p className="lead">
            Vul je e-mailadres in; je krijgt een link om een nieuw in te stellen.
          </p>
          {fout && <p className="fout">{fout}</p>}
          {melding && <p className="melding">{melding}</p>}
          <form onSubmit={herstel}>
            <label className="veld">
              <span>E-mailadres</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <button className="knop donker" type="submit" disabled={busy}>
              Versturen
            </button>
          </form>
          <p className="poortvoet">
            <button className="tekstknop blauw" onClick={() => setVergeten(false)}>
              Terug naar aanmelden
            </button>
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="poort">
      <div className="poortkaart">
        <span className="merk">K</span>
        <h1>Aanmelden bij Kluis</h1>
        <p className="lead">De bestanden van je organisatie, op je eigen server.</p>
        {fout && <p className="fout">{fout}</p>}
        <form onSubmit={aanmelden}>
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
            <span>Wachtwoord</span>
            <input
              type="password"
              value={password}
              autoComplete="current-password"
              required
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button className="knop donker" type="submit" disabled={busy}>
            {busy ? 'Bezig...' : 'Aanmelden'}
          </button>
        </form>

        {sso?.enabled && (
          <>
            <div className="scheider" />
            <a
              className="knop"
              href="/api/auth/oidc/start"
              style={{ width: '100%', justifyContent: 'center' }}
            >
              {sso.label}
            </a>
          </>
        )}

        <p className="poortvoet">
          <button className="tekstknop blauw" onClick={() => setVergeten(true)}>
            Wachtwoord vergeten
          </button>
        </p>
      </div>
    </div>
  )
}
