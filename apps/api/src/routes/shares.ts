import { atLeast } from '@kluis/shared'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { hashPassword, verifyPassword } from '../auth/password.js'
import { generateToken, hashToken } from '../auth/tokens.js'
import { anyone, loggedIn, onNode } from '../authz/policies.js'
import { fileVersions, nodes, shareLinks, shareRecipients, users } from '../db/schema.js'
import { canShowInline } from '../files/mime.js'
import {
  bezoekerHash,
  noteerBezoek,
  resolveShare,
  signGrant,
  verifyGrant,
  withinShare,
} from '../files/share.js'
import { signDownload } from '../files/signed-url.js'
import { badRequest, forbidden, notFound, unauthorized } from '../http/errors.js'
import { defineRoute, type AppContext, type Route } from '../http/route.js'
import type { FastifyRequest } from 'fastify'
import type { Db } from '../db/client.js'

const pick = (input: { params: { id: string } }) => input.params.id
const token = z.string().min(20).max(200)

/**
 * De link naar een deling. Het leesbare stuk staat voor het token en wordt bij
 * het openen genegeerd; het token is en blijft het enige bewijs.
 */
const shareUrl = (origin: string, raw: string, slug: string | null) =>
  slug ? `${origin}/gedeeld/${slug}/${raw}` : `${origin}/gedeeld/${raw}`

/** Maakt van een naam een stuk dat in een URL kan zonder codering. */
export function naarSlug(rauw: string): string | null {
  const slug = rauw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || null
}

/**
 * Maakt een deellink.
 *
 * Het token is 32 random bytes en heeft niets met het bestands-id te maken; wie
 * een link kent, kan daaruit geen tweede afleiden. In de database staat alleen
 * de hash, zodat een databaselek geen werkende links oplevert.
 */
const create = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/shares',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick),
  body: z.object({
    level: z.enum(['viewer', 'editor']).default('viewer'),
    password: z.string().min(8).max(200).optional(),
    expiresAt: z.iso.datetime().optional(),
    maxDownloads: z.number().int().positive().max(100_000).optional(),
    maxVisitors: z.number().int().positive().max(100_000).optional(),
    /** Alleen aanleveren: uploaden mag, kijken niet. */
    uploadOnly: z.boolean().default(false),
    slug: z.string().max(80).optional(),
    notify: z.boolean().default(false),
    watermark: z.boolean().default(false),
  }),
  async handler({ input, extra, app, req }) {
    // Niemand deelt meer dan hij zelf heeft.
    if (!atLeast(extra.level, input.body.level)) {
      throw forbidden('Je kunt niet meer delen dan je zelf mag')
    }
    if (input.body.level === 'editor' && extra.node.kind !== 'folder') {
      throw badRequest('upload_needs_folder', 'Uploaden via een link kan alleen naar een map')
    }
    if (input.body.uploadOnly && input.body.level !== 'editor') {
      throw badRequest('aanleveren_vereist_editor', 'Een aanleverlink moet uploaden toestaan')
    }

    const slug = input.body.slug ? naarSlug(input.body.slug) : naarSlug(extra.node.name)
    const raw = generateToken()
    const [share] = await app.db
      .insert(shareLinks)
      .values({
        nodeId: extra.node.id,
        tokenHash: hashToken(raw),
        passwordHash: input.body.password ? await hashPassword(input.body.password) : null,
        level: input.body.level,
        expiresAt: input.body.expiresAt ? new Date(input.body.expiresAt) : null,
        maxDownloads: input.body.maxDownloads ?? null,
        maxVisitors: input.body.maxVisitors ?? null,
        uploadOnly: input.body.uploadOnly,
        notify: input.body.notify,
        watermark: input.body.watermark,
        // Het slug is uniek over alle links heen; botst hij, dan gaat de link
        // gewoon zonder leesbaar stuk de deur uit. Dat is niet erg genoeg om
        // het aanmaken op te laten mislukken.
        slug: slug ? `${slug}-${Math.random().toString(36).slice(2, 8)}` : null,
        createdBy: extra.user.id,
      })
      .returning()

    await audit(app.db, req, {
      action: 'share.created',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: {
        share: share!.id,
        level: share!.level,
        password: Boolean(share!.passwordHash),
        expiresAt: share!.expiresAt,
        maxDownloads: share!.maxDownloads,
      },
    })

    // Het onbewerkte token komt hier een keer terug en daarna nooit meer.
    return {
      share: { id: share!.id },
      url: shareUrl(app.config.APP_ORIGIN, raw, share!.slug),
    }
  },
})

