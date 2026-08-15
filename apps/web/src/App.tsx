import { useEffect, useState } from 'react'
import { api, ApiError, type User } from './api.js'
import { Beheer } from './pages/Beheer.js'
import { Bewerken } from './pages/Bewerken.js'
import { Browser } from './pages/Browser.js'
import { Gedeeld } from './pages/Gedeeld.js'
import { Instellingen } from './pages/Instellingen.js'
import { Links } from './pages/Links.js'
import { Login } from './pages/Login.js'
import { Prullenbak } from './pages/Prullenbak.js'
import { Setup } from './pages/Setup.js'
import { Tokenformulier } from './pages/Tokenformulier.js'
import { Tekstbewerken } from './pages/Tekstbewerken.js'
import { Tweefactorplicht } from './pages/Tweefactorplicht.js'
import { Vinden } from './pages/Vinden.js'

type Stand =
  | { fase: 'laden' }
  | { fase: 'setup' }
  | { fase: 'login' }
  | { fase: 'onbereikbaar'; reden: string }
  | { fase: 'tweefactor'; user: User }
  | { fase: 'binnen'; user: User }

export function App() {
  const [stand, setStand] = useState<Stand>({ fase: 'laden' })
  const pad = location.pathname

  useEffect(() => {
    void (async () => {
      try {
        const { user, mustSetUpTotp } = await api.get<{
          user: User
          mustSetUpTotp: boolean
        }>('/api/auth/me')
        setStand(mustSetUpTotp ? { fase: 'tweefactor', user } : { fase: 'binnen', user })
      } catch (probleem) {
        // Alleen een 401 betekent "nog niet ingelogd". Al het andere is een
        // server die niet meewerkt, en dat hoort de gebruiker te zien: zonder
        // deze tak bleef de pagina eindeloos leeg staan.
        if (probleem instanceof ApiError && probleem.status === 401) {
          const { needed } = await api.get<{ needed: boolean }>('/api/setup/status')
          setStand({ fase: needed ? 'setup' : 'login' })
          return
        }
        setStand({
          fase: 'onbereikbaar',
          reden:
            probleem instanceof ApiError
              ? `De server antwoordde met ${probleem.status}.`
              : 'De server is niet bereikbaar.',
        })
      }
    })()
  }, [])

  // Deze paden werken zonder sessie en staan los van de rest.
  if (pad.startsWith('/gedeeld/')) return <Gedeeld />
  if (pad.startsWith('/uitnodiging')) return <Tokenformulier soort="uitnodiging" />
  if (pad.startsWith('/herstel')) return <Tokenformulier soort="herstel" />

  switch (stand.fase) {
    case 'laden':
      return null
    case 'setup':
      return <Setup onDone={() => setStand({ fase: 'login' })} />
    case 'login':
      return <Login onLoggedIn={(user) => setStand({ fase: 'binnen', user })} />
    case 'onbereikbaar':
      return (
        <div className="poort">
          <div className="poortkaart">
            <span className="merk">K</span>
            <h1>Kluis is even niet bereikbaar</h1>
            <p className="lead">{stand.reden} Probeer het zo nog eens.</p>
            <button className="knop donker" onClick={() => location.reload()}>
              Opnieuw proberen
            </button>
          </div>
        </div>
      )
    case 'tweefactor':
      return (
        <Tweefactorplicht
          onKlaar={() => setStand({ fase: 'binnen', user: { ...stand.user, totpEnabled: true } })}
        />
      )
    case 'binnen':
      if (pad.startsWith('/beheer') && stand.user.isAdmin) return <Beheer user={stand.user} />
      if (pad.startsWith('/prullenbak')) return <Prullenbak user={stand.user} />
      if (pad.startsWith('/links')) return <Links user={stand.user} />
      if (pad.startsWith('/recent')) return <Vinden user={stand.user} begin="recent" />
      if (pad.startsWith('/favorieten')) return <Vinden user={stand.user} begin="favorieten" />
      if (pad.startsWith('/bewerken/')) return <Bewerken />
      if (pad.startsWith('/tekst/')) return <Tekstbewerken user={stand.user} />
      if (pad.startsWith('/instellingen')) return <Instellingen user={stand.user} />
      return <Browser user={stand.user} onLoggedOut={() => setStand({ fase: 'login' })} />
  }
}
