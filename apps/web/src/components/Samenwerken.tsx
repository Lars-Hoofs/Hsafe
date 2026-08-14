import { useEffect, useState } from 'react'
import { api, ApiError, opgemaakt, type Entry } from '../api.js'

type Opmerking = {
  id: string
  body: string
  createdAt: string
  author: string | null
  authorId: string | null
}

type Akkoord = {
  id: string
  note: string
  createdAt: string
  version: number | null
  requester: string | null
  responses: { who: string | null; decision: string; note: string; at: string }[]
}

type Regel = { id: number; at: string; action: string; actor: string | null; name: string | null }

/** Wat de acties in het log in gewone taal betekenen. */
const WOORDEN: Record<string, string> = {
  'node.folder.created': 'maakte de map',
  'node.uploaded': 'uploadde',
  'node.renamed': 'hernoemde',
  'node.moved': 'verplaatste',
  'node.copied': 'kopieerde',
  'node.trashed': 'gooide weg',
  'node.edited': 'bewerkte',
  'node.link.created': 'maakte een snelkoppeling naar',
  'node.fetched': 'haalde op',
  'node.unzipped': 'pakte uit',
  'node.locked': 'vergrendelde',
  'share.created': 'deelde',
  'share.downloaded': 'download via een link:',
  'comment.created': 'schreef iets bij',
  'approval.requested': 'vroeg akkoord op',
  'approval.answered': 'reageerde op het akkoord voor',
}

export function Opmerkingen({ entry }: { entry: Entry }) {
  const [opmerkingen, setOpmerkingen] = useState<Opmerking[]>([])
  const [nieuw, setNieuw] = useState('')
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ comments: Opmerking[] }>(`/api/nodes/${entry.id}/opmerkingen`)
      .then((antwoord) => setOpmerkingen(antwoord.comments))
      .catch(() => setOpmerkingen([]))

  useEffect(() => {
    void laden()
  }, [entry.id])

  async function plaats() {
    const tekst = nieuw.trim()
    if (!tekst) return
    try {
      const antwoord = await api.post<{ mentioned: number }>(
        `/api/nodes/${entry.id}/opmerkingen`,
        { body: tekst },
      )
      setNieuw('')
      setFout(
        antwoord.mentioned > 0
          ? `${antwoord.mentioned} ${antwoord.mentioned === 1 ? 'persoon' : 'personen'} genoemd.`
          : null,
      )
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Plaatsen mislukt')
    }
  }

  return (
    <div className="opmerkingen">
      <h4>Opmerkingen</h4>
      {fout && <p className="uitleg">{fout}</p>}

      <ul>
        {opmerkingen.map((opmerking) => (
          <li key={opmerking.id}>
            <div className="kop">
              <strong>{opmerking.author ?? 'onbekend'}</strong>
              <span className="grijs">{opgemaakt.format(new Date(opmerking.createdAt))}</span>
              <span className="rek" />
              <button
                className="tekstknop"
                onClick={() => void api.del(`/api/opmerkingen/${opmerking.id}`).then(laden)}
              >
                Wissen
              </button>
            </div>
            <p>{opmerking.body}</p>
          </li>
        ))}
      </ul>
      {opmerkingen.length === 0 && <p className="leeg">Nog niets gezegd.</p>}

      <textarea
        value={nieuw}
        rows={3}
        placeholder="Noem iemand met @naam of @adres"
        onChange={(e) => setNieuw(e.target.value)}
      />
      <button className="knop klein donker" onClick={() => void plaats()}>
        Plaatsen
      </button>
    </div>
  )
}

