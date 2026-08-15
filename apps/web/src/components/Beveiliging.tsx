import { useEffect, useState } from 'react'
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser'
import { api, ApiError, opgemaakt } from '../api.js'

type Sessie = {
  id: string
  ip: string | null
  userAgent: string | null
  createdAt: string
  lastSeenAt: string
  current: boolean
}

type Netwerk = { id: string; cidr: string; note: string }
type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null }

/** Een user-agent tot iets wat een mens herkent. */
function apparaat(agent: string | null): string {
  if (!agent) return 'onbekend apparaat'
  const browser = /Firefox\/|Edg\/|Chrome\/|Safari\//.exec(agent)?.[0]?.replace(/\/$/, '') ?? 'browser'
  const stelsel =
    /Windows|Macintosh|iPhone|iPad|Android|Linux/.exec(agent)?.[0]?.replace('Macintosh', 'Mac') ??
    'onbekend'
  return `${browser === 'Edg' ? 'Edge' : browser} op ${stelsel}`
}

export function Sessies() {
  const [sessies, setSessies] = useState<Sessie[]>([])

  const laden = () =>
    api
      .get<{ sessions: Sessie[] }>('/api/account/sessies')
      .then((antwoord) => setSessies(antwoord.sessions))
      .catch(() => setSessies([]))

  useEffect(() => {
    void laden()
  }, [])

  return (
    <section className="paneel">
      <header>
        <h2>Waar je aangemeld bent</h2>
      </header>
      <table>
        <tbody>
          {sessies.map((sessie) => (
            <tr key={sessie.id}>
              <td>
                {apparaat(sessie.userAgent)}
                {sessie.current && <span className="chip">dit apparaat</span>}
              </td>
              <td className="grijs">{sessie.ip ?? ''}</td>
              <td className="grijs">
                laatst gezien {opgemaakt.format(new Date(sessie.lastSeenAt))}
              </td>
              <td className="gereedschap">
                <button
                  className="tekstknop"
                  onClick={() => void api.del(`/api/account/sessies/${sessie.id}`).then(laden)}
                >
                  {sessie.current ? 'Afmelden' : 'Intrekken'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessies.length === 0 && <p className="leeg">Geen actieve sessies.</p>}
    </section>
  )
}

/**
 * Passkeys.
 *
 * De browser doet het echte werk; deze code geeft de opties door en stuurt het
 * antwoord terug. Het controleren gebeurt op de server, met een bibliotheek:
 * webauthn zelf nabouwen is precies het soort crypto dat je niet zelf schrijft.
 */
export function Passkeys() {
  const [sleutels, setSleutels] = useState<Passkey[]>([])
  const [fout, setFout] = useState<string | null>(null)
  const kan = typeof PublicKeyCredential !== 'undefined'

  const laden = () =>
    api
      .get<{ passkeys: Passkey[] }>('/api/account/passkeys')
      .then((antwoord) => setSleutels(antwoord.passkeys))
      .catch(() => setSleutels([]))

  useEffect(() => {
    void laden()
  }, [])

  async function voegToe() {
    setFout(null)
    try {
      const { options } = await api.post<{ options: PublicKeyCredentialCreationOptionsJSON }>(
        '/api/account/passkeys/begin',
      )
      const { startRegistration } = await import('@simplewebauthn/browser')
      const antwoord = await startRegistration({ optionsJSON: options })

      const naam = prompt('Hoe wil je deze passkey noemen?', 'Mijn apparaat') ?? 'Passkey'
      await api.post('/api/account/passkeys', {
        response: antwoord,
        challenge: options.challenge,
        name: naam,
      })
      await laden()
    } catch (probleem) {
      setFout(
        probleem instanceof ApiError
          ? probleem.message
          : 'Toevoegen is afgebroken of niet gelukt',
      )
    }
  }

  return (
    <section className="paneel">
      <header>
        <h2>Passkeys</h2>
        <span className="rek" />
        {kan && (
          <button className="knop klein donker" onClick={() => void voegToe()}>
            Passkey toevoegen
          </button>
        )}
      </header>

      {fout && <p className="fout">{fout}</p>}
      {!kan && (
        <p className="leeg">Deze browser kan geen passkeys. Gebruik tweefactor met een code.</p>
      )}

      <table>
        <tbody>
          {sleutels.map((sleutel) => (
            <tr key={sleutel.id}>
              <td>{sleutel.name}</td>
              <td className="grijs">
                toegevoegd {opgemaakt.format(new Date(sleutel.createdAt))}
              </td>
              <td className="grijs">
                {sleutel.lastUsedAt
                  ? `laatst gebruikt ${opgemaakt.format(new Date(sleutel.lastUsedAt))}`
                  : 'nog niet gebruikt'}
              </td>
              <td className="gereedschap">
                <button
                  className="tekstknop"
                  onClick={() => void api.del(`/api/account/passkeys/${sleutel.id}`).then(laden)}
                >
                  Verwijderen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {kan && sleutels.length === 0 && (
        <p className="leeg">Nog geen passkeys. Met een passkey log je in zonder wachtwoord.</p>
      )}
    </section>
  )
}

export function Netwerken() {
  const [netwerken, setNetwerken] = useState<Netwerk[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ networks: Netwerk[] }>('/api/account/netwerken')
      .then((antwoord) => setNetwerken(antwoord.networks))
      .catch(() => setNetwerken([]))

  useEffect(() => {
    void laden()
  }, [])

  async function voegToe() {
    const cidr = prompt('Vanaf welke reeks mag dit account inloggen?\nBijvoorbeeld 203.0.113.0/24')
    if (!cidr) return
    try {
      await api.post('/api/account/netwerken', { cidr, note: '' })
      await laden()
      setFout(null)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Toevoegen mislukt')
    }
  }

  return (
    <section className="paneel">
      <header>
        <h2>Vanaf welke adressen</h2>
        <span className="rek" />
        <button className="knop klein" onClick={() => void voegToe()}>
          Reeks toevoegen
        </button>
      </header>

      {fout && <p className="fout">{fout}</p>}
      <p className="uitleg" style={{ padding: '0 16px' }}>
        Zolang deze lijst leeg is kun je overal vandaan inloggen. Zodra er iets in staat, alleen
        nog vanaf die reeksen. Je huidige adres moet er altijd in vallen, anders sluit je jezelf
        buiten.
      </p>

      <table>
        <tbody>
          {netwerken.map((netwerk) => (
            <tr key={netwerk.id}>
              <td>{netwerk.cidr}</td>
              <td className="grijs">{netwerk.note}</td>
              <td className="gereedschap">
                <button
                  className="tekstknop"
                  onClick={() => void api.del(`/api/account/netwerken/${netwerk.id}`).then(laden)}
                >
                  Verwijderen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {netwerken.length === 0 && <p className="leeg">Geen beperking; inloggen kan overal vandaan.</p>}
    </section>
  )
}

type RuimeLink = {
  id: string
  name: string
  creator: string | null
  createdAt: string
  downloads: number
  reasons: string[]
}

/** Deellinks die je een keer per kwartaal wilt nalopen. */
export function RuimeLinks() {
  const [links, setLinks] = useState<RuimeLink[]>([])
  const [gekeken, setGekeken] = useState(0)

  const laden = () =>
    api
      .get<{ links: RuimeLink[]; checked: number }>('/api/admin/ruime-links')
      .then((antwoord) => {
        setLinks(antwoord.links)
        setGekeken(antwoord.checked)
      })
      .catch(() => setLinks([]))

  useEffect(() => {
    void laden()
  }, [])

  return (
    <section className="paneel">
      <header>
        <h2>Links die opvallen</h2>
      </header>
      <p className="uitleg" style={{ padding: '0 16px' }}>
        {gekeken} actieve links nagekeken. Niet elke ruime link is fout; deze staan er alleen
        omdat er drie of meer dingen tegelijk ruim staan, en omdat niemand ze uit zichzelf nog
        nakijkt.
      </p>
      <table>
        <tbody>
          {links.map((link) => (
            <tr key={link.id}>
              <td className="naam">{link.name}</td>
              <td className="grijs">{link.creator ?? 'onbekend'}</td>
              <td className="grijs">{link.reasons.join(', ')}</td>
              <td className="gereedschap">
                <button
                  className="tekstknop"
                  onClick={() => void api.del(`/api/shares/${link.id}`).then(laden)}
                >
                  Intrekken
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {links.length === 0 && <p className="leeg">Niets wat om aandacht vraagt.</p>}
    </section>
  )
}

/** Het audit log als csv, na bevestiging met je wachtwoord. */
export function Auditexport() {
  const [fout, setFout] = useState<string | null>(null)

  async function haal() {
    const wachtwoord = prompt('Bevestig met je wachtwoord om het volledige log op te halen.')
    if (!wachtwoord) return

    try {
      const { proof } = await api.post<{ proof: string }>('/api/account/herbevestigen', {
        password: wachtwoord,
      })
      location.href = `/api/admin/audit/export?proof=${encodeURIComponent(proof)}`
      setFout(null)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Bevestigen mislukt')
    }
  }

  return (
    <p className="melding">
      Het volledige logboek als csv, om buiten Kluis te bewaren.
      {fout && <span className="fout">{fout}</span>}
      <button className="tekstknop" onClick={() => void haal()}>
        Exporteren
      </button>
    </p>
  )
}
