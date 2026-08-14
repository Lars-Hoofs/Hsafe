import { useCallback, useEffect, useRef, useState } from 'react'
import * as tus from 'tus-js-client'

export type BijConflict = 'versie' | 'hernoemen' | 'overslaan'

export type Taak = {
  id: string
  naam: string
  bytes: number
  gedaan: number
  staat: 'wacht' | 'bezig' | 'gepauzeerd' | 'klaar' | 'mislukt'
  fout?: string
}

type Lopend = { upload: tus.Upload; taak: Taak }

const SLEUTEL = 'kluis.uploads'

/**
 * De uploadwachtrij.
 *
 * tus houdt zelf bij hoever een upload is en kan verder waar hij bleef; dit
 * bewaart alleen welke uploads er liepen, zodat je na het sluiten van de
 * browser terugziet dat er iets half af is en hem kunt hervatten. De inhoud
 * zelf komt van de schijf van de gebruiker en kan niet bewaard worden, dus
 * hervatten na een herstart vraagt om het bestand opnieuw aan te wijzen; dat
 * staat ook zo in de melding.
 */
export function useUploads(onKlaar: () => void) {
  const [taken, setTaken] = useState<Taak[]>([])
  const lopend = useRef(new Map<string, Lopend>())
  const [onderbroken, setOnderbroken] = useState<{ naam: string }[]>([])

  useEffect(() => {
    const bewaard = localStorage.getItem(SLEUTEL)
    if (bewaard) setOnderbroken(JSON.parse(bewaard) as { naam: string }[])
  }, [])

  const bewaar = useCallback(() => {
    const half = [...lopend.current.values()]
      .filter(({ taak }) => taak.staat === 'bezig' || taak.staat === 'gepauzeerd')
      .map(({ taak }) => ({ naam: taak.naam }))
    if (half.length) localStorage.setItem(SLEUTEL, JSON.stringify(half))
    else localStorage.removeItem(SLEUTEL)
  }, [])

  const werkBij = useCallback(
    (id: string, verandering: Partial<Taak>) => {
      setTaken((oud) => oud.map((taak) => (taak.id === id ? { ...taak, ...verandering } : taak)))
      const item = lopend.current.get(id)
      if (item) Object.assign(item.taak, verandering)
      bewaar()
    },
    [bewaar],
  )

  const start = useCallback(
    (
      bestanden: { bestand: File; doelId: string }[],
      conflict: BijConflict,
    ) => {
      const nieuw: Taak[] = bestanden.map(({ bestand }, index) => ({
        id: `${Date.now()}-${index}-${bestand.name}`,
        naam: bestand.name,
        bytes: bestand.size,
        gedaan: 0,
        staat: 'wacht',
      }))
      setTaken((oud) => [...oud, ...nieuw])

      bestanden.forEach(({ bestand, doelId }, index) => {
        const taak = nieuw[index]!
        const upload = new tus.Upload(bestand, {
          endpoint: '/api/uploads',
          retryDelays: [0, 1000, 3000, 5000],
          // tus kan een onderbroken upload alleen hervatten als hij de
          // vingerafdruk terugvindt; die bewaart de bibliotheek zelf.
          storeFingerprintForResuming: true,
          removeFingerprintOnSuccess: true,
          metadata: {
            parentId: doelId,
            filename: bestand.name,
            filetype: bestand.type || 'application/octet-stream',
            conflict,
          },
          onProgress: (gedaan) => werkBij(taak.id, { gedaan, staat: 'bezig' }),
          onError: (probleem) =>
            werkBij(taak.id, { staat: 'mislukt', fout: probleem.message }),
          onSuccess: () => {
            werkBij(taak.id, { staat: 'klaar', gedaan: taak.bytes })
            lopend.current.delete(taak.id)
            if (![...lopend.current.values()].some((l) => l.taak.staat === 'bezig')) onKlaar()
          },
        })

        lopend.current.set(taak.id, { upload, taak })
        upload.start()
      })
    },
    [onKlaar, werkBij],
  )

  const pauzeer = useCallback(
    (id: string) => {
      void lopend.current.get(id)?.upload.abort()
      werkBij(id, { staat: 'gepauzeerd' })
    },
    [werkBij],
  )

  const hervat = useCallback(
    (id: string) => {
      lopend.current.get(id)?.upload.start()
      werkBij(id, { staat: 'bezig' })
    },
    [werkBij],
  )

  const staak = useCallback((id: string) => {
    void lopend.current.get(id)?.upload.abort(true)
    lopend.current.delete(id)
    setTaken((oud) => oud.filter((taak) => taak.id !== id))
  }, [])

  const ruimOp = useCallback(() => {
    setTaken((oud) => oud.filter((taak) => taak.staat !== 'klaar'))
  }, [])

  const vergeetOnderbroken = useCallback(() => {
    localStorage.removeItem(SLEUTEL)
    setOnderbroken([])
  }, [])

  return { taken, start, pauzeer, hervat, staak, ruimOp, onderbroken, vergeetOnderbroken }
}
