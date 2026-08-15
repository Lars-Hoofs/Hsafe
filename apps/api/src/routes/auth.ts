import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { hashPassword, verifyPassword } from '../auth/password.js'
import { createSession, revokeAllSessions, revokeSession, SESSION_COOKIE } from '../auth/session.js'
import { magVanafAdres, meldAanGebruiker, nieuwApparaat } from './beveiliging.js'
import { generateToken } from '../auth/tokens.js'
import { signChallenge } from '../auth/totp.js'
import { ruimteVan } from '../files/quota.js'
import { anyone, loggedIn } from '../authz/policies.js'
import { users } from '../db/schema.js'
import { HttpError, forbidden, unauthorized } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const MAX_FAILED_LOGINS = 10
const LOCKOUT_MINUTES = 15

export const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase())

// Lengte boven complexiteitsregels: die leveren voorspelbare wachtwoorden op.
export const password = z.string().min(12).max(1024)

// Een echte hash van een willekeurig wachtwoord, om tegen te verifieren als het
// account niet bestaat. Zonder dit verraadt de responstijd welke e-mailadressen
// een account hebben.
let dummyHash: Promise<string> | undefined
const decoyHash = () => (dummyHash ??= hashPassword(generateToken()))

const login = defineRoute({
  method: 'POST',
  url: '/api/auth/login',
  policy: anyone,
  body: z.object({ email, password: z.string().max(1024) }),
  rateLimit: (config) => ({ max: config.LOGIN_ATTEMPTS_PER_5MIN, timeWindow: '5 minutes' }),
  async handler({ input, app, req, reply }) {
    const [user] = await app.db.select().from(users).where(eq(users.email, input.body.email))
    const correct = await verifyPassword(
      user?.passwordHash ?? (await decoyHash()),
      input.body.password,
    )

    if (!user || !user.isActive) throw unauthorized('Onjuiste inloggegevens')

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await audit(app.db, req, { action: 'auth.login.locked', actorId: user.id })
      throw new HttpError(429, 'locked', 'Account tijdelijk geblokkeerd na te veel pogingen')
    }

    if (!correct) {
      const failed = user.failedLogins + 1
      await app.db
        .update(users)
        .set({
          failedLogins: failed,
          lockedUntil:
            failed >= MAX_FAILED_LOGINS
              ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
              : user.lockedUntil,
        })
        .where(eq(users.id, user.id))
      await audit(app.db, req, { action: 'auth.login.failed', actorId: user.id })
      throw unauthorized('Onjuiste inloggegevens')
    }

    // Staat tweefactor aan, dan is er nog geen sessie: eerst de tweede stap.
    // De uitdaging bewijst alleen dat het wachtwoord klopte en vervalt in vijf
    // minuten.
    if (user.totpEnabled && user.totpSecret) {
      await app.db
        .update(users)
        .set({ failedLogins: 0, lockedUntil: null })
        .where(eq(users.id, user.id))
      return {
        totpRequired: true,
        challenge: signChallenge(user.id, app.config.SESSION_SECRET),
      }
    }

    await app.db
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id))

    // Heeft dit account een adresbeperking, dan geldt die ook hier. Na het
    // wachtwoord en niet ervoor: anders vertelt de foutmelding aan iemand die
    // raadt of het account bestaat.
    if (!(await magVanafAdres(app.db, user.id, req.ip))) {
      await audit(app.db, req, { action: 'auth.login.blocked.network', actorId: user.id })
      throw forbidden('Van dit adres mag dit account niet inloggen')
    }

    const { token, expiresAt } = await createSession(app.db, user.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt))
    await audit(app.db, req, { action: 'auth.login', actorId: user.id })

    // Een aanmelding vanaf een apparaat dat we niet eerder zagen hoort de
    // eigenaar te bereiken; dat is de enige manier waarop hij een gestolen
    // wachtwoord op tijd merkt.
    if (await nieuwApparaat(app.db, user.id, req)) {
      await meldAanGebruiker(
        app,
        req,
        user.id,
        'Nieuwe aanmelding bij Kluis',
        'Er is ingelogd op je Kluis-account vanaf een apparaat dat we niet eerder zagen.',
      )
    }

    return {
      totpRequired: false,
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

const logout = defineRoute({
  method: 'POST',
  url: '/api/auth/logout',
  policy: loggedIn,
  allowWithoutTotp: true,
  async handler({ extra, app, req, reply }) {
    await revokeSession(app.db, extra.sessionId)
    await audit(app.db, req, { action: 'auth.logout', actorId: extra.user.id })
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  },
})

const me = defineRoute({
  method: 'GET',
  url: '/api/auth/me',
  policy: loggedIn,
  allowWithoutTotp: true,
  async handler({ extra, app }) {
    return {
      user: extra.user,
      mustSetUpTotp: app.config.REQUIRE_TOTP && !extra.user.totpEnabled,
      storage: await ruimteVan(app.db, extra.user.id, app.config.DEFAULT_QUOTA_BYTES),
    }
  },
})

const changePassword = defineRoute({
  method: 'POST',
  url: '/api/auth/password',
  policy: loggedIn,
  body: z.object({ currentPassword: z.string().max(1024), newPassword: password }),
  rateLimit: { max: 10, timeWindow: '5 minutes' },
  async handler({ input, extra, app, req, reply }) {
    const [user] = await app.db.select().from(users).where(eq(users.id, extra.user.id))
    if (!user?.passwordHash) throw unauthorized()
    if (!(await verifyPassword(user.passwordHash, input.body.currentPassword))) {
      throw unauthorized('Huidig wachtwoord klopt niet')
    }

    await app.db
      .update(users)
      .set({ passwordHash: await hashPassword(input.body.newPassword), updatedAt: new Date() })
      .where(eq(users.id, user.id))

    // Alle sessies eruit, ook deze: een wachtwoordwijziging hoort elders
    // ingelogde apparaten uit te loggen. Daarna meteen een nieuwe sessie zodat
    // de gebruiker zelf niet opnieuw hoeft in te loggen.
    await revokeAllSessions(app.db, user.id)
    const { token, expiresAt } = await createSession(app.db, user.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt))
    await audit(app.db, req, { action: 'auth.password.changed', actorId: user.id })
    await meldAanGebruiker(
      app,
      req,
      user.id,
      'Je wachtwoord is gewijzigd',
      'Het wachtwoord van je Kluis-account is zojuist gewijzigd.',
    )
    return { ok: true }
  },
})

