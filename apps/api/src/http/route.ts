import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodType } from 'zod'
import { resolveSession, SESSION_COOKIE, type AuthenticatedSession } from '../auth/session.js'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import type { Jobs } from '../jobs.js'
import type { Mailer } from '../mail.js'
import { assertCsrf } from './csrf.js'
import { HttpError, badRequest, unauthorized } from './errors.js'

export interface AppContext {
  db: Db
  config: Config
  mailer: Mailer
  jobs: Jobs
}

export interface Input<P, B, Q> {
  params: P
  body: B
  query: Q
}

export interface PolicyArgs<In> {
  app: AppContext
  session: AuthenticatedSession | null
  input: In
  req: FastifyRequest
}

/**
 * Een policy beantwoordt de vraag "mag deze aanvrager dit doen" en levert
 * daarbij op wat de handler nodig heeft (bijvoorbeeld de knoop en het
 * vastgestelde recht). Een route zonder policy bestaat niet: het veld is
 * verplicht in `RouteDef`, dus vergeten is een typefout en geen gat.
 */
export interface Policy<In, Extra> {
  /** Toegestaan zonder sessie. Standaard is een sessie verplicht. */
  anonymous?: boolean
  check(args: PolicyArgs<In>): Promise<Extra>
}

export interface RouteDef<P, B, Q, Extra> {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  url: string
  policy: Policy<Input<P, B, Q>, Extra>
  params?: ZodType<P>
  body?: ZodType<B>
  query?: ZodType<Q>
  /**
   * Strengere limiet dan de globale, voor endpoints die geraden kunnen worden.
   * Als functie geschreven leest hij de instelling uit de configuratie; die is
   * er nog niet op het moment dat de route wordt gedefinieerd.
   */
  rateLimit?:
    | { max: number; timeWindow: string }
    | ((config: Config) => { max: number; timeWindow: string })
  /**
   * Bereikbaar terwijl de gebruiker nog geen tweefactor heeft ingesteld terwijl
   * dat verplicht is. Alleen voor de routes die nodig zijn om dat in te stellen.
   */
  allowWithoutTotp?: boolean
  /**
   * Uit te zetten voor routes waar geen browser aan te pas komt: een andere
   * server die ons belt kan geen csrf-token meedragen.
   *
   * Alleen veilig als de route helemaal niet op een cookie leunt voor zijn
   * autorisatie. Csrf beschermt tegen een browser die met andermans cookie
   * wordt misbruikt; is er geen cookie in het spel, dan valt er niets te
   * misbruiken. Wie dit aanzet moet dus een ander bewijs eisen.
   */
  csrf?: false
  handler(args: {
    input: Input<P, B, Q>
    session: AuthenticatedSession | null
    extra: Extra
    app: AppContext
    req: FastifyRequest
    reply: FastifyReply
  }): Promise<unknown>
}

export interface Route {
  method: string
  url: string
  register(app: FastifyInstance, ctx: AppContext): void
}

function parse<T>(schema: ZodType<T> | undefined, value: unknown, where: string): T {
  if (!schema) return undefined as T
  const result = schema.safeParse(value ?? {})
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${where}${i.path.length ? '.' + i.path.join('.') : ''}: ${i.message}`)
      .join('; ')
    throw badRequest('invalid_input', detail)
  }
  return result.data
}

export function defineRoute<P, B, Q, Extra>(def: RouteDef<P, B, Q, Extra>): Route {
  return {
    method: def.method,
    url: def.url,
    register(app, ctx) {
      app.route({
        method: def.method,
        url: def.url,
        config: def.rateLimit
          ? {
              rateLimit:
                typeof def.rateLimit === 'function' ? def.rateLimit(ctx.config) : def.rateLimit,
            }
          : {},
        handler: async (req, reply) => {
          const wijzigt = req.method !== 'GET' && req.method !== 'HEAD'
          if (wijzigt && def.csrf !== false) assertCsrf(req, ctx.config)

          const token = req.cookies[SESSION_COOKIE]
          const session = token ? await resolveSession(ctx.db, token) : null
          if (!session && !def.policy.anonymous) throw unauthorized()

          // Staat tweefactor verplicht en heeft deze gebruiker het nog niet
          // ingesteld, dan is de rest van de applicatie dicht tot dat gebeurd
          // is. Dat afdwingen in de frontend zou geen afdwingen zijn.
          if (
            session &&
            ctx.config.REQUIRE_TOTP &&
            !session.user.totpEnabled &&
            !def.allowWithoutTotp
          ) {
            throw new HttpError(403, 'totp_setup_required', 'Stel eerst tweefactor in')
          }

          const input: Input<P, B, Q> = {
            params: parse(def.params, req.params, 'params'),
            body: parse(def.body, req.body, 'body'),
            query: parse(def.query, req.query, 'query'),
          }

          const extra = await def.policy.check({ app: ctx, session, input, req })
          const result = await def.handler({ input, session, extra, app: ctx, req, reply })

          if (reply.sent) return reply
          return result ?? { ok: true }
        },
      })
    },
  }
}

export function registerRoutes(app: FastifyInstance, ctx: AppContext, routes: Route[]): void {
  for (const route of routes) route.register(app, ctx)
}

export function errorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.status).send({ error: error.code, message: error.message })
    }

    // Fastify en zijn plugins gooien fouten met een eigen statuscode: een
    // rate limit is 429, een te grote body 413. Die horen niet als 500 te
    // eindigen, alleen echt onverwachte fouten wel.
    const status = error.statusCode ?? 500
    if (status < 500) {
      return reply
        .status(status)
        .send({ error: error.code ?? 'request_error', message: error.message })
    }

    req.log.error({ err: error }, 'onverwachte fout')
    return reply.status(500).send({ error: 'internal', message: 'Er ging iets mis' })
  })
}
