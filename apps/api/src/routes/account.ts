import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { hashPassword } from '../auth/password.js'
import { createSession, revokeAllSessions, SESSION_COOKIE } from '../auth/session.js'
import { generateToken, hashToken } from '../auth/tokens.js'
import { anyone } from '../authz/policies.js'
import {
  invitations,
  nodes,
  passwordResets,
  permissions,
  users,
  ROOT_NODE_ID,
} from '../db/schema.js'
import { badRequest } from '../http/errors.js'
import { defineRoute, type AppContext, type Route } from '../http/route.js'
import { email, password } from './auth.js'

const token = z.string().min(20).max(200)

const sessionCookie = (expiresAt: Date) =>
  ({ path: '/', httpOnly: true, secure: true, sameSite: 'lax', expires: expiresAt }) as const

/**
 * Zorgt dat de gebruiker een eigen map heeft onder /Home, met manager-recht.
 * Dat is geen uitzondering in het rechtenmodel maar een gewone toekenning, zodat
 * er niets speciaals te onthouden valt bij het toetsen.
 */
async function createHomeFolder(ctx: AppContext, userId: string, address: string): Promise<void> {
  const [home] =
    (await ctx.db
      .select()
      .from(nodes)
      .where(and(eq(nodes.parentId, ROOT_NODE_ID), eq(nodes.name, 'Home'), isNull(nodes.deletedAt)))
      .limit(1)) ?? []

  const parent =
    home ??
    (
      await ctx.db
        .insert(nodes)
        .values({ parentId: ROOT_NODE_ID, kind: 'folder', name: 'Home' })
        .returning()
    )[0]!

  const basis = address.split('@')[0] ?? address
  const bezet = new Set(
    (
      await ctx.db
        .select({ name: nodes.name })
        .from(nodes)
        .where(and(eq(nodes.parentId, parent.id), isNull(nodes.deletedAt)))
    ).map((row) => row.name),
  )

  let naam = basis
  for (let n = 2; bezet.has(naam); n++) naam = `${basis} (${n})`

  const [eigen] = await ctx.db
    .insert(nodes)
    .values({ parentId: parent.id, kind: 'folder', name: naam, ownerId: userId })
    .returning()

  await ctx.db.insert(permissions).values({
    nodeId: eigen!.id,
    subjectType: 'user',
    subjectId: userId,
    level: 'manager',
  })
}

const accept = defineRoute({
  method: 'POST',
  url: '/api/invitations/accept',
  policy: anyone,
  body: z.object({ token, displayName: z.string().min(1).max(200), password }),
  rateLimit: { max: 10, timeWindow: '10 minutes' },
  async handler({ input, app, req, reply }) {
    const [invitation] = await app.db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tokenHash, hashToken(input.body.token)),
          isNull(invitations.acceptedAt),
          sql`${invitations.expiresAt} > now()`,
        ),
      )
      .limit(1)

    if (!invitation) throw badRequest('invalid_token', 'Deze uitnodiging is ongeldig of verlopen')

    const [user] = await app.db
      .insert(users)
      .values({
        email: invitation.email,
        displayName: input.body.displayName,
        passwordHash: await hashPassword(input.body.password),
        isAdmin: invitation.isAdmin,
      })
      .returning()

    await app.db
      .update(invitations)
      .set({ acceptedAt: new Date() })
      .where(eq(invitations.id, invitation.id))

    await createHomeFolder(app, user!.id, user!.email)

    const { token: sessionToken, expiresAt } = await createSession(app.db, user!.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, sessionToken, sessionCookie(expiresAt))
    await audit(app.db, req, { action: 'invitation.accepted', actorId: user!.id })

    return { user: { id: user!.id, email: user!.email, displayName: user!.displayName } }
  },
})

/**
 * Antwoordt altijd hetzelfde, of het adres nu bestaat of niet. Anders is dit
 * een manier om te achterhalen wie een account heeft.
 */
const forgot = defineRoute({
  method: 'POST',
  url: '/api/auth/forgot',
  policy: anyone,
  body: z.object({ email }),
  rateLimit: { max: 5, timeWindow: '15 minutes' },
  async handler({ input, app, req }) {
    const [user] = await app.db.select().from(users).where(eq(users.email, input.body.email))

    if (user?.isActive) {
      const raw = generateToken()
      await app.db.insert(passwordResets).values({
        userId: user.id,
        tokenHash: hashToken(raw),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      })
      await app.mailer.send({
        to: user.email,
        subject: 'Wachtwoord opnieuw instellen',
        text: `Stel een nieuw wachtwoord in via ${app.config.APP_ORIGIN}/herstel?token=${raw}\n\nDeze link verloopt over een uur. Heb je dit niet aangevraagd, dan hoef je niets te doen.`,
      })
      await audit(app.db, req, { action: 'auth.reset.requested', actorId: user.id })
    }

    return { ok: true }
  },
})

const reset = defineRoute({
  method: 'POST',
  url: '/api/auth/reset',
  policy: anyone,
  body: z.object({ token, password }),
  rateLimit: { max: 10, timeWindow: '15 minutes' },
  async handler({ input, app, req }) {
    const [row] = await app.db
      .select()
      .from(passwordResets)
      .where(
        and(
          eq(passwordResets.tokenHash, hashToken(input.body.token)),
          isNull(passwordResets.usedAt),
          sql`${passwordResets.expiresAt} > now()`,
        ),
      )
      .limit(1)

    if (!row) throw badRequest('invalid_token', 'Deze link is ongeldig of verlopen')

    await app.db
      .update(users)
      .set({
        passwordHash: await hashPassword(input.body.password),
        failedLogins: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, row.userId))
    await app.db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(eq(passwordResets.id, row.id))

    // Wie het wachtwoord kwijt was, kan ook zijn sessies kwijt zijn geraakt aan
    // iemand anders. Alles eruit.
    await revokeAllSessions(app.db, row.userId)
    await audit(app.db, req, { action: 'auth.reset.completed', actorId: row.userId })

    return { ok: true }
  },
})

export const accountRoutes: Route[] = [accept, forgot, reset]
export { createHomeFolder }
