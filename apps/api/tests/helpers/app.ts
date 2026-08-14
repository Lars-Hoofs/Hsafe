import type { OutgoingHttpHeaders } from 'node:http'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../../src/app.js'
import { LocalStorage } from '../../src/storage/storage.js'
import { CSRF_COOKIE } from '../../src/auth/session.js'
import { CSRF_HEADER } from '../../src/http/csrf.js'
import { connect } from './db.js'
import { testConfig } from './config.js'

export async function createTestApp() {
  const { sql, db } = connect()
  const config = testConfig(process.env.TEST_LOG ? { NODE_ENV: 'development' } : {})

  // De tests draaien geen worker. De versies die de api zou aanmelden komen
  // hier terecht, zodat een test ze desgewenst zelf kan verwerken.
  const aangemeld: string[] = []
  const storage = new LocalStorage(config.STORAGE_PATH)
  const app = await buildApp(config, db, storage, {
    async verwerkVersie(versionId) {
      aangemeld.push(versionId)
    },
    async close() {},
  })

  return {
    app,
    db,
    sql,
    config,
    storage,
    aangemeld,
    async close() {
      await app.close()
      await sql.end()
    },
  }
}

type Response = {
  status: number
  body: unknown
  headers: OutgoingHttpHeaders
}

/**
 * Praat met de app zoals een browser dat doet: bewaart cookies, stuurt de
 * Origin-header mee en echoot het csrf-cookie terug in de header. Tests die de
 * beveiliging willen omzeilen moeten dat expliciet doen, niet per ongeluk.
 */
// Elke client krijgt een eigen adres, zodat de rate limiter van de ene test de
// volgende niet blokkeert. Wie de limiter zelf wil testen, geeft een vast ip.
let ipCounter = 0
const nextIp = () => `10.${(++ipCounter >> 16) % 256}.${(ipCounter >> 8) % 256}.${ipCounter % 256}`

export function client(app: FastifyInstance, origin = 'https://app.kluis.localhost', ip = nextIp()) {
  const cookies = new Map<string, string>()

  function remember(header: string | string[] | undefined) {
    if (!header) return
    for (const raw of Array.isArray(header) ? header : [header]) {
      const [pair] = raw.split(';')
      const index = pair?.indexOf('=') ?? -1
      if (!pair || index < 0) continue
      const name = pair.slice(0, index)
      const value = pair.slice(index + 1)
      if (value === '') cookies.delete(name)
      else cookies.set(name, value)
    }
  }

  async function request(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { origin, ...options.headers }
    const csrf = cookies.get(CSRF_COOKIE)
    if (csrf && !(CSRF_HEADER in headers)) headers[CSRF_HEADER] = csrf
    if (cookies.size) {
      headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    }

    const response = await app.inject({
      method,
      url,
      headers,
      remoteAddress: ip,
      ...(options.body === undefined ? {} : { payload: options.body as object }),
    })
    remember(response.headers['set-cookie'])

    let body: unknown = response.body
    try {
      body = response.json()
    } catch {
      // Geen JSON-antwoord; de ruwe body blijft staan.
    }
    return { status: response.statusCode, body, headers: response.headers }
  }

  return {
    request,
    cookies,
    get: (url: string, options?: { headers?: Record<string, string> }) =>
      request('GET', url, options),
    post: (url: string, body?: unknown, options?: { headers?: Record<string, string> }) =>
      request('POST', url, { body, ...options }),
    patch: (url: string, body?: unknown) => request('PATCH', url, { body }),
    put: (url: string, body?: unknown) => request('PUT', url, { body }),
    del: (url: string) => request('DELETE', url),
  }
}

/** Logt in via de echte route, zodat sessie en csrf net zo werken als in de browser. */
export async function loginAs(
  app: FastifyInstance,
  credentials: { email: string; password: string },
) {
  const c = client(app)
  await c.get('/api/health')
  const response = await c.post('/api/auth/login', credentials)
  if (response.status !== 200) {
    throw new Error(`inloggen mislukt (${response.status}): ${JSON.stringify(response.body)}`)
  }
  return c
}
