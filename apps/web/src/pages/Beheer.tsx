import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt, type User } from '../api.js'
import { Auditexport, RuimeLinks } from '../components/Beveiliging.js'
import { Draaien, Instellingen, Opslagoverzicht } from '../components/Draaien.js'
import { Schil } from '../components/Schil.js'

type Beheerder = {
  id: string
  email: string
  displayName: string
  isAdmin: boolean
  isActive: boolean
  totpEnabled: boolean
  lastLoginAt: string | null
  quotaBytes: number | null
  usedBytes: number
}

type Uitnodiging = { id: string; email: string; isAdmin: boolean; expiresAt: string }
type Groep = { id: string; name: string; description: string; members: number }
type Regel = {
  id: number
  at: string
  action: string
  actor: string | null
  actorIp: string | null
  detail: Record<string, unknown>
}

type Tab = 'gebruikers' | 'groepen' | 'log' | 'draaien' | 'opslag' | 'instellingen' | 'links'

export function Beheer({ user }: { user: User }) {
  const [tab, setTab] = useState<Tab>(
    () => (new URLSearchParams(location.search).get('tab') as Tab | null) ?? 'gebruikers',
  )

  return (
    <Schil
      user={user}
      actief={tab === 'groepen' ? 'groepen' : tab === 'log' ? 'logboek' : 'gebruikers'}
    >
      <div className="paginakop">
        <div>
          <h1>Beheer</h1>
          <p>Gebruikers, groepen en het logboek van deze installatie.</p>
        </div>
      </div>

      <nav className="tabs">
        <button
          className={tab === 'gebruikers' ? 'actief' : ''}
          onClick={() => setTab('gebruikers')}
        >
          Gebruikers
        </button>
        <button className={tab === 'groepen' ? 'actief' : ''} onClick={() => setTab('groepen')}>
          Groepen
        </button>
        <button className={tab === 'draaien' ? 'actief' : ''} onClick={() => setTab('draaien')}>
          Status
        </button>
        <button className={tab === 'opslag' ? 'actief' : ''} onClick={() => setTab('opslag')}>
          Opslag
        </button>
        <button
          className={tab === 'instellingen' ? 'actief' : ''}
          onClick={() => setTab('instellingen')}
        >
          Instellingen
        </button>
        <button className={tab === 'links' ? 'actief' : ''} onClick={() => setTab('links')}>
          Links nakijken
        </button>
        <button className={tab === 'log' ? 'actief' : ''} onClick={() => setTab('log')}>
          Audit log
        </button>
      </nav>

      {tab === 'gebruikers' && <Gebruikers />}
      {tab === 'groepen' && <Groepen />}
      {tab === 'draaien' && <Draaien />}
      {tab === 'opslag' && <Opslagoverzicht />}
      {tab === 'instellingen' && <Instellingen />}
      {tab === 'links' && <RuimeLinks />}
      {tab === 'log' && (
        <>
          <Auditexport />
          <AuditLog />
        </>
      )}
    </Schil>
  )
}