const forNode = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/shares',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick),
  async handler({ extra, app }) {
    const rows = await app.db
      .select({
        id: shareLinks.id,
        level: shareLinks.level,
        expiresAt: shareLinks.expiresAt,
        maxDownloads: shareLinks.maxDownloads,
        maxVisitors: shareLinks.maxVisitors,
        downloads: shareLinks.downloads,
        createdAt: shareLinks.createdAt,
        pausedAt: shareLinks.pausedAt,
        uploadOnly: shareLinks.uploadOnly,
        notify: shareLinks.notify,
        watermark: shareLinks.watermark,
        createdBy: shareLinks.createdBy,
        creator: users.displayName,
        hasPassword: sql<boolean>`${shareLinks.passwordHash} IS NOT NULL`,
      })
      .from(shareLinks)
      .leftJoin(users, eq(users.id, shareLinks.createdBy))
      .where(and(eq(shareLinks.nodeId, extra.node.id), isNull(shareLinks.revokedAt)))
      .orderBy(desc(shareLinks.createdAt))

    // Een editor ziet zijn eigen links, een manager die van iedereen op deze map.
    const zichtbaar = atLeast(extra.level, 'manager')
      ? rows
      : rows.filter((row) => row.createdBy === extra.user.id)
    return { shares: zichtbaar }
  },
})

const mine = defineRoute({
  method: 'GET',
  url: '/api/shares',
  policy: loggedIn,
  query: z.object({ all: z.enum(['true', 'false']).default('false') }),
  async handler({ input, extra, app }) {
    const alles = input.query.all === 'true'
    if (alles && !extra.user.isAdmin) throw forbidden('Alleen beheerders zien alle links')

    const rows = await app.db
      .select({
        id: shareLinks.id,
        nodeId: shareLinks.nodeId,
        name: nodes.name,
        level: shareLinks.level,
        expiresAt: shareLinks.expiresAt,
        maxDownloads: shareLinks.maxDownloads,
        maxVisitors: shareLinks.maxVisitors,
        downloads: shareLinks.downloads,
        createdAt: shareLinks.createdAt,
        pausedAt: shareLinks.pausedAt,
        uploadOnly: shareLinks.uploadOnly,
        notify: shareLinks.notify,
        watermark: shareLinks.watermark,
        creator: users.displayName,
        hasPassword: sql<boolean>`${shareLinks.passwordHash} IS NOT NULL`,
      })
      .from(shareLinks)
      .innerJoin(nodes, eq(nodes.id, shareLinks.nodeId))
      .leftJoin(users, eq(users.id, shareLinks.createdBy))
      .where(
        alles
          ? isNull(shareLinks.revokedAt)
          : and(isNull(shareLinks.revokedAt), eq(shareLinks.createdBy, extra.user.id)),
      )
      .orderBy(desc(shareLinks.createdAt))

    return { shares: rows }
  },
})

const revoke = defineRoute({
  method: 'DELETE',
  url: '/api/shares/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const [share] = await app.db.select().from(shareLinks).where(eq(shareLinks.id, input.params.id))
    if (!share || share.revokedAt !== null) throw notFound()

    // Je eigen link mag je altijd intrekken; die van een ander alleen als je de
    // map beheert of beheerder bent.
    if (share.createdBy !== extra.user.id && !extra.user.isAdmin) {
      const { effectiveLevel } = await import('../authz/permissions.js')
      const level = await effectiveLevel(app.db, extra.user, share.nodeId)
      if (level === null) throw notFound()
      if (!atLeast(level, 'manager'))
        throw forbidden('Alleen de maker of een manager kan intrekken')
    }

    await app.db
      .update(shareLinks)
      .set({ revokedAt: new Date() })
      .where(eq(shareLinks.id, share.id))
    await audit(app.db, req, {
      action: 'share.revoked',
      actorId: extra.user.id,
      nodeId: share.nodeId,
      detail: { share: share.id },
    })
    return { ok: true }
  },
})

// --- Wat een bezoeker zonder account ziet -----------------------------------

/**
 * Heeft deze link ontvangers met een eigen code, dan moet er een geldige code
 * bij. Zijn er geen ontvangers, dan geldt de link voor iedereen die hem heeft.
 *
 * Een ingetrokken of onbekende code geeft 404, net als een verkeerd token: wie
 * raadt hoort niet te merken hoe dicht hij erbij zat.
 */
