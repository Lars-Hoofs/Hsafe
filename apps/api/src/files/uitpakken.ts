import { Readable } from 'node:stream'
import { normalizeName } from '@kluis/shared'
import { Unzip, UnzipInflate } from 'fflate'
import { badRequest } from '../http/errors.js'

/**
 * Een zip uitpakken aan de serverkant.
 *
 * Een archief is invoer van buiten en kan met opzet vijandig zijn. Drie dingen
 * gaan hier mis als je ze niet afdekt:
 *
 *  1. Padnamen. Een entry die `../../etc/iets` heet hoort nergens terecht te
 *     komen. Namen worden hier per stuk gecontroleerd en alles wat omhoog wijst
 *     of absoluut is wordt geweigerd, niet stilzwijgend rechtgezet.
 *  2. Een zipbom. Een archief van veertig kilobyte kan tot vele gigabytes
 *     uitpakken. Er geldt daarom een harde grens op het totaal en op het aantal
 *     entries, en het uitpakken stopt zodra die geraakt wordt.
 *  3. Geheugen. Alles in een keer uitpakken zou het archief in ram zetten. Dit
 *     leest per entry en geeft hem meteen door.
 */
export const MAX_ENTRIES = 2000

export type UitgepakteEntry = { pad: string[]; naam: string; inhoud: Buffer }

/** Controleert een naam uit het archief en splitst hem in mapdelen. */
export function veiligPad(rauw: string): { pad: string[]; naam: string } | null {
  // Windows-archieven gebruiken backslashes; die tellen hier ook als scheiding.
  const delen = rauw.replace(/\\/g, '/').split('/').filter((deel) => deel !== '' && deel !== '.')

  if (rauw.startsWith('/') || /^[a-zA-Z]:/.test(rauw)) return null
  if (delen.some((deel) => deel === '..')) return null
  if (!delen.length) return null

  const naam = delen.pop()!
  try {
    return { pad: delen.map((deel) => normalizeName(deel)), naam: normalizeName(naam) }
  } catch {
    return null
  }
}

/**
 * Pakt een zip uit en roept `perEntry` aan voor elk bestand erin. Mappen in het
 * archief komen niet als entry langs; ze ontstaan uit de paden van de bestanden.
 */
export async function pakUit(
  bron: Readable,
  maxTotaal: number,
  perEntry: (entry: UitgepakteEntry) => Promise<void>,
): Promise<{ bestanden: number; bytes: number }> {
  let bestanden = 0
  let bytes = 0
  const wachtrij: Promise<void>[] = []
  let mislukking: Error | null = null

  await new Promise<void>((klaar, mis) => {
    const zip = new Unzip((stroom) => {
      if (mislukking) return

      // Mappen staan in een zip als entry met een afsluitende schuine streep.
      if (stroom.name.endsWith('/') || stroom.name.endsWith('\\')) return

      const plek = veiligPad(stroom.name)
      if (!plek) {
        mislukking = badRequest(
          'onveilige_naam',
          `Het archief bevat een naam die niet kan: ${stroom.name}`,
        )
        return
      }

      if (++bestanden > MAX_ENTRIES) {
        mislukking = badRequest(
          'te_veel',
          `Dit archief bevat meer dan ${MAX_ENTRIES} bestanden; pak het lokaal uit.`,
        )
        return
      }

      const stukken: Uint8Array[] = []
      stroom.ondata = (fout, blok, laatste) => {
        if (fout) {
          mislukking = badRequest('kapot_archief', 'Dit archief kan niet gelezen worden')
          return
        }
        bytes += blok.length
        if (bytes > maxTotaal) {
          mislukking = badRequest(
            'te_groot',
            'Uitgepakt is dit archief groter dan hier is toegestaan',
          )
          return
        }
        stukken.push(blok)
        if (laatste) {
          wachtrij.push(
            perEntry({ pad: plek.pad, naam: plek.naam, inhoud: Buffer.concat(stukken) }),
          )
        }
      }
      stroom.start()
    })
    zip.register(UnzipInflate)

    bron.on('data', (blok: Buffer) => {
      if (mislukking) return
      zip.push(new Uint8Array(blok), false)
    })
    bron.on('end', () => {
      if (!mislukking) zip.push(new Uint8Array(0), true)
      klaar()
    })
    bron.on('error', mis)
  })

  if (mislukking) throw mislukking
  await Promise.all(wachtrij)
  return { bestanden, bytes }
}
