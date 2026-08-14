import { InvalidNameError, normalizeName } from '@kluis/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Readable } from 'node:stream'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { resolveAppPassword, type AppPasswordUser } from '../auth/app-password.js'
import { effectiveLevel, requireLevel } from '../authz/permissions.js'
import { audit } from '../audit.js'
import { fileVersions, nodes } from '../db/schema.js'
import { attachVersion } from '../files/attach.js'
import { pastErnog } from '../files/quota.js'
import { copy, createFolder, isDescendant, move, rename, trash } from '../files/tree.js'
import { HttpError } from '../http/errors.js'
import type { AppContext } from '../http/route.js'
import type { Storage } from '../storage/storage.js'
import { davHref, resolvePath, splitPath, type NodeRow } from './paths.js'

/**
 * WebDAV, zodat Verkenner, Finder, Cyberduck en rclone rechtstreeks met Kluis
 * kunnen werken zonder dat er een eigen desktopclient hoeft te bestaan.
 *
 * Klasse 1: geen locking. Dat is genoeg voor rclone, Cyberduck en Windows.
 * Finder wil klasse 2 en koppelt zonder locking alleen-lezen; dat staat in de
 * documentatie. Een lock die alleen doet alsof zou erger zijn dan geen lock,
 * want dan denkt de client beschermd te zijn terwijl niets hem tegenhoudt.
 *
 * Inloggen gaat met een app-wachtwoord, niet met het accountwachtwoord: zie
 * migratie 0005 voor waarom.
 */
export async function registerWebdav(
  app: FastifyInstance,
  ctx: AppContext,
  storage: Storage,
): Promise<void> {
  const METHODS = [
    'OPTIONS',
    'HEAD',
    'GET',
    'PUT',
    'DELETE',
    'MKCOL',
    'COPY',
    'MOVE',
    'PROPFIND',
  ] as const

  // Fastify kent alleen de standaard-methodes; de rest van WebDAV moet je
  // aanmelden. PROPFIND en MKCOL mogen een body hebben, MOVE en COPY niet.
  app.addHttpMethod('PROPFIND', { hasBody: true })
  app.addHttpMethod('MKCOL', { hasBody: true })
  app.addHttpMethod('MOVE')
  app.addHttpMethod('COPY')

  // In een eigen plugin-scope, want de body-parser hieronder slikt alles en
  // mag de json-api niet raken. Fastify kapselt parsers per scope in.
  await app.register(async (scope) => {
    // Fastify heeft ingebouwde parsers voor json en text/plain die de body
    // zouden opeten; hier wil je hem ongelezen houden.
    scope.removeAllContentTypeParsers()

    // De body gaat ongelezen door als stroom. Bij PROPFIND negeren we hem, bij
    // PUT stroomt hij rechtstreeks de opslag in; een bestand van gigabytes
    // hoort nooit eerst in het geheugen te belanden.
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload))

    for (const url of ['/dav', '/dav/*']) {
      scope.route({
        method: [...METHODS],
        url,
        handler: (req, reply) => afhandelen(ctx, storage, req, reply),
      })
    }
  })
}

async function afhandelen(
  ctx: AppContext,
  storage: Storage,
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  if (req.method === 'OPTIONS') {
    return reply
      .header('dav', '1')
      .header('ms-author-via', 'DAV')
      .header('allow', 'OPTIONS, HEAD, GET, PUT, DELETE, MKCOL, COPY, MOVE, PROPFIND')
      .status(204)
      .send()
  }

  const gebruiker = await authenticeer(ctx, req)
  if (!gebruiker) {
    return reply
      .header('www-authenticate', 'Basic realm="Kluis", charset="UTF-8"')
      .status(401)
      .send('Niet ingelogd')
  }

  const segments = splitPath(req.url)
  if (!segments) return reply.status(400).send('Ongeldig pad')

  try {
    switch (req.method) {
      case 'PROPFIND':
        return await propfind(ctx, gebruiker, segments, req, reply)
      case 'GET':
      case 'HEAD':
        return await get(ctx, storage, gebruiker, segments, req, reply)
      case 'PUT':
        return await put(ctx, storage, gebruiker, segments, req, reply)
      case 'MKCOL':
        return await mkcol(ctx, gebruiker, segments, req, reply)
      case 'DELETE':
        return await verwijder(ctx, gebruiker, segments, req, reply)
      case 'MOVE':
      case 'COPY':
        return await verplaatsOfKopieer(ctx, gebruiker, segments, req, reply)
      default:
        return reply.status(405).send('Niet ondersteund')
    }
  } catch (error) {
    if (error instanceof HttpError) return reply.status(error.status).send(error.message)
    throw error
  }
}

async function authenticeer(ctx: AppContext, req: FastifyRequest): Promise<AppPasswordUser | null> {
  const header = req.headers.authorization
  if (!header?.startsWith('Basic ')) return null

  const ontcijferd = Buffer.from(header.slice(6), 'base64').toString('utf8')
  const scheiding = ontcijferd.indexOf(':')
  if (scheiding < 0) return null

  return resolveAppPassword(ctx.db, ontcijferd.slice(scheiding + 1))
}

