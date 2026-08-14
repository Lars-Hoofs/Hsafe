import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api.js'

type Config = { serverUrl: string; config: Record<string, unknown> }

declare global {
  interface Window {
    DocsAPI?: { DocEditor: new (id: string, config: Record<string, unknown>) => unknown }
  }
}

/**
 * Laadt de OnlyOffice-editor voor een bestand.
 *
 * Het script komt van de Document Server, die achter dezelfde hostnaam draait.
 * Wat de editor te zien krijgt bepaalt de server: een viewer krijgt een
 * configuratie zonder schrijfrecht en zonder terugschrijf-adres, dus de knoppen
 * uitzetten in de browser is niet waar de beveiliging zit.
 */
export function Bewerken() {
  const nodeId = location.pathname.replace(/^\/bewerken\//, '')
  const [error, setError] = useState<string | null>(null)
  const geladen = useRef(false)

  // De editor moet het scherm vullen. Dat kan niet met een hoogte op het
  // element zelf: DocsAPI vervangt dat element door zijn iframe, en dan is de
  // opmaak weg. Vandaar een klasse op de pagina, met de hoogte in de css.
  useEffect(() => {
    document.documentElement.classList.add('bewerken')
    return () => document.documentElement.classList.remove('bewerken')
  }, [])

  useEffect(() => {
    if (geladen.current) return
    geladen.current = true

    void (async () => {
      try {
        const { serverUrl, config } = await api.get<Config>(`/api/nodes/${nodeId}/office`)

        await new Promise<void>((klaar, mislukt) => {
          const script = document.createElement('script')
          script.src = `${serverUrl}/web-apps/apps/api/documents/api.js`
          script.onload = () => klaar()
          script.onerror = () => mislukt(new Error('De Document Server is niet bereikbaar'))
          document.head.append(script)
        })

        if (!window.DocsAPI) throw new Error('De Document Server gaf geen editor terug')
        new window.DocsAPI.DocEditor('editor', config)
      } catch (probleem) {
        setError(
          probleem instanceof ApiError || probleem instanceof Error
            ? probleem.message
            : 'Openen mislukt',
        )
      }
    })()
  }, [nodeId])

  return (
    <>
      <header className="balk">
        <a className="merk" href="/" aria-label="Kluis">
          K
        </a>
        <span className="streep">/</span>
        <span className="kruimel">Bewerken</span>
        <span className="rek" />
        <a className="knop klein" href="/">
          Terug naar de bestanden
        </a>
      </header>
      {error && (
        <p className="fout" style={{ margin: 16 }}>
          {error}
        </p>
      )}
      <div id="editor" />
    </>
  )
}
