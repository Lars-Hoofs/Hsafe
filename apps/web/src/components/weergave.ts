import { useCallback, useEffect, useState } from 'react'
import type { Entry } from '../api.js'

export type Modus = 'lijst' | 'compact' | 'raster' | 'galerij' | 'kolommen'
export type Sorteer = 'naam' | 'grootte' | 'datum' | 'type' | 'eigenaar'

export type Kolom = 'toegang' | 'grootte' | 'gewijzigd' | 'eigenaar' | 'labels'

export const KOLOMMEN: { sleutel: Kolom; naam: string }[] = [
  { sleutel: 'toegang', naam: 'Toegang' },
  { sleutel: 'grootte', naam: 'Grootte' },
  { sleutel: 'gewijzigd', naam: 'Gewijzigd' },
  { sleutel: 'eigenaar', naam: 'Eigenaar' },
  { sleutel: 'labels', naam: 'Labels' },
]

export type Voorkeur = {
  modus: Modus
  sorteer: Sorteer
  oplopend: boolean
  /** Mappen boven de bestanden houden in plaats van ze mee te sorteren. */
  mappenBoven: boolean
  kolommen: Kolom[]
  breedtes: Partial<Record<Kolom, number>>
}

const STANDAARD: Voorkeur = {
  modus: 'lijst',
  sorteer: 'naam',
  oplopend: true,
  mappenBoven: true,
  kolommen: ['toegang', 'grootte', 'gewijzigd'],
  breedtes: {},
}

const sleutelVoor = (folderId: string) => `kluis.weergave.${folderId}`
const ALGEMEEN = 'kluis.weergave'

function lees(sleutel: string): Partial<Voorkeur> | null {
  const rauw = localStorage.getItem(sleutel)
  if (!rauw) return null
  const gelezen: unknown = JSON.parse(rauw)
  return typeof gelezen === 'object' && gelezen !== null ? (gelezen as Partial<Voorkeur>) : null
}

/**
 * De weergavekeuze, per map onthouden.
 *
 * Per map en niet globaal, want de map met scans wil je als raster en de map
 * met contracten als lijst; een globale schakelaar zou je die keuze elke keer
 * opnieuw laten maken. Heeft een map nog geen eigen keuze, dan geldt wat je het
 * laatst algemeen instelde, en anders het standaardgedrag.
 */
export function useWeergave(folderId: string, kinderen: Entry[]) {
  const [voorkeur, setVoorkeur] = useState<Voorkeur>(STANDAARD)
  const [eigenKeuze, setEigenKeuze] = useState(false)

  useEffect(() => {
    const perMap = lees(sleutelVoor(folderId))
    setEigenKeuze(perMap !== null)
    setVoorkeur({ ...STANDAARD, ...lees(ALGEMEEN), ...perMap })
  }, [folderId])

  const zet = useCallback(
    (verandering: Partial<Voorkeur>) => {
      setVoorkeur((oud) => {
        const nieuw = { ...oud, ...verandering }
        localStorage.setItem(sleutelVoor(folderId), JSON.stringify(nieuw))
        // De modus zelf geldt ook als vertrekpunt voor mappen die nog geen
        // eigen keuze hebben; de kolombreedtes van deze map niet.
        localStorage.setItem(
          ALGEMEEN,
          JSON.stringify({
            modus: nieuw.modus,
            sorteer: nieuw.sorteer,
            oplopend: nieuw.oplopend,
            mappenBoven: nieuw.mappenBoven,
            kolommen: nieuw.kolommen,
          }),
        )
        return nieuw
      })
      setEigenKeuze(true)
    },
    [folderId],
  )

  /**
   * Een map die vooral uit foto's bestaat opent als galerij, tenzij je voor
   * deze map zelf iets gekozen hebt. Een lijst met bestandsnamen zegt bij
   * foto's niets; de plaatjes zelf wel.
   */
  const afbeeldingen = kinderen.filter((kind) => kind.mime?.startsWith('image/')).length
  const bestanden = kinderen.filter((kind) => kind.kind === 'file').length
  const modus: Modus =
    !eigenKeuze && bestanden >= 4 && afbeeldingen > bestanden / 2 ? 'galerij' : voorkeur.modus

  return { voorkeur: { ...voorkeur, modus }, zet, eigenKeuze }
}

const typeVan = (entry: Entry) => {
  const punt = entry.name.lastIndexOf('.')
  return punt > 0 ? entry.name.slice(punt + 1).toLowerCase() : ''
}

/** Sorteert de lijst volgens de voorkeur, met mappen bovenaan als dat aanstaat. */
export function sorteer(kinderen: Entry[], voorkeur: Voorkeur): Entry[] {
  const richting = voorkeur.oplopend ? 1 : -1
  const namen = new Intl.Collator('nl', { numeric: true, sensitivity: 'base' })

  return [...kinderen].sort((a, b) => {
    if (voorkeur.mappenBoven && a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1

    switch (voorkeur.sorteer) {
      case 'grootte':
        return ((a.size ?? -1) - (b.size ?? -1)) * richting
      case 'datum':
        return (Date.parse(a.updatedAt) - Date.parse(b.updatedAt)) * richting
      case 'type':
        return (namen.compare(typeVan(a), typeVan(b)) || namen.compare(a.name, b.name)) * richting
      case 'eigenaar':
        return (
          (namen.compare(a.owner ?? '', b.owner ?? '') || namen.compare(a.name, b.name)) * richting
        )
      default:
        return namen.compare(a.name, b.name) * richting
    }
  })
}
