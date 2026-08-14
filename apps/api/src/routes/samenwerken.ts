import { Readable } from 'node:stream'
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { requireLevel } from '../authz/permissions.js'
import { loggedIn, onNode } from '../authz/policies.js'
import type { Db } from '../db/client.js'
import {
  approvalResponses,
  approvals,
  comments,
  fileVersions,
  mentions,
  nodeLocks,
  nodes,
  presence,
  users,
} from '../db/schema.js'
import { badRequest, conflict, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import { attachVersion } from '../files/attach.js'
import type { Storage } from '../storage/storage.js'

const pick = (input: { params: { id: string } }) => input.params.id

/**
 * De namen die in een opmerking genoemd worden, omgezet naar gebruikers.
 *
 * Alleen mensen die de knoop ook echt mogen zien: anders is een vermelding een
 * manier om te ontdekken dat een bestand bestaat, of om iemand een melding te
 * sturen over iets waar hij niets mee te maken heeft.
 */
async function vermeldingen(db: Db, nodeId: string, tekst: string): Promise<string[]> {
  const genoemd = [...tekst.matchAll(/@([\w.+-]+@[\w.-]+\.\w+|[\w.-]{2,40})/g)].map((m) => m[1]!)
  if (!genoemd.length) return []

  const kandidaten = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      isAdmin: users.isAdmin,
    })
    .from(users)
    .where(eq(users.isActive, true))

  const geraakt = kandidaten.filter((kandidaat) =>
    genoemd.some(
      (naam) =>
        kandidaat.email.toLowerCase() === naam.toLowerCase() ||
        kandidaat.displayName.toLowerCase().replace(/\s+/g, '.') === naam.toLowerCase(),
    ),
  )

  // Met het echte isAdmin erbij: een beheerder ziet alles, ook zonder eigen
  // toekenning, en hoort dus gewoon genoemd te kunnen worden.
  const mag: string[] = []
  for (const kandidaat of geraakt) {
    const level = await requireLevel(db, kandidaat, nodeId, 'viewer')
      .then(() => true)
      .catch(() => false)
    if (level) mag.push(kandidaat.id)
  }
  return mag
}

const lees = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/opmerkingen',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    const rijen = await app.db
      .select({
        id: comments.id,
        body: comments.body,
        createdAt: comments.createdAt,
        editedAt: comments.editedAt,
        author: users.displayName,
        authorId: comments.authorId,
      })
      .from(comments)
      .leftJoin(users, eq(users.id, comments.authorId))
      .where(and(eq(comments.nodeId, extra.node.id), isNull(comments.deletedAt)))
      .orderBy(comments.createdAt)

    return { comments: rijen }
  },
})

const plaats = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/opmerkingen',
  params: z.object({ id: z.guid() }),
  body: z.object({ body: z.string().trim().min(1).max(4000) }),
  policy: onNode('viewer', pick),
  async handler({ input, extra, app, req }) {
    const [opmerking] = await app.db
      .insert(comments)
      .values({ nodeId: extra.node.id, authorId: extra.user.id, body: input.body.body })
      .returning()

    const genoemd = await vermeldingen(app.db, extra.node.id, input.body.body)
    if (genoemd.length) {
      await app.db
        .insert(mentions)
        .values(genoemd.map((userId) => ({ commentId: opmerking!.id, userId })))

      // Mail erbij, als er een mailserver is. Mislukt dat, dan is de opmerking
      // nog steeds geplaatst en staat de vermelding in het overzicht.
      const ontvangers = await app.db
        .select({ email: users.email })
        .from(users)
        .where(inArray(users.id, genoemd))
      for (const ontvanger of ontvangers) {
        try {
          await app.mailer.send({
            to: ontvanger.email,
            subject: `${extra.user.displayName} noemde je bij ${extra.node.name}`,
            text: `${extra.user.displayName} schreef bij ${extra.node.name}:\n\n${input.body.body}`,
          })
        } catch (probleem) {
          req.log.warn({ err: probleem }, 'mail over vermelding mislukt')
        }
      }
    }

    await audit(app.db, req, {
      action: 'comment.created',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { comment: opmerking!.id, vermeldingen: genoemd.length },
    })
    return { comment: opmerking, mentioned: genoemd.length }
  },
})