/** Akkoord vragen en de antwoorden erop. */
export function Akkoorden({ entry }: { entry: Entry }) {
  const [verzoeken, setVerzoeken] = useState<Akkoord[]>([])
  const [fout, setFout] = useState<string | null>(null)

  const laden = () =>
    api
      .get<{ approvals: Akkoord[] }>(`/api/nodes/${entry.id}/akkoord`)
      .then((antwoord) => setVerzoeken(antwoord.approvals))
      .catch(() => setVerzoeken([]))

  useEffect(() => {
    void laden()
  }, [entry.id])

  async function vraag() {
    const notitie = prompt('Wat vraag je precies? Bijvoorbeeld: graag voor vrijdag.') ?? ''
    try {
      await api.post(`/api/nodes/${entry.id}/akkoord`, { note: notitie, ask: [] })
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Vragen mislukt')
    }
  }

  async function reageer(id: string, decision: 'akkoord' | 'niet akkoord') {
    try {
      await api.post(`/api/akkoord/${id}`, { decision, note: '' })
      await laden()
    } catch (probleem) {
      setFout(probleem instanceof ApiError ? probleem.message : 'Reageren mislukt')
    }
  }

  return (
    <div className="akkoorden">
      <h4>Akkoord</h4>
      {fout && <p className="fout">{fout}</p>}

      {verzoeken.map((verzoek) => (
        <div key={verzoek.id} className="verzoek">
          <p>
            <strong>{verzoek.requester ?? 'iemand'}</strong> vroeg akkoord op versie{' '}
            {verzoek.version ?? '?'}
            {verzoek.note ? `: ${verzoek.note}` : ''}
          </p>
          <ul className="detaillijst">
            {verzoek.responses.map((antwoord) => (
              <li key={`${verzoek.id}-${antwoord.who}`}>
                <span>{antwoord.who ?? 'onbekend'}</span>
                <span className={antwoord.decision === 'akkoord' ? 'chip' : 'merkje-rood'}>
                  {antwoord.decision}
                </span>
              </li>
            ))}
          </ul>
          <div className="filterrij">
            <button className="knop klein" onClick={() => void reageer(verzoek.id, 'akkoord')}>
              Akkoord
            </button>
            <button className="knop klein" onClick={() => void reageer(verzoek.id, 'niet akkoord')}>
              Niet akkoord
            </button>
          </div>
        </div>
      ))}
      {verzoeken.length === 0 && <p className="leeg">Nog geen akkoord gevraagd.</p>}

      {entry.kind === 'file' && (
        <button className="knop klein" onClick={() => void vraag()}>
          Akkoord vragen
        </button>
      )}
    </div>
  )
}

/** Wat er in deze map en eronder gebeurd is. */
export function Activiteit({ entry }: { entry: Entry }) {
  const [regels, setRegels] = useState<Regel[]>([])

  useEffect(() => {
    void api
      .get<{ activity: Regel[] }>(`/api/nodes/${entry.id}/activiteit?limit=25`)
      .then((antwoord) => setRegels(antwoord.activity))
      .catch(() => setRegels([]))
  }, [entry.id])

  return (
    <div className="activiteit">
      <h4>Activiteit</h4>
      <ul className="detaillijst">
        {regels.map((regel) => (
          <li key={regel.id}>
            <span>
              {regel.actor ?? 'iemand'} {WOORDEN[regel.action] ?? regel.action}{' '}
              {regel.name ? <strong>{regel.name}</strong> : ''}
            </span>
            <span className="grijs">{opgemaakt.format(new Date(regel.at))}</span>
          </li>
        ))}
      </ul>
      {regels.length === 0 && <p className="leeg">Nog niets gebeurd.</p>}
    </div>
  )
}

/** Een korte omschrijving bij een knoop. */
export function Omschrijving({ entry }: { entry: Entry }) {
  const [tekst, setTekst] = useState(entry.description ?? '')
  const [bewaard, setBewaard] = useState(entry.description ?? '')

  useEffect(() => {
    setTekst(entry.description ?? '')
    setBewaard(entry.description ?? '')
  }, [entry])

  async function bewaar() {
    await api.put(`/api/nodes/${entry.id}/omschrijving`, { description: tekst })
    setBewaard(tekst)
  }

  return (
    <div className="omschrijving">
      <h4>Omschrijving</h4>
      <textarea
        value={tekst}
        rows={2}
        placeholder="Waar gaat dit over?"
        aria-label="Omschrijving"
        onChange={(e) => setTekst(e.target.value)}
      />
      {tekst !== bewaard && (
        <button className="knop klein donker" onClick={() => void bewaar()}>
          Bewaren
        </button>
      )}
    </div>
  )
}
