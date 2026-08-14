import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { koppelOidcGebruiker } from '../src/auth/oidc.js'
import { users } from '../src/db/schema.js'
import { client, createTestApp } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createUser } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

const claims = (extra: Record<string, unknown> = {}) => ({
  sub: 'extern-123',
  email: 'nieuw@example.org',
  emailVerified: true,
  name: 'Nieuwe Collega',
  ...extra,
})

describe('gebruikers koppelen', () => {
  it('koppelt aan een bestaand account met hetzelfde adres', async () => {
    const bestaand = await createUser(harness.db, { email: 'nieuw@example.org' })

    const koppeling = await koppelOidcGebruiker(harness.db, claims(), { allowSignup: false })
    expect(koppeling).toEqual({ soort: 'gekoppeld', userId: bestaand.id })

    const [na] = await harness.db.select().from(users).where(eq(users.id, bestaand.id))
    expect(na?.authProvider).toBe('oidc')
    expect(na?.externalId).toBe('extern-123')
    // Het wachtwoord blijft staan, zodat inloggen blijft werken als de
    // provider onbereikbaar is.
    expect(na?.passwordHash).toBeTruthy()
  })

  it('herkent een al gekoppeld account aan het externe id, niet aan het adres', async () => {
    const bestaand = await createUser(harness.db, { email: 'oud@example.org' })
    await harness.db
      .update(users)
      .set({ authProvider: 'oidc', externalId: 'extern-123' })
      .where(eq(users.id, bestaand.id))

    // Ander e-mailadres in de claims: de vastgelegde koppeling wint.
    const koppeling = await koppelOidcGebruiker(
      harness.db,
      claims({ email: 'anders@example.org' }),
      {
        allowSignup: false,
      },
    )
    expect(koppeling).toEqual({ soort: 'bestaand', userId: bestaand.id })
  })

  it('weigert een adres dat de provider niet heeft geverifieerd', async () => {
    await createUser(harness.db, { email: 'nieuw@example.org' })
    await expect(
      koppelOidcGebruiker(harness.db, claims({ emailVerified: false }), { allowSignup: false }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('weigert claims zonder e-mailadres', async () => {
    await expect(
      koppelOidcGebruiker(harness.db, claims({ email: undefined }), { allowSignup: false }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('maakt standaard geen nieuw account aan', async () => {
    await expect(
      koppelOidcGebruiker(harness.db, claims(), { allowSignup: false }),
    ).rejects.toMatchObject({ status: 403 })
    expect(await harness.db.select().from(users)).toHaveLength(0)
  })

  it('maakt wel een account aan als dat is toegestaan', async () => {
    const koppeling = await koppelOidcGebruiker(harness.db, claims(), { allowSignup: true })
    expect(koppeling.soort).toBe('nieuw')

    const [gemaakt] = await harness.db.select().from(users)
    expect(gemaakt?.email).toBe('nieuw@example.org')
    expect(gemaakt?.displayName).toBe('Nieuwe Collega')
    // Geen wachtwoord: dit account bestaat alleen bij de provider.
    expect(gemaakt?.passwordHash).toBeNull()
  })

  it('laat een gedeactiveerd account niet binnen', async () => {
    const bestaand = await createUser(harness.db, { email: 'nieuw@example.org' })
    await harness.db.update(users).set({ isActive: false }).where(eq(users.id, bestaand.id))

    await expect(
      koppelOidcGebruiker(harness.db, claims(), { allowSignup: true }),
    ).rejects.toMatchObject({ status: 403 })
  })
})

describe('zonder provider ingesteld', () => {
  it('meldt dat sso uit staat', async () => {
    const c = client(harness.app)
    const antwoord = (await c.get('/api/auth/providers')).body as {
      oidc: { enabled: boolean }
    }
    expect(antwoord.oidc.enabled).toBe(false)
  })

  it('geeft 404 op de inlogroutes', async () => {
    const c = client(harness.app)
    expect((await c.get('/api/auth/oidc/start')).status).toBe(404)
    expect((await c.get('/api/auth/oidc/callback')).status).toBe(404)
  })
})