const wis = defineRoute({
  method: 'DELETE',
  url: '/api/opmerkingen/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const [opmerking] = await app.db.select().from(comments).where(eq(comments.id, input.params.id))
    if (!opmerking || opmerking.deletedAt) throw notFound()

    // Je eigen opmerking, of die van een ander als je de map beheert.
    if (opmerking.authorId !== extra.user.id && !extra.user.isAdmin) {
      await requireLevel(app.db, extra.user, opmerking.nodeId, 'manager')
    }

    await app.db
      .update(comments)
      .set({ deletedAt: new Date() })
      .where(eq(comments.id, opmerking.id))
    return { ok: true }
  },
})

/** Wat er voor mij openstaat: vermeldingen die ik nog niet gelezen heb. */
const mijnVermeldingen = defineRoute({
  method: 'GET',
  url: '/api/vermeldingen',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select({
        commentId: comments.id,
        body: comments.body,
        at: comments.createdAt,
        nodeId: comments.nodeId,
        name: nodes.name,
        author: users.displayName,
      })
      .from(mentions)
      .innerJoin(comments, eq(comments.id, mentions.commentId))
      .innerJoin(nodes, eq(nodes.id, comments.nodeId))
      .leftJoin(users, eq(users.id, comments.authorId))
      .where(
        and(eq(mentions.userId, extra.user.id), isNull(mentions.readAt), isNull(comments.deletedAt)),
      )
      .orderBy(desc(comments.createdAt))
      .limit(50)

    return { mentions: rijen }
  },
})

const gelezen = defineRoute({
  method: 'POST',
  url: '/api/vermeldingen/gelezen',
  body: z.object({ commentIds: z.array(z.guid()).max(200) }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    if (!input.body.commentIds.length) return { ok: true }
    await app.db
      .update(mentions)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(mentions.userId, extra.user.id),
          inArray(mentions.commentId, input.body.commentIds),
        ),
      )
    return { ok: true }
  },
})

/** Een omschrijving bij een knoop, voor als de naam niet genoeg zegt. */
const omschrijf = defineRoute({
  method: 'PUT',
  url: '/api/nodes/:id/omschrijving',
  params: z.object({ id: z.guid() }),
  body: z.object({ description: z.string().max(2000) }),
  policy: onNode('editor', pick),
  async handler({ input, extra, app }) {
    await app.db
      .update(nodes)
      .set({ description: input.body.description || null })
      .where(eq(nodes.id, extra.node.id))
    return { ok: true }
  },
})

const SLOT_MINUTEN = 15

/**
 * Een bestand vergrendelen terwijl je eraan werkt.
 *
 * Adviserend: het houdt een collega tegen die per ongeluk hetzelfde bestand
 * opent, en het verloopt vanzelf. Een slot dat blijft hangen omdat iemand zijn
 * laptop dichtklapte is erger dan geen slot.
 */
const vergrendel = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/slot',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick),
  async handler({ extra, app, req }) {
    const tot = new Date(Date.now() + SLOT_MINUTEN * 60_000)

    const gelukt = await app.db.execute<{ user_id: string }>(sql`
      INSERT INTO node_locks (node_id, user_id, expires_at)
      VALUES (${extra.node.id}, ${extra.user.id}, ${tot.toISOString()})
      ON CONFLICT (node_id) DO UPDATE
        SET user_id = ${extra.user.id}, acquired_at = now(), expires_at = ${tot.toISOString()}
        WHERE node_locks.user_id = ${extra.user.id} OR node_locks.expires_at < now()
      RETURNING user_id
    `)

    if (!gelukt.length) {
      const [huidig] = await app.db
        .select({ naam: users.displayName, tot: nodeLocks.expiresAt })
        .from(nodeLocks)
        .leftJoin(users, eq(users.id, nodeLocks.userId))
        .where(eq(nodeLocks.nodeId, extra.node.id))
      throw conflict(
        'vergrendeld',
        `${huidig?.naam ?? 'Iemand anders'} werkt hier nu aan, tot ${huidig?.tot?.toLocaleTimeString('nl-NL') ?? 'straks'}`,
      )
    }

    await audit(app.db, req, {
      action: 'node.locked',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: {},
    })
    return { until: tot }
  },
})

