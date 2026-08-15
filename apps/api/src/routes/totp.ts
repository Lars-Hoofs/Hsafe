import { and, eq, isNull } from 'drizzle-orm'
import { toDataURL } from 'qrcode'
import { z } from 'zod'
import { audit } from '../audit.js'
import { verifyPassword } from '../auth/password.js'
import { createSession, revokeAllSessions, SESSION_COOKIE } from '../auth/session.js'
import { hashToken } from '../auth/tokens.js'
import {
  newRecoveryCodes,
  newSecret,
  normalizeRecoveryCode,
  otpauthUri,
  verifyChallenge,
  verifyTotp,
} from '../auth/totp.js'
import { adminOnly, anyone, loggedIn } from '../authz/policies.js'
import { recoveryCodes, users } from '../db/schema.js'
import { badRequest, unauthorized } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import { meldAanGebruiker } from './beveiliging.js'

const sessionCookie = (expiresAt: Date) =>
  ({ path: '/', httpOnly: true, secure: true, sameSite: 'lax', expires: expiresAt }) as const

const code = z.string().min(6).max(20)

const setup = defineRoute({
  method: 'POST',
  url: '/api/auth/totp/setup',
  policy: loggedIn,
  allowWithoutTotp: true,
  async handler({ extra, app }) {
    const [user] = await app.db.select().from(users).where(eq(users.id, extra.user.id))
    if (user?.totpEnabled) throw badRequest('already_enabled', 'Tweefactor staat al aan')

    // Het geheim wordt vast opgeslagen maar pas actief na een geldige code.
    const secret = newSecret()
    await app.db.update(users).set({ totpSecret: secret }).where(eq(users.id, extra.user.id))

    const uri = otpauthUri(secret, extra.user.email)
    return { secret, uri, qr: await toDataURL(uri, { margin: 1, width: 240 }) }
  },
})

const enable = defineRoute({
  method: 'POST',
  url: '/api/auth/totp/enable',
  policy: loggedIn,
  allowWithoutTotp: true,
  body: z.object({ code }),
  rateLimit: { max: 10, timeWindow: '5 minutes' },
  async handler({ input, extra, app, req }) {
    const [user] = await app.db.select().from(users).where(eq(users.id, extra.user.id))
    if (!user?.totpSecret) throw badRequest('no_secret', 'Begin met het instellen')
    if (!verifyTotp(user.totpSecret, input.body.code)) throw unauthorized('Code klopt niet')

    const codes = newRecoveryCodes()
    await app.db.update(users).set({ totpEnabled: true }).where(eq(users.id, user.id))
    await app.db.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id))
    await app.db
      .insert(recoveryCodes)
      .values(codes.map((raw) => ({ userId: user.id, codeHash: hashToken(raw) })))

    await audit(app.db, req, { action: 'totp.enabled', actorId: user.id })

    // De codes komen hier een keer terug en staan daarna alleen nog gehasht in
    // de database.
    return { recoveryCodes: codes }
  },
})

const disable = defineRoute({
  method: 'POST',
  url: '/api/auth/totp/disable',
  policy: loggedIn,
  body: z.object({ password: z.string().max(1024) }),
  rateLimit: { max: 10, timeWindow: '15 minutes' },
  async handler({ input, extra, app, req }) {
    if (app.config.REQUIRE_TOTP) {
      throw badRequest('required', 'De beheerder heeft tweefactor verplicht gesteld')
    }

    const [user] = await app.db.select().from(users).where(eq(users.id, extra.user.id))
    if (!user?.passwordHash) throw unauthorized()
    if (!(await verifyPassword(user.passwordHash, input.body.password))) {
      throw unauthorized('Wachtwoord klopt niet')
    }

    await app.db
      .update(users)
      .set({ totpEnabled: false, totpSecret: null })
      .where(eq(users.id, user.id))
    await app.db.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id))
    await audit(app.db, req, { action: 'totp.disabled', actorId: user.id })
    await meldAanGebruiker(
      app,
      req,
      user.id,
      'Tweefactor is uitgezet',
      'De tweefactorbeveiliging van je Kluis-account is zojuist uitgezet.',
    )
    return { ok: true }
  },
})

/**
 * De tweede stap van het inloggen. Het wachtwoord is al gecontroleerd; wat hier
 * binnenkomt is een kortlevend, ondertekend bewijs daarvan plus de code.
 */
const verify = defineRoute({
  method: 'POST',
  url: '/api/auth/totp',
  policy: anyone,
  body: z.object({ challenge: z.string().min(10).max(300), code }),
  rateLimit: { max: 10, timeWindow: '5 minutes' },
  async handler({ input, app, req, reply }) {
    const userId = verifyChallenge(input.body.challenge, app.config.SESSION_SECRET)
    if (!userId) throw unauthorized('Deze inlogpoging is verlopen')

    const [user] = await app.db.select().from(users).where(eq(users.id, userId))
    if (!user?.totpSecret || !user.isActive) throw unauthorized()

    const opgeschoond = normalizeRecoveryCode(input.body.code)
    const metCode = verifyTotp(user.totpSecret, input.body.code)

    if (!metCode) {
      // Geen geldige code uit de app: dan misschien een herstelcode, die
      // daarna opgebruikt is.
      const [herstel] = await app.db
        .select()
        .from(recoveryCodes)
        .where(
          and(
            eq(recoveryCodes.userId, user.id),
            eq(recoveryCodes.codeHash, hashToken(opgeschoond)),
            isNull(recoveryCodes.usedAt),
          ),
        )
        .limit(1)

      if (!herstel) {
        await audit(app.db, req, { action: 'totp.failed', actorId: user.id })
        throw unauthorized('Code klopt niet')
      }

      await app.db
        .update(recoveryCodes)
        .set({ usedAt: new Date() })
        .where(eq(recoveryCodes.id, herstel.id))
      await audit(app.db, req, { action: 'totp.recovery.used', actorId: user.id })
    }

    await app.db
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id))

    const { token, expiresAt } = await createSession(app.db, user.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, token, sessionCookie(expiresAt))
    await audit(app.db, req, { action: 'auth.login', actorId: user.id, detail: { totp: true } })

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        isAdmin: user.isAdmin,
        totpEnabled: user.totpEnabled,
      },
    }
  },
})

/** Zet tweefactor uit voor iemand die zijn toestel kwijt is. */
const resetForUser = defineRoute({
  method: 'POST',
  url: '/api/admin/users/:id/totp-reset',
  params: z.object({ id: z.guid() }),
  policy: adminOnly,
  async handler({ input, extra, app, req }) {
    await app.db
      .update(users)
      .set({ totpEnabled: false, totpSecret: null })
      .where(eq(users.id, input.params.id))
    await app.db.delete(recoveryCodes).where(eq(recoveryCodes.userId, input.params.id))
    await revokeAllSessions(app.db, input.params.id)

    await audit(app.db, req, {
      action: 'totp.reset',
      actorId: extra.user.id,
      detail: { user: input.params.id },
    })
    return { ok: true }
  },
})

export const totpRoutes: Route[] = [setup, enable, disable, verify, resetForUser]