async function eisOntvanger(db: Db, shareId: string, code: string | undefined) {
  const [heeft] = await db.execute<{ er_zijn: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM share_recipients WHERE share_id = ${shareId}) AS er_zijn
  `)
  if (!heeft?.er_zijn) return

  if (!code) throw notFound('Deze link bestaat niet of doet het niet meer')

  const [ontvanger] = await db
    .select()
    .from(shareRecipients)
    .where(
      and(
        eq(shareRecipients.shareId, shareId),
        eq(shareRecipients.codeHash, hashToken(code)),
        isNull(shareRecipients.revokedAt),
      ),
    )
  if (!ontvanger) throw notFound('Deze link bestaat niet of doet het niet meer')

  if (!ontvanger.firstUse) {
    await db
      .update(shareRecipients)
      .set({ firstUse: new Date() })
      .where(eq(shareRecipients.id, ontvanger.id))
  }
}

const openShare = defineRoute({
  method: 'GET',
  url: '/api/public/:token',
  params: z.object({ token }),
  query: z.object({
    grant: z.string().max(300).optional(),
    nodeId: z.guid().optional(),
    code: z.string().max(200).optional(),
  }),
  policy: anyone,
  rateLimit: { max: 60, timeWindow: '1 minute' },
  async handler({ input, app, req }) {
    const resolved = await resolveShare(app.db, hashToken(input.params.token))
    const { share, node } = resolved

    await eisOntvanger(app.db, share.id, input.query.code)

    if (
      share.passwordHash &&
      !verifyGrant(input.query.grant, share.id, app.config.SESSION_SECRET)
    ) {
      return { requiresPassword: true, name: node.name, kind: node.kind }
    }

    // Een aanleverlink laat niets zien: hij bestaat om iets aan te leveren.
    if (share.uploadOnly) {
      await noteerBezoek(app.db, share, {
        action: 'bekeken',
        nodeId: node.id,
        visitorHash: bezoekerHash(req.ip, share.id, app.config.SESSION_SECRET),
      })
      return {
        requiresPassword: false,
        uploadOnly: true,
        allowUpload: true,
        level: share.level,
        root: { id: node.id, name: node.name, kind: node.kind },
        node: { id: node.id, name: node.name, kind: node.kind },
        children: [],
      }
    }

    await noteerBezoek(app.db, share, {
      action: 'bekeken',
      nodeId: input.query.nodeId ?? node.id,
      visitorHash: bezoekerHash(req.ip, share.id, app.config.SESSION_SECRET),
    })

    const huidige = input.query.nodeId
      ? await withinShare(app.db, resolved, input.query.nodeId)
      : node

    const children =
      huidige.kind === 'folder'
        ? await app.db
            .select({
              id: nodes.id,
              kind: nodes.kind,
              name: nodes.name,
              size: fileVersions.size,
              mime: fileVersions.mime,
              updatedAt: nodes.updatedAt,
            })
            .from(nodes)
            .leftJoin(fileVersions, eq(fileVersions.id, nodes.currentVersionId))
            .where(and(eq(nodes.parentId, huidige.id), isNull(nodes.deletedAt)))
            .orderBy(desc(nodes.kind), nodes.name)
        : []

    return {
      requiresPassword: false,
      uploadOnly: false,
      level: share.level,
      allowUpload: share.level === 'editor',
      watermark: share.watermark,
      root: { id: node.id, name: node.name, kind: node.kind },
      node: { id: huidige.id, name: huidige.name, kind: huidige.kind },
      children,
    }
  },
})

/**
 * De maker een bericht sturen dat zijn link gebruikt is, als hij dat aan heeft
 * gezet.
 *
 * Dit is de enige plek in de applicatie waar een mislukte mail bewust wordt
 * opgevangen en niet doorgegeven. De bezoeker die net op downloaden drukte
 * heeft niets te maken met de mailserver van de eigenaar, en zijn download
 * laten mislukken omdat een melding niet aankwam zou het probleem verplaatsen
 * naar iemand die er niets aan kan doen. De fout gaat wel het log in.
 */
async function meldGebruik(
  app: AppContext,
  req: FastifyRequest,
  share: typeof shareLinks.$inferSelect,
  wat: string,
  watGebeurde: string,
) {
  if (!share.notify) return

  const [maker] = await app.db.select().from(users).where(eq(users.id, share.createdBy))
  if (!maker) return

  try {
    await app.mailer.send({
      to: maker.email,
      subject: `Je gedeelde ${wat} is ${watGebeurde}`,
      text: `Iemand heeft ${wat} ${watGebeurde} via een link die je deelde.`,
    })
  } catch (probleem) {
    req.log.warn({ err: probleem, share: share.id }, 'melding over gedeelde link mislukt')
  }
}

const unlock = defineRoute({
  method: 'POST',
  url: '/api/public/:token/unlock',
  params: z.object({ token }),
  body: z.object({ password: z.string().max(200) }),
  policy: anyone,
  rateLimit: { max: 10, timeWindow: '10 minutes' },
  async handler({ input, app, req }) {
    const { share } = await resolveShare(app.db, hashToken(input.params.token))
    if (!share.passwordHash) return { grant: signGrant(share.id, app.config.SESSION_SECRET) }

    if (!(await verifyPassword(share.passwordHash, input.body.password))) {
      await audit(app.db, req, {
        action: 'share.unlock.failed',
        nodeId: share.nodeId,
        detail: { share: share.id },
      })
      throw unauthorized('Onjuist wachtwoord')
    }

    return { grant: signGrant(share.id, app.config.SESSION_SECRET) }
  },
})

/**
 * Telt een download mee tegen de limiet en geeft dan pas de ondertekende link.
 * De ophoging gebeurt in de database met een voorwaarde, zodat twee gelijktijdige
 * verzoeken samen niet over de limiet komen.
 */
const publicDownload = defineRoute({
  method: 'POST',
  url: '/api/public/:token/download',
  params: z.object({ token }),
  body: z.object({
    grant: z.string().max(300).optional(),
    nodeId: z.guid().optional(),
    code: z.string().max(200).optional(),
  }),
  policy: anyone,
  rateLimit: { max: 60, timeWindow: '1 minute' },
  async handler({ input, app, req }) {
    const resolved = await resolveShare(app.db, hashToken(input.params.token))
    const { share } = resolved

    await eisOntvanger(app.db, share.id, input.body.code)

    if (share.uploadOnly) throw notFound('Deze link bestaat niet of doet het niet meer')
    if (share.passwordHash && !verifyGrant(input.body.grant, share.id, app.config.SESSION_SECRET)) {
      throw unauthorized('Wachtwoord vereist')
    }

    const node = await withinShare(app.db, resolved, input.body.nodeId ?? share.nodeId)
    if (node.kind !== 'file' || !node.currentVersionId) {
      throw badRequest('not_a_file', 'Alleen bestanden zijn te downloaden')
    }

    // Een gewatermerkte deling geeft de pdf niet als bestand mee, alleen als
    // pagina's. De knop staat niet in de weergave, maar dat is geen slot: de
    // route hoort het zelf te weigeren.
    if (share.watermark) {
      const [huidig] = await app.db
        .select({ mime: fileVersions.mime })
        .from(fileVersions)
        .where(eq(fileVersions.id, node.currentVersionId))
      if (huidig?.mime === 'application/pdf') {
        throw forbidden('Dit document is met een watermerk gedeeld en alleen te bekijken')
      }
    }

    const geteld = await app.db.execute<{ id: string }>(sql`
      UPDATE share_links
         SET downloads = downloads + 1
       WHERE id = ${share.id}
         AND revoked_at IS NULL
         AND (max_downloads IS NULL OR downloads < max_downloads)
      RETURNING id
    `)
    if (!geteld.length) throw notFound('Deze link bestaat niet of doet het niet meer')

    const [version] = await app.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.id, node.currentVersionId))
    if (!version) throw notFound()

    await audit(app.db, req, {
      action: 'share.downloaded',
      nodeId: node.id,
      detail: { share: share.id },
    })
    await noteerBezoek(app.db, share, {
      action: 'gedownload',
      nodeId: node.id,
      visitorHash: bezoekerHash(req.ip, share.id, app.config.SESSION_SECRET),
    })
    await meldGebruik(app, req, share, node.name, 'gedownload')

    const inline = canShowInline(version.mime)
    const signed = signDownload(
      { versionId: version.id, disposition: inline ? 'inline' : 'attachment' },
      app.config.SIGNED_URL_SECRET,
    )
    return { url: `${app.config.FILES_ORIGIN}/d/${signed}`, name: node.name }
  },
})

export const shareRoutes: Route[] = [
  create,
  forNode,
  mine,
  revoke,
  openShare,
  unlock,
  publicDownload,
]
