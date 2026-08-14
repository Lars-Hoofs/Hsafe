import { grootte } from '../api.js'
import type { Taak } from './uploads.js'

const WOORD: Record<Taak['staat'], string> = {
  wacht: 'in de wachtrij',
  bezig: 'bezig',
  gepauzeerd: 'gepauzeerd',
  klaar: 'klaar',
  mislukt: 'mislukt',
}

/** De uploads die lopen, met hun voortgang en de knoppen om ze te sturen. */
export function Wachtrij({
  taken,
  pauzeer,
  hervat,
  staak,
  ruimOp,
}: {
  taken: Taak[]
  pauzeer: (id: string) => void
  hervat: (id: string) => void
  staak: (id: string) => void
  ruimOp: () => void
}) {
  if (!taken.length) return null

  const bezig = taken.filter((taak) => taak.staat !== 'klaar').length
  const totaal = taken.reduce((som, taak) => som + taak.bytes, 0)
  const gedaan = taken.reduce((som, taak) => som + taak.gedaan, 0)

  return (
    <section className="wachtrij" aria-label="Uploads">
      <header>
        <h3>
          {bezig > 0
            ? `${bezig} ${bezig === 1 ? 'upload' : 'uploads'} onderweg`
            : 'Alle uploads klaar'}
        </h3>
        <span className="grijs">
          {grootte(gedaan)} van {grootte(totaal)}
        </span>
        <span className="rek" />
        {taken.some((taak) => taak.staat === 'klaar') && (
          <button className="tekstknop" onClick={ruimOp}>
            Afgeronde opruimen
          </button>
        )}
      </header>

      <ul>
        {taken.map((taak) => (
          <li key={taak.id}>
            <div className="regel">
              <span className="naam">{taak.naam}</span>
              <span className="grijs">
                {taak.fout ?? WOORD[taak.staat]}
                {taak.staat === 'bezig' && taak.bytes > 0
                  ? ` ${Math.round((taak.gedaan / taak.bytes) * 100)}%`
                  : ''}
              </span>
              <span className="rek" />
              {taak.staat === 'bezig' && (
                <button className="tekstknop" onClick={() => pauzeer(taak.id)}>
                  Pauzeren
                </button>
              )}
              {(taak.staat === 'gepauzeerd' || taak.staat === 'mislukt') && (
                <button className="tekstknop" onClick={() => hervat(taak.id)}>
                  Hervatten
                </button>
              )}
              {taak.staat !== 'klaar' && (
                <button className="tekstknop" onClick={() => staak(taak.id)}>
                  Staken
                </button>
              )}
            </div>
            <div className="balkje">
              <span
                style={{ width: `${taak.bytes ? (taak.gedaan / taak.bytes) * 100 : 0}%` }}
                className={taak.staat === 'mislukt' ? 'mis' : undefined}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
