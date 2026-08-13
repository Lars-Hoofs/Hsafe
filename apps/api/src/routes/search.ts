import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { loggedIn, onNode } from '../authz/policies.js'
import { fileVersions } from '../db/schema.js'
import { eq } from 'drizzle-orm'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { Db } from '../db/client.js'
import type { Storage } from '../storage/storage.js'

type Treffer = {
  id: string
  kind: 'folder' | 'file'
  name: string
  parent_id: string | null
  size: string | null
  mime: string | null
  updated_at: Date
  fragment: string | null
}

/**
 * Zoekt op naam, pad en inhoud, en toont alleen wat de zoeker mag zien.
 *
 * De zichtbaarheid komt uit dezelfde regel als elders: je ziet een knoop als
 * een voorouder ervan (of hij zelf) een toekenning voor je heeft. Dat is hier
 * een recursieve CTE die vanaf de toegekende knopen naar beneden loopt, zodat
 * het filteren in de database gebeurt en niet achteraf op de resultaten.
 */
const search = defineRoute({
  method: 'GET',
  url: '/api/search',
  policy: loggedIn,
  query: z.object({
    q: z.string().min(2).max(200),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }),
  async handler({ input, extra, app }) {
    const term = input.query.q.trim()
    if (!term) throw badRequest('empty_query', 'Geef iets om op te zoeken')

    const patroon = `%${term.replace(/[%_\\]/g, (teken) => `\\${teken}`)}%`

    const zichtbaar = extra.user.isAdmin
      ? sql`SELECT id FROM nodes`
      : sql`
          SELECT id FROM nodes WHERE id IN (SELECT node_id FROM granted)
          UNION
          SELECT n.id FROM nodes n JOIN zichtbaar z ON n.parent_id = z.id
        `

    const rows = await app.db.execute<Treffer>(sql`
      WITH RECURSIVE subject AS (
        SELECT 'user'::text AS kind, ${extra.user.id}::uuid AS id
        UNION ALL
        SELECT 'group', group_id FROM group_members WHERE user_id = ${extra.user.id}
      ),
      granted AS (
        SELECT DISTINCT p.node_id
          FROM permissions p
          JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
      ),
      zichtbaar AS (${zichtbaar})
      SELECT n.id, n.kind, n.name, n.parent_id, v.size::text AS size, v.mime, n.updated_at,
             CASE
               WHEN v.search @@ websearch_to_tsquery('dutch', ${term})
               THEN ts_headline('dutch', v.text_content, websearch_to_tsquery('dutch', ${term}),
                                'MaxWords=18, MinWords=6, MaxFragments=1, StartSel=[[, StopSel=]]')
               ELSE NULL
             END AS fragment
        FROM nodes n
        JOIN zichtbaar z ON z.id = n.id
        LEFT JOIN file_versions v ON v.id = n.current_version_id
       WHERE n.deleted_at IS NULL
         AND (n.name ILIKE ${patroon} OR v.search @@ websearch_to_tsquery('dutch', ${term}))
       ORDER BY (n.name ILIKE ${patroon}) DESC, n.updated_at DESC
       LIMIT ${input.query.limit}
    `)

    const paden = await padenVoor(
      app.db,
      rows.map((row) => row.id),
    )

    return {
      results: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        parentId: row.parent_id,
        size: row.size === null ? null : Number(row.size),
        mime: row.mime,
        updatedAt: row.updated_at,
        path: paden.get(row.id) ?? '',
        fragment: row.fragment,
      })),
    }
  },
})

/** Het pad van elk gevonden item, in een query in plaats van een per regel. */
async function padenVoor(db: Db, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()

  const rows = await db.execute<{ id: string; pad: string }>(sql`
    WITH RECURSIVE omhoog AS (
      SELECT n.id AS start, n.parent_id, n.name, 0 AS diepte
        FROM nodes n
       WHERE n.id = ANY(${sql.param(ids)}::uuid[])
      UNION ALL
      SELECT o.start, p.parent_id, p.name, o.diepte + 1
        FROM omhoog o
        JOIN nodes p ON p.id = o.parent_id
    )
    SELECT start AS id, string_agg(name, '/' ORDER BY diepte DESC) AS pad
      FROM omhoog
     GROUP BY start
  `)

  return new Map(rows.map((row) => [row.id, row.pad.replace(/^\/*/, '/')]))
}

/**
 * Het voorbeeldplaatje van een bestand. Dit is ons eigen webp, opnieuw
 * gecodeerd door de worker, dus het mag van de app-origin komen; de bytes van
 * de uploader komen hier nooit langs.
 */
export function thumbnailRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/api/nodes/:id/thumbnail',
    params: z.object({ id: z.guid() }),
    policy: onNode('viewer', (input: { params: { id: string } }) => input.params.id),
    async handler({ extra, app, reply }) {
      if (!extra.node.currentVersionId) throw notFound()

      const [version] = await app.db
        .select()
        .from(fileVersions)
        .where(eq(fileVersions.id, extra.node.currentVersionId))
      if (!version?.hasThumbnail) throw notFound()
      if (!(await storage.hasThumbnail(version.id))) throw notFound()

      reply
        .header('content-type', 'image/webp')
        .header('cache-control', 'private, max-age=86400')
        .header('x-content-type-options', 'nosniff')
      return reply.send(storage.readThumbnail(version.id))
    },
  })
}

export const searchRoutes: Route[] = [search]
