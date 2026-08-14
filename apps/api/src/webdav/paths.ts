import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { nodes, ROOT_NODE_ID } from '../db/schema.js'

export type NodeRow = typeof nodes.$inferSelect

export const DAV_ROOT = '/dav'

/**
 * Splitst een WebDAV-pad in losse namen. Geeft null als het pad niet deugt.
 *
 * Bewust op de ruwe tekst en niet via de URL-klasse: die vouwt `..` stilletjes
 * op, en dan zie je niet meer wat de client bedoelde. Elke naam wordt hierna
 * los opgezocht in de database en nooit aan elkaar geplakt tot een pad op
 * schijf, dus een naam kan sowieso nergens uit ontsnappen; hem hier weigeren
 * scheelt alleen verwarring.
 */
export function splitPath(url: string): string[] | null {
  const pad = url.split('?')[0]!
  if (pad !== DAV_ROOT && !pad.startsWith(`${DAV_ROOT}/`)) return null

  const delen = pad
    .slice(DAV_ROOT.length)
    .split('/')
    .filter((deel) => deel !== '')
    .map((deel) => decodeURIComponent(deel))

  if (delen.some((deel) => deel === '.' || deel === '..' || deel.includes('/'))) return null
  return delen
}

export function davHref(segments: string[], isFolder: boolean): string {
  const pad = segments.map((deel) => encodeURIComponent(deel)).join('/')
  return `${DAV_ROOT}${pad ? `/${pad}` : ''}${isFolder ? '/' : ''}`
}

/** Loopt het pad af vanaf de wortel. Geeft null als er onderweg iets ontbreekt. */
export async function resolvePath(db: Db, segments: string[]): Promise<NodeRow | null> {
  let huidige: NodeRow | undefined = (
    await db.select().from(nodes).where(eq(nodes.id, ROOT_NODE_ID)).limit(1)
  )[0]

  for (const naam of segments) {
    if (!huidige || huidige.kind !== 'folder') return null
    huidige = (
      await db
        .select()
        .from(nodes)
        .where(and(eq(nodes.parentId, huidige.id), eq(nodes.name, naam), isNull(nodes.deletedAt)))
        .limit(1)
    )[0]
  }

  return huidige ?? null
}
