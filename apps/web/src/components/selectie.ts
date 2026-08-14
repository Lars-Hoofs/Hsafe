import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'

/**
 * De selectie in de bestandslijst.
 *
 * Per map onthouden, want wie een map in duikt om te kijken wat erin zit en
 * daarna terugkomt, is zijn selectie niet kwijt. De onthouden selecties worden
 * bij het wisselen van map gefilterd op wat er nog staat, zodat een verwijderd
 * bestand niet als spook blijft meetellen.
 */
export function useSelectie(folderId: string, ids: string[]) {
  const [perMap, setPerMap] = useState<Record<string, string[]>>({})
  const anker = useRef<string | null>(null)

  const zichtbaar = new Set(ids)
  const gekozen = new Set((perMap[folderId] ?? []).filter((id) => zichtbaar.has(id)))

  const zet = useCallback(
    (nieuw: Set<string>) => setPerMap((oud) => ({ ...oud, [folderId]: [...nieuw] })),
    [folderId],
  )

  const wis = useCallback(() => zet(new Set()), [zet])

  /**
   * Klik met de gebruikelijke afspraken: gewoon klikken vervangt de selectie,
   * cmd of ctrl voegt er een aan toe, shift pakt alles tussen het anker en hier.
   */
  const klik = useCallback(
    (event: MouseEvent, id: string) => {
      const nieuw = new Set(gekozen)

      if (event.shiftKey && anker.current) {
        const van = ids.indexOf(anker.current)
        const tot = ids.indexOf(id)
        if (van !== -1 && tot !== -1) {
          for (const tussen of ids.slice(Math.min(van, tot), Math.max(van, tot) + 1)) {
            nieuw.add(tussen)
          }
          zet(nieuw)
          return
        }
      }

      if (event.metaKey || event.ctrlKey) {
        if (!nieuw.delete(id)) nieuw.add(id)
      } else if (nieuw.has(id) && nieuw.size === 1) {
        nieuw.delete(id)
      } else {
        nieuw.clear()
        nieuw.add(id)
      }

      anker.current = id
      zet(nieuw)
    },
    [gekozen, ids, zet],
  )

  const alles = useCallback(() => zet(new Set(ids)), [ids, zet])

  const kop = useCallback(
    (aan: boolean) => {
      if (aan) alles()
      else wis()
    },
    [alles, wis],
  )

  // Cmd+A selecteert alles in deze map, Escape laat alles weer los. Allebei
  // niet terwijl je in een invoerveld staat: daar betekenen ze iets anders.
  //
  // En niet terwijl er een venster openstaat. Escape sluit dan het venster, en
  // wie zich bedenkt bij "verplaatsen" wil niet ook zijn hele selectie kwijt.
  useEffect(() => {
    const luister = (event: KeyboardEvent) => {
      const doel = event.target as HTMLElement | null
      if (doel?.tagName === 'INPUT' || doel?.tagName === 'TEXTAREA') return
      if (document.querySelector('dialog[open]')) return

      if (event.key === 'a' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        alles()
      }
      if (event.key === 'Escape') wis()
    }
    addEventListener('keydown', luister)
    return () => removeEventListener('keydown', luister)
  }, [alles, wis])

  return { gekozen, klik, alles, wis, kop, zet }
}