const setupStatus = defineRoute({
  method: 'GET',
  url: '/api/setup/status',
  policy: anyone,
  async handler({ app }) {
    const [row] = await app.db.select({ count: sql<number>`count(*)::int` }).from(users)
    return { needed: (row?.count ?? 0) === 0 }
  },
})

/**
 * Maakt de eerste beheerder. Werkt alleen zolang er geen enkele gebruiker is;
 * de INSERT dwingt dat zelf af, zodat twee gelijktijdige verzoeken niet twee
 * beheerders opleveren. Er is geen standaardwachtwoord.
 */
const setup = defineRoute({
  method: 'POST',
  url: '/api/setup',
  policy: anyone,
  body: z.object({ email, displayName: z.string().min(1).max(200), password }),
  rateLimit: { max: 5, timeWindow: '10 minutes' },
  async handler({ input, app, req }) {
    const passwordHash = await hashPassword(input.body.password)
    const created = await app.db.execute<{ id: string }>(sql`
      INSERT INTO users (email, display_name, password_hash, is_admin)
      SELECT ${input.body.email}, ${input.body.displayName}, ${passwordHash}, true
       WHERE NOT EXISTS (SELECT 1 FROM users)
      RETURNING id
    `)

    const id = created[0]?.id
    if (!id) throw new HttpError(409, 'already_set_up', 'Er bestaat al een gebruiker')

    await audit(app.db, req, { action: 'setup.completed', actorId: id })
    return { ok: true }
  },
})

export function sessionCookieOptions(expiresAt: Date) {
  return {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    expires: expiresAt,
  } as const
}

export const authRoutes: Route[] = [login, logout, me, changePassword, setupStatus, setup]
