import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode } from '../authz/policies.js'
import { fileVersions, nodes } from '../db/schema.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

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

export const versionRoutes: Route[] = [list, restore]
