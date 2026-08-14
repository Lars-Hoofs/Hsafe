import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { requireLevel } from '../authz/permissions.js'
import { loggedIn, onNode } from '../authz/policies.js'
import type { Db } from '../db/client.js'
import { favorites, nodes, nodeViews, ROOT_NODE_ID, savedSearches } from '../db/schema.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const nodeId = z.union([z.literal('root'), z.guid()]).transform((v) => (v === 'root' ? ROOT_NODE_ID : v))

/**
 * Zichtbaarheid als losse conditie, voor de lijstjes die niet vanuit een map
 * vertrekken. Dezelfde regel als overal: je ziet een knoop als hij zelf of een
 * voorouder een toekenning voor je heeft.
 */
const zichtbaarVoor = (userId: string, isAdmin: boolean) =>
  isAdmin
    ? sql`SELECT id FROM nodes`
    : sql`
        WITH RECURSIVE subject AS (
          SELECT 'user'::text AS kind, ${userId}::uuid AS id
          UNION ALL
          SELECT 'group', group_id FROM group_members WHERE user_id = ${userId}
        ),
        granted AS (
          SELECT DISTINCT p.node_id FROM permissions p
            JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
        ),
        zichtbaar AS (
          SELECT id FROM nodes WHERE id IN (SELECT node_id FROM granted)
          UNION
          SELECT n.id FROM nodes n JOIN zichtbaar z ON n.parent_id = z.id
        )
        SELECT id FROM zichtbaar
      `

type Rij = {
  id: string
  kind: 'folder' | 'file' | 'link'
  name: string
  parent_id: string | null
  size: string | null
  mime: string | null
  updated_at: Date
  wanneer: Date
  wie: string | null
}

const naarLijst = (rijen: Rij[]) =>
  rijen.map((rij) => ({
    id: rij.id,
    kind: rij.kind,
    name: rij.name,
    parentId: rij.parent_id,
    size: rij.size === null ? null : Number(rij.size),
    mime: rij.mime,
    updatedAt: rij.updated_at,
    at: rij.wanneer,
    by: rij.wie,
  }))

/**
 * Legt vast dat deze gebruiker deze knoop opende, voor de lijst met recente
 * items. Bijwerken en niet aanvullen: anders staat dezelfde map na een middag
 * werken twintig keer in je lijstje.
 */
export async function noteerBezoek(db: Db, userId: string, nodeId: string): Promise<void> {
  await db
    .insert(nodeViews)
    .values({ userId, nodeId })
    .onConflictDoUpdate({
      target: [nodeViews.userId, nodeViews.nodeId],
      set: { openedAt: new Date() },
    })
}

const recent = defineRoute({
  method: 'GET',
  url: '/api/recent',
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const rijen = await app.db.execute<Rij>(sql`
      SELECT n.id, n.kind, n.name, n.parent_id, v.size::text AS size, v.mime, n.updated_at,
             w.opened_at AS wanneer, NULL::text AS wie
        FROM node_views w
        JOIN nodes n ON n.id = w.node_id
        LEFT JOIN file_versions v ON v.id = n.current_version_id
       WHERE w.user_id = ${extra.user.id}
         AND n.deleted_at IS NULL
         AND n.id IN (${zichtbaarVoor(extra.user.id, extra.user.isAdmin)})
       ORDER BY w.opened_at DESC
       LIMIT ${input.query.limit}
    `)
    return { results: naarLijst(rijen) }
  },
})

/**
 * Wat anderen onlangs wijzigden. Alleen versies die iemand anders aanmaakte:
 * je eigen uploads van vanmiddag hoef je niet te ontdekken.
 */
const doorAnderen = defineRoute({
  method: 'GET',
  url: '/api/recent/anderen',
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const rijen = await app.db.execute<Rij>(sql`
      SELECT DISTINCT ON (n.id)
             n.id, n.kind, n.name, n.parent_id, v.size::text AS size, v.mime, n.updated_at,
             v.created_at AS wanneer, u.display_name AS wie
        FROM file_versions v
        JOIN nodes n ON n.id = v.node_id
        LEFT JOIN users u ON u.id = v.created_by
       WHERE v.created_by IS DISTINCT FROM ${extra.user.id}::uuid
         AND n.deleted_at IS NULL
         AND n.id IN (${zichtbaarVoor(extra.user.id, extra.user.isAdmin)})
       ORDER BY n.id, v.created_at DESC
    `)

    const gesorteerd = rijen
      .sort((a, b) => b.wanneer.getTime() - a.wanneer.getTime())
      .slice(0, input.query.limit)
    return { results: naarLijst(gesorteerd) }
  },
})

