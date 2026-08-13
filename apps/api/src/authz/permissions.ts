import { sql } from 'drizzle-orm'
import { atLeast, type PermissionLevel } from '@kluis/shared'
import type { Db } from '../db/client.js'
import { forbidden, notFound } from '../http/errors.js'

export type Actor = {
  id: string
  isAdmin: boolean
}

/**
 * Het effectieve recht van een gebruiker op een knoop.
 *
 * Regels, in deze volgorde:
 *  1. Een beheerder heeft overal `manager`.
 *  2. Loop van de knoop omhoog naar de wortel. De dichtstbijzijnde voorouder
 *     (de knoop zelf meegerekend) met een toekenning die op deze gebruiker
 *     slaat, bepaalt het recht. Een toekenning dieper in de boom vervangt dus
 *     de geerfde toekenning en stapelt er niet bovenop.
 *  3. Staan er op die voorouder meerdere toekenningen (bijvoorbeeld een directe
 *     en een via een groep), dan wint de hoogste.
 *
 * Geen enkele toekenning gevonden betekent geen toegang: `null`.
 */
export async function effectiveLevel(
  db: Db,
  actor: Actor,
  nodeId: string,
): Promise<PermissionLevel | null> {
  if (actor.isAdmin) return 'manager'

  const rows = await db.execute<{ level: PermissionLevel }>(sql`
    WITH RECURSIVE chain AS (
      SELECT id, parent_id, 0 AS depth
        FROM nodes
       WHERE id = ${nodeId}
      UNION ALL
      SELECT n.id, n.parent_id, c.depth + 1
        FROM nodes n
        JOIN chain c ON n.id = c.parent_id
    ),
    subject AS (
      SELECT 'user'::text AS kind, ${actor.id}::uuid AS id
      UNION ALL
      SELECT 'group', group_id FROM group_members WHERE user_id = ${actor.id}
    ),
    matched AS (
      SELECT c.depth, p.level
        FROM chain c
        JOIN permissions p ON p.node_id = c.id
        JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
    )
    SELECT level
      FROM matched
     WHERE depth = (SELECT min(depth) FROM matched)
     ORDER BY CASE level WHEN 'manager' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC
     LIMIT 1
  `)

  return rows[0]?.level ?? null
}

/**
 * Toetst een recht en gooit anders. Een gebruiker zonder enig recht krijgt 404
 * in plaats van 403: een 403 zou bevestigen dat de knoop bestaat.
 */
export async function requireLevel(
  db: Db,
  actor: Actor,
  nodeId: string,
  required: PermissionLevel,
): Promise<PermissionLevel> {
  const level = await effectiveLevel(db, actor, nodeId)
  if (level === null) throw notFound()
  if (!atLeast(level, required)) throw forbidden(`Hiervoor is ${required} nodig`)
  return level
}

/**
 * Ligt deze knoop op weg naar iets waar de gebruiker wel recht op heeft?
 *
 * Zonder dit zou een map die diep in de boom met je gedeeld is onbereikbaar
 * zijn: je mag hem wel openen, maar niet zijn voorouders. Een doorgangsmap
 * toont alleen de kinderen die verder naar beneden leiden, niets anders.
 */
export async function isPassthrough(db: Db, actor: Actor, nodeId: string): Promise<boolean> {
  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE subject AS (
      SELECT 'user'::text AS kind, ${actor.id}::uuid AS id
      UNION ALL
      SELECT 'group', group_id FROM group_members WHERE user_id = ${actor.id}
    ),
    granted AS (
      SELECT DISTINCT p.node_id
        FROM permissions p
        JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
    ),
    reachable AS (
      SELECT n.id, n.parent_id FROM nodes n WHERE n.id IN (SELECT node_id FROM granted)
      UNION
      SELECT n.id, n.parent_id FROM nodes n JOIN reachable r ON n.id = r.parent_id
    )
    SELECT id FROM reachable WHERE id = ${nodeId} LIMIT 1
  `)
  return rows.length > 0
}

/**
 * Het recht waarmee een map geopend mag worden. Null betekent doorgangsmap.
 * Gooit 404 als de gebruiker er helemaal niets te zoeken heeft.
 */
export async function browseLevel(
  db: Db,
  actor: Actor,
  nodeId: string,
): Promise<PermissionLevel | null> {
  const level = await effectiveLevel(db, actor, nodeId)
  if (level !== null) return level
  if (await isPassthrough(db, actor, nodeId)) return null
  throw notFound()
}
