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
    /** Alleen binnen deze map en alles eronder. */
    in: z.guid().optional(),
    soort: z.enum(['folder', 'file', 'afbeelding', 'document', 'video', 'audio']).optional(),
    minBytes: z.coerce.number().int().min(0).optional(),
    maxBytes: z.coerce.number().int().min(0).optional(),
    /** Gewijzigd op of na deze dag, en op of voor die andere. */
    van: z.iso.date().optional(),
    tot: z.iso.date().optional(),
    eigenaar: z.guid().optional(),
    gedeeld: z.enum(['ja', 'nee']).optional(),
    label: z.guid().optional(),
  }),
  async handler({ input, extra, app }) {
    const term = input.query.q.trim()
    if (!term) throw badRequest('empty_query', 'Geef iets om op te zoeken')

    const patroon = `%${term.replace(/[%_\\]/g, (teken) => `\\${teken}`)}%`
    const filters = extraFilters(input.query, extra.user.id)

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
         ${filters}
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

/** Welke mime-types bij welke grove soort horen, voor het filter. */
const SOORTEN: Record<string, string[]> = {
  afbeelding: ['image/'],
  video: ['video/'],
  audio: ['audio/'],
  document: [
    'application/pdf',
    'text/',
    'application/vnd.openxmlformats',
    'application/vnd.oasis',
    'application/msword',
    'application/vnd.ms-',
  ],
}

type Filters = {
  in?: string
  soort?: string
  minBytes?: number
  maxBytes?: number
  van?: string
  tot?: string
  eigenaar?: string
  gedeeld?: 'ja' | 'nee'
  label?: string
}

/**
 * De filters als een reeks AND-condities. Ze staan los van de zichtbaarheid:
 * een filter kan alleen wegnemen wat je al mocht zien, nooit iets toevoegen.
 */
function extraFilters(f: Filters, userId: string) {
  const delen = []

  if (f.in) {
    delen.push(sql`AND n.id IN (
      WITH RECURSIVE onder AS (
        SELECT id FROM nodes WHERE id = ${f.in}
        UNION ALL
        SELECT k.id FROM nodes k JOIN onder o ON k.parent_id = o.id
      ) SELECT id FROM onder
    )`)
  }

  if (f.soort === 'folder' || f.soort === 'file') {
    delen.push(sql`AND n.kind = ${f.soort}`)
  } else if (f.soort) {
    const prefixen = SOORTEN[f.soort] ?? []
    delen.push(sql`AND (${sql.join(
      prefixen.map((prefix) => sql`v.mime LIKE ${prefix + '%'}`),
      sql` OR `,
    )})`)
  }

  if (f.minBytes !== undefined) delen.push(sql`AND v.size >= ${f.minBytes}`)
  if (f.maxBytes !== undefined) delen.push(sql`AND v.size <= ${f.maxBytes}`)
  if (f.van) delen.push(sql`AND n.updated_at >= ${f.van}::date`)
  // Tot en met die dag, dus tot het begin van de volgende.
  if (f.tot) delen.push(sql`AND n.updated_at < (${f.tot}::date + 1)`)
  if (f.eigenaar) delen.push(sql`AND n.owner_id = ${f.eigenaar}`)

  if (f.gedeeld) {
    const bestaat = sql`EXISTS (
      SELECT 1 FROM share_links s WHERE s.node_id = n.id AND s.revoked_at IS NULL
    )`
    delen.push(f.gedeeld === 'ja' ? sql`AND ${bestaat}` : sql`AND NOT ${bestaat}`)
  }

  if (f.label) {
    delen.push(sql`AND EXISTS (
      SELECT 1 FROM node_tags nt JOIN tags t ON t.id = nt.tag_id
       WHERE nt.node_id = n.id AND nt.tag_id = ${f.label} AND t.owner_id = ${userId}
    )`)
  }

  return delen.length ? sql.join(delen, sql` `) : sql``
}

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
