import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import {
  bewerkbaar,
  officeType,
  signCallback,
  signJwt,
  verifyCallback,
  verifyJwt,
} from '../src/office/onlyoffice.js'
import { LocalStorage } from '../src/storage/storage.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { testConfig } from './helpers/config.js'
import { connect, resetDb } from './helpers/db.js'
import { createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

describe('welke bestanden', () => {
  it('kent de editor per type en weet wat alleen te lezen is', () => {
    expect(officeType('verslag.docx')).toBe('word')
    expect(officeType('begroting.XLSX')).toBe('cell')
    expect(officeType('praatje.odp')).toBe('slide')
    expect(officeType('foto.png')).toBeNull()
    expect(officeType('zonder-extensie')).toBeNull()

    expect(bewerkbaar('verslag.docx')).toBe(true)
    expect(bewerkbaar('oud.doc')).toBe(false)
    expect(bewerkbaar('lijst.csv')).toBe(false)
  })
})

describe('handtekeningen', () => {
  it('accepteert een eigen jwt en weigert een geknoeide', () => {
    const token = signJwt({ document: { key: 'abc' } }, 'geheim')
    expect(verifyJwt(token, 'geheim')).toMatchObject({ document: { key: 'abc' } })
    expect(verifyJwt(token, 'ander geheim')).toBeNull()
    expect(verifyJwt(`${token}x`, 'geheim')).toBeNull()
    expect(verifyJwt('niet eens een jwt', 'geheim')).toBeNull()
  })

  it('weigert een verlopen jwt', () => {
    const verlopen = signJwt({ exp: Math.floor(Date.now() / 1000) - 10 }, 'geheim')
    expect(verifyJwt(verlopen, 'geheim')).toBeNull()
  })

  it('bindt het terugschrijf-token aan knoop, gebruiker en tijd', () => {
    const token = signCallback('knoop-1', 'gebruiker-1', 'geheim')
    expect(verifyCallback(token, 'geheim')).toEqual({
      nodeId: 'knoop-1',
      userId: 'gebruiker-1',
    })

    expect(verifyCallback(token, 'ander geheim')).toBeNull()
    expect(verifyCallback(token.replace('knoop-1', 'knoop-2'), 'geheim')).toBeNull()

    const later = Date.now() + 13 * 60 * 60 * 1000
    expect(verifyCallback(token, 'geheim', later)).toBeNull()
  })
})

describe('zonder Document Server', () => {
  it('geeft 404 op de editorconfiguratie', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)
    expect((await c.get(`/api/nodes/${map.id}/office`)).status).toBe(404)
  })
})

