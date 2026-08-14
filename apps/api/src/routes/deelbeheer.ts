import { atLeast } from '@kluis/shared'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import QRCode from 'qrcode'
import { z } from 'zod'
import { audit } from '../audit.js'
import { generateToken, hashToken } from '../auth/tokens.js'
import { effectiveLevel } from '../authz/permissions.js'
import { loggedIn } from '../authz/policies.js'
import type { AppContext } from '../http/route.js'
import type { Db } from '../db/client.js'
import { fileVersions, nodes, shareLinks, shareRecipients, shareVisits } from '../db/schema.js'
import { bezoekerHash, noteerBezoek, resolveShare, verifyGrant } from '../files/share.js'
import { paginas, watermerkPagina } from '../files/watermerk.js'
import type { Storage } from '../storage/storage.js'
import { forbidden, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { SessionUser } from '../auth/session.js'

/**
 * Wie een link mag beheren: de maker, een beheerder, of iemand met manager op
 * de knoop. Dezelfde regel als bij intrekken.
 */
async function magBeheren(db: Db, user: SessionUser, shareId: string) {
  const [share] = await db.select().from(shareLinks).where(eq(shareLinks.id, shareId))
  if (!share) throw notFound()

  if (share.createdBy !== user.id && !user.isAdmin) {
    const level = await effectiveLevel(db, user, share.nodeId)
    if (level === null) throw notFound()
    if (!atLeast(level, 'manager')) throw forbidden('Alleen de maker of een manager kan dit')
  }
  return share
}

/**
 * Een lopende link bijstellen: verlengen, pauzeren, weer aanzetten, of de
 * meldingen aan- of uitzetten. Verlengen zonder een nieuwe link te hoeven
 * maken scheelt het rondsturen van een nieuw adres.
 */
const bijstellen = defineRoute({
  method: 'PATCH',
  url: '/api/shares/:id',
  params: z.object({ id: z.guid() }),
  body: z.object({
    expiresAt: z.iso.datetime().nullable().optional(),
    maxDownloads: z.number().int().positive().max(100_000).nullable().optional(),
    maxVisitors: z.number().int().positive().max(100_000).nullable().optional(),
    paused: z.boolean().optional(),
    notify: z.boolean().optional(),
  }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)
    if (share.revokedAt) throw notFound()

    const [bijgewerkt] = await app.db
      .update(shareLinks)
      .set({
        ...(input.body.expiresAt !== undefined
          ? { expiresAt: input.body.expiresAt ? new Date(input.body.expiresAt) : null }
          : {}),
        ...(input.body.maxDownloads !== undefined
          ? { maxDownloads: input.body.maxDownloads }
          : {}),
        ...(input.body.maxVisitors !== undefined ? { maxVisitors: input.body.maxVisitors } : {}),
        ...(input.body.paused !== undefined
          ? { pausedAt: input.body.paused ? new Date() : null }
          : {}),
        ...(input.body.notify !== undefined ? { notify: input.body.notify } : {}),
      })
      .where(eq(shareLinks.id, share.id))
      .returning()

    await audit(app.db, req, {
      action: 'share.updated',
      actorId: extra.user.id,
      nodeId: share.nodeId,
      detail: { share: share.id, ...input.body },
    })
    return { share: bijgewerkt }
  },
})

/** Wie wanneer wat deed met deze link. */
const bezoeken = defineRoute({
  method: 'GET',
  url: '/api/shares/:id/bezoeken',
  params: z.object({ id: z.guid() }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)

    const rijen = await app.db
      .select({
        id: shareVisits.id,
        action: shareVisits.action,
        at: shareVisits.at,
        name: nodes.name,
        visitor: shareVisits.visitorHash,
      })
      .from(shareVisits)
      .leftJoin(nodes, eq(nodes.id, shareVisits.nodeId))
      .where(eq(shareVisits.shareId, share.id))
      .orderBy(desc(shareVisits.at))
      .limit(input.query.limit)

    const [telling] = await app.db.execute<{ bezoekers: string }>(sql`
      SELECT count(DISTINCT visitor_hash)::text AS bezoekers
        FROM share_visits WHERE share_id = ${share.id}
    `)

    // De hash gaat niet naar buiten; de client hoeft alleen te zien dat twee
    // regels van dezelfde bezoeker komen.
    const nummers = new Map<string, number>()
    return {
      visits: rijen.map((rij) => {
        if (!nummers.has(rij.visitor)) nummers.set(rij.visitor, nummers.size + 1)
        return {
          id: rij.id,
          action: rij.action,
          at: rij.at,
          name: rij.name,
          visitor: nummers.get(rij.visitor)!,
        }
      }),
      visitors: Number(telling?.bezoekers ?? 0),
    }
  },
})

