import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.js'

export async function buildApp(config: Config): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.NODE_ENV === 'test' ? 'silent' : 'info' },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  })

  app.get('/api/health', async () => ({ status: 'ok' }))

  return app
}
