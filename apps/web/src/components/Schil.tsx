import { useEffect, useState, type ReactNode } from 'react'
import { api, grootte, type Ruimte, type User } from '../api.js'
import { Boom } from './Boom.js'
import {
  DuoOpslag,
  IcoonAlleBestanden,
  IcoonDelen,
  IcoonGebruikers,
  IcoonGeschiedenis,
  IcoonGroep,
  IcoonInstellingen,
  IcoonKluis,
  IcoonLogboek,
  IcoonMap,
  IcoonPrullenbak,
  IcoonSleutel,
  IcoonVraag,
  IcoonZoek,
} from './Icons.js'

type Props = {
  user: User
  /** Welk item in de zijbalk oplicht. */
  actief:
    | 'bestanden'
    | 'vinden'
    | 'links'
    | 'prullenbak'
    | 'gebruikers'
    | 'groepen'
    | 'logboek'
    | 'instellingen'
  /** Tweede kruimel in de bovenbalk: waar je nu bent. */
  kruimel?: string
  zoekterm?: string
  onZoek?: (term: string) => void
  /** Aanwezig op de bestandspagina: dan komt de mappenboom in de zijbalk. */
  onGaNaar?: (id: string) => void
  huidigeMap?: string
  children: ReactNode
}

const initialen = (naam: string) =>
  naam
    .split(/\s+/)
    .slice(0, 2)
    .map((deel) => deel[0]?.toUpperCase() ?? '')
    .join('')

/**
 * De vaste omlijsting: bovenbalk met kruimels, zijbalk met navigatie, en het
 * werkvlak waar de pagina zelf in staat.
 */
export function Schil({
  user,
  actief,
  kruimel,
  zoekterm,
  onZoek,
  onGaNaar,
  huidigeMap,
  children,
}: Props) {
  const [ruimte, setRuimte] = useState<Ruimte | null>(null)

  useEffect(() => {
    void api
      .get<{ storage: Ruimte }>('/api/auth/me')
      .then((antwoord) => setRuimte(antwoord.storage))
      .catch(() => setRuimte(null))
  }, [])

  // De schuine streep springt naar het zoekveld, zoals in de meeste
  // werkomgevingen waar dit ontwerp vandaan komt.
  useEffect(() => {
    if (!onZoek) return
    const luister = (event: KeyboardEvent) => {
      const doel = event.target as HTMLElement | null
      if (event.key !== '/' || doel?.tagName === 'INPUT' || doel?.tagName === 'TEXTAREA') return
      event.preventDefault()
      document.getElementById('zoekveld')?.focus()
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  }, [onZoek])

  const gebruikt =
    ruimte && !ruimte.unlimited ? Math.min(100, (ruimte.used / ruimte.quota) * 100) : 0

  return (
    <>
      <header className="balk">
        <a className="merk" href="/" aria-label="Kluis">
          K
        </a>
        <span className="streep">/</span>
        <a className="kruimel" href="/instellingen">
          <IcoonKluis size={15} />
          {user.email}
          {user.isAdmin && <span className="merkje">beheerder</span>}
        </a>
        {kruimel && (
          <>
            <span className="streep">/</span>
            <span className="kruimel">
              <IcoonMap size={15} />
              {kruimel}
            </span>
          </>
        )}

        <span className="rek" />

        {ruimte && (
          <span className="status-pil">
            <span className="bol aan" />
            {ruimte.unlimited
              ? `${grootte(ruimte.used)} in gebruik`
              : `${grootte(ruimte.used)} van ${grootte(ruimte.quota)}`}
          </span>
        )}
        <a className="rond" href="/instellingen" aria-label="Hulp en instellingen">
          <IcoonVraag size={16} />
        </a>
        <a className="eigenaar" href="/instellingen" title={user.displayName}>
          {initialen(user.displayName)}
        </a>
      </header>

      <div className="schil">
        <nav className="zij">
          {onZoek && (
            <div className="zoek">
              <IcoonZoek size={16} />
              <input
                id="zoekveld"
                type="search"
                placeholder="Zoeken"
                value={zoekterm ?? ''}
                onChange={(e) => onZoek(e.target.value)}
              />
              <span className="hint">/</span>
            </div>
          )}

          <p className="groep">Bestanden</p>
          <a className={`item${actief === 'bestanden' ? ' actief' : ''}`} href="/">
            <IcoonAlleBestanden size={17} />
            Alle bestanden
          </a>
          {onGaNaar && <Boom id="root" actief={huidigeMap ?? ''} onKies={onGaNaar} />}
          <a className={`item${actief === 'vinden' ? ' actief' : ''}`} href="/recent">
            <IcoonGeschiedenis size={17} />
            Recent en favorieten
          </a>
          <a className={`item${actief === 'links' ? ' actief' : ''}`} href="/links">
            <IcoonDelen size={17} />
            Gedeeld
          </a>
          <a className={`item${actief === 'prullenbak' ? ' actief' : ''}`} href="/prullenbak">
            <IcoonPrullenbak size={17} />
            Prullenbak
          </a>

          {user.isAdmin && (
            <>
              <p className="groep">Beheer</p>
              <a className={`item${actief === 'gebruikers' ? ' actief' : ''}`} href="/beheer">
                <IcoonGebruikers size={17} />
                Gebruikers
              </a>
              <a
                className={`item${actief === 'groepen' ? ' actief' : ''}`}
                href="/beheer?tab=groepen"
              >
                <IcoonGroep size={17} />
                Groepen
              </a>
              <a className={`item${actief === 'logboek' ? ' actief' : ''}`} href="/beheer?tab=log">
                <IcoonLogboek size={17} />
                Audit log
              </a>
            </>
          )}

          <p className="groep">Account</p>
          <a className={`item${actief === 'instellingen' ? ' actief' : ''}`} href="/instellingen">
            <IcoonInstellingen size={17} />
            Instellingen
          </a>
          <a className="item" href="/instellingen#app-wachtwoorden">
            <IcoonSleutel size={17} />
            App-wachtwoorden
          </a>

          {ruimte && (
            <div className="onderkaart">
              <div className="kop">
                <span className="icoontegel groen" style={{ width: 26, height: 26, margin: 0 }}>
                  <DuoOpslag size={16} />
                </span>
                Opslag
              </div>
              <p>
                {ruimte.unlimited
                  ? `${grootte(ruimte.used)} in gebruik, geen limiet ingesteld.`
                  : `${grootte(ruimte.used)} van ${grootte(ruimte.quota)} in gebruik.`}
              </p>
              {!ruimte.unlimited && (
                <div className="balkje">
                  <span style={{ width: `${gebruikt}%` }} />
                </div>
              )}
            </div>
          )}
        </nav>

        <main className="vlak">{children}</main>
      </div>
    </>
  )
}
