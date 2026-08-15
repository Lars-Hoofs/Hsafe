import { useEffect, useState } from 'react'
import { api, ApiError, grootte, opgemaakt } from '../api.js'

type Onderdeel = { naam: string; ok: boolean; detail: string }

type Status = {
  ok: boolean
  onderdelen: Onderdeel[]
  wachtrij: {
    wachtend: number
    bezig: number
    mislukt: number
    onderhoudMislukt: number
    achterstandMs: number
  } | null
  backup: { at: string; path: string; kilobytes: number; hoursAgo: number } | null
}

/**
 * Of het geheel het nog doet.
 *
 * De gewone gezondheidscheck zegt alleen dat het proces draait, en dat is
 * precies wat een beheerder niet hoeft te weten: uploads blijven werken terwijl
 * de worker stilstaat, en dan lopen voorbeelden, zoekindex en virusscan
 * stilletjes achter tot iemand iets niet kan vinden.
 */
export function Draaien() {
  const [status, setStatus] = useState<Status | null>(null)
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<Status>('/api/admin/status')
      .then((antwoord) => {
        setStatus(antwoord)
        setFout(null)
      })
      .catch((probleem: unknown) =>
        setFout(probleem instanceof ApiError ? probleem.message : 'Status ophalen mislukt'),
      )

  useEffect(() => {
    void laden()
    const klok = setInterval(() => void laden(), 30_000)
    return () => clearInterval(klok)
  }, [])

  if (fout) return <p className="fout">{fout}</p>
  if (!status) return null

  return (
    <>
      <div className="strook">
        {status.onderdelen.map((deel) => (
          <div key={deel.naam}>
            <span className={`bol ${deel.ok ? 'aan' : 'uit'}`} />
            <div>
              <div className="label">{deel.naam}</div>
              <div className="waarde klein">{deel.detail}</div>
            </div>
          </div>
        ))}
      </div>

      {status.wachtrij && (
        <section className="paneel">
          <header>
            <h2>Wachtrij van de worker</h2>
          </header>
          <table>
            <tbody>
              <tr>
                <td>In de wacht</td>
                <td>{status.wachtrij.wachtend}</td>
              </tr>
              <tr>
                <td>Bezig</td>
                <td>{status.wachtrij.bezig}</td>
              </tr>
              <tr>
                <td>Mislukt</td>
                <td>{status.wachtrij.mislukt}</td>
              </tr>
              <tr>
                <td>Mislukt onderhoud</td>
                <td>{status.wachtrij.onderhoudMislukt}</td>
              </tr>
              <tr>
                <td>Achterstand</td>
                <td>
                  {status.wachtrij.achterstandMs > 0
                    ? `${Math.round(status.wachtrij.achterstandMs / 1000)} seconden`
                    : 'geen'}
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      <section className="paneel">
        <header>
          <h2>Backup</h2>
        </header>
        {status.backup ? (
          <table>
            <tbody>
              <tr>
                <td>Laatste geslaagde</td>
                <td>
                  {opgemaakt.format(new Date(status.backup.at))} ({status.backup.hoursAgo} uur
                  geleden)
                </td>
              </tr>
              <tr>
                <td>Omvang</td>
                <td>{grootte(status.backup.kilobytes * 1000)}</td>
              </tr>
              <tr>
                <td>Plek</td>
                <td className="grijs">{status.backup.path}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="leeg">
            Er is nog geen geslaagde backup gezien. Draai <code>scripts/backup.sh</code>, of zet de
            backupdienst aan met <code>docker compose --profile backup up -d</code>.
          </p>
        )}
      </section>
    </>
  )
}

type Opslag = {
  users: { id: string; name: string; bytes: number; files: number; quota: number | null }[]
  folders: { id: string; name: string; bytes: number }[]
  total: { bytes: number; versions: number }
}

type Opvallend = {
  largest: { id: string; name: string; bytes: number; path: string }[]
  duplicates: { checksum: string; count: number; bytes: number; names: string[]; wasted: number }[]
}

/** Waar de ruimte heen gaat. */
export function Opslagoverzicht() {
  const [opslag, setOpslag] = useState<Opslag | null>(null)
  const [opvallend, setOpvallend] = useState<Opvallend | null>(null)

  useEffect(() => {
    void api
      .get<Opslag>('/api/admin/opslag')
      .then(setOpslag)
      .catch(() => setOpslag(null))
    void api
      .get<Opvallend>('/api/admin/opslag/opvallend')
      .then(setOpvallend)
      .catch(() => setOpvallend(null))
  }, [])

  if (!opslag) return null
  const grootste = opslag.folders[0]?.bytes ?? 1

  return (
    <>
      <p className="uitleg">
        In totaal {grootte(opslag.total.bytes)} over {opslag.total.versions} versies. Oude versies
        tellen mee; die worden volgens het bewaarbeleid opgeruimd.
      </p>

      <section className="paneel">
        <header>
          <h2>Per map</h2>
        </header>
        <table>
          <tbody>
            {opslag.folders.map((map) => (
              <tr key={map.id}>
                <td className="naam">
                  <a href={`/f/${map.id}`}>{map.name}</a>
                </td>
                <td style={{ width: '55%' }}>
                  <div className="balkje">
                    <span style={{ width: `${(map.bytes / grootste) * 100}%` }} />
                  </div>
                </td>
                <td className="grijs">{grootte(map.bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {opslag.folders.length === 0 && <p className="leeg">Nog niets opgeslagen.</p>}
      </section>

      <section className="paneel">
        <header>
          <h2>Per gebruiker</h2>
        </header>
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Bestanden</th>
              <th>Gebruikt</th>
              <th>Quotum</th>
            </tr>
          </thead>
          <tbody>
            {opslag.users.map((gebruiker) => (
              <tr key={gebruiker.id}>
                <td>{gebruiker.name}</td>
                <td className="grijs">{gebruiker.files}</td>
                <td className="grijs">{grootte(gebruiker.bytes)}</td>
                <td className="grijs">
                  {gebruiker.quota === null
                    ? 'standaard'
                    : gebruiker.quota === 0
                      ? 'onbeperkt'
                      : grootte(gebruiker.quota)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {opvallend && (
        <>
          <section className="paneel">
            <header>
              <h2>Grootste bestanden</h2>
            </header>
            <table>
              <tbody>
                {opvallend.largest.map((bestand) => (
                  <tr key={bestand.id}>
                    <td className="naam">{bestand.name}</td>
                    <td className="grijs">{bestand.path}</td>
                    <td className="grijs">{grootte(bestand.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {opvallend.largest.length === 0 && <p className="leeg">Nog geen bestanden.</p>}
          </section>

          <section className="paneel">
            <header>
              <h2>Dubbele inhoud</h2>
            </header>
            <p className="uitleg" style={{ padding: '0 16px' }}>
              Bestanden met exact dezelfde inhoud. Kopieren binnen Kluis deelt de bytes al; wat
              hier als verspild staat, staat echt twee keer op schijf.
            </p>
            <table>
              <tbody>
                {opvallend.duplicates.map((dubbel) => (
                  <tr key={dubbel.checksum}>
                    <td>{dubbel.names.join(', ')}</td>
                    <td className="grijs">{dubbel.count} keer</td>
                    <td className="grijs">
                      {dubbel.wasted > 0 ? `${grootte(dubbel.wasted)} verspild` : 'deelt de bytes'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {opvallend.duplicates.length === 0 && <p className="leeg">Niets dubbels gevonden.</p>}
          </section>
        </>
      )}
    </>
  )
}

type Instelling = {
  key: string
  naam: string
  min: number
  max: number
  value: number | null
  fallback: number | null
}

/** Wat een beheerder kan wijzigen zonder de container opnieuw te starten. */
export function Instellingen() {
  const [lijst, setLijst] = useState<Instelling[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ settings: Instelling[] }>('/api/admin/instellingen')
      .then((antwoord) => setLijst(antwoord.settings))
      .catch(() => setLijst([]))

  useEffect(() => {
    void laden()
  }, [])

  async function zet(instelling: Instelling, waarde: number | null) {
    try {
      await api.put(`/api/admin/instellingen/${instelling.key}`, { value: waarde })
      await laden()
      setFout(null)
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Opslaan mislukt')
    }
  }

  return (
    <>
      {fout && <p className="fout">{fout}</p>}
      <p className="uitleg">
        Alleen beleid staat hier. Adressen, geheimen en verbindingen blijven in de omgeving: die
        veranderen niet tijdens het draaien, en een fout daarin hoort niet pas bij de volgende
        herstart te blijken.
      </p>

      <section className="paneel">
        <table>
          <tbody>
            {lijst.map((instelling) => (
              <tr key={instelling.key}>
                <td>{instelling.naam}</td>
                <td className="grijs">
                  {instelling.value === null
                    ? `${instelling.fallback ?? 'niet ingesteld'} (uit de omgeving)`
                    : instelling.value}
                </td>
                <td className="gereedschap">
                  <button
                    className="tekstknop"
                    onClick={() => {
                      const nieuw = prompt(
                        `${instelling.naam} (${instelling.min} tot ${instelling.max})`,
                        String(instelling.value ?? instelling.fallback ?? ''),
                      )
                      if (nieuw) void zet(instelling, Number(nieuw))
                    }}
                  >
                    Wijzigen
                  </button>
                  {instelling.value !== null && (
                    <button className="tekstknop" onClick={() => void zet(instelling, null)}>
                      Terug naar de omgeving
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}
