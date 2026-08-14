import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'

/**
 * Gooit uploads weg die nooit zijn afgemaakt.
 *
 * tus laat een halve upload op schijf staan als de browser wegvalt. Niemand
 * mist die brokken, maar ze vullen wel de schijf. Alles wat een dag niet is
 * aangeraakt kan weg; een upload die nog loopt wordt continu geschreven en
 * heeft dus een verse mtime.
 */
export async function opruimenHalveUploads(
  storagePath: string,
  ouderDanUren = 24,
): Promise<number> {
  const incoming = join(storagePath, 'incoming')
  const grens = Date.now() - ouderDanUren * 60 * 60 * 1000

  let bestanden: string[]
  try {
    bestanden = await readdir(incoming)
  } catch {
    return 0
  }

  let verwijderd = 0
  for (const naam of bestanden) {
    const pad = join(incoming, naam)
    const info = await stat(pad).catch(() => null)
    if (!info?.isFile() || info.mtimeMs > grens) continue
    await rm(pad, { force: true })
    verwijderd++
  }
  return verwijderd
}

/** Sessies die zijn verlopen of ingetrokken hoeven niet te blijven staan. */
export async function opruimenSessies(db: Db, bewaarDagen = 30): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    DELETE FROM sessions
     WHERE expires_at < now() - make_interval(days => ${bewaarDagen})
        OR (revoked_at IS NOT NULL AND revoked_at < now() - make_interval(days => ${bewaarDagen}))
    RETURNING id
  `)
  return rows.length
}

/**
 * Snoeit de audit log, maar alleen als er een bewaartermijn is ingesteld.
 * Standaard is dat niet zo: een audit log die vanzelf verdwijnt is precies wat
 * je niet wilt als je achteraf moet uitzoeken wat er gebeurd is.
 */
export async function opruimenAuditLog(db: Db, bewaarDagen: number): Promise<number> {
  if (bewaarDagen <= 0) return 0

  const rows = await db.execute<{ id: string }>(sql`
    DELETE FROM audit_log WHERE at < now() - make_interval(days => ${bewaarDagen}) RETURNING id
  `)
  return rows.length
}
