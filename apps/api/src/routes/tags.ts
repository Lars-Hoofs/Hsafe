import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { requireLevel } from '../authz/permissions.js'
import { loggedIn } from '../authz/policies.js'
import { nodeTags, tags } from '../db/schema.js'
import { notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

/**
 * Labels zijn persoonlijk: je ziet en beheert alleen die van jezelf. Dat scheelt
 * een rechtenmodel op labels, en het voorkomt de gedeelde labellijst die na een
 * maand uit tweehonderd varianten van hetzelfde woord bestaat.
 */
const KLEUREN = ['grijs', 'blauw', 'groen', 'roze', 'amber'] as const

const lijst = defineRoute({
  method: 'GET',
  url: '/api/tags',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select({
        id: tags.id,
        name: tags.name,
        color: tags.color,
        count: sql<number>`(SELECT count(*)::int FROM node_tags WHERE tag_id = ${tags.id})`,
      })
      .from(tags)
      .where(eq(tags.ownerId, extra.user.id))
      .orderBy(tags.name)
    return { tags: rijen }
  },
})

const maak = defineRoute({
  method: 'POST',
  url: '/api/tags',
  body: z.object({
    name: z.string().trim().min(1).max(40),
    color: z.enum(KLEUREN).default('grijs'),
  }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const [rij] = await app.db
      .insert(tags)
      .values({ ownerId: extra.user.id, name: input.body.name, color: input.body.color })
      .onConflictDoUpdate({
        target: [tags.ownerId, tags.name],
        set: { color: input.body.color },
      })
      .returning()
    return { tag: rij }
  },
})

const verwijder = defineRoute({
  method: 'DELETE',
  url: '/api/tags/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const verwijderd = await app.db
      .delete(tags)
      .where(and(eq(tags.id, input.params.id), eq(tags.ownerId, extra.user.id)))
      .returning({ id: tags.id })
    if (!verwijderd.length) throw notFound()
    return { ok: true }
  },
})

/**
 * Labels op een selectie zetten of eraf halen. `viewer` volstaat: een label is
 * jouw eigen ordening en verandert niets aan het bestand zelf.
 */
const zet = defineRoute({
  method: 'POST',
  url: '/api/bulk/tags',
  body: z.object({
    ids: z.array(z.guid()).min(1).max(500),
    add: z.array(z.guid()).default([]),
    remove: z.array(z.guid()).default([]),
  }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const genoemd = [...input.body.add, ...input.body.remove]
    if (!genoemd.length) return { nodes: 0, added: 0, removed: 0 }

    // Alleen labels die van jou zijn. Zonder deze filtering zou een geraden id
    // andermans label op jouw bestanden plakken.
    const eigen = await app.db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.ownerId, extra.user.id), inArray(tags.id, genoemd)))
    const vanMij = new Set(eigen.map((rij) => rij.id))
    const toevoegen = input.body.add.filter((id) => vanMij.has(id))
    const weghalen = input.body.remove.filter((id) => vanMij.has(id))

    let geraakt = 0
    for (const nodeId of input.body.ids) {
      await requireLevel(app.db, extra.user, nodeId, 'viewer')
      if (toevoegen.length) {
        await app.db
          .insert(nodeTags)
          .values(toevoegen.map((tagId) => ({ nodeId, tagId })))
          .onConflictDoNothing()
      }
      if (weghalen.length) {
        await app.db
          .delete(nodeTags)
          .where(and(eq(nodeTags.nodeId, nodeId), inArray(nodeTags.tagId, weghalen)))
      }
      geraakt++
    }

    return { nodes: geraakt, added: toevoegen.length, removed: weghalen.length }
  },
})

export const tagRoutes: Route[] = [lijst, maak, verwijder, zet]