const ontgrendel = defineRoute({
  method: 'DELETE',
  url: '/api/nodes/:id/slot',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick),
  async handler({ extra, app }) {
    // Een beheerder mag een vergeten slot weghalen; anders alleen je eigen.
    await app.db
      .delete(nodeLocks)
      .where(
        extra.user.isAdmin
          ? eq(nodeLocks.nodeId, extra.node.id)
          : and(eq(nodeLocks.nodeId, extra.node.id), eq(nodeLocks.userId, extra.user.id)),
      )
    return { ok: true }
  },
})

const slotStand = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/slot',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    const [slot] = await app.db
      .select({ naam: users.displayName, userId: nodeLocks.userId, tot: nodeLocks.expiresAt })
      .from(nodeLocks)
      .leftJoin(users, eq(users.id, nodeLocks.userId))
      .where(and(eq(nodeLocks.nodeId, extra.node.id), gt(nodeLocks.expiresAt, new Date())))

    return {
      lock: slot ? { by: slot.naam, mine: slot.userId === extra.user.id, until: slot.tot } : null,
    }
  },
})

const PRESENTIE_SECONDEN = 60

/** Hartslag: ik kijk hier, en wie kijkt er nog meer? */
const aanwezig = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/aanwezig',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    await app.db
      .insert(presence)
      .values({ nodeId: extra.node.id, userId: extra.user.id })
      .onConflictDoUpdate({
        target: [presence.nodeId, presence.userId],
        set: { seenAt: new Date() },
      })

    // Meteen opruimen wat verlopen is; dat scheelt een aparte taak.
    await app.db.execute(
      sql`DELETE FROM presence WHERE seen_at < now() - interval '${sql.raw(String(PRESENTIE_SECONDEN))} seconds'`,
    )

    const anderen = await app.db
      .select({ naam: users.displayName, id: users.id })
      .from(presence)
      .innerJoin(users, eq(users.id, presence.userId))
      .where(eq(presence.nodeId, extra.node.id))

    return { others: anderen.filter((ander) => ander.id !== extra.user.id).map((a) => a.naam) }
  },
})

/** Wat er in deze map en eronder gebeurd is. Komt uit het audit log. */
const stroom = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/activiteit',
  params: z.object({ id: z.guid() }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
  policy: onNode('viewer', pick),
  async handler({ input, extra, app }) {
    const rijen = await app.db.execute<{
      id: number
      at: Date
      action: string
      actor: string | null
      name: string | null
    }>(sql`
      WITH RECURSIVE onder AS (
        SELECT id FROM nodes WHERE id = ${extra.node.id}
        UNION ALL
        SELECT k.id FROM nodes k JOIN onder o ON k.parent_id = o.id
      )
      SELECT a.id, a.at, a.action, u.display_name AS actor, n.name
        FROM audit_log a
        JOIN onder ON onder.id = a.node_id
        LEFT JOIN users u ON u.id = a.actor_id
        LEFT JOIN nodes n ON n.id = a.node_id
       ORDER BY a.at DESC
       LIMIT ${input.query.limit}
    `)
    return { activity: rijen }
  },
})

