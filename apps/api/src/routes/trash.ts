import { atLeast, type PermissionLevel } from '@kluis/shared'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { loggedIn, onNode } from '../authz/policies.js'
import { nodes } from '../db/schema.js'
import { purgeSubtree } from '../files/purge.js'
import { conflict } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { Storage } from '../storage/storage.js'

const pick = (input: { params: { id: string } }) => input.params.id

/**
 * De prullenbak toont alleen de bovenkant van elke weggegooide tak: gooi je een
 * map weg, dan zie je die map en niet ook alles wat erin zat.
 *
 * Het recht per regel wordt in dezelfde query bepaald. De CTE `omhoog` loopt
 * vanaf elke weggegooide tak naar de wortel en onthoudt waar hij begon; de
 * dichtstbijzijnde voorouder met een toekenning wint, precies zoals
 * effectiveLevel dat voor een enkele knoop doet.
 */
const list = defineRoute({
  method: 'GET',
  url: '/api/trash',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rows = await app.db.execute<{
      id: string
      kind: 'folder' | 'file'
      name: string
      deleted_at: Date
      size: string | null
      level: PermissionLevel
    }>(sql`
      WITH RECURSIVE subject AS (
        SELECT 'user'::text AS kind, ${extra.user.id}::uuid AS id
        UNION ALL
        SELECT 'group', group_id FROM group_members WHERE user_id = ${extra.user.id}
      ),
      wortels AS (
        SELECT n.id, n.kind, n.name, n.deleted_at, n.current_version_id
          FROM nodes n
          LEFT JOIN nodes p ON p.id = n.parent_id
         WHERE n.deleted_at IS NOT NULL
           AND (p.id IS NULL OR p.deleted_at IS NULL)
         ORDER BY n.deleted_at DESC
         LIMIT 500
      ),
      omhoog AS (
        SELECT w.id AS start, w.id AS knoop, n.parent_id, 0 AS diepte
          FROM wortels w JOIN nodes n ON n.id = w.id
        UNION ALL
        SELECT o.start, p.id, p.parent_id, o.diepte + 1
          FROM omhoog o JOIN nodes p ON p.id = o.parent_id
      ),
      dichtstbij AS (
        SELECT DISTINCT ON (o.start) o.start, p.level
          FROM omhoog o
          JOIN permissions p ON p.node_id = o.knoop
          JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
         ORDER BY o.start, o.diepte,
                  CASE p.level WHEN 'manager' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC
      )
      SELECT w.id, w.kind, w.name, w.deleted_at, v.size::text AS size,
             ${extra.user.isAdmin ? sql`'manager'::text` : sql`d.level`} AS level
        FROM wortels w
        LEFT JOIN file_versions v ON v.id = w.current_version_id
        ${extra.user.isAdmin ? sql`LEFT JOIN` : sql`JOIN`} dichtstbij d ON d.start = w.id
       ORDER BY w.deleted_at DESC
    `)

    return {
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        size: row.size === null ? null : Number(row.size),
        deletedAt: row.deleted_at,
        canPurge: atLeast(row.level, 'manager'),
      })),
    }
  },
})

/**
 * Haalt een tak terug uit de prullenbak. Alleen als de map waar hij in stond er
 * nog is: teruggezet worden in iets wat zelf is weggegooid heeft geen zin, en
 * automatisch de hele keten terugzetten zou meer terugbrengen dan gevraagd.
 */
const restore = defineRoute({
  method: 'POST',
  url: '/api/trash/:id/restore',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick, { includeDeleted: true }),
  async handler({ extra, app, req }) {
    if (extra.node.deletedAt === null) return { ok: true }

    if (extra.node.parentId) {
      const [parent] = await app.db.select().from(nodes).where(eq(nodes.id, extra.node.parentId))
      if (!parent || parent.deletedAt !== null) {
        throw conflict('parent_gone', 'De map waar dit in stond staat zelf in de prullenbak')
      }
    }

    const teruggezet = await app.db.execute<{ id: string }>(sql`
      WITH RECURSIVE down AS (
        SELECT id FROM nodes WHERE id = ${extra.node.id}
        UNION ALL
        SELECT n.id FROM nodes n JOIN down d ON n.parent_id = d.id WHERE n.deleted_at IS NOT NULL
      )
      UPDATE nodes SET deleted_at = NULL, deleted_by = NULL
       WHERE id IN (SELECT id FROM down)
      RETURNING id
    `)

    await audit(app.db, req, {
      action: 'trash.restored',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { name: extra.node.name, nodes: teruggezet.length },
    })
    return { restored: teruggezet.length }
  },
})

/** Definitief weg, inclusief de bestanden op schijf. Alleen voor een manager. */
export function purgeRoute(storage: Storage): Route {
  return defineRoute({
    method: 'DELETE',
    url: '/api/trash/:id',
    params: z.object({ id: z.guid() }),
    policy: onNode('manager', pick, { includeDeleted: true }),
    async handler({ extra, app, req }) {
      if (extra.node.deletedAt === null) {
        throw conflict('not_trashed', 'Dit staat niet in de prullenbak')
      }

      const verwijderd = await purgeSubtree(app.db, storage, extra.node.id)
      await audit(app.db, req, {
        action: 'trash.purged',
        actorId: extra.user.id,
        detail: { name: extra.node.name, ...verwijderd },
      })
      return verwijderd
    },
  })
}

export const trashRoutes: Route[] = [list, restore]
