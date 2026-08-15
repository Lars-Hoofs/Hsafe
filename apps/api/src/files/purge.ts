import { sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { forbidden } from '../http/errors.js'
import type { Storage } from '../storage/storage.js'

export type PurgeResult = { nodes: number; blobs: number }

/**
 * Verwijdert de blobs waar geen enkele versie meer naar wijst.
 *
 * Dat kan pas nadat de databaserijen weg zijn, en het moet met een telling:
 * een kopie van een bestand deelt de opslagsleutel met het origineel, dus de
 * sleutel van een verwijderde versie kan nog gewoon in gebruik zijn.
 */
async function removeOrphanedBlobs(db: Db, storage: Storage, keys: string[]): Promise<number> {
  if (!keys.length) return 0

  const nogInGebruik = new Set(
    (
      await db.execute<{ storage_key: string }>(
        sql`SELECT storage_key FROM file_versions WHERE storage_key = ANY(${sql.param(keys)}::uuid[])`,
      )
    ).map((row) => row.storage_key),
  )

  let verwijderd = 0
  for (const key of new Set(keys)) {
    if (nogInGebruik.has(key)) continue
    await storage.remove(key)
    verwijderd++
  }
  return verwijderd
}

/** Gooit een tak definitief weg: knopen, versies en de inhoud op schijf. */
/** Ligt er ergens in deze tak nog een bewaartermijn? */
export async function bewaartermijnIn(db: Db, nodeId: string): Promise<Date | null> {
  // db.execute levert de tijdstempel als tekst; alleen een select via het
  // schema zet hem om. Hier dus met de hand.
  const [rij] = await db.execute<{ tot: string }>(sql`
    WITH RECURSIVE omlaag AS (
      SELECT id, retain_until FROM nodes WHERE id = ${nodeId}
      UNION ALL
      SELECT k.id, k.retain_until FROM nodes k JOIN omlaag o ON k.parent_id = o.id
    )
    SELECT retain_until AS tot FROM omlaag
     WHERE retain_until IS NOT NULL AND retain_until > now()
     ORDER BY retain_until DESC LIMIT 1
  `)
  return rij?.tot ? new Date(rij.tot) : null
}

export async function purgeSubtree(db: Db, storage: Storage, nodeId: string): Promise<PurgeResult> {
  const tot = await bewaartermijnIn(db, nodeId)
  if (tot) {
    throw forbidden(
      `Hier ligt een bewaartermijn op tot ${tot.toLocaleDateString('nl-NL')}; definitief verwijderen kan pas daarna`,
    )
  }

  const keys = (
    await db.execute<{ storage_key: string }>(sql`
      WITH RECURSIVE down AS (
        SELECT id FROM nodes WHERE id = ${nodeId}
        UNION ALL
        SELECT n.id FROM nodes n JOIN down d ON n.parent_id = d.id
      )
      SELECT v.storage_key FROM file_versions v WHERE v.node_id IN (SELECT id FROM down)
    `)
  ).map((row) => row.storage_key)

  // De boom van onderaf leeghalen: parent_id staat op ON DELETE RESTRICT, dus
  // een kind moet weg voor zijn ouder.
  const nodes = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE down AS (
      SELECT id, 0 AS diepte FROM nodes WHERE id = ${nodeId}
      UNION ALL
      SELECT n.id, d.diepte + 1 FROM nodes n JOIN down d ON n.parent_id = d.id
    ),
    volgorde AS (SELECT id FROM down ORDER BY diepte DESC)
    DELETE FROM nodes WHERE id IN (SELECT id FROM volgorde) RETURNING id
  `)

  return { nodes: nodes.length, blobs: await removeOrphanedBlobs(db, storage, keys) }
}

/** Leegt wat langer dan `days` dagen in de prullenbak staat. */
export async function purgeExpiredTrash(
  db: Db,
  storage: Storage,
  days: number,
): Promise<PurgeResult> {
  const wortels = await db.execute<{ id: string }>(sql`
    SELECT n.id
      FROM nodes n
      LEFT JOIN nodes p ON p.id = n.parent_id
     WHERE n.deleted_at IS NOT NULL
       AND (p.id IS NULL OR p.deleted_at IS NULL)
       AND n.deleted_at < now() - make_interval(days => ${days})
  `)

  const totaal: PurgeResult = { nodes: 0, blobs: 0 }
  for (const wortel of wortels) {
    // Wat onder een bewaartermijn valt blijft staan tot die afloopt. Dat
    // vooraf overslaan en niet erop stuklopen: een enkel vastgehouden mapje
    // hoort de nachtelijke opruiming niet te laten mislukken.
    if (await bewaartermijnIn(db, wortel.id)) continue

    const resultaat = await purgeSubtree(db, storage, wortel.id)
    totaal.nodes += resultaat.nodes
    totaal.blobs += resultaat.blobs
  }
  return totaal
}

/**
 * Ruimt oude versies op: bewaar er hooguit `keepCount` per bestand en niets
 * ouder dan `keepDays`. De huidige versie blijft altijd staan, hoe oud ook.
 */
export async function pruneVersions(
  db: Db,
  storage: Storage,
  keepCount: number,
  keepDays: number,
): Promise<{ versions: number; blobs: number }> {
  const overbodig = await db.execute<{ id: string; storage_key: string }>(sql`
    WITH genummerd AS (
      SELECT v.id, v.storage_key, v.created_at,
             row_number() OVER (PARTITION BY v.node_id ORDER BY v.version DESC) AS rang
        FROM file_versions v
        JOIN nodes n ON n.id = v.node_id
       WHERE n.current_version_id IS DISTINCT FROM v.id
         -- Een vastgezette versie blijft staan, hoe oud hij ook wordt.
         AND v.pinned = false
    )
    DELETE FROM file_versions
     WHERE id IN (
       SELECT id FROM genummerd
        WHERE rang > ${keepCount}
           OR created_at < now() - make_interval(days => ${keepDays})
     )
    RETURNING id, storage_key
  `)

  const blobs = await removeOrphanedBlobs(
    db,
    storage,
    overbodig.map((row) => row.storage_key),
  )
  return { versions: overbodig.length, blobs }
}
