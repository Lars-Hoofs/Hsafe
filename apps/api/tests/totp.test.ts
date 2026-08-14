import { eq } from 'drizzle-orm'
import { TOTP, Secret } from 'otpauth'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { users } from '../src/db/schema.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { testConfig } from './helpers/config.js'
import { connect, resetDb } from './helpers/db.js'
import { createUser } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

function huidigeCode(secret: string): string {
  return new TOTP({ issuer: 'Kluis', secret: Secret.fromBase32(secret) }).generate()
}

/** Doorloopt het instellen tot en met de eerste geldige code. */
async function zetTweefactorAan(gebruiker: { email: string; password: string }) {
  const c = await loginAs(harness.app, gebruiker)
  const setup = await c.post('/api/auth/totp/setup')
  const { secret } = setup.body as { secret: string; uri: string; qr: string }

  const aan = await c.post('/api/auth/totp/enable', { code: huidigeCode(secret) })
  expect(aan.status).toBe(200)
  const { recoveryCodes } = aan.body as { recoveryCodes: string[] }
  return { c, secret, recoveryCodes }
}

describe('tweefactor instellen', () => {
  it('geeft een geheim met qr en zet het pas aan na een geldige code', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)

    const setup = await c.post('/api/auth/totp/setup')
    expect(setup.status).toBe(200)
    const { secret, uri, qr } = setup.body as { secret: string; uri: string; qr: string }
    expect(uri).toContain('otpauth://totp/')
    expect(qr.startsWith('data:image/png;base64,')).toBe(true)

    // Nog niet aan: een verkeerde code zet niets aan.
    expect((await c.post('/api/auth/totp/enable', { code: '000000' })).status).toBe(401)
    const [voor] = await harness.db.select().from(users).where(eq(users.id, user.id))
    expect(voor?.totpEnabled).toBe(false)

    const aan = await c.post('/api/auth/totp/enable', { code: huidigeCode(secret) })
    expect(aan.status).toBe(200)
    expect((aan.body as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10)

    const [na] = await harness.db.select().from(users).where(eq(users.id, user.id))
    expect(na?.totpEnabled).toBe(true)
  })

  it('bewaart de herstelcodes alleen gehasht', async () => {
    const user = await createUser(harness.db)
    const { recoveryCodes } = await zetTweefactorAan(user)

    const rijen = await harness.sql`SELECT code_hash FROM recovery_codes`
    expect(rijen).toHaveLength(10)
    for (const rij of rijen) {
      expect(recoveryCodes).not.toContain(String(rij.code_hash))
    }
  })
})

describe('inloggen met tweefactor', () => {
  it('geeft pas een sessie na de tweede stap', async () => {
    const user = await createUser(harness.db)
    const { secret } = await zetTweefactorAan(user)

    const nieuw = client(harness.app)
    await nieuw.get('/api/health')
    const eerste = await nieuw.post('/api/auth/login', {
      email: user.email,
      password: user.password,
    })
    expect(eerste.status).toBe(200)
    const { totpRequired, challenge } = eerste.body as { totpRequired: boolean; challenge: string }
    expect(totpRequired).toBe(true)
    expect(nieuw.cookies.get('kluis_session')).toBeUndefined()
    expect((await nieuw.get('/api/auth/me')).status).toBe(401)

    const fout = await nieuw.post('/api/auth/totp', { challenge, code: '000000' })
    expect(fout.status).toBe(401)

    const goed = await nieuw.post('/api/auth/totp', { challenge, code: huidigeCode(secret) })
    expect(goed.status).toBe(200)
    expect((await nieuw.get('/api/auth/me')).status).toBe(200)
  })

  it('accepteert een herstelcode en gebruikt hem maar een keer', async () => {
    const user = await createUser(harness.db)
    const { recoveryCodes } = await zetTweefactorAan(user)
    const herstelcode = recoveryCodes[0]!

    const eerste = client(harness.app)
    await eerste.get('/api/health')
    const { challenge } = (
      await eerste.post('/api/auth/login', { email: user.email, password: user.password })
    ).body as { challenge: string }

    expect((await eerste.post('/api/auth/totp', { challenge, code: herstelcode })).status).toBe(200)

    const tweede = client(harness.app)
    await tweede.get('/api/health')
    const opnieuw = (
      await tweede.post('/api/auth/login', { email: user.email, password: user.password })
    ).body as { challenge: string }
    expect(
      (await tweede.post('/api/auth/totp', { challenge: opnieuw.challenge, code: herstelcode }))
        .status,
    ).toBe(401)
  })

  it('weigert een uitdaging die niet ondertekend is', async () => {
    const user = await createUser(harness.db)
    const { secret } = await zetTweefactorAan(user)

    const b = client(harness.app)
    await b.get('/api/health')
    const response = await b.post('/api/auth/totp', {
      challenge: `${user.id}.9999999999.verzonnen`,
      code: huidigeCode(secret),
    })
    expect(response.status).toBe(401)
  })

  it('laat een beheerder tweefactor terugzetten voor wie zijn toestel kwijt is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const user = await createUser(harness.db)
    await zetTweefactorAan(user)

    const beheer = await loginAs(harness.app, admin)
    expect((await beheer.post(`/api/admin/users/${user.id}/totp-reset`)).status).toBe(200)

    const opnieuw = await loginAs(harness.app, user)
    expect((await opnieuw.get('/api/auth/me')).status).toBe(200)
  })
})

describe('verplichte tweefactor', () => {
  it('sluit de applicatie af tot het is ingesteld', async () => {
    const { sql, db } = connect()
    const app = await buildApp(testConfig({ REQUIRE_TOTP: 'true' }), db, undefined, {
      async verwerkVersie() {},
      async close() {},
    })

    try {
      await resetDb(sql)
      const user = await createUser(db)

      const c = client(app)
      await c.get('/api/health')
      await c.post('/api/auth/login', { email: user.email, password: user.password })

      // Ingelogd, maar de rest is dicht.
      const ik = await c.get('/api/auth/me')
      expect(ik.status).toBe(200)
      expect((ik.body as { mustSetUpTotp: boolean }).mustSetUpTotp).toBe(true)
      expect((await c.get('/api/nodes/root')).status).toBe(403)
      expect((await c.get('/api/trash')).status).toBe(403)

      // Instellen mag wel, en daarna gaat alles weer open.
      const { secret } = (await c.post('/api/auth/totp/setup')).body as { secret: string }
      expect((await c.post('/api/auth/totp/enable', { code: huidigeCode(secret) })).status).toBe(
        200,
      )
      expect((await c.get('/api/trash')).status).toBe(200)

      // Uitzetten mag niet zolang het verplicht is.
      expect((await c.post('/api/auth/totp/disable', { password: user.password })).status).toBe(400)
    } finally {
      await app.close()
      await sql.end()
    }
  })
})