const vraagAkkoord = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/akkoord',
  params: z.object({ id: z.guid() }),
  body: z.object({ note: z.string().max(1000).default(''), ask: z.array(z.guid()).max(25) }),
  policy: onNode('editor', pick),
  async handler({ input, extra, app, req }) {
    if (extra.node.kind !== 'file' || !extra.node.currentVersionId) {
      throw badRequest('not_a_file', 'Akkoord vragen kan alleen op een bestand')
    }

    const [verzoek] = await app.db
      .insert(approvals)
      .values({
        nodeId: extra.node.id,
        versionId: extra.node.currentVersionId,
        requestedBy: extra.user.id,
        note: input.body.note,
      })
      .returning()

    const ontvangers = await app.db
      .select({ id: users.id, email: users.email, isAdmin: users.isAdmin })
      .from(users)
      .where(inArray(users.id, input.body.ask.length ? input.body.ask : [extra.user.id]))

    for (const ontvanger of ontvangers) {
      if (ontvanger.id === extra.user.id) continue
      // Vragen aan iemand die het bestand niet mag zien heeft geen zin.
      const mag = await requireLevel(app.db, ontvanger, extra.node.id, 'viewer')
        .then(() => true)
        .catch(() => false)
      if (!mag) continue

      try {
        await app.mailer.send({
          to: ontvanger.email,
          subject: `${extra.user.displayName} vraagt je akkoord op ${extra.node.name}`,
          text: `${extra.user.displayName} vraagt je akkoord op ${extra.node.name}.\n\n${input.body.note}`,
        })
      } catch (probleem) {
        req.log.warn({ err: probleem }, 'mail over akkoordverzoek mislukt')
      }
    }

    await audit(app.db, req, {
      action: 'approval.requested',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { approval: verzoek!.id },
    })
    return { approval: verzoek }
  },
})

const reageer = defineRoute({
  method: 'POST',
  url: '/api/akkoord/:id',
  params: z.object({ id: z.guid() }),
  body: z.object({
    decision: z.enum(['akkoord', 'niet akkoord']),
    note: z.string().max(1000).default(''),
  }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const [verzoek] = await app.db.select().from(approvals).where(eq(approvals.id, input.params.id))
    if (!verzoek) throw notFound()

    // Tekenen mag alleen wie het document ook mag zien.
    await requireLevel(app.db, extra.user, verzoek.nodeId, 'viewer')

    await app.db
      .insert(approvalResponses)
      .values({
        approvalId: verzoek.id,
        userId: extra.user.id,
        decision: input.body.decision,
        note: input.body.note,
      })
      .onConflictDoUpdate({
        target: [approvalResponses.approvalId, approvalResponses.userId],
        set: { decision: input.body.decision, note: input.body.note, at: new Date() },
      })

    await audit(app.db, req, {
      action: 'approval.answered',
      actorId: extra.user.id,
      nodeId: verzoek.nodeId,
      detail: { approval: verzoek.id, decision: input.body.decision },
    })
    return { ok: true }
  },
})

const akkoorden = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/akkoord',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    const verzoeken = await app.db
      .select({
        id: approvals.id,
        note: approvals.note,
        createdAt: approvals.createdAt,
        closedAt: approvals.closedAt,
        versionId: approvals.versionId,
        version: fileVersions.version,
        requester: users.displayName,
      })
      .from(approvals)
      .leftJoin(users, eq(users.id, approvals.requestedBy))
      .leftJoin(fileVersions, eq(fileVersions.id, approvals.versionId))
      .where(eq(approvals.nodeId, extra.node.id))
      .orderBy(desc(approvals.createdAt))

    if (!verzoeken.length) return { approvals: [] }

    const antwoorden = await app.db
      .select({
        approvalId: approvalResponses.approvalId,
        decision: approvalResponses.decision,
        note: approvalResponses.note,
        at: approvalResponses.at,
        who: users.displayName,
      })
      .from(approvalResponses)
      .leftJoin(users, eq(users.id, approvalResponses.userId))
      .where(
        inArray(
          approvalResponses.approvalId,
          verzoeken.map((v) => v.id),
        ),
      )

    return {
      approvals: verzoeken.map((verzoek) => ({
        ...verzoek,
        responses: antwoorden.filter((antwoord) => antwoord.approvalId === verzoek.id),
      })),
    }
  },
})

