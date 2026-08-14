import { eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { fileVersions } from '../db/schema.js'
import type { Storage } from '../storage/storage.js'
import { scanBuffer } from './clamav.js'
import { canExtract, extractText } from './extract.js'
import { canThumbnail, makeThumbnail } from './thumbnail.js'

/** Groter dan dit lezen we niet in het geheugen om te indexeren of te verkleinen. */
const MAX_IN_GEHEUGEN = 50 * 1024 * 1024

export type Verwerking = { indexed: boolean; thumbnail: boolean; scan: string }

export type VerwerkOpties = { clamavHost?: string | undefined }

async function lees(storage: Storage, key: string): Promise<Buffer> {
  const stukken: Buffer[] = []
  for await (const stuk of storage.read(key)) stukken.push(stuk as Buffer)
  return Buffer.concat(stukken)
}

/**
 * Naverwerking van een geuploade versie: tekst eruit halen om op te kunnen
 * zoeken, en een voorbeeldplaatje maken. Beide zijn optioneel; lukt het niet,
 * dan blijft het bestand gewoon bruikbaar.
 */
export async function verwerkVersie(
  db: Db,
  storage: Storage,
  versionId: string,
  opties: VerwerkOpties = {},
): Promise<Verwerking> {
  const [version] = await db.select().from(fileVersions).where(eq(fileVersions.id, versionId))
  if (!version) return { indexed: false, thumbnail: false, scan: 'geen' }

  const teGroot = version.size > MAX_IN_GEHEUGEN
  const werk = canExtract(version.mime) || canThumbnail(version.mime)
  const moetScannen = Boolean(opties.clamavHost) && version.scanStatus === 'pending'

  if (teGroot || (!werk && !moetScannen)) {
    await db
      .update(fileVersions)
      .set({ indexedAt: new Date() })
      .where(eq(fileVersions.id, versionId))
    return { indexed: false, thumbnail: false, scan: teGroot ? 'overgeslagen' : 'geen' }
  }

  const buffer = await lees(storage, version.storageKey)

  // Eerst scannen. Een besmet bestand wordt niet geindexeerd en krijgt geen
  // voorbeeldplaatje: dat zou het alsnog aanraakbaar maken.
  let scan = 'geen'
  if (moetScannen) {
    const uitslag = await scanBuffer(opties.clamavHost!, buffer)
    scan = uitslag
    if (uitslag !== 'onbekend') {
      await db
        .update(fileVersions)
        .set({ scanStatus: uitslag })
        .where(eq(fileVersions.id, versionId))
    }
    if (uitslag === 'infected') {
      await db
        .update(fileVersions)
        .set({ indexedAt: new Date(), textContent: null, hasThumbnail: false })
        .where(eq(fileVersions.id, versionId))
      return { indexed: false, thumbnail: false, scan }
    }
  }

  const tekst = canExtract(version.mime) ? await extractText(buffer, version.mime) : null
  const plaatje = canThumbnail(version.mime) ? await makeThumbnail(buffer, version.mime) : null
  if (plaatje) await storage.putThumbnail(version.id, plaatje)

  await db
    .update(fileVersions)
    .set({ textContent: tekst, indexedAt: new Date(), hasThumbnail: plaatje !== null })
    .where(eq(fileVersions.id, versionId))

  return { indexed: tekst !== null, thumbnail: plaatje !== null, scan }
}