function Gebruikers() {
  const [users, setUsers] = useState<Beheerder[]>([])
  const [uitnodigingen, setUitnodigingen] = useState<Uitnodiging[]>([])
  const [standaardQuotum, setStandaardQuotum] = useState(0)
  const [email, setEmail] = useState('')
  const [alsBeheerder, setAlsBeheerder] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ users: Beheerder[]; invitations: Uitnodiging[]; defaultQuotaBytes: number }>(
        '/api/admin/users',
      )
      .then((antwoord) => {
        setUsers(antwoord.users)
        setUitnodigingen(antwoord.invitations)
        setStandaardQuotum(antwoord.defaultQuotaBytes)
      })

  useEffect(() => {
    void laden().catch(() => setUsers([]))
  }, [])

  async function probeer(actie: () => Promise<unknown>) {
    setError(null)
    try {
      await actie()
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  async function nodigUit() {
    setError(null)
    try {
      const antwoord = await api.post<{ sent: boolean; url: string | null }>(
        '/api/admin/users/invite',
        { email, isAdmin: alsBeheerder },
      )
      setLink(antwoord.url)
      setEmail('')
      await laden()
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Uitnodigen mislukt')
    }
  }

  return (
    <>
      {error && <p className="fout">{error}</p>}
      {link && (
        <p className="melding">
          Er is geen SMTP ingesteld, dus verstuur deze link zelf:
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
        </p>
      )}

      <div className="veldrij">
        <label className="veld">
          <span>E-mailadres uitnodigen</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="aanvinken">
          <input
            type="checkbox"
            checked={alsBeheerder}
            onChange={(e) => setAlsBeheerder(e.target.checked)}
          />
          Als beheerder
        </label>
        <button className="knop" onClick={() => void nodigUit()}>
          Uitnodigen
        </button>
      </div>

      <section className="paneel">
        <header>
          <h2>Gebruikers</h2>
        </header>
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>E-mail</th>
              <th>Rol</th>
              <th>Opslag</th>
              <th>Laatst aangemeld</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>{user.displayName}</td>
                <td className="grijs">{user.email}</td>
                <td className="grijs">
                  {[
                    user.isAdmin ? 'beheerder' : 'gebruiker',
                    user.isActive ? null : 'gedeactiveerd',
                    user.totpEnabled ? 'tweefactor' : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </td>
                <td className="grijs">
                  {grootte(user.usedBytes)} van{' '}
                  {(user.quotaBytes ?? standaardQuotum) === 0
                    ? 'onbeperkt'
                    : grootte(user.quotaBytes ?? standaardQuotum)}{' '}
                  <button
                    className="tekstknop blauw"
                    onClick={() => {
                      const antwoord = prompt(
                        'Quotum in GB. Leeg laat de standaard gelden, 0 is onbeperkt.',
                        user.quotaBytes === null ? '' : String(user.quotaBytes / 1000 ** 3),
                      )
                      if (antwoord === null) return
                      const quotaBytes =
                        antwoord.trim() === '' ? null : Math.round(Number(antwoord) * 1000 ** 3)
                      if (quotaBytes !== null && !Number.isFinite(quotaBytes)) return
                      void probeer(() => api.patch(`/api/admin/users/${user.id}`, { quotaBytes }))
                    }}
                  >
                    wijzigen
                  </button>
                </td>
                <td className="grijs">
                  {user.lastLoginAt ? opgemaakt.format(new Date(user.lastLoginAt)) : 'nooit'}
                </td>
                <td className="gereedschap">
                  <button
                    className="tekstknop"
                    onClick={() =>
                      void probeer(() =>
                        api.patch(`/api/admin/users/${user.id}`, { isActive: !user.isActive }),
                      )
                    }
                  >
                    {user.isActive ? 'Deactiveren' : 'Activeren'}
                  </button>
                  <button
                    className="tekstknop"
                    onClick={() =>
                      void probeer(() =>
                        api.patch(`/api/admin/users/${user.id}`, { isAdmin: !user.isAdmin }),
                      )
                    }
                  >
                    {user.isAdmin ? 'Beheer afnemen' : 'Beheerder maken'}
                  </button>
                  {user.totpEnabled && (
                    <button
                      className="tekstknop"
                      onClick={() =>
                        void probeer(() => api.post(`/api/admin/users/${user.id}/totp-reset`))
                      }
                    >
                      Tweefactor terugzetten
                    </button>
                  )}
                  <button
                    className="tekstknop"
                    onClick={() =>
                      void probeer(() => api.post(`/api/admin/users/${user.id}/revoke-sessions`))
                    }
                  >
                    Uitloggen
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {uitnodigingen.length > 0 && (
        <>
          <h2>Openstaande uitnodigingen</h2>
          <ul>
            {uitnodigingen.map((uitnodiging) => (
              <li key={uitnodiging.id}>
                {uitnodiging.email}, geldig tot {opgemaakt.format(new Date(uitnodiging.expiresAt))}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function Groepen() {
  const [groepen, setGroepen] = useState<Groep[]>([])
  const [naam, setNaam] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [leden, setLeden] = useState<{ id: string; displayName: string }[]>([])
  const [iedereen, setIedereen] = useState<{ id: string; displayName: string }[]>([])
  const [error, setError] = useState<string | null>(null)

  const laden = () =>
    api.get<{ groups: Groep[] }>('/api/admin/groups').then((a) => setGroepen(a.groups))

  useEffect(() => {
    void laden().catch(() => setGroepen([]))
    void api
      .get<{ users: { id: string; displayName: string }[] }>('/api/directory')
      .then((a) => setIedereen(a.users))
  }, [])

  const ledenLaden = (id: string) =>
    api
      .get<{ members: { id: string; displayName: string }[] }>(`/api/admin/groups/${id}/members`)
      .then((a) => setLeden(a.members))

  async function probeer(actie: () => Promise<unknown>) {
    setError(null)
    try {
      await actie()
      await laden()
      if (open) await ledenLaden(open)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Actie mislukt')
    }
  }

  return (
    <>
      {error && <p className="fout">{error}</p>}

      <div className="veldrij">
        <label className="veld">
          <span>Nieuwe groep</span>
          <input value={naam} onChange={(e) => setNaam(e.target.value)} />
        </label>
        <button
          onClick={() =>
            void probeer(async () => {
              await api.post('/api/admin/groups', { name: naam })
              setNaam('')
            })
          }
        >
          Aanmaken
        </button>
      </div>

      <section className="paneel">
        <header>
          <h2>Groepen</h2>
        </header>
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Leden</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {groepen.map((groep) => (
              <tr key={groep.id}>
                <td>{groep.name}</td>
                <td className="grijs">{groep.members}</td>
                <td className="gereedschap">
                  <button
                    className="tekstknop"
                    onClick={() => {
                      setOpen(groep.id)
                      void ledenLaden(groep.id)
                    }}
                  >
                    Leden
                  </button>
                  <button
                    className="tekstknop"
                    onClick={() => {
                      if (confirm(`Groep ${groep.name} verwijderen? De rechten gaan mee.`)) {
                        void probeer(() => api.del(`/api/admin/groups/${groep.id}`))
                      }
                    }}
                  >
                    Verwijderen
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {open && (
        <>
          <h2>Leden</h2>
          <ul>
            {leden.map((lid) => (
              <li key={lid.id}>
                {lid.displayName}{' '}
                <button
                  className="tekstknop"
                  onClick={() =>
                    void probeer(() => api.del(`/api/admin/groups/${open}/members/${lid.id}`))
                  }
                >
                  verwijderen
                </button>
              </li>
            ))}
          </ul>
          <select
            defaultValue=""
            onChange={(e) => {
              const userId = e.target.value
              e.target.value = ''
              if (userId)
                void probeer(() => api.post(`/api/admin/groups/${open}/members`, { userId }))
            }}
          >
            <option value="">Iemand toevoegen</option>
            {iedereen
              .filter((user) => !leden.some((lid) => lid.id === user.id))
              .map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName}
                </option>
              ))}
          </select>
        </>
      )}
    </>
  )
}

function AuditLog() {
  const [regels, setRegels] = useState<Regel[]>([])
  const [volgende, setVolgende] = useState<number | null>(null)

  const laden = (before?: number) =>
    api
      .get<{ entries: Regel[]; next: number | null }>(
        `/api/admin/audit${before ? `?before=${before}` : ''}`,
      )
      .then((antwoord) => {
        setRegels((eerder) => (before ? [...eerder, ...antwoord.entries] : antwoord.entries))
        setVolgende(antwoord.next)
      })

  useEffect(() => {
    void laden().catch(() => setRegels([]))
  }, [])

  return (
    <>
      <p className="uitleg">Alleen-lezen. Er is geen route die hier iets wijzigt of verwijdert.</p>
      <section className="paneel">
        <header>
          <h2>Wat er is gebeurd</h2>
        </header>
        <table>
          <thead>
            <tr>
              <th>Wanneer</th>
              <th>Wie</th>
              <th>Wat</th>
              <th>Vanaf</th>
            </tr>
          </thead>
          <tbody>
            {regels.map((regel) => (
              <tr key={regel.id}>
                <td className="grijs">{opgemaakt.format(new Date(regel.at))}</td>
                <td>{regel.actor ?? 'systeem'}</td>
                <td>
                  {regel.action}
                  <span className="grijs"> {JSON.stringify(regel.detail)}</span>
                </td>
                <td className="grijs">{regel.actorIp ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {volgende && (
        <button className="knop" style={{ marginTop: 12 }} onClick={() => void laden(volgende)}>
          Meer laden
        </button>
      )}
    </>
  )
}