export const samenwerkenRoutes: Route[] = [
  lees,
  plaats,
  wis,
  mijnVermeldingen,
  gelezen,
  omschrijf,
  vergrendel,
  ontgrendel,
  slotStand,
  aanwezig,
  stroom,
  vraagAkkoord,
  reageer,
  akkoorden,
]

/**
 * De inhoud van een tekstbestand teruglezen om het te kunnen bewerken.
 *
 * Alleen tekstachtige types en met een grens erop: dit levert de bytes als
 * string terug, en een binair bestand van honderd megabyte in een json-antwoord
 * proppen helpt niemand.
 */
const TEKST_TYPES = /^(text\/|application\/(json|xml|x-sh|javascript|typescript|yaml))/
const MAX_TEKST_BYTES = 2 * 1024 * 1024

export function tekstLezenRoute(storage: Storage): Route {
  return defineRoute({
    method: 'GET',
    url: '/api/nodes/:id/tekst',
    params: z.object({ id: z.guid() }),
    policy: onNode('viewer', pick),
    async handler({ extra, app }) {
      if (extra.node.kind !== 'file' || !extra.node.currentVersionId) throw notFound()

      const [versie] = await app.db
        .select()
        .from(fileVersions)
        .where(eq(fileVersions.id, extra.node.currentVersionId))
      if (!versie) throw notFound()

      if (!TEKST_TYPES.test(versie.mime) && !/\.(md|markdown|txt|csv|log)$/i.test(extra.node.name)) {
        throw badRequest('geen_tekst', 'Dit bestand is geen tekst')
      }
      if (versie.size > MAX_TEKST_BYTES) {
        throw badRequest('te_groot', 'Dit bestand is te groot om in de browser te bewerken')
      }

      const stukken: Buffer[] = []
      for await (const blok of storage.read(versie.storageKey)) stukken.push(blok as Buffer)

      return {
        text: Buffer.concat(stukken).toString('utf8'),
        mime: versie.mime,
        version: versie.version,
      }
    },
  })
}

/** De bewerkte tekst terugschrijven als nieuwe versie. */
export function tekstSchrijvenRoute(storage: Storage): Route {
  return defineRoute({
    method: 'PUT',
    url: '/api/nodes/:id/tekst',
    params: z.object({ id: z.guid() }),
    body: z.object({ text: z.string().max(MAX_TEKST_BYTES) }),
    policy: onNode('editor', pick),
    async handler({ input, extra, app, req }) {
      if (extra.node.kind !== 'file' || !extra.node.parentId) throw notFound()

      // Werkt er iemand anders aan, dan gaat dit niet door: anders schrijft de
      // een de wijziging van de ander weg zonder het te merken.
      const [slot] = await app.db
        .select({ userId: nodeLocks.userId, naam: users.displayName })
        .from(nodeLocks)
        .leftJoin(users, eq(users.id, nodeLocks.userId))
        .where(and(eq(nodeLocks.nodeId, extra.node.id), gt(nodeLocks.expiresAt, new Date())))
      if (slot && slot.userId !== extra.user.id) {
        throw conflict('vergrendeld', `${slot.naam ?? 'Iemand anders'} werkt hier nu aan`)
      }

      const [huidig] = await app.db
        .select({ mime: fileVersions.mime })
        .from(fileVersions)
        .where(eq(fileVersions.id, extra.node.currentVersionId ?? ''))

      const blob = await storage.put(Readable.from([Buffer.from(input.body.text, 'utf8')]))
      const { versionId } = await attachVersion(app.db, app.config, {
        parentId: extra.node.parentId,
        name: extra.node.name,
        userId: extra.user.id,
        mime: huidig?.mime ?? 'text/plain',
        blob,
      })
      await app.jobs.verwerkVersie(versionId)

      await audit(app.db, req, {
        action: 'node.edited',
        actorId: extra.user.id,
        nodeId: extra.node.id,
        detail: { bytes: blob.size },
      })
      return { ok: true, size: blob.size }
    },
  })
}
