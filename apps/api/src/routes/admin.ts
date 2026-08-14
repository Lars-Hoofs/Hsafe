import { and, desc, eq, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { revokeAllSessions } from '../auth/session.js'
import { generateToken, hashToken } from '../auth/tokens.js'
import { adminOnly, loggedIn } from '../authz/policies.js'
import { auditLog, groupMembers, groups, invitations, users } from '../db/schema.js'
import { badRequest, conflict, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import { email } from './auth.js'

const id = z.object({ id: z.guid() })

const listUsers = defineRoute({
  method: 'GET',
  url: '/api/admin/users',
  policy: adminOnly,
  async handler({ app }) {
    const rows = await app.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        isAdmin: users.isAdmin,
        isActive: users.isActive,
        totpEnabled: users.totpEnabled,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        quotaBytes: users.quotaBytes,
      })
      .from(users)
      .orderBy(users.displayName)

    // Verbruik per gebruiker, elke opslagsleutel een keer geteld.
    const verbruik = new Map(
      (
        await app.db.execute<{ created_by: string; bytes: string }>(sql`
          SELECT created_by, sum(size)::text AS bytes
            FROM (SELECT DISTINCT ON (created_by, storage_key) created_by, storage_key, size
                    FROM file_versions WHERE created_by IS NOT NULL) AS uniek
           GROUP BY created_by
        `)
      ).map((row) => [row.created_by, Number(row.bytes)]),
    )

    const open = await app.db
      .select({
        id: invitations.id,
        email: invitations.email,
        isAdmin: invitations.isAdmin,
        expiresAt: invitations.expiresAt,
      })
      .from(invitations)
      .where(sql`${invitations.acceptedAt} IS NULL AND ${invitations.expiresAt} > now()`)

    return {
      users: rows.map((row) => ({ ...row, usedBytes: verbruik.get(row.id) ?? 0 })),
      invitations: open,
      defaultQuotaBytes: app.config.DEFAULT_QUOTA_BYTES,
    }
  },
})

/**
 * Nodigt iemand uit. Is er geen SMTP ingesteld, dan komt de link in het
 * antwoord terug zodat de beheerder hem zelf kan doorgeven; hij verdwijnt
 * nooit stilletjes in het niets.
 */
const invite = defineRoute({
  method: 'POST',
  url: '/api/admin/users/invite',
  policy: adminOnly,
  body: z.object({ email, isAdmin: z.boolean().default(false) }),
  async handler({ input, extra, app, req }) {
    const [bestaat] = await app.db.select().from(users).where(eq(users.email, input.body.email))
    if (bestaat) throw conflict('user_exists', 'Dit adres heeft al een account')

    const raw = generateToken()
    const [invitation] = await app.db
      .insert(invitations)
      .values({
        email: input.body.email,
        tokenHash: hashToken(raw),
        isAdmin: input.body.isAdmin,
        invitedBy: extra.user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning()

    const url = `${app.config.APP_ORIGIN}/uitnodiging?token=${raw}`
    const sent = await app.mailer.send({
      to: input.body.email,
      subject: 'Uitnodiging voor Kluis',
      text: `Je bent uitgenodigd. Maak je account aan via ${url}\n\nDeze link verloopt over zeven dagen.`,
    })

    await audit(app.db, req, {
      action: 'user.invited',
      actorId: extra.user.id,
      detail: { email: input.body.email, isAdmin: input.body.isAdmin, sent },
    })

    return {
      invitation: { id: invitation!.id, email: invitation!.email },
      sent,
      url: sent ? null : url,
    }
  },
})

const updateUser = defineRoute({
  method: 'PATCH',
  url: '/api/admin/users/:id',
  params: id,
  policy: adminOnly,
  body: z.object({
    displayName: z.string().min(1).max(200).optional(),
    isAdmin: z.boolean().optional(),
    isActive: z.boolean().optional(),
    // Null zet de gebruiker terug op het standaardquotum, nul is onbeperkt.
    quotaBytes: z.number().int().nonnegative().nullable().optional(),
  }),
  async handler({ input, extra, app, req }) {
    // Een beheerder die zichzelf zijn rechten afneemt of zijn account sluit,
    // kan de installatie zonder beheerder achterlaten.
    if (input.params.id === extra.user.id) {
      if (input.body.isAdmin === false || input.body.isActive === false) {
        throw badRequest('self_lockout', 'Je kunt jezelf niet uitsluiten')
      }
    }

    const [user] = await app.db
      .update(users)
      .set({ ...input.body, updatedAt: new Date() })
      .where(eq(users.id, input.params.id))
      .returning()
    if (!user) throw notFound()

    // Wie gedeactiveerd wordt, hoort meteen buiten te staan.
    if (input.body.isActive === false) await revokeAllSessions(app.db, user.id)

    await audit(app.db, req, {
      action: 'user.updated',
      actorId: extra.user.id,
      detail: { user: user.id, ...input.body },
    })
    return {
      user: {
        id: user.id,
        displayName: user.displayName,
        isAdmin: user.isAdmin,
        isActive: user.isActive,
      },
    }
  },
})

const revokeSessions = defineRoute({
  method: 'POST',
  url: '/api/admin/users/:id/revoke-sessions',
  params: id,
  policy: adminOnly,
  async handler({ input, extra, app, req }) {
    await revokeAllSessions(app.db, input.params.id)
    await audit(app.db, req, {
      action: 'user.sessions.revoked',
      actorId: extra.user.id,
      detail: { user: input.params.id },
    })
    return { ok: true }
  },
})

const listGroups = defineRoute({
  method: 'GET',
  url: '/api/admin/groups',
  policy: adminOnly,
  async handler({ app }) {
    const rows = await app.db
      .select({
        id: groups.id,
        name: groups.name,
        description: groups.description,
        members: sql<number>`count(${groupMembers.userId})::int`,
      })
      .from(groups)
      .leftJoin(groupMembers, eq(groupMembers.groupId, groups.id))
      .groupBy(groups.id)
      .orderBy(groups.name)
    return { groups: rows }
  },
})

const createGroup = defineRoute({
  method: 'POST',
  url: '/api/admin/groups',
  policy: adminOnly,
  body: z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(500).default(''),
  }),
  async handler({ input, extra, app, req }) {
    const [bestaat] = await app.db.select().from(groups).where(eq(groups.name, input.body.name))
    if (bestaat) throw conflict('group_exists', 'Er is al een groep met die naam')

    const [group] = await app.db.insert(groups).values(input.body).returning()
    await audit(app.db, req, {
      action: 'group.created',
      actorId: extra.user.id,
      detail: { group: group!.id, name: group!.name },
    })
    return { group }
  },
})

