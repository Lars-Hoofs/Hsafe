import { rm } from 'node:fs/promises'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { ROOT_NODE_ID, users } from '../src/db/schema.js'
import { ruimteVan, verbruikVan } from '../src/files/quota.js'
import { LocalStorage } from '../src/storage/storage.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { testConfig } from './helpers/config.js'
import { connect, resetDb } from './helpers/db.js'
import { createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
  harness = await createTestApp()
})
afterAll(async () => {
  await harness.close()
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
})
beforeEach(() => resetDb(harness.sql))

type Client = Awaited<ReturnType<typeof loginAs>>

function metadata(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',')
}

async function upload(c: Client, parentId: string, filename: string, content: string) {
  const created = await c.request('POST', '/api/uploads', {
    headers: {
      'tus-resumable': '1.0.0',
      'upload-length': String(Buffer.byteLength(content)),
      'upload-metadata': metadata({ parentId, filename, filetype: 'text/plain' }),
    },
  })
  if (created.status !== 201) return { created, patched: null }

  const path = new URL(String(created.headers.location), 'https://app.kluis.localhost').pathname
  const patched = await c.request('PATCH', path, {
    body: content,
    headers: {
      'tus-resumable': '1.0.0',
      'upload-offset': '0',
      'content-type': 'application/offset+octet-stream',
    },
  })
  return { created, patched }
}

describe('verbruik tellen', () => {
  it('telt versies apart maar een gedeelde opslagsleutel maar een keer', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const elders = await createFolder(harness.db, ROOT_NODE_ID, 'Elders')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'brief.txt', 'twaalf tekens')
    expect(await verbruikVan(harness.db, admin.id)).toBe(13)

    // Tweede versie: echt extra bytes, dus die tellen mee.
    await upload(c, map.id, 'brief.txt', 'een langere tweede versie')
    expect(await verbruikVan(harness.db, admin.id)).toBe(13 + 25)

    // Een kopie wijst naar dezelfde bytes en kost dus niets extra.
    const listing = (await c.get(`/api/nodes/${map.id}`)).body as {
      children: { id: string; name: string }[]
    }
    const bestand = listing.children.find((k) => k.name === 'brief.txt')!
    await c.post(`/api/nodes/${bestand.id}/copy`, { targetId: elders.id })
    expect(await verbruikVan(harness.db, admin.id)).toBe(13 + 25)
  })

  it('geeft onbeperkt terug als er geen quotum is ingesteld', async () => {
    const user = await createUser(harness.db)
    expect(await ruimteVan(harness.db, user.id, 0)).toEqual({
      used: 0,
      quota: 0,
      unlimited: true,
    })
  })

  it('laat een eigen quotum voorgaan op de standaard', async () => {
    const user = await createUser(harness.db)
    await harness.db.update(users).set({ quotaBytes: 500 }).where(eq(users.id, user.id))
    expect(await ruimteVan(harness.db, user.id, 1000)).toMatchObject({ quota: 500 })
  })
})

describe('quotum afdwingen', () => {
  async function appMetQuotum(bytes: number) {
    const { sql, db } = connect()
    const storage = new LocalStorage('/tmp/kluis-test-storage')
    const app = await buildApp(testConfig({ DEFAULT_QUOTA_BYTES: String(bytes) }), db, storage, {
      async verwerkVersie() {},
      async close() {},
    })
    return { app, db, sql }
  }

  it('weigert een upload die er niet meer bij past', async () => {
    const { app, db, sql } = await appMetQuotum(20)
    try {
      await resetDb(sql)
      const admin = await createUser(db, { isAdmin: true })
      const map = await createFolder(db, ROOT_NODE_ID, 'Documenten')
      const c = await loginAs(app, admin)

      expect((await upload(c, map.id, 'past.txt', 'twaalf tekens')).created.status).toBe(201)
      const tweede = await upload(c, map.id, 'past-niet.txt', 'dit past er echt niet meer bij')
      expect(tweede.created.status).toBe(413)
    } finally {
      await app.close()
      await sql.end()
    }
  })

  it('schrijft een upload via een deellink op het quotum van de maker', async () => {
    const { app, db, sql } = await appMetQuotum(20)
    try {
      await resetDb(sql)
      const eigenaar = await createUser(db)
      const map = await createFolder(db, ROOT_NODE_ID, 'Inbox')
      await grant(db, map.id, { type: 'user', id: eigenaar.id }, 'manager')

      const c = await loginAs(app, eigenaar)
      const { url } = (await c.post(`/api/nodes/${map.id}/shares`, { level: 'editor' })).body as {
        url: string
      }
      const token = new URL(url).pathname.split('/').at(-1)!

      const b = client(app)
      await b.get('/api/health')
      const eerste = await b.request('POST', '/api/uploads', {
        headers: {
          'tus-resumable': '1.0.0',
          'upload-length': '30',
          'upload-metadata': metadata({
            shareToken: token,
            parentId: map.id,
            filename: 'groot.txt',
          }),
        },
      })
      expect(eerste.status).toBe(413)
    } finally {
      await app.close()
      await sql.end()
    }
  })
})
