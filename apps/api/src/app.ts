import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.js'
import type { Db } from './db/client.js'
import { ensureCsrfCookie } from './http/csrf.js'
import { createJobs, type Jobs } from './jobs.js'
import { createMailer } from './mail.js'
import { errorHandler, registerRoutes, type AppContext } from './http/route.js'
import { createUploadServer } from './files/uploads.js'
import { accountRoutes } from './routes/account.js'
import { adminRoutes } from './routes/admin.js'
import { appPasswordRoutes } from './routes/app-passwords.js'
import { authRoutes } from './routes/auth.js'
import { permissionRoutes } from './routes/permissions.js'
import { searchRoutes, thumbnailRoute } from './routes/search.js'
import { shareRoutes } from './routes/shares.js'
import { totpRoutes } from './routes/totp.js'
import { purgeRoute, trashRoutes } from './routes/trash.js'
import { versionRoutes, vergelijkRoute } from './routes/versions.js'
import { ophaalRoute, uitpakRoute } from './routes/binnenhalen.js'
import { beveiligingRoutes } from './routes/beveiliging.js'
import { bulkRoutes } from './routes/bulk.js'
import { deelbeheerRoutes, paginatelRoute, watermerkRoute } from './routes/deelbeheer.js'
import { downloadRoute, downloadUrlRoute, zipRoute, zipUrlRoute } from './routes/downloads.js'
import { nodeRoutes } from './routes/nodes.js'
import {
  samenwerkenRoutes,
  tekstLezenRoute,
  tekstSchrijvenRoute,
} from './routes/samenwerken.js'
import { statusRoutes } from './routes/status.js'
import { tagRoutes } from './routes/tags.js'
import { terugvindenRoutes } from './routes/terugvinden.js'
import { featuresRoute, officeCallbackRoute, officeRoutes } from './routes/office.js'
import { oidcRoutes } from './routes/oidc.js'
import { LocalStorage, type Storage } from './storage/storage.js'
import { registerWebdav } from './webdav/server.js'

export async function buildApp(
  config: Config,
  db: Db,
  storage: Storage = new LocalStorage(config.STORAGE_PATH),
  jobs?: Jobs,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.NODE_ENV === 'test' ? 'silent' : 'info' },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    routerOptions: {
      // Ondertekende downloadtokens zitten in het pad en zijn langer dan de
      // standaard 100 tekens die Fastify toestaat.
      maxParamLength: 600,
    },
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
    max: config.RATE_LIMIT_PER_MINUTE,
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

  const ctx: AppContext = {
    db,
    config,
    mailer: createMailer(config),
    jobs: jobs ?? createJobs(config.REDIS_URL, (message) => app.log.warn(message)),
  }
  registerRoutes(app, ctx, [
    ...authRoutes,
    ...accountRoutes,
    ...totpRoutes,
    ...appPasswordRoutes,
    ...oidcRoutes,
    ...officeRoutes,
    featuresRoute,
    officeCallbackRoute(storage),
    ...adminRoutes,
    ...statusRoutes,
    ...nodeRoutes,
    ...beveiligingRoutes,
    ...bulkRoutes,
    ophaalRoute(storage),
    uitpakRoute(storage),
    ...tagRoutes,
    ...samenwerkenRoutes,
    tekstLezenRoute(storage),
    tekstSchrijvenRoute(storage),
    ...permissionRoutes,
    ...versionRoutes,
    vergelijkRoute(storage),
    ...shareRoutes,
    ...deelbeheerRoutes,
    watermerkRoute(storage),
    paginatelRoute(storage),
    ...searchRoutes,
    ...terugvindenRoutes,
    thumbnailRoute(storage),
    ...trashRoutes,
    purgeRoute(storage),
    downloadUrlRoute,
    downloadRoute(storage),
    zipUrlRoute,
    zipRoute(storage),
  ])

  // tus praat zijn eigen protocol en leest de body zelf; Fastify moet er
  // vanaf blijven. De autorisatie zit in de haken van de upload-server.
  const uploads = createUploadServer(ctx, storage)
  app.addContentTypeParser('application/offset+octet-stream', (_req, _payload, done) => done(null))
  for (const url of ['/api/uploads', '/api/uploads/*']) {
    app.all(url, (req, reply) => {
      reply.hijack()
      void uploads.handle(req.raw, reply.raw)
    })
  }
  errorHandler(app)

  // Als laatste, en na de errorhandler: WebDAV zet in zijn eigen scope alle
  // body-parsers uit. Die scope moet ontstaan nadat de rest van de app zijn
  // parsers en handlers heeft ingesteld, want await op een register duwt
  // Fastify door zijn opstartfase heen.
  await registerWebdav(app, ctx, storage)

  return app
}
