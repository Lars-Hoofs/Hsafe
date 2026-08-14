import { useCallback, useEffect, useState } from 'react'
import * as tus from 'tus-js-client'
import { api, ApiError, grootte } from '../api.js'

type Huisstijl = { naam: string; kleur?: string; logo?: string | null }

type Inhoud = {
  requiresPassword: boolean
  name?: string
  level?: 'viewer' | 'editor'
  allowUpload?: boolean
  uploadOnly?: boolean
  watermark?: boolean
  root?: { id: string; name: string; kind: 'folder' | 'file' }
  node?: { id: string; name: string; kind: 'folder' | 'file' }
  children?: { id: string; kind: 'folder' | 'file'; name: string; size: number | null }[]
}

/**
 * Wat een bezoeker zonder account te zien krijgt. Deze pagina kent geen sessie
 * en geen navigatie naar de rest van de applicatie: hij ziet alleen wat achter
 * deze ene link zit.
 */
export function Gedeeld() {
  // De link is /gedeeld/<slug>/<token> of /gedeeld/<token>. Het leesbare stuk
  // doet niets; het token is het laatste deel.
  const token = location.pathname.replace(/^\/gedeeld\//, '').split('/').filter(Boolean).pop() ?? ''
  // Een ontvanger met een eigen code herkent zichzelf hiermee.
  const code = new URLSearchParams(location.search).get('code')
  const [inhoud, setInhoud] = useState<Inhoud | null>(null)
  const [grant, setGrant] = useState<string | null>(null)
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [bezig, setBezig] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [huisstijl, setHuisstijl] = useState<Huisstijl | null>(null)
  const [geupload, setGeupload] = useState<string[]>([])

  useEffect(() => {
    void api
      .get<{ huisstijl: Huisstijl | null }>('/api/huisstijl')
      .then((antwoord) => setHuisstijl(antwoord.huisstijl))
      .catch(() => setHuisstijl(null))
  }, [])

  const laden = useCallback(
    async (huidigeGrant: string | null, huidigeNode: string | null) => {
      const vraag = new URLSearchParams()
      if (huidigeGrant) vraag.set('grant', huidigeGrant)
      if (huidigeNode) vraag.set('nodeId', huidigeNode)
      if (code) vraag.set('code', code)
      try {
        setInhoud(await api.get<Inhoud>(`/api/public/${token}?${vraag}`))
        setError(null)
      } catch (probleem) {
        setInhoud(null)
        setError(
          probleem instanceof ApiError && probleem.status === 404
            ? 'Deze link bestaat niet of doet het niet meer.'
            : 'Er ging iets mis.',
        )
      }
    },
    [token, code],
  )

  useEffect(() => {
    void laden(grant, nodeId)
  }, [laden, grant, nodeId])

  async function ontgrendel() {
    setError(null)
    try {
      const antwoord = await api.post<{ grant: string }>(`/api/public/${token}/unlock`, {
        password,
      })
      setGrant(antwoord.grant)
    } catch (probleem) {
      setError(probleem instanceof ApiError ? probleem.message : 'Wachtwoord klopt niet')
    }
  }

  async function download(id?: string) {
    setError(null)
    try {
      const antwoord = await api.post<{ url: string }>(`/api/public/${token}/download`, {
        ...(grant ? { grant } : {}),
        ...(id ? { nodeId: id } : {}),
        ...(code ? { code } : {}),
      })
      location.href = antwoord.url
    } catch (probleem) {
      setError(
        probleem instanceof ApiError ? probleem.message : 'Downloaden lukt niet meer via deze link',
      )
    }
  }

  function uploaden(bestanden: FileList) {
    const doel = inhoud?.node?.id
    if (!doel) return

    for (const bestand of bestanden) {
      setBezig(bestand.name)
      const upload = new tus.Upload(bestand, {
        endpoint: '/api/uploads',
        metadata: {
          shareToken: token,
          ...(grant ? { shareGrant: grant } : {}),
          parentId: doel,
          filename: bestand.name,
          filetype: bestand.type || 'application/octet-stream',
        },
        onError: (probleem) => {
          setError(`Uploaden mislukt: ${probleem.message}`)
          setBezig(null)
        },
        onSuccess: () => {
          setBezig(null)
          setGeupload((oud) => [...oud, bestand.name])
          void laden(grant, nodeId)
        },
      })
      upload.start()
    }
  }

  if (error && !inhoud) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <Merk huisstijl={huisstijl} />
          <h1>Deze link doet het niet</h1>
          <p className="lead">{error}</p>
        </div>
      </div>
    )
  }

  if (!inhoud) return null

  if (inhoud.requiresPassword) {
    return (
      <div className="poort">
        <div className="poortkaart">
          <Merk huisstijl={huisstijl} />
          <h1>{inhoud.name}</h1>
          <p className="lead">Deze link is met een wachtwoord beveiligd.</p>
          {error && <p className="fout">{error}</p>}
          <label className="veld">
            <span>Wachtwoord</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void ontgrendel()}
            />
          </label>
          <button className="knop donker" onClick={() => void ontgrendel()}>
            Openen
          </button>
        </div>
      </div>
    )
  }

  const huidige = inhoud.node!

  if (inhoud.uploadOnly) {
    return (
      <div className="poort" style={kleuren(huisstijl)}>
        <div className="poortkaart">
          <Merk huisstijl={huisstijl} />
          <h1>Bestanden aanleveren</h1>
          <p className="lead">
            Je kunt hier bestanden achterlaten voor {huisstijl?.naam || 'de ontvanger'}. Wat er al
            staat is niet zichtbaar, ook niet wat je zelf hebt geupload.
          </p>
          {error && <p className="fout">{error}</p>}
          <label className="veld">
            <span>Kies je bestanden</span>
            <input
              type="file"
              multiple
              onChange={(e) => e.target.files && uploaden(e.target.files)}
            />
          </label>
          {bezig && <p className="melding">Bezig met {bezig}</p>}
          {geupload.length > 0 && (
            <p className="melding">
              Aangeleverd: {geupload.join(', ')}. Dank je wel.
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <header className="balk">
        <Merk huisstijl={huisstijl} />
        <span className="streep">/</span>
        <span className="kruimel">{huisstijl?.naam || 'gedeeld met je'}</span>
      </header>

      <main className="vlak" style={{ height: 'calc(100% - 52px)' }}>
        <div className="paginakop">
          <div>
            <h1>{huidige.name}</h1>
            <p>Deze link is met je gedeeld. Je ziet alleen wat erachter zit.</p>
          </div>
        </div>
        {error && <p className="fout">{error}</p>}

        {nodeId && nodeId !== inhoud.root?.id && (
          <button className="tekstknop" onClick={() => setNodeId(inhoud.root?.id ?? null)}>
            terug naar het begin
          </button>
        )}

        {huidige.kind === 'file' && inhoud.watermark ? (
          <Paginas token={token} grant={grant} />
        ) : huidige.kind === 'file' ? (
          <p>
            <button className="knop donker" onClick={() => void download()}>
              Downloaden
            </button>
          </p>
        ) : (
          <>
            <table className="paneel" style={{ background: '#fff' }}>
              <tbody>
                {inhoud.children?.map((kind) => (
                  <tr key={kind.id}>
                    <td className="name">
                      {kind.kind === 'folder' ? (
                        <button onClick={() => setNodeId(kind.id)}>{kind.name}/</button>
                      ) : (
                        <button onClick={() => void download(kind.id)}>{kind.name}</button>
                      )}
                    </td>
                    <td className="grijs">{grootte(kind.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {inhoud.children?.length === 0 && <p className="leeg">Deze map is leeg.</p>}
          </>
        )}

        {inhoud.allowUpload && (
          <p>
            <label className="veld">
              <span>Bestand toevoegen</span>
              <input
                type="file"
                multiple
                onChange={(e) => e.target.files && uploaden(e.target.files)}
              />
            </label>
            {bezig && <span className="progress">Uploaden: {bezig}</span>}
          </p>
        )}
      </main>
    </>
  )
}

/** Het merk boven de deelpagina: het logo van de eigenaar, of anders de K. */
function Merk({ huisstijl }: { huisstijl: Huisstijl | null }) {
  if (huisstijl?.logo) return <img className="huislogo" src={huisstijl.logo} alt={huisstijl.naam} />
  return <span className="merk">{huisstijl?.naam?.[0]?.toUpperCase() || 'K'}</span>
}

/** De accentkleur van de eigenaar, als hij er een heeft gekozen. */
function kleuren(huisstijl: Huisstijl | null) {
  return huisstijl?.kleur ? ({ '--donker': huisstijl.kleur } as React.CSSProperties) : undefined
}

/**
 * Een pdf met watermerk, pagina voor pagina als afbeelding. De server rendert
 * ze; in de browser komt geen pdf terecht die je zo weer kunt doorsturen.
 */
function Paginas({ token, grant }: { token: string; grant: string | null }) {
  const [aantal, setAantal] = useState(0)
  const [fout, setFout] = useState<string | null>(null)

  useEffect(() => {
    const vraag = grant ? `?grant=${encodeURIComponent(grant)}` : ''
    void api
      .get<{ pages: number }>(`/api/public/${token}/paginas${vraag}`)
      .then((antwoord) => setAantal(antwoord.pages))
      .catch(() => setFout('De pagina\'s konden niet geladen worden'))
  }, [token, grant])

  if (fout) return <p className="fout">{fout}</p>

  return (
    <div className="paginas">
      <p className="uitleg">
        Dit document is met een watermerk gedeeld en is daarom niet te downloaden.
      </p>
      {Array.from({ length: aantal }, (_, index) => (
        <img
          key={index}
          src={`/api/public/${token}/pagina/${index + 1}${grant ? `?grant=${encodeURIComponent(grant)}` : ''}`}
          alt={`Pagina ${index + 1}`}
          loading="lazy"
        />
      ))}
    </div>
  )
}
