import { desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode } from '../authz/policies.js'
import { fileVersions, nodes } from '../db/schema.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { Storage } from '../storage/storage.js'

const pick = (input: { params: { id: string } }) => input.params.id

const list = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/versions',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    if (extra.node.kind !== 'file')
      throw badRequest('not_a_file', 'Alleen bestanden hebben versies')

    const rows = await app.db
      .select({
        id: fileVersions.id,
        version: fileVersions.version,
        size: fileVersions.size,
        mime: fileVersions.mime,
        createdAt: fileVersions.createdAt,
        createdBy: fileVersions.createdBy,
        scanStatus: fileVersions.scanStatus,
        label: fileVersions.label,
        pinned: fileVersions.pinned,
      })
      .from(fileVersions)
      .where(eq(fileVersions.nodeId, extra.node.id))
      .orderBy(desc(fileVersions.version))

    return {
      versions: rows.map((row) => ({ ...row, current: row.id === extra.node.currentVersionId })),
    }
  },
})

/**
 * Zet een oude versie terug als de huidige.
 *
 * De versiegeschiedenis blijft ongemoeid; alleen de wijzer verschuift. Daarom
 * is "huidig" een eigen kolom en niet "het hoogste versienummer": na een
 * terugzetting zou dat laatste niet meer kloppen.
 */
const restore = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/versions/:versionId/restore',
  params: z.object({ id: z.guid(), versionId: z.guid() }),
  policy: onNode(
    'editor',
    (input: { params: { id: string; versionId: string } }) => input.params.id,
  ),
  async handler({ input, extra, app, req }) {
    const [version] = await app.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.id, input.params.versionId))
    if (!version || version.nodeId !== extra.node.id) throw notFound()
    if (version.scanStatus === 'infected') {
      throw badRequest('infected', 'Deze versie staat in quarantaine')
    }

    await app.db
      .update(nodes)
      .set({ currentVersionId: version.id, updatedAt: new Date() })
      .where(eq(nodes.id, extra.node.id))

    await audit(app.db, req, {
      action: 'version.restored',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { version: version.version },
    })
    return { ok: true }
  },
})


/** Een versie een naam geven of hem vastzetten tegen het opschonen. */
const merk = defineRoute({
  method: 'PATCH',
  url: '/api/nodes/:id/versions/:versionId',
  params: z.object({ id: z.guid(), versionId: z.guid() }),
  body: z.object({
    label: z.string().max(120).nullable().optional(),
    pinned: z.boolean().optional(),
  }),
  policy: onNode(
    'editor',
    (input: { params: { id: string; versionId: string } }) => input.params.id,
  ),
  async handler({ input, extra, app, req }) {
    const [versie] = await app.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.id, input.params.versionId))
    if (!versie || versie.nodeId !== extra.node.id) throw notFound()

    const [bijgewerkt] = await app.db
      .update(fileVersions)
      .set({
        ...(input.body.label !== undefined ? { label: input.body.label || null } : {}),
        ...(input.body.pinned !== undefined ? { pinned: input.body.pinned } : {}),
      })
      .where(eq(fileVersions.id, versie.id))
      .returning()

    await audit(app.db, req, {
      action: 'version.marked',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { version: versie.version, ...input.body },
    })
    return { version: bijgewerkt }
  },
})

/**
 * Twee versies naast elkaar.
 *
 * Voor tekst levert dit de inhoud van allebei, zodat de browser ze naast elkaar
 * kan zetten en de verschillen kan markeren. Voor al het andere levert het de
 * kenmerken; twee foto's naast elkaar zetten doet de weergave zelf met de
 * gewone voorbeeldlinks.
 */
export function vergelijkRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/api/nodes/:id/versions/vergelijk',
    params: z.object({ id: z.guid() }),
    query: z.object({ a: z.guid(), b: z.guid() }),
    policy: onNode('viewer', pick),
    async handler({ input, extra, app }) {
      const gevraagd = [input.query.a, input.query.b]
      const rijen = await app.db
        .select()
        .from(fileVersions)
        .where(inArray(fileVersions.id, gevraagd))

      // Allebei moeten ze bij dit bestand horen; anders zou een geraden id de
      // inhoud van een ander bestand teruggeven.
      if (rijen.length !== 2 || rijen.some((rij) => rij.nodeId !== extra.node.id)) throw notFound()

      const opVolgorde = gevraagd.map((id) => rijen.find((rij) => rij.id === id)!)
      const tekstachtig = opVolgorde.every(
        (versie) =>
          /^(text\/|application\/(json|xml))/.test(versie.mime) || versie.size < 512 * 1024,
      )

      const inhoud = tekstachtig
        ? await Promise.all(
            opVolgorde.map(async (versie) => {
              const stukken: Buffer[] = []
              for await (const blok of storage.read(versie.storageKey)) stukken.push(blok as Buffer)
              return Buffer.concat(stukken).toString('utf8')
            }),
          )
        : null

      return {
        versions: opVolgorde.map((versie, index) => ({
          id: versie.id,
          version: versie.version,
          size: versie.size,
          mime: versie.mime,
          createdAt: versie.createdAt,
          label: versie.label,
          text: inhoud?.[index] ?? null,
        })),
      }
    },
  })
}

export const versionRoutes: Route[] = [list, restore, merk]
