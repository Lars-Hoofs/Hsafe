import { eq } from 'drizzle-orm'
import * as client from 'openid-client'
import { z } from 'zod'
import { audit } from '../audit.js'
import { koppelOidcGebruiker, type Claims } from '../auth/oidc.js'
import { createSession, SESSION_COOKIE } from '../auth/session.js'
import { anyone } from '../authz/policies.js'
import type { Config } from '../config.js'
import { users } from '../db/schema.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import { createHomeFolder } from './account.js'

const STATE_COOKIE = 'kluis_oidc'

/**
 * De configuratie van de provider wordt een keer opgehaald en daarna
 * onthouden. Valt hij weg, dan mislukt het inloggen via SSO; wachtwoorden
 * blijven werken.
 */
let ontdekking: Promise<client.Configuration> | undefined

function configuratie(config: Config): Promise<client.Configuration> {
  ontdekking ??= client.discovery(
    new URL(config.OIDC_ISSUER!),
    config.OIDC_CLIENT_ID!,
    config.OIDC_CLIENT_SECRET!,
  )
  return ontdekking
}

const redirectUri = (config: Config) => `${config.APP_ORIGIN}/api/auth/oidc/callback`

const providers = defineRoute({
  method: 'GET',
  url: '/api/auth/providers',
  policy: anyone,
  async handler({ app }) {
    return {
      oidc: app.config.OIDC_ISSUER
        ? { enabled: true, label: app.config.OIDC_BUTTON_LABEL }
        : { enabled: false, label: '' },
    }
  },
})

/**
 * Begint het inloggen. State en de PKCE-verifier gaan mee in een kortlevend
 * httpOnly-cookie: die moeten straks terugkomen bij dezelfde browser, en
 * nergens anders bewaard worden.
 */
const start = defineRoute({
  method: 'GET',
  url: '/api/auth/oidc/start',
  policy: anyone,
  rateLimit: { max: 20, timeWindow: '5 minutes' },
  async handler({ app, reply }) {
    if (!app.config.OIDC_ISSUER) throw notFound('Inloggen via SSO staat uit')

    const gevonden = await configuratie(app.config)
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState()

    const url = client.buildAuthorizationUrl(gevonden, {
      redirect_uri: redirectUri(app.config),
      scope: 'openid email profile',
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
    })

    reply.setCookie(STATE_COOKIE, JSON.stringify({ state, verifier }), {
      path: '/api/auth/oidc',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 600,
      signed: true,
    })
    return reply.redirect(url.href, 302)
  },
})

const callback = defineRoute({
  method: 'GET',
  url: '/api/auth/oidc/callback',
  policy: anyone,
  query: z.object({ state: z.string().max(200).optional(), code: z.string().max(2000).optional() }),
  rateLimit: { max: 20, timeWindow: '5 minutes' },
  async handler({ app, req, reply }) {
    if (!app.config.OIDC_ISSUER) throw notFound('Inloggen via SSO staat uit')

    const rauw = req.cookies[STATE_COOKIE]
    const bewaard = rauw ? req.unsignCookie(rauw) : null
    if (!bewaard?.valid || !bewaard.value)
      throw badRequest('no_state', 'Deze inlogpoging is verlopen')

    const { state, verifier } = JSON.parse(bewaard.value) as { state: string; verifier: string }
    reply.clearCookie(STATE_COOKIE, { path: '/api/auth/oidc' })

    const gevonden = await configuratie(app.config)
    const tokens = await client.authorizationCodeGrant(
      gevonden,
      new URL(req.url, app.config.APP_ORIGIN),
      { pkceCodeVerifier: verifier, expectedState: state },
    )

    const geclaimd = tokens.claims()
    if (!geclaimd?.sub) throw badRequest('no_claims', 'De provider gaf geen bruikbaar antwoord')

    const claims: Claims = {
      sub: geclaimd.sub,
      email: typeof geclaimd.email === 'string' ? geclaimd.email : undefined,
      emailVerified: geclaimd.email_verified === true,
      name: typeof geclaimd.name === 'string' ? geclaimd.name : undefined,
    }

    const koppeling = await koppelOidcGebruiker(app.db, claims, {
      allowSignup: app.config.OIDC_ALLOW_SIGNUP,
    })

    if (koppeling.soort === 'nieuw') {
      const [nieuw] = await app.db.select().from(users).where(eq(users.id, koppeling.userId))
      await createHomeFolder(app, nieuw!.id, nieuw!.email)
    }

    await app.db
      .update(users)
      .set({ lastLoginAt: new Date(), failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, koppeling.userId))

    const { token, expiresAt } = await createSession(app.db, koppeling.userId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      expires: expiresAt,
    })

    await audit(app.db, req, {
      action: 'auth.login',
      actorId: koppeling.userId,
      detail: { via: 'oidc', koppeling: koppeling.soort },
    })

    return reply.redirect('/', 302)
  },
})

export const oidcRoutes: Route[] = [providers, start, callback]
