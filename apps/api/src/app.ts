import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.js'
import type { Db } from './db/client.js'
import { ensureCsrfCookie } from './http/csrf.js'
import { errorHandler, registerRoutes, type AppContext } from './http/route.js'
import { authRoutes } from './routes/auth.js'
import { nodeRoutes } from './routes/nodes.js'

export async function buildApp(config: Config, db: Db): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.NODE_ENV === 'test' ? 'silent' : 'info' },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  })

  await app.register(cookie, { secret: config.SESSION_SECRET })

  await app.register(helmet, {
    // De API levert alleen JSON. Alles blokkeren is hier gratis; de SPA en de
    // files-origin hebben hun eigen, ruimere headers.
    contentSecurityPolicy: {
      directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] },
    },
    hsts: { maxAge: 31_536_000, includeSubDomains: true },
    referrerPolicy: { policy: 'same-origin' },
  })

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    // Achter Caddy is req.ip het echte adres omdat trustProxy aanstaat.
    keyGenerator: (req) => req.ip,
  })

  // Zonder csrf-cookie kan de client nooit een geldig eerste POST doen, dus
  // zetten we hem op elk verzoek dat er nog geen heeft.
  app.addHook('onRequest', async (req, reply) => {
    ensureCsrfCookie(req, reply)
  })

  app.get('/api/health', async () => ({ status: 'ok' }))

  const ctx: AppContext = { db, config }
  registerRoutes(app, ctx, [...authRoutes, ...nodeRoutes])
  errorHandler(app)

  return app
}
