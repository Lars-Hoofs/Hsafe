import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { users } from '../src/db/schema.js'
import { client, createTestApp } from './helpers/app.js'
import { resetDb } from './helpers/db.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

const admin = {
  email: 'beheer@example.org',
  displayName: 'Beheerder',
  password: 'een lang genoeg wachtwoord',
}

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

async function setupAdmin() {
  const c = client(harness.app)
  await c.get('/api/setup/status')
  const response = await c.post('/api/setup', admin)
  expect(response.status).toBe(200)
  return c
}

describe('eerste installatie', () => {
  it('meldt dat setup nodig is zolang er geen gebruiker is', async () => {
    const c = client(harness.app)
    expect((await c.get('/api/setup/status')).body).toEqual({ needed: true })
    await c.post('/api/setup', admin)
    expect((await c.get('/api/setup/status')).body).toEqual({ needed: false })
  })

  it('maakt de eerste gebruiker beheerder', async () => {
    await setupAdmin()
    const [user] = await harness.db.select().from(users).where(eq(users.email, admin.email))
    expect(user?.isAdmin).toBe(true)
    expect(user?.passwordHash?.startsWith('$argon2id$')).toBe(true)
  })

  it('laat geen tweede setup toe', async () => {
    const c = await setupAdmin()
    const second = await c.post('/api/setup', { ...admin, email: 'tweede@example.org' })
    expect(second.status).toBe(409)
  })

  it('weigert een te kort wachtwoord', async () => {
    const c = client(harness.app)
    await c.get('/api/setup/status')
    const response = await c.post('/api/setup', { ...admin, password: 'kort' })
    expect(response.status).toBe(400)
  })
})

describe('inloggen', () => {
  it('geeft een sessie bij de juiste gegevens', async () => {
    await setupAdmin()
    const c = client(harness.app)
    await c.get('/api/setup/status')
    const login = await c.post('/api/auth/login', {
      email: admin.email,
      password: admin.password,
    })
    expect(login.status).toBe(200)
    expect(c.cookies.get('kluis_session')).toBeTruthy()

    const me = await c.get('/api/auth/me')
    expect(me.status).toBe(200)
    expect((me.body as { user: { email: string } }).user.email).toBe(admin.email)
  })

  it('geeft dezelfde fout bij een onbekend adres en een fout wachtwoord', async () => {
    await setupAdmin()
    const c = client(harness.app)
    await c.get('/api/setup/status')

    const onbekend = await c.post('/api/auth/login', {
      email: 'niemand@example.org',
      password: admin.password,
    })
    const fout = await c.post('/api/auth/login', { email: admin.email, password: 'fout maar lang' })

    expect(onbekend.status).toBe(401)
    expect(fout.status).toBe(401)
    expect(onbekend.body).toEqual(fout.body)
  })

  it('blokkeert het account na tien mislukte pogingen, ook vanaf andere adressen', async () => {
    await setupAdmin()

    // Elke poging vanaf een eigen adres, zodat de rate limiter per ip hier niet
    // meespeelt en we echt de accountblokkade meten.
    for (let i = 0; i < 10; i++) {
      const poging = client(harness.app)
      await poging.get('/api/setup/status')
      const response = await poging.post('/api/auth/login', {
        email: admin.email,
        password: 'fout maar lang',
      })
      expect(response.status).toBe(401)
    }

    const laatste = client(harness.app)
    await laatste.get('/api/setup/status')
    const geblokkeerd = await laatste.post('/api/auth/login', {
      email: admin.email,
      password: admin.password,
    })
    expect(geblokkeerd.status).toBe(429)
  })

  it('limiteert per ip, los van het account', async () => {
    await setupAdmin()
    const c = client(harness.app)
    await c.get('/api/setup/status')

    const statussen: number[] = []
    for (let i = 0; i < 11; i++) {
      const response = await c.post('/api/auth/login', {
        email: `iemand${i}@example.org`,
        password: 'fout maar lang',
      })
      statussen.push(response.status)
    }
    expect(statussen.slice(0, 10)).toEqual(Array<number>(10).fill(401))
    expect(statussen.at(-1)).toBe(429)
  })

  it('trekt de sessie in bij uitloggen', async () => {
    await setupAdmin()
    const c = client(harness.app)
    await c.get('/api/setup/status')
    await c.post('/api/auth/login', { email: admin.email, password: admin.password })

    const cookie = c.cookies.get('kluis_session')!
    expect((await c.post('/api/auth/logout')).status).toBe(200)

    const hergebruik = client(harness.app)
    await hergebruik.get('/api/setup/status')
    const csrf = hergebruik.cookies.get('kluis_csrf')!
    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `kluis_session=${cookie}; kluis_csrf=${csrf}` },
    })
    expect(response.statusCode).toBe(401)
  })
})

describe('csrf', () => {
  it('weigert een POST met een verkeerd csrf-token', async () => {
    const c = client(harness.app)
    await c.get('/api/setup/status')
    const response = await c.post('/api/setup', admin, {
      headers: { 'x-csrf-token': 'niet-het-juiste-token' },
    })
    expect(response.status).toBe(403)
  })

  it('weigert een POST zonder csrf-header', async () => {
    const eerst = client(harness.app)
    await eerst.get('/api/setup/status')
    const csrf = eerst.cookies.get('kluis_csrf')!

    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/setup',
      headers: { origin: 'https://app.kluis.localhost', cookie: `kluis_csrf=${csrf}` },
      payload: admin,
    })
    expect(response.statusCode).toBe(403)
  })

  it('weigert een POST vanaf een andere origin', async () => {
    const c = client(harness.app, 'https://kwaadaardig.example')
    await c.get('/api/setup/status')
    const response = await c.post('/api/setup', admin)
    expect(response.status).toBe(403)
  })
})

describe('wachtwoord wijzigen', () => {
  it('logt andere sessies uit maar houdt de huidige geldig', async () => {
    await setupAdmin()
    const eerste = client(harness.app)
    await eerste.get('/api/setup/status')
    await eerste.post('/api/auth/login', { email: admin.email, password: admin.password })

    const tweede = client(harness.app)
    await tweede.get('/api/setup/status')
    await tweede.post('/api/auth/login', { email: admin.email, password: admin.password })

    const gewijzigd = await tweede.post('/api/auth/password', {
      currentPassword: admin.password,
      newPassword: 'een ander lang wachtwoord',
    })
    expect(gewijzigd.status).toBe(200)

    expect((await tweede.get('/api/auth/me')).status).toBe(200)
    expect((await eerste.get('/api/auth/me')).status).toBe(401)
  })
})
