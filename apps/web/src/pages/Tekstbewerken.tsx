import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type User } from '../api.js'
import { Schil } from '../components/Schil.js'
import { naarHtml, taalVan, verf } from '../components/verven.js'

type Slot = { by: string; mine: boolean; until: string } | null

/** Elke twee minuten het slot verlengen, ruim binnen de kwartierlimiet. */
const VERLENG_MS = 120_000

/**
 * Tekst en markdown bewerken in de browser.
 *
 * Een textarea met een gekleurde laag eronder: de invoer blijft een gewone
 * textarea, met alles wat een browser daar zelf al goed aan doet (ongedaan
 * maken, selecteren, spellingcontrole, toegankelijkheid), en de kleuren liggen
 * eronder in een pre die precies dezelfde tekst met dezelfde maatvoering toont.
 * Een eigen editor bouwen zou al die dingen opnieuw moeten uitvinden.
 */
export function Tekstbewerken({ user }: { user: User }) {
  const nodeId = location.pathname.replace(/^\/tekst\//, '')
  const [tekst, setTekst] = useState('')
  const [origineel, setOrigineel] = useState('')
  const [naam, setNaam] = useState('')
  const [slot, setSlot] = useState<Slot>(null)
  const [voorbeeld, setVoorbeeld] = useState(true)
  const [fout, setFout] = useState<string | null>(null)
  const [melding, setMelding] = useState<string | null>(null)
  const invoer = useRef<HTMLTextAreaElement>(null)
  const laag = useRef<HTMLPreElement>(null)

  const taal = taalVan(naam)
  const gewijzigd = tekst !== origineel

  useEffect(() => {
    void api
      .get<{ node: { name: string } }>(`/api/nodes/${nodeId}`)
      .then((antwoord) => setNaam(antwoord.node.name))
      .catch(() => setNaam(''))

    void api
      .get<{ text: string }>(`/api/nodes/${nodeId}/tekst`)
      .then((antwoord) => {
        setTekst(antwoord.text)
        setOrigineel(antwoord.text)
      })
      .catch((probleem) =>
        setFout(probleem instanceof ApiError ? probleem.message : 'Openen mislukt'),
      )
  }, [nodeId])

  // Het slot pakken bij binnenkomst en vasthouden zolang je hier bent.
  useEffect(() => {
    const pak = () =>
      api
        .post<{ until: string }>(`/api/nodes/${nodeId}/slot`)
        .then((antwoord) => setSlot({ by: user.displayName, mine: true, until: antwoord.until }))
        .catch(() =>
          api
            .get<{ lock: Slot }>(`/api/nodes/${nodeId}/slot`)
            .then((antwoord) => setSlot(antwoord.lock))
            .catch(() => setSlot(null)),
        )

    void pak()
    const klok = setInterval(() => void pak(), VERLENG_MS)
    return () => {
      clearInterval(klok)
      // Het slot teruggeven bij het weggaan; anders blijft het een kwartier hangen.
      void api.del(`/api/nodes/${nodeId}/slot`).catch(() => undefined)
    }
  }, [nodeId, user.displayName])

  const bewaar = useCallback(async () => {
    setFout(null)
    try {
      await api.put(`/api/nodes/${nodeId}/tekst`, { text: tekst })
      setOrigineel(tekst)
      setMelding('Bewaard als nieuwe versie.')
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Bewaren mislukt')
    }
  }, [nodeId, tekst])

  // Cmd+S bewaart, zoals overal.
  useEffect(() => {
    const luister = (event: KeyboardEvent) => {
      if (event.key === 's' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void bewaar()
      }
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  }, [bewaar])

  // De browser waarschuwt als er niet bewaarde tekst openstaat.
  useEffect(() => {
    const vraag = (event: BeforeUnloadEvent) => {
      if (gewijzigd) event.preventDefault()
    }
    addEventListener('beforeunload', vraag)
    return () => removeEventListener('beforeunload', vraag)
  }, [gewijzigd])

  const regels = tekst.split('\n').length
  const vergrendeldDoorAnder = slot !== null && !slot.mine

  return (
    <Schil user={user} actief="bestanden">
      {fout && <p className="fout">{fout}</p>}
      {melding && (
        <p className="melding">
          {melding}
          <button className="tekstknop" onClick={() => setMelding(null)}>
            Sluiten
          </button>
        </p>
      )}
      {vergrendeldDoorAnder && (
        <p className="melding">
          {slot.by} werkt hier nu aan. Je kunt meelezen; bewaren gaat pas als het slot vrij is.
        </p>
      )}

      <div className="paginakop">
        <div>
          <h1>{naam || 'Bewerken'}</h1>
          <p>
            {regels} {regels === 1 ? 'regel' : 'regels'}
            {gewijzigd ? ', niet bewaard' : ', bewaard'}
          </p>
        </div>
        <div className="acties">
          {taal === 'md' && (
            <button className="knop" onClick={() => setVoorbeeld((aan) => !aan)}>
              {voorbeeld ? 'Voorbeeld verbergen' : 'Voorbeeld tonen'}
            </button>
          )}
          <button className="knop" onClick={() => (location.href = `/f/root`)}>
            Terug
          </button>
          <button
            className="knop donker"
            disabled={!gewijzigd || vergrendeldDoorAnder}
            onClick={() => void bewaar()}
          >
            Bewaren
          </button>
        </div>
      </div>

      <div className={`bewerker${taal === 'md' && voorbeeld ? ' met-voorbeeld' : ''}`}>
        <div className="veld-met-regels">
          <div className="regelnummers" aria-hidden="true">
            {Array.from({ length: regels }, (_, index) => (
              <span key={index}>{index + 1}</span>
            ))}
          </div>
          <div className="codevlak">
            <pre className="verf" ref={laag} aria-hidden="true">
              {verf(tekst, taal).map((stuk, index) => (
                <span key={index} className={stuk.soort}>
                  {stuk.tekst}
                </span>
              ))}
              {'\n'}
            </pre>
            <textarea
              ref={invoer}
              value={tekst}
              spellCheck={taal === 'md' || taal === 'geen'}
              aria-label="Inhoud"
              onChange={(e) => setTekst(e.target.value)}
              onScroll={() => {
                if (laag.current && invoer.current) {
                  laag.current.scrollTop = invoer.current.scrollTop
                  laag.current.scrollLeft = invoer.current.scrollLeft
                }
              }}
            />
          </div>
        </div>

        {taal === 'md' && voorbeeld && (
          <div
            className="voorvertoond"
            dangerouslySetInnerHTML={{ __html: naarHtml(tekst) }}
          />
        )}
      </div>
    </Schil>
  )
}