const escape = (tekst: string) => tekst.replace(/[<>&'"]/g, (teken) => `&#${teken.charCodeAt(0)};`)

type Vermelding = {
  segments: string[]
  node: NodeRow
  size: number | null
  mime: string | null
}

function propfindXml(vermeldingen: Vermelding[]): string {
  const regels = vermeldingen.map(({ segments, node, size, mime }) => {
    const isMap = node.kind === 'folder'
    return `<D:response><D:href>${escape(davHref(segments, isMap))}</D:href><D:propstat><D:prop>
<D:displayname>${escape(node.name)}</D:displayname>
<D:getlastmodified>${node.updatedAt.toUTCString()}</D:getlastmodified>
<D:creationdate>${node.createdAt.toISOString()}</D:creationdate>
<D:resourcetype>${isMap ? '<D:collection/>' : ''}</D:resourcetype>
${isMap ? '' : `<D:getcontentlength>${size ?? 0}</D:getcontentlength><D:getcontenttype>${escape(mime ?? 'application/octet-stream')}</D:getcontenttype>`}
</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
  })

  return `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${regels.join('')}</D:multistatus>`
}

async function propfind(
  ctx: AppContext,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const node = await resolvePath(ctx.db, segments)
  if (!node) return reply.status(404).send('Niet gevonden')

  const level = await effectiveLevel(ctx.db, gebruiker, node.id)
  if (level === null) return reply.status(404).send('Niet gevonden')

  const vermeldingen: Vermelding[] = [{ segments, node, ...(await inhoudVan(ctx, node)) }]

  const diepte = String(req.headers.depth ?? '1')
  if (diepte !== '0' && node.kind === 'folder') {
    const kinderen = await ctx.db
      .select({ node: nodes, size: fileVersions.size, mime: fileVersions.mime })
      .from(nodes)
      .leftJoin(fileVersions, eq(fileVersions.id, nodes.currentVersionId))
      .where(and(eq(nodes.parentId, node.id), isNull(nodes.deletedAt)))

    for (const kind of kinderen) {
      vermeldingen.push({
        segments: [...segments, kind.node.name],
        node: kind.node,
        size: kind.size,
        mime: kind.mime,
      })
    }
  }

  return reply
    .status(207)
    .header('content-type', 'application/xml; charset=utf-8')
    .send(propfindXml(vermeldingen))
}

async function inhoudVan(ctx: AppContext, node: NodeRow) {
  if (!node.currentVersionId) return { size: null, mime: null }
  const [versie] = await ctx.db
    .select({ size: fileVersions.size, mime: fileVersions.mime })
    .from(fileVersions)
    .where(eq(fileVersions.id, node.currentVersionId))
  return { size: versie?.size ?? null, mime: versie?.mime ?? null }
}

async function get(
  ctx: AppContext,
  storage: Storage,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const node = await resolvePath(ctx.db, segments)
  if (!node) return reply.status(404).send('Niet gevonden')
  await requireLevel(ctx.db, gebruiker, node.id, 'viewer')

  if (node.kind === 'folder' || !node.currentVersionId) {
    return reply.status(405).send('Dit is een map')
  }

  const [versie] = await ctx.db
    .select()
    .from(fileVersions)
    .where(eq(fileVersions.id, node.currentVersionId))
  if (!versie) return reply.status(404).send('Niet gevonden')
  if (versie.scanStatus === 'infected') return reply.status(403).send('In quarantaine')

  reply
    .header('content-type', 'application/octet-stream')
    .header('content-length', versie.size)
    .header('content-disposition', 'attachment')
    .header('x-content-type-options', 'nosniff')

  if (req.method === 'HEAD') return reply.status(200).send()
  return reply.send(storage.read(versie.storageKey))
}

async function put(
  ctx: AppContext,
  storage: Storage,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const naam = segments.at(-1)
  if (!naam) return reply.status(405).send('Geen naam opgegeven')

  const ouder = await resolvePath(ctx.db, segments.slice(0, -1))
  if (!ouder || ouder.kind !== 'folder') return reply.status(409).send('Doelmap bestaat niet')
  await requireLevel(ctx.db, gebruiker, ouder.id, 'editor')

  let schoneNaam: string
  try {
    schoneNaam = normalizeName(naam)
  } catch (error) {
    if (error instanceof InvalidNameError) return reply.status(400).send(error.message)
    throw error
  }

  const aangekondigd = Number(req.headers['content-length'] ?? 0)
  if (!(await pastErnog(ctx.db, gebruiker.id, aangekondigd, ctx.config.DEFAULT_QUOTA_BYTES))) {
    return reply.status(507).send('Niet genoeg opslagruimte')
  }

  const blob = await storage.put(req.body as Readable)
  const { node, versionId } = await attachVersion(ctx.db, ctx.config, {
    parentId: ouder.id,
    name: schoneNaam,
    userId: gebruiker.id,
    mime: String(req.headers['content-type'] ?? 'application/octet-stream'),
    blob,
  })

  await ctx.jobs.verwerkVersie(versionId)
  await audit(ctx.db, req, {
    action: 'node.uploaded',
    actorId: gebruiker.id,
    nodeId: node.id,
    detail: { name: schoneNaam, size: blob.size, via: 'webdav' },
  })

  return reply.status(201).send()
}

async function mkcol(
  ctx: AppContext,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const naam = segments.at(-1)
  if (!naam) return reply.status(405).send('Geen naam opgegeven')

  const ouder = await resolvePath(ctx.db, segments.slice(0, -1))
  if (!ouder || ouder.kind !== 'folder') return reply.status(409).send('Doelmap bestaat niet')
  await requireLevel(ctx.db, gebruiker, ouder.id, 'editor')

  if (await resolvePath(ctx.db, segments)) return reply.status(405).send('Bestaat al')

  try {
    const map = await createFolder(ctx.db, ouder.id, normalizeName(naam), gebruiker.id)
    await audit(ctx.db, req, {
      action: 'node.folder.created',
      actorId: gebruiker.id,
      nodeId: map.id,
      detail: { name: map.name, via: 'webdav' },
    })
  } catch (error) {
    if (error instanceof InvalidNameError) return reply.status(400).send(error.message)
    throw error
  }

  return reply.status(201).send()
}

async function verwijder(
  ctx: AppContext,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const node = await resolvePath(ctx.db, segments)
  if (!node) return reply.status(404).send('Niet gevonden')
  if (node.parentId === null) return reply.status(403).send('De hoofdmap kan niet weg')
  await requireLevel(ctx.db, gebruiker, node.id, 'editor')

  // Naar de prullenbak, net als in de webapplicatie: een client die per ongeluk
  // een map leeggooit hoort geen onherstelbare schade aan te richten.
  const aantal = await trash(ctx.db, node, gebruiker.id)
  await audit(ctx.db, req, {
    action: 'node.trashed',
    actorId: gebruiker.id,
    nodeId: node.id,
    detail: { name: node.name, nodes: aantal, via: 'webdav' },
  })
  return reply.status(204).send()
}

async function verplaatsOfKopieer(
  ctx: AppContext,
  gebruiker: AppPasswordUser,
  segments: string[],
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const node = await resolvePath(ctx.db, segments)
  if (!node) return reply.status(404).send('Niet gevonden')

  const bestemming = req.headers.destination
  if (typeof bestemming !== 'string') return reply.status(400).send('Destination ontbreekt')

  const doelSegments = splitPath(new URL(bestemming, 'http://x').pathname)
  if (!doelSegments) return reply.status(400).send('Ongeldige bestemming')
  const doelNaam = doelSegments.at(-1)
  if (!doelNaam) return reply.status(400).send('Ongeldige bestemming')

  const doelMap = await resolvePath(ctx.db, doelSegments.slice(0, -1))
  if (!doelMap || doelMap.kind !== 'folder') return reply.status(409).send('Doelmap bestaat niet')

  await requireLevel(ctx.db, gebruiker, doelMap.id, 'editor')
  await requireLevel(ctx.db, gebruiker, node.id, req.method === 'MOVE' ? 'editor' : 'viewer')

  const bestaat = await resolvePath(ctx.db, doelSegments)
  if (bestaat && String(req.headers.overwrite ?? 'T') === 'F') {
    return reply.status(412).send('Bestaat al')
  }
  if (bestaat) {
    if (bestaat.id === node.id) return reply.status(403).send('Bron en doel zijn gelijk')
    await requireLevel(ctx.db, gebruiker, bestaat.id, 'editor')
    await trash(ctx.db, bestaat, gebruiker.id)
  }

  if (req.method === 'COPY') {
    const kopie = await copy(ctx.db, node, doelMap.id, gebruiker.id)
    if (kopie.name !== doelNaam) await rename(ctx.db, kopie, normalizeName(doelNaam))
    await audit(ctx.db, req, {
      action: 'node.copied',
      actorId: gebruiker.id,
      nodeId: kopie.id,
      detail: { via: 'webdav' },
    })
    return reply.status(bestaat ? 204 : 201).send()
  }

  if (node.parentId !== doelMap.id) {
    if (node.kind === 'folder' && (await isDescendant(ctx.db, doelMap.id, node.id))) {
      return reply.status(409).send('Een map kan niet in een eigen submap')
    }
    await move(ctx.db, node, doelMap.id)
  }
  if (node.name !== doelNaam) {
    const [vers] = await ctx.db.select().from(nodes).where(eq(nodes.id, node.id))
    await rename(ctx.db, vers!, normalizeName(doelNaam))
  }

  await audit(ctx.db, req, {
    action: 'node.moved',
    actorId: gebruiker.id,
    nodeId: node.id,
    detail: { to: doelMap.id, name: doelNaam, via: 'webdav' },
  })
  return reply.status(bestaat ? 204 : 201).send()
}
