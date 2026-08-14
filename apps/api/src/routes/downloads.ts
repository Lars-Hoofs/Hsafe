import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { anyone, loggedIn, onNode } from '../authz/policies.js'
import { downloadBundles, fileVersions, nodes } from '../db/schema.js'
import { collect, zipStream } from '../files/bundle.js'
import { canShowInline, contentDisposition, serveAs } from '../files/mime.js'
import { signBundle, signDownload, verifyBundle, verifyDownload } from '../files/signed-url.js'
import type { Storage } from '../storage/storage.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import { noteerBezoek } from './terugvinden.js'

const nodeId = z.union([z.literal('root'), z.guid()])

/**
 * Levert een kortlevende link naar de files-origin. De inhoud zelf komt nooit
 * van de app-origin; zie SECURITY.md voor waarom dat geen detail is.
 */
const downloadUrl = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/download-url',
  params: z.object({ id: nodeId }),
  query: z.object({
    inline: z.enum(['true', 'false']).default('false'),
    versionId: z.guid().optional(),
  }),
  policy: onNode('viewer', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    if (extra.node.kind !== 'file' || !extra.node.currentVersionId) {
      throw badRequest('not_a_file', 'Deze knoop heeft geen inhoud')
    }

    // Zonder versionId de huidige versie; met versionId die versie, mits hij
    // bij dit bestand hoort. Anders zou een id uit een ander bestand volstaan.
    const [version] = await app.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.id, input.query.versionId ?? extra.node.currentVersionId))
    if (!version || version.nodeId !== extra.node.id) throw notFound()

    const inline = input.query.inline === 'true' && canShowInline(version.mime)
    const token = signDownload(
      { versionId: version.id, disposition: inline ? 'inline' : 'attachment' },
      app.config.SIGNED_URL_SECRET,
    )

    await audit(app.db, req, {
      action: 'node.download.requested',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { versionId: version.id, inline },
    })
    await noteerBezoek(app.db, extra.user.id, extra.node.id)

    return { url: `${app.config.FILES_ORIGIN}/d/${token}`, expiresInSeconds: 300 }
  },
})

/**
 * Maakt een zip-bundel van een selectie. De rechten worden hier getoetst, een
 * keer, en het resultaat wordt vastgelegd; de route die de zip uitserveert kent
 * geen sessies en hoeft er niets meer van te vinden.
 */
const zipUrl = defineRoute({
  method: 'POST',
  url: '/api/downloads/zip',
  body: z.object({
    ids: z.array(z.guid()).min(1).max(500),
    name: z.string().min(1).max(120).default('kluis'),
  }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const bundle = await collect(app.db, extra.user, input.body.ids)

    const [rij] = await app.db
      .insert(downloadBundles)
      .values({
        createdBy: extra.user.id,
        name: input.body.name,
        storageKeys: bundle.files.map((f) => f.storageKey),
        paths: bundle.files.map((f) => f.path),
        dirPaths: bundle.dirs,
        totalBytes: bundle.totalBytes,
        expiresAt: new Date(Date.now() + 300_000),
      })
      .returning({ id: downloadBundles.id })

    await audit(app.db, req, {
      action: 'download.zip.requested',
      actorId: extra.user.id,
      detail: { files: bundle.files.length, bytes: bundle.totalBytes },
    })

    const token = signBundle(rij!.id, app.config.SIGNED_URL_SECRET)
    return {
      url: `${app.config.FILES_ORIGIN}/z/${token}`,
      files: bundle.files.length,
      totalBytes: bundle.totalBytes,
      expiresInSeconds: 300,
    }
  },
})

/** Serveert de bundel uit, op de files-origin en alleen daar. */
export function zipRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/z/:token',
    params: z.object({ token: z.string().min(10).max(500) }),
    policy: anyone,
    async handler({ input, app, req, reply }) {
      if (req.headers.host !== new URL(app.config.FILES_ORIGIN).host) throw notFound()

      const bundleId = verifyBundle(input.params.token, app.config.SIGNED_URL_SECRET)
      if (!bundleId) throw notFound()

      const [rij] = await app.db
        .select()
        .from(downloadBundles)
        .where(eq(downloadBundles.id, bundleId))
      if (!rij || rij.expiresAt.getTime() < Date.now()) throw notFound()

      reply
        .header('content-type', 'application/zip')
        .header('content-disposition', contentDisposition('attachment', `${rij.name}.zip`))
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-store')

      const bundle = {
        files: rij.paths.map((path, index) => ({
          path,
          storageKey: rij.storageKeys[index]!,
          size: 0,
        })),
        dirs: rij.dirPaths,
        totalBytes: rij.totalBytes,
      }
      return reply.send(zipStream(storage, bundle))
    },
  })
}

function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null

  const [, rawStart, rawEnd] = match
  const start = rawStart ? Number(rawStart) : Math.max(0, size - Number(rawEnd))
  const end = rawStart ? (rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1) : size - 1
  if (start > end || start >= size) return null

  return { start, end }
}

/**
 * De enige route op de files-origin. Geen sessie, geen cookies: het
 * ondertekende token in de URL is het volledige bewijs van toegang.
 */
export function downloadRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/d/:token',
    params: z.object({ token: z.string().min(10).max(500) }),
    policy: anyone,
    async handler({ input, app, req, reply }) {
      // Bestandsinhoud hoort alleen van de files-origin te komen. Wie deze
      // route op de app-origin probeert, krijgt niets.
      if (req.headers.host !== new URL(app.config.FILES_ORIGIN).host) throw notFound()

      const target = verifyDownload(input.params.token, app.config.SIGNED_URL_SECRET)
      if (!target) throw notFound()

      const [version] = await app.db
        .select({
          storageKey: fileVersions.storageKey,
          size: fileVersions.size,
          mime: fileVersions.mime,
          scanStatus: fileVersions.scanStatus,
          name: nodes.name,
        })
        .from(fileVersions)
        .innerJoin(nodes, eq(nodes.id, fileVersions.nodeId))
        .where(eq(fileVersions.id, target.versionId))
      if (!version) throw notFound()
      if (version.scanStatus === 'infected') throw notFound()

      reply
        .header('content-type', serveAs(version.mime))
        .header('content-disposition', contentDisposition(target.disposition, version.name))
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, max-age=300')
        .header('accept-ranges', 'bytes')

      const range = parseRange(req.headers.range, version.size)
      if (range) {
        reply
          .status(206)
          .header('content-range', `bytes ${range.start}-${range.end}/${version.size}`)
          .header('content-length', range.end - range.start + 1)
        return reply.send(storage.read(version.storageKey, range))
      }

      reply.header('content-length', version.size)
      return reply.send(storage.read(version.storageKey))
    },
  })
}

export const downloadUrlRoute = downloadUrl
export const zipUrlRoute = zipUrl