const deleteGroup = defineRoute({
  method: 'DELETE',
  url: '/api/admin/groups/:id',
  params: id,
  policy: adminOnly,
  async handler({ input, extra, app, req }) {
    // De toekenningen van deze groep gaan mee: permissions verwijst naar
    // subject_id zonder foreign key, dus dat moet hier expliciet.
    const [group] = await app.db.delete(groups).where(eq(groups.id, input.params.id)).returning()
    if (!group) throw notFound()

    await app.db.execute(
      sql`DELETE FROM permissions WHERE subject_type = 'group' AND subject_id = ${group.id}`,
    )
    await audit(app.db, req, {
      action: 'group.deleted',
      actorId: extra.user.id,
      detail: { group: group.id, name: group.name },
    })
    return { ok: true }
  },
})

const groupMembersRoute = defineRoute({
  method: 'GET',
  url: '/api/admin/groups/:id/members',
  params: id,
  policy: adminOnly,
  async handler({ input, app }) {
    const rows = await app.db
      .select({ id: users.id, displayName: users.displayName, email: users.email })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .where(eq(groupMembers.groupId, input.params.id))
      .orderBy(users.displayName)
    return { members: rows }
  },
})

const addMember = defineRoute({
  method: 'POST',
  url: '/api/admin/groups/:id/members',
  params: id,
  policy: adminOnly,
  body: z.object({ userId: z.guid() }),
  async handler({ input, extra, app, req }) {
    await app.db
      .insert(groupMembers)
      .values({ groupId: input.params.id, userId: input.body.userId })
      .onConflictDoNothing()
    await audit(app.db, req, {
      action: 'group.member.added',
      actorId: extra.user.id,
      detail: { group: input.params.id, user: input.body.userId },
    })
    return { ok: true }
  },
})

const removeMember = defineRoute({
  method: 'DELETE',
  url: '/api/admin/groups/:id/members/:userId',
  params: z.object({ id: z.guid(), userId: z.guid() }),
  policy: adminOnly,
  async handler({ input, extra, app, req }) {
    await app.db
      .delete(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, input.params.id),
          eq(groupMembers.userId, input.params.userId),
        ),
      )
    await audit(app.db, req, {
      action: 'group.member.removed',
      actorId: extra.user.id,
      detail: { group: input.params.id, user: input.params.userId },
    })
    return { ok: true }
  },
})

/** Alleen-lezen, ook voor beheerders: er is geen route die de audit log wijzigt. */
const auditRoute = defineRoute({
  method: 'GET',
  url: '/api/admin/audit',
  policy: adminOnly,
  query: z.object({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  async handler({ input, app }) {
    const where = input.query.before ? lt(auditLog.id, input.query.before) : undefined
    const rows = await app.db
      .select({
        id: auditLog.id,
        at: auditLog.at,
        action: auditLog.action,
        actorId: auditLog.actorId,
        actor: users.displayName,
        actorIp: auditLog.actorIp,
        nodeId: auditLog.nodeId,
        detail: auditLog.detail,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(where)
      .orderBy(desc(auditLog.id))
      .limit(input.query.limit)

    return { entries: rows, next: rows.at(-1)?.id ?? null }
  },
})

/**
 * Wie en welke groepen er zijn, voor het toekennen van rechten. Zichtbaar voor
 * elke ingelogde gebruiker: je kunt in een organisatie niet delen met iemand
 * die je niet kunt aanwijzen. Alleen naam en id, geen e-mailadres.
 */
const directory = defineRoute({
  method: 'GET',
  url: '/api/directory',
  policy: loggedIn,
  async handler({ app }) {
    const [people, teams] = await Promise.all([
      app.db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(eq(users.isActive, true))
        .orderBy(users.displayName),
      app.db.select({ id: groups.id, name: groups.name }).from(groups).orderBy(groups.name),
    ])
    return { users: people, groups: teams }
  },
})

export const adminRoutes: Route[] = [
  listUsers,
  invite,
  updateUser,
  revokeSessions,
  listGroups,
  createGroup,
  deleteGroup,
  groupMembersRoute,
  addMember,
  removeMember,
  auditRoute,
  directory,
]
