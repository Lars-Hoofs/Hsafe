import { sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'

export type Verbruik = {
  used: number
  quota: number
  /** Nul betekent onbeperkt. */
  unlimited: boolean
}

/**
 * Wat een gebruiker in gebruik heeft.
 *
 * Elke opslagsleutel telt een keer per gebruiker: een kopie wijst naar dezelfde
 * bytes als het origineel, dus daarvoor twee keer rekenen zou betekenen dat je
 * betaalt voor een verwijzing in plaats van voor ruimte. Versies tellen wel
 * apart, want die zijn echt extra bytes.
 */
export async function verbruikVan(db: Db, userId: string): Promise<number> {
  const rows = await db.execute<{ bytes: string }>(sql`
    SELECT coalesce(sum(size), 0)::text AS bytes
      FROM (
        SELECT DISTINCT ON (storage_key) storage_key, size
          FROM file_versions
         WHERE created_by = ${userId}
      ) AS uniek
  `)
  return Number(rows[0]?.bytes ?? 0)
}

export async function quotaVan(db: Db, userId: string, standaard: number): Promise<number> {
  const rows = await db.execute<{ quota_bytes: string | null }>(
    sql`SELECT quota_bytes FROM users WHERE id = ${userId}`,
  )
  const eigen = rows[0]?.quota_bytes
  return eigen === null || eigen === undefined ? standaard : Number(eigen)
}

export async function ruimteVan(db: Db, userId: string, standaard: number): Promise<Verbruik> {
  const [used, quota] = await Promise.all([
    verbruikVan(db, userId),
    quotaVan(db, userId, standaard),
  ])
  return { used, quota, unlimited: quota === 0 }
}

/** Past deze upload er nog bij? */
export async function pastErnog(
  db: Db,
  userId: string,
  bytes: number,
  standaard: number,
): Promise<boolean> {
  const ruimte = await ruimteVan(db, userId, standaard)
  return ruimte.unlimited || ruimte.used + bytes <= ruimte.quota
}