const favorieten = defineRoute({
  method: 'GET',
  url: '/api/favorites',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db.execute<Rij>(sql`
      SELECT n.id, n.kind, n.name, n.parent_id, v.size::text AS size, v.mime, n.updated_at,
             f.created_at AS wanneer, NULL::text AS wie
        FROM favorites f
        JOIN nodes n ON n.id = f.node_id
        LEFT JOIN file_versions v ON v.id = n.current_version_id
       WHERE f.user_id = ${extra.user.id}
         AND n.deleted_at IS NULL
         AND n.id IN (${zichtbaarVoor(extra.user.id, extra.user.isAdmin)})
       ORDER BY n.kind DESC, n.name
    `)
    return { results: naarLijst(rijen) }
  },
})

const pin = defineRoute({
  method: 'PUT',
  url: '/api/favorites/:id',
  params: z.object({ id: nodeId }),
  policy: onNode('viewer', (input: { params: { id: string } }) => input.params.id),
  async handler({ extra, app }) {
    await app.db
      .insert(favorites)
      .values({ userId: extra.user.id, nodeId: extra.node.id })
      .onConflictDoNothing()
    return { ok: true }
  },
})

const losPin = defineRoute({
  method: 'DELETE',
  url: '/api/favorites/:id',
  params: z.object({ id: nodeId }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    await app.db
      .delete(favorites)
      .where(and(eq(favorites.userId, extra.user.id), eq(favorites.nodeId, input.params.id)))
    return { ok: true }
  },
})

/**
 * Een snelkoppeling naar een map of bestand elders.
 *
 * Aanmaken vereist editor op de map waar hij komt te staan en viewer op het
 * doel: je kunt geen wegwijzer plaatsen naar iets waarvan je het bestaan niet
 * mag kennen. De snelkoppeling geeft daarna zelf geen enkel recht.
 */
const maakLink = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/links',
  params: z.object({ id: nodeId }),
  body: z.object({ targetId: z.guid(), name: z.string().min(1).max(300).optional() }),
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    if (extra.node.kind !== 'folder') throw badRequest('not_a_folder', 'Doel is geen map')
    await requireLevel(app.db, extra.user, input.body.targetId, 'viewer')

    const [doel] = await app.db.select().from(nodes).where(eq(nodes.id, input.body.targetId))
    if (!doel || doel.deletedAt) throw notFound()
    if (doel.kind === 'link') {
      throw badRequest('link_naar_link', 'Een snelkoppeling naar een snelkoppeling heeft geen zin')
    }

    const [link] = await app.db
      .insert(nodes)
      .values({
        parentId: extra.node.id,
        kind: 'link',
        name: input.body.name ?? doel.name,
        targetId: doel.id,
        ownerId: extra.user.id,
      })
      .returning()

    await audit(app.db, req, {
      action: 'node.link.created',
      actorId: extra.user.id,
      nodeId: link!.id,
      detail: { target: doel.id, parentId: extra.node.id },
    })
    return { node: link }
  },
})

const zoekopdrachten = defineRoute({
  method: 'GET',
  url: '/api/searches',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select()
      .from(savedSearches)
      .where(eq(savedSearches.userId, extra.user.id))
      .orderBy(savedSearches.name)
    return { searches: rijen }
  },
})

const bewaarZoekopdracht = defineRoute({
  method: 'POST',
  url: '/api/searches',
  body: z.object({
    name: z.string().trim().min(1).max(80),
    filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const [rij] = await app.db
      .insert(savedSearches)
      .values({ userId: extra.user.id, name: input.body.name, filters: input.body.filters })
      .onConflictDoUpdate({
        target: [savedSearches.userId, savedSearches.name],
        set: { filters: input.body.filters },
      })
      .returning()
    return { search: rij }
  },
})

const wisZoekopdracht = defineRoute({
  method: 'DELETE',
  url: '/api/searches/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const weg = await app.db
      .delete(savedSearches)
      .where(and(eq(savedSearches.id, input.params.id), eq(savedSearches.userId, extra.user.id)))
      .returning({ id: savedSearches.id })
    if (!weg.length) throw notFound()
    return { ok: true }
  },
})

export const terugvindenRoutes: Route[] = [
  recent,
  doorAnderen,
  favorieten,
  pin,
  losPin,
  maakLink,
  zoekopdrachten,
  bewaarZoekopdracht,
  wisZoekopdracht,
]
