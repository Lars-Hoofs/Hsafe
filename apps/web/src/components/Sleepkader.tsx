import { useEffect, useRef, useState } from 'react'

type Props = {
  /** Het element waarbinnen gesleept mag worden. */
  vlak: React.RefObject<HTMLElement | null>
  /** Levert per rij het id en zijn plek op het scherm. */
  rijen: () => { id: string; kader: DOMRect }[]
  onSelectie: (ids: string[], erbij: boolean) => void
}

const DREMPEL = 6

/**
 * Slepen over de lijst om er een blok uit te kiezen.
 *
 * Begint pas na een paar pixels beweging, anders zou elke gewone klik als een
 * miniem kadertje eindigen en de selectie wissen. Slepen dat op een knop of een
 * link begint laten we met rust: daar wil je klikken, niet selecteren.
 */
export function Sleepkader({ vlak, rijen, onSelectie }: Props) {
  const [kader, setKader] = useState<DOMRect | null>(null)
  const start = useRef<{ x: number; y: number; erbij: boolean } | null>(null)

  useEffect(() => {
    const element = vlak.current
    if (!element) return

    const omlaag = (event: PointerEvent) => {
      if (event.button !== 0) return
      const doel = event.target as HTMLElement
      if (doel.closest('button, a, input, label')) return
      start.current = { x: event.clientX, y: event.clientY, erbij: event.metaKey || event.ctrlKey }
    }

    const beweeg = (event: PointerEvent) => {
      const begin = start.current
      if (!begin) return

      const breedte = Math.abs(event.clientX - begin.x)
      const hoogte = Math.abs(event.clientY - begin.y)
      if (!kader && breedte < DREMPEL && hoogte < DREMPEL) return

      const nieuw = new DOMRect(
        Math.min(begin.x, event.clientX),
        Math.min(begin.y, event.clientY),
        breedte,
        hoogte,
      )
      setKader(nieuw)

      const geraakt = rijen()
        .filter(
          (rij) =>
            rij.kader.left < nieuw.right &&
            rij.kader.right > nieuw.left &&
            rij.kader.top < nieuw.bottom &&
            rij.kader.bottom > nieuw.top,
        )
        .map((rij) => rij.id)
      onSelectie(geraakt, begin.erbij)
    }

    const omhoog = () => {
      start.current = null
      setKader(null)
    }

    element.addEventListener('pointerdown', omlaag)
    addEventListener('pointermove', beweeg)
    addEventListener('pointerup', omhoog)
    return () => {
      element.removeEventListener('pointerdown', omlaag)
      removeEventListener('pointermove', beweeg)
      removeEventListener('pointerup', omhoog)
    }
  }, [vlak, rijen, onSelectie, kader])

  if (!kader) return null
  return (
    <div
      className="sleepkader"
      style={{ left: kader.left, top: kader.top, width: kader.width, height: kader.height }}
    />
  )
}
