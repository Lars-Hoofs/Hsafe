import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { opruimenAuditLog, opruimenHalveUploads, opruimenSessies } from '../src/files/opruimen.js'
import { auditLog, sessions } from '../src/db/schema.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createUser } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>
const OPSLAG = '/tmp/kluis-opruim-test'

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(async () => {
  await harness.close()
  await rm(OPSLAG, { recursive: true, force: true })
})
beforeEach(async () => {
  await resetDb(harness.sql)
  await rm(OPSLAG, { recursive: true, force: true })
})

describe('halve uploads', () => {
  it('ruimt op wat een dag niet is aangeraakt en laat de rest staan', async () => {
    const incoming = join(OPSLAG, 'incoming')
    await mkdir(incoming, { recursive: true })

    await writeFile(join(incoming, 'oud'), 'halve upload')
    await writeFile(join(incoming, 'oud.json'), '{}')
    await writeFile(join(incoming, 'loopt-nog'), 'wordt nog geschreven')

    const gisteren = new Date(Date.now() - 30 * 60 * 60 * 1000)
    await utimes(join(incoming, 'oud'), gisteren, gisteren)
    await utimes(join(incoming, 'oud.json'), gisteren, gisteren)

    expect(await opruimenHalveUploads(OPSLAG)).toBe(2)
    expect(await readdir(incoming)).toEqual(['loopt-nog'])
  })

  it('valt niet over een opslag zonder incoming-map', async () => {
    expect(await opruimenHalveUploads(OPSLAG)).toBe(0)
  })
})

describe('sessies', () => {
  it('verwijdert verlopen en ingetrokken sessies, maar niet de actieve', async () => {
    const user = await createUser(harness.db)
    const actief = await loginAs(harness.app, user)
    expect((await actief.get('/api/auth/me')).status).toBe(200)

    await harness.db.insert(sessions).values([
      {
        userId: user.id,
        tokenHash: 'verlopen',
        expiresAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
      },
      {
        userId: user.id,
        tokenHash: 'ingetrokken',
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
      },
    ])

    expect(await opruimenSessies(harness.db)).toBe(2)
    expect((await actief.get('/api/auth/me')).status).toBe(200)
  })
})

describe('audit log', () => {
  it('bewaart alles zolang er geen termijn is ingesteld', async () => {
    await harness.db.insert(auditLog).values({ action: 'test.oud' })
    await harness.sql`UPDATE audit_log SET at = now() - interval '5 years'`

    expect(await opruimenAuditLog(harness.db, 0)).toBe(0)
    const over = await harness.db.select().from(auditLog)
    expect(over).toHaveLength(1)
  })

  it('snoeit wat ouder is dan de ingestelde termijn', async () => {
    await harness.db.insert(auditLog).values({ action: 'test.oud' })
    await harness.sql`UPDATE audit_log SET at = now() - interval '400 days'`
    await harness.db.insert(auditLog).values({ action: 'test.vers' })

    expect(await opruimenAuditLog(harness.db, 365)).toBe(1)
    const over = await harness.db.select().from(auditLog)
    expect(over.map((r) => r.action)).toEqual(['test.vers'])
  })
})
