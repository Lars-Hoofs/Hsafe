import { useEffect, useState } from 'react'
import { api, grootte, opgemaakt } from '../api.js'

type Kant = {
  id: string
  version: number
  size: number
  mime: string
  createdAt: string
  label: string | null
  text: string | null
}

type Regel = { soort: 'gelijk' | 'weg' | 'bij'; links: string | null; rechts: string | null }

/**
 * Twee versies naast elkaar, met de verschillen gemarkeerd.
 *
 * Het vergelijken gebeurt op regels en met de langste gemeenschappelijke rij:
 * dat is het klassieke recept achter diff en het geeft precies wat je verwacht
 * als er een regel bij komt of weg gaat. Voor bestanden van deze maat is de
 * tabel die dat kost te overzien, en er komt geen pakket aan te pas.
 */
export function vergelijk(links: string, rechts: string): Regel[] {
  const a = links.split('\n')
  const b = rechts.split('\n')

  // tabel[i][j] = lengte van de langste gemeenschappelijke rij vanaf a[i], b[j].
  const tabel: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  )
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      tabel[i]![j] = a[i] === b[j] ? tabel[i + 1]![j + 1]! + 1 : Math.max(tabel[i + 1]![j]!, tabel[i]![j + 1]!)
    }
  }

  const regels: Regel[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      regels.push({ soort: 'gelijk', links: a[i]!, rechts: b[j]! })
      i++
      j++
    } else if (tabel[i + 1]![j]! >= tabel[i]![j + 1]!) {
      regels.push({ soort: 'weg', links: a[i]!, rechts: null })
      i++
    } else {
      regels.push({ soort: 'bij', links: null, rechts: b[j]! })
      j++
    }
  }
  while (i < a.length) regels.push({ soort: 'weg', links: a[i++]!, rechts: null })
  while (j < b.length) regels.push({ soort: 'bij', links: null, rechts: b[j++]! })

  return regels
}

export function Vergelijking({ nodeId, a, b }: { nodeId: string; a: string; b: string }) {
  const [kanten, setKanten] = useState<Kant[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)

  useEffect(() => {
    void api
      .get<{ versions: Kant[] }>(`/api/nodes/${nodeId}/versions/vergelijk?a=${a}&b=${b}`)
      .then((antwoord) => setKanten(antwoord.versions))
      .catch(() => setFout('Vergelijken lukt niet'))
  }, [nodeId, a, b])

  if (fout) return <p className="fout">{fout}</p>
  if (!kanten) return null

  const [links, rechts] = kanten as [Kant, Kant]

  return (
    <div className="vergelijking">
      <div className="koppen">
        <span>
          versie {links.version}
          {links.label ? ` (${links.label})` : ''} - {grootte(links.size)},{' '}
          {opgemaakt.format(new Date(links.createdAt))}
        </span>
        <span>
          versie {rechts.version}
          {rechts.label ? ` (${rechts.label})` : ''} - {grootte(rechts.size)},{' '}
          {opgemaakt.format(new Date(rechts.createdAt))}
        </span>
      </div>

      {links.text === null || rechts.text === null ? (
        <p className="uitleg">
          Deze versies zijn geen tekst, dus ze zijn niet regel voor regel te vergelijken. De
          kenmerken staan hierboven.
        </p>
      ) : (
        <table className="diff">
          <tbody>
            {vergelijk(links.text, rechts.text).map((regel, index) => (
              <tr key={index} className={regel.soort}>
                <td>{regel.links}</td>
                <td>{regel.rechts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