describe('met Document Server', () => {
  async function appMetOffice() {
    const { sql, db } = connect()
    const app = await buildApp(
      testConfig({
        ONLYOFFICE_URL: 'https://app.kluis.localhost/onlyoffice',
        ONLYOFFICE_JWT_SECRET: 'gedeeld geheim',
      }),
      db,
      new LocalStorage('/tmp/kluis-test-storage'),
      { async verwerkVersie() {}, async close() {} },
    )
    return { app, db, sql }
  }

  async function documentMaken(db: typeof harness.db, naam = 'verslag.docx') {
    const map = await createFolder(db, ROOT_NODE_ID, 'Documenten')
    const [node] = await db
      .insert((await import('../src/db/schema.js')).nodes)
      .values({ parentId: map.id, kind: 'file', name: naam })
      .returning()

    const { fileVersions, nodes } = await import('../src/db/schema.js')
    const [versie] = await db
      .insert(fileVersions)
      .values({
        nodeId: node!.id,
        version: 1,
        storageKey: '11111111-1111-4111-8111-111111111111',
        size: 10,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
      .returning()

    const { eq } = await import('drizzle-orm')
    await db.update(nodes).set({ currentVersionId: versie!.id }).where(eq(nodes.id, node!.id))
    return { map, node: node! }
  }

  it('geeft een editorconfiguratie met een ondertekend geheel', async () => {
    const { app, db, sql } = await appMetOffice()
    try {
      await resetDb(sql)
      const admin = await createUser(db, { isAdmin: true })
      const { node } = await documentMaken(db)

      const c = await loginAs(app, admin)
      const response = await c.get(`/api/nodes/${node.id}/office`)
      expect(response.status).toBe(200)

      const body = response.body as {
        serverUrl: string
        config: { token: string; editorConfig: { mode: string; callbackUrl: string } }
      }
      expect(body.serverUrl).toContain('/onlyoffice')
      expect(body.config.editorConfig.mode).toBe('edit')
      expect(body.config.editorConfig.callbackUrl).toContain('/api/office/callback/')
      expect(verifyJwt(body.config.token, 'gedeeld geheim')).toBeTruthy()
    } finally {
      await app.close()
      await sql.end()
    }
  })

  it('geeft een viewer alleen leesrechten en geen terugschrijf-adres', async () => {
    const { app, db, sql } = await appMetOffice()
    try {
      await resetDb(sql)
      const kijker = await createUser(db)
      const { map, node } = await documentMaken(db)
      await grant(db, map.id, { type: 'user', id: kijker.id }, 'viewer')

      const c = await loginAs(app, kijker)
      const body = (await c.get(`/api/nodes/${node.id}/office`)).body as {
        config: {
          editorConfig: { mode: string; callbackUrl?: string }
          document: { permissions: { edit: boolean } }
        }
      }
      expect(body.config.editorConfig.mode).toBe('view')
      expect(body.config.document.permissions.edit).toBe(false)
      expect(body.config.editorConfig.callbackUrl).toBeUndefined()
    } finally {
      await app.close()
      await sql.end()
    }
  })

  it('weigert een terugschrijf-verzoek zonder geldige handtekening', async () => {
    const { app, db, sql } = await appMetOffice()
    try {
      await resetDb(sql)
      const admin = await createUser(db, { isAdmin: true })
      const { node } = await documentMaken(db)
      const token = signCallback(node.id, admin.id, testConfig().SIGNED_URL_SECRET)

      const b = client(app)
      await b.get('/api/health')

      // Geen jwt van de Document Server erbij.
      expect(
        (await b.post(`/api/office/callback/${token}`, { status: 2, url: 'http://x/y' })).status,
      ).toBe(404)

      // Wel een jwt, maar met het verkeerde geheim.
      const verkeerd = signJwt({ status: 2 }, 'niet het gedeelde geheim')
      expect(
        (
          await b.post(`/api/office/callback/${token}`, {
            status: 2,
            url: 'http://x/y',
            token: verkeerd,
          })
        ).status,
      ).toBe(404)
    } finally {
      await app.close()
      await sql.end()
    }
  })

  it('accepteert een terugmelding zonder csrf-token, want die komt van een server', async () => {
    const { app, db, sql } = await appMetOffice()
    try {
      await resetDb(sql)
      const admin = await createUser(db, { isAdmin: true })
      const { node } = await documentMaken(db)
      const token = signCallback(node.id, admin.id, testConfig().SIGNED_URL_SECRET)

      // Precies zoals de Document Server het stuurt: geen cookie, geen
      // csrf-header, geen origin. Status 1 betekent "iemand heeft het
      // document geopend" en hoeft alleen bevestigd te worden.
      const response = await app.inject({
        method: 'POST',
        url: `/api/office/callback/${token}`,
        headers: { 'content-type': 'application/json' },
        payload: { status: 1, key: 'abc', token: signJwt({ status: 1 }, 'gedeeld geheim') },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ error: 0 })
    } finally {
      await app.close()
      await sql.end()
    }
  })

  it('weigert een verzonnen adres', async () => {
    const { app, sql } = await appMetOffice()
    try {
      await resetDb(sql)
      const b = client(app)
      await b.get('/api/health')
      const response = await b.post(`/api/office/callback/${'x'.repeat(40)}`, { status: 2 })
      expect(response.status).toBe(404)
    } finally {
      await app.close()
      await sql.end()
    }
  })
})
