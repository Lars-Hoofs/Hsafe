import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt, type Ruimte, type User } from '../api.js'

export function Instellingen({ user }: { user: User }) {
  return (
    <>
      <header className="top">
        <a className="brand" href="/">
          Kluis
        </a>
        <span className="spacer" />
        <a href="/">Terug naar de bestanden</a>
      </header>

      <main className="smal">
        <h1>{user.displayName}</h1>
        <p className="uitleg">{user.email}</p>
        <Opslag />
        <Wachtwoord />
        <Tweefactor user={user} />
        <AppWachtwoorden />
      </main>
    </>
  )
}

function Opslag() {
  const [ruimte, setRuimte] = useState<Ruimte | null>(null)

  useEffect(() => {
    void api
      .get<{ storage: Ruimte }>('/api/auth/me')
      .then((antwoord) => setRuimte(antwoord.storage))
      .catch(() => setRuimte(null))
  }, [])

  if (!ruimte) return null

  return (
    <section>
      <h2>Opslag</h2>
      <p>
        {grootte(ruimte.used)} in gebruik
        {ruimte.unlimited ? ', zonder limiet' : ` van ${grootte(ruimte.quota)}`}
      </p>
      {!ruimte.unlimited && (
        <progress value={ruimte.used} max={ruimte.quota}>
          {Math.round((ruimte.used / ruimte.quota) * 100)}%
        </progress>
      )}
    </section>
  )
}

function Wachtwoord() {
  const [huidig, setHuidig] = useState('')
  const [nieuw, setNieuw] = useState('')
  const [melding, setMelding] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function wijzig() {
    setError(null)
    setMelding(null)
    try {
      await api.post('/api/auth/password', { currentPassword: huidig, newPassword: nieuw })
      setHuidig('')
      setNieuw('')
      setMelding('Wachtwoord gewijzigd. Andere apparaten zijn uitgelogd.')
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Wijzigen mislukt')
    }
  }

  return (
    <section>
      <h2>Wachtwoord</h2>
      {error && <p className="notice">{error}</p>}
      {melding && <p className="melding">{melding}</p>}
      <label>
        <span>Huidig wachtwoord</span>
        <input type="password" value={huidig} onChange={(e) => setHuidig(e.target.value)} />
      </label>
      <label>
        <span>Nieuw wachtwoord, minstens twaalf tekens</span>
        <input type="password" value={nieuw} onChange={(e) => setNieuw(e.target.value)} />
      </label>
      <button onClick={() => void wijzig()}>Wijzigen</button>
    </section>
  )
}

type AppWachtwoord = { id: string; name: string; createdAt: string; lastUsedAt: string | null }

function AppWachtwoorden() {
  const [lijst, setLijst] = useState<AppWachtwoord[]>([])
  const [davUrl, setDavUrl] = useState('')
  const [naam, setNaam] = useState('')
  const [nieuw, setNieuw] = useState<{ username: string; password: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ appPasswords: AppWachtwoord[]; davUrl: string }>('/api/app-passwords')
      .then((antwoord) => {
        setLijst(antwoord.appPasswords)
        setDavUrl(antwoord.davUrl)
      })

  useEffect(() => {
    void laden().catch(() => setLijst([]))
  }, [])

  async function maak() {
    setError(null)
    try {
      const antwoord = await api.post<{ username: string; password: string }>(
        '/api/app-passwords',
        { name: naam },
      )
      setNieuw(antwoord)
      setNaam('')
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Aanmaken mislukt')
    }
  }

  return (
    <section>
      <h2>App-wachtwoorden</h2>
      <p className="uitleg">
        Voor het koppelen van Verkenner, Finder, Cyberduck of rclone via WebDAV. Zo'n programma
        bewaart inloggegevens in platte tekst en kan niet met tweefactor overweg, dus geef het een
        eigen wachtwoord dat je los kunt intrekken. Serveradres: <code>{davUrl}</code>
      </p>
      {error && <p className="notice">{error}</p>}

      {nieuw && (
        <div className="melding">
          <p>Vul dit in bij je programma. Het wachtwoord is hierna niet meer op te vragen.</p>
          <pre>
            gebruiker: {nieuw.username}
            {'\n'}wachtwoord: {nieuw.password}
          </pre>
        </div>
      )}

      <div className="veldrij">
        <label>
          <span>Naam, bijvoorbeeld het apparaat</span>
          <input value={naam} onChange={(e) => setNaam(e.target.value)} />
        </label>
        <button onClick={() => void maak()} disabled={naam.trim() === ''}>
          Aanmaken
        </button>
      </div>

      <ul>
        {lijst.map((item) => (
          <li key={item.id}>
            {item.name}, laatst gebruikt{' '}
            {item.lastUsedAt ? opgemaakt.format(new Date(item.lastUsedAt)) : 'nooit'}{' '}
            <button
              className="link"
              onClick={() => void api.del(`/api/app-passwords/${item.id}`).then(() => void laden())}
            >
              intrekken
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Tweefactor({ user }: { user: User }) {
  const [qr, setQr] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [aan, setAan] = useState(user.totpEnabled)
  const [error, setError] = useState<string | null>(null)

  async function begin() {
    setError(null)
    const antwoord = await api.post<{ qr: string; secret: string }>('/api/auth/totp/setup')
    setQr(antwoord.qr)
    setSecret(antwoord.secret)
  }

  async function bevestig() {
    setError(null)
    try {
      const antwoord = await api.post<{ recoveryCodes: string[] }>('/api/auth/totp/enable', {
        code,
      })
      setCodes(antwoord.recoveryCodes)
      setAan(true)
      setQr(null)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Code klopt niet')
    }
  }

  async function uit() {
    const password = prompt('Bevestig met je wachtwoord')
    if (!password) return
    setError(null)
    try {
      await api.post('/api/auth/totp/disable', { password })
      setAan(false)
      setCodes(null)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Uitzetten mislukt')
    }
  }

  return (
    <section>
      <h2>Tweefactor</h2>
      {error && <p className="notice">{error}</p>}

      {codes && (
        <div className="melding">
          <p>
            Bewaar deze herstelcodes op een veilige plek. Ze zijn hierna niet meer op te vragen en
            elke code werkt een keer.
          </p>
          <pre>{codes.join('\n')}</pre>
        </div>
      )}

      {aan && !qr && (
        <p>
          Tweefactor staat aan.{' '}
          <button className="link" onClick={() => void uit()}>
            uitzetten
          </button>
        </p>
      )}

      {!aan && !qr && (
        <p>
          Tweefactor staat uit. <button onClick={() => void begin()}>Instellen</button>
        </p>
      )}

      {qr && (
        <>
          <p>Scan deze code met je authenticator-app en vul daarna de zes cijfers in.</p>
          <img src={qr} alt="QR-code voor je authenticator" />
          <p className="size">Werkt scannen niet? Voer dit geheim handmatig in: {secret}</p>
          <label>
            <span>Code uit de app</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <button className="primary" onClick={() => void bevestig()}>
            Aanzetten
          </button>
        </>
      )}
    </section>
  )
}
