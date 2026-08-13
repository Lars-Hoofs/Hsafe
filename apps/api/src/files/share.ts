import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { safeEqual } from '../auth/tokens.js'
import type { Db } from '../db/client.js'
import { nodes, shareLinks } from '../db/schema.js'
import { notFound } from '../http/errors.js'
import { isDescendant } from './tree.js'

export type ResolvedShare = {
  share: typeof shareLinks.$inferSelect
  node: typeof nodes.$inferSelect
}

/**
 * Zoekt de link op bij een token en controleert of hij nog geldig is.
 *
 * Alles wat "deze link doet het niet" betekent geeft 404, of dat nu komt door
 * een verkeerd token, een intrekking, een vervaldatum of een bereikte
 * downloadlimiet. Anders vertelt het antwoord aan wie het token raadt precies
 * hoe dicht hij erbij zat.
 */
export async function resolveShare(db: Db, tokenHash: string): Promise<ResolvedShare> {
  const [row] = await db
    .select({ share: shareLinks, node: nodes })
    .from(shareLinks)
    .innerJoin(nodes, eq(nodes.id, shareLinks.nodeId))
    .where(eq(shareLinks.tokenHash, tokenHash))
    .limit(1)

  if (!row) throw notFound('Deze link bestaat niet of doet het niet meer')

  const { share, node } = row
  const verlopen = share.expiresAt !== null && share.expiresAt.getTime() < Date.now()
  const opgebruikt = share.maxDownloads !== null && share.downloads >= share.maxDownloads

  if (share.revokedAt !== null || verlopen || opgebruikt || node.deletedAt !== null) {
    throw notFound('Deze link bestaat niet of doet het niet meer')
  }

  return { share, node }
}

const GRANT_TTL_SECONDS = 1800

/**
 * Bewijs dat het wachtwoord van een link is ingevuld. Kortlevend en gebonden
 * aan deze ene link, zodat het niets zegt over andere links.
 */
export function signGrant(shareId: string, secret: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + GRANT_TTL_SECONDS
  const payload = `${shareId}.${expires}`
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
}

export function verifyGrant(
  grant: string | undefined,
  shareId: string,
  secret: string,
  now = Date.now(),
): boolean {
  if (!grant) return false
  const parts = grant.split('.')
  if (parts.length !== 3) return false

  const [id, expires, signature] = parts as [string, string, string]
  if (id !== shareId) return false
  if (Number(expires) * 1000 < now) return false

  const verwacht = createHmac('sha256', secret).update(`${id}.${expires}`).digest('base64url')
  return safeEqual(signature, verwacht)
}

/**
 * Mag deze knoop via deze link benaderd worden? Bij een gedeeld bestand alleen
 * dat bestand, bij een gedeelde map alles eronder. Zonder deze controle is elk
 * deelbaar bestand een sleutel tot de hele kluis.
 */
export async function withinShare(
  db: Db,
  share: ResolvedShare,
  nodeId: string,
): Promise<typeof nodes.$inferSelect> {
  const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId)).limit(1)
  if (!node || node.deletedAt !== null) throw notFound()

  if (node.id !== share.node.id) {
    if (share.node.kind !== 'folder') throw notFound()
    if (!(await isDescendant(db, node.id, share.node.id))) throw notFound()
  }
  return node
}