/** Een qr-code van de link, voor op papier of op een scherm. */
const qr = defineRoute({
  method: 'POST',
  url: '/api/shares/qr',
  body: z.object({ url: z.url().max(500) }),
  policy: loggedIn,
  async handler({ input, app }) {
    // Alleen adressen van deze installatie; anders wordt dit een generator
    // waarmee iemand een qr naar een phishing-pagina laat maken op jouw domein.
    if (!input.body.url.startsWith(`${app.config.APP_ORIGIN}/`)) {
      throw forbidden('Alleen links van deze Kluis')
    }
    return { dataUrl: await QRCode.toDataURL(input.body.url, { margin: 1, width: 320 }) }
  },
})

async function stuurLink(
  app: AppContext,
  naar: string,
  url: string,
  wat: string,
  van: string,
  bericht: string,
) {
  await app.mailer.send({
    to: naar,
    subject: `${van} deelt ${wat} met je`,
    text: [
      `${van} deelt ${wat} met je via Kluis.`,
      bericht ? `\n${bericht}\n` : '',
      `Openen: ${url}`,
    ]
      .filter(Boolean)
      .join('\n'),
  })
}

/** De link vanuit Kluis mailen, zonder hem eerst te moeten kopieren. */
const mailen = defineRoute({
  method: 'POST',
  url: '/api/shares/:id/mailen',
  params: z.object({ id: z.guid() }),
  body: z.object({
    to: z.array(z.email()).min(1).max(25),
    url: z.url().max(500),
    message: z.string().max(2000).default(''),
  }),
  rateLimit: { max: 20, timeWindow: '1 hour' },
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)
    if (!input.body.url.startsWith(`${app.config.APP_ORIGIN}/`)) {
      throw forbidden('Alleen links van deze Kluis')
    }

    const [knoop] = await app.db.select().from(nodes).where(eq(nodes.id, share.nodeId))
    for (const adres of input.body.to) {
      await stuurLink(
        app,
        adres,
        input.body.url,
        knoop?.name ?? 'een bestand',
        extra.user.displayName,
        input.body.message,
      )
    }

    await audit(app.db, req, {
      action: 'share.mailed',
      actorId: extra.user.id,
      nodeId: share.nodeId,
      detail: { share: share.id, aantal: input.body.to.length },
    })
    return { sent: input.body.to.length }
  },
})

/**
 * Een link naar een lijst adressen, waarbij elk adres zijn eigen code krijgt.
 *
 * Zo zie je wie er binnen is geweest en kun je een enkele ontvanger intrekken
 * zonder de rest te storen. De code wordt gehasht bewaard, net als het token
 * van de link zelf.
 */
const ontvangers = defineRoute({
  method: 'POST',
  url: '/api/shares/:id/ontvangers',
  params: z.object({ id: z.guid() }),
  body: z.object({
    emails: z.array(z.email()).min(1).max(50),
    url: z.url().max(500),
    message: z.string().max(2000).default(''),
  }),
  rateLimit: { max: 10, timeWindow: '1 hour' },
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)
    if (!input.body.url.startsWith(`${app.config.APP_ORIGIN}/`)) {
      throw forbidden('Alleen links van deze Kluis')
    }

    const [knoop] = await app.db.select().from(nodes).where(eq(nodes.id, share.nodeId))
    const gemaakt: string[] = []

    for (const email of input.body.emails) {
      const code = generateToken()
      await app.db
        .insert(shareRecipients)
        .values({ shareId: share.id, email, codeHash: hashToken(code), sentAt: new Date() })
        .onConflictDoUpdate({
          target: [shareRecipients.shareId, shareRecipients.email],
          set: { codeHash: hashToken(code), sentAt: new Date(), revokedAt: null },
        })

      const eigen = `${input.body.url}${input.body.url.includes('?') ? '&' : '?'}code=${code}`
      await stuurLink(
        app,
        email,
        eigen,
        knoop?.name ?? 'een bestand',
        extra.user.displayName,
        input.body.message,
      )
      gemaakt.push(email)
    }

    await audit(app.db, req, {
      action: 'share.recipients.added',
      actorId: extra.user.id,
      nodeId: share.nodeId,
      detail: { share: share.id, aantal: gemaakt.length },
    })
    return { sent: gemaakt.length }
  },
})

const ontvangerLijst = defineRoute({
  method: 'GET',
  url: '/api/shares/:id/ontvangers',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)
    const rijen = await app.db
      .select({
        id: shareRecipients.id,
        email: shareRecipients.email,
        sentAt: shareRecipients.sentAt,
        firstUse: shareRecipients.firstUse,
        revokedAt: shareRecipients.revokedAt,
      })
      .from(shareRecipients)
      .where(eq(shareRecipients.shareId, share.id))
      .orderBy(shareRecipients.email)
    return { recipients: rijen }
  },
})

