import type { FastifyReply, FastifyRequest } from 'fastify'
import { CSRF_COOKIE } from '../auth/session.js'
import { generateToken, safeEqual } from '../auth/tokens.js'
import type { Config } from '../config.js'
import { forbidden } from './errors.js'

export const CSRF_HEADER = 'x-csrf-token'

/**
 * Twee onafhankelijke controles op elk verzoek dat iets wijzigt:
 *
 *  1. De Origin-header moet gelijk zijn aan onze eigen origin. Browsers sturen
 *     die mee bij elk niet-GET-verzoek en een aanvallerspagina kan hem niet
 *     vervalsen. Ontbreekt Origin, dan valt de controle terug op Referer.
 *  2. Double submit: het csrf-cookie moet gelijk zijn aan de X-CSRF-Token
 *     header. Het cookie is leesbaar voor de eigen JavaScript en niet voor een
 *     andere origin.
 *
 * De eerste controle is de sterke. De tweede vangt het geval af waarin een
 * client of proxy de Origin-header niet meestuurt.
 */
export function assertCsrf(req: FastifyRequest, config: Config): void {
  const expected = new URL(config.APP_ORIGIN).origin
  const origin = req.headers.origin ?? originOf(req.headers.referer)

  if (origin !== undefined && origin !== expected) {
    throw forbidden('Verzoek van een andere origin')
  }

  const cookie = req.cookies[CSRF_COOKIE]
  const header = req.headers[CSRF_HEADER]
  if (typeof cookie !== 'string' || typeof header !== 'string' || !safeEqual(cookie, header)) {
    throw forbidden('Ontbrekend of ongeldig csrf-token')
  }
}

function originOf(referer: string | undefined): string | undefined {
  if (!referer) return undefined
  try {
    return new URL(referer).origin
  } catch {
    return undefined
  }
}

/**
 * Zet het csrf-cookie als het er nog niet is. Bewust niet httpOnly: de client
 * moet de waarde kunnen lezen om hem in de header te zetten.
 */
export function ensureCsrfCookie(req: FastifyRequest, reply: FastifyReply): string {
  const existing = req.cookies[CSRF_COOKIE]
  if (existing) return existing

  const token = generateToken()
  reply.setCookie(CSRF_COOKIE, token, {
    path: '/',
    sameSite: 'lax',
    secure: true,
    httpOnly: false,
    maxAge: 60 * 60 * 24 * 30,
  })
  return token
}