const ontvangerIntrekken = defineRoute({
  method: 'DELETE',
  url: '/api/shares/:id/ontvangers/:recipientId',
  params: z.object({ id: z.guid(), recipientId: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const share = await magBeheren(app.db, extra.user, input.params.id)
    const weg = await app.db
      .update(shareRecipients)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(shareRecipients.id, input.params.recipientId),
          eq(shareRecipients.shareId, share.id),
          isNull(shareRecipients.revokedAt),
        ),
      )
      .returning({ id: shareRecipients.id })
    if (!weg.length) throw notFound()
    return { ok: true }
  },
})

/** De huisstijl van de deelpagina: wat er boven staat en in welke kleur. */
const HUISSTIJL = 'huisstijl'

export const huisstijlLezen = defineRoute({
  method: 'GET',
  url: '/api/huisstijl',
  policy: { anonymous: true, async check() { return {} } },
  async handler({ app }) {
    const { settings } = await import('../db/schema.js')
    const [rij] = await app.db.select().from(settings).where(eq(settings.key, HUISSTIJL))
    return { huisstijl: rij?.value ?? null }
  },
})

const huisstijlZetten = defineRoute({
  method: 'PUT',
  url: '/api/huisstijl',
  body: z.object({
    naam: z.string().max(80).default(''),
    kleur: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Een kleur als #1a2b3c')
      .optional(),
    // Een data-URL met een klein plaatje. Alleen png, jpeg, webp en svg mag
    // niet: svg voert script uit en zou op de deelpagina meeliften.
    logo: z
      .string()
      .max(200_000)
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Alleen png, jpeg of webp')
      .nullable()
      .optional(),
  }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    if (!extra.user.isAdmin) throw forbidden('Alleen voor beheerders')

    const { settings } = await import('../db/schema.js')
    await app.db
      .insert(settings)
      .values({ key: HUISSTIJL, value: input.body })
      .onConflictDoUpdate({ target: settings.key, set: { value: input.body } })
    return { huisstijl: input.body }
  },
})

/**
 * Een pagina van een gedeelde pdf met watermerk. Publiek, want de bezoeker van
 * een deellink heeft geen sessie; het token en eventueel het wachtwoord zijn
 * het bewijs, net als bij downloaden.
 */
export function watermerkRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/api/public/:token/pagina/:pagina',
    params: z.object({ token: z.string().min(20).max(200), pagina: z.coerce.number().int().min(1).max(500) }),
    query: z.object({ grant: z.string().max(300).optional(), code: z.string().max(200).optional() }),
    policy: { anonymous: true, async check() { return {} } },
    rateLimit: { max: 120, timeWindow: '1 minute' },
    async handler({ input, app, req, reply }) {
      const { share, node } = await resolveShare(app.db, hashToken(input.params.token))
      if (!share.watermark) throw notFound()
      if (share.passwordHash && !verifyGrant(input.query.grant, share.id, app.config.SESSION_SECRET)) {
        throw notFound()
      }

      const [versie] = await app.db
        .select()
        .from(fileVersions)
        .where(eq(fileVersions.id, node.currentVersionId ?? ''))
      if (!versie || versie.mime !== 'application/pdf') throw notFound()

      // De kijker is niet met naam bekend; het merk zegt via welke link en
      // wanneer het bekeken is. Genoeg om een uitgelekt exemplaar terug te
      // voeren naar een link, en dus naar de ontvangers van die link.
      const merk = `${node.name} - ${new Date().toISOString().slice(0, 10)} - ${share.id.slice(0, 8)}`

      await noteerBezoek(app.db, share, {
        action: 'bekeken',
        nodeId: node.id,
        visitorHash: bezoekerHash(req.ip, share.id, app.config.SESSION_SECRET),
      })

      const png = await watermerkPagina(storage, versie.storageKey, input.params.pagina, merk)
      reply
        .header('content-type', 'image/png')
        .header('cache-control', 'private, no-store')
        .header('x-content-type-options', 'nosniff')
      return reply.send(png)
    },
  })
}

/** Hoeveel pagina's de gedeelde pdf heeft. */
export function paginatelRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/api/public/:token/paginas',
    params: z.object({ token: z.string().min(20).max(200) }),
    query: z.object({ grant: z.string().max(300).optional() }),
    policy: { anonymous: true, async check() { return {} } },
    async handler({ input, app }) {
      const { share, node } = await resolveShare(app.db, hashToken(input.params.token))
      if (!share.watermark) throw notFound()
      if (share.passwordHash && !verifyGrant(input.query.grant, share.id, app.config.SESSION_SECRET)) {
        throw notFound()
      }

      const [versie] = await app.db
        .select()
        .from(fileVersions)
        .where(eq(fileVersions.id, node.currentVersionId ?? ''))
      if (!versie || versie.mime !== 'application/pdf') throw notFound()

      return { pages: await paginas(storage, versie.storageKey) }
    },
  })
}

export const deelbeheerRoutes: Route[] = [
  bijstellen,
  bezoeken,
  qr,
  mailen,
  ontvangers,
  ontvangerLijst,
  ontvangerIntrekken,
  huisstijlLezen,
  huisstijlZetten,
]
