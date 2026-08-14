import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
  harness = await createTestApp()
})
afterAll(async () => {
  await harness.close()
  await rm(harness.config.STORAGE_PATH, { recursive: true, force: true })
})
beforeEach(() => resetDb(harness.sql))

type Client = Awaited<ReturnType<typeof loginAs>>

function metadata(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',')
}

/** Doorloopt het tus-protocol: aanmaken, dan de inhoud in een keer sturen. */
async function upload(
  c: Client,
  parentId: string,
  filename: string,
  content: string,
  filetype = 'text/plain',
) {
  const created = await c.request('POST', '/api/uploads', {
    headers: {
      'tus-resumable': '1.0.0',
      'upload-length': String(Buffer.byteLength(content)),
      'upload-metadata': metadata({ parentId, filename, filetype }),
    },
  })
  if (created.status !== 201) return { created, patched: null }

  const location = String(created.headers.location)
  const path = new URL(location, 'https://app.kluis.localhost').pathname

  const patched = await c.request('PATCH', path, {
    body: content,
    headers: {
      'tus-resumable': '1.0.0',
      'upload-offset': '0',
      'content-type': 'application/offset+octet-stream',
    },
  })
  return { created, patched, path }
}

type Listing = { children?: { id: string; name: string; size: number | null }[] }

describe('uploaden', () => {
  it('zet een bestand in een map en toont het in de lijst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { created, patched } = await upload(c, map.id, 'notitie.txt', 'hallo kluis')
    expect(created.status).toBe(201)
    expect(patched?.status).toBe(200)

    const listing = (await c.get(`/api/nodes/${map.id}`)).body as Listing
    const bestand = listing.children?.find((k) => k.name === 'notitie.txt')
    expect(bestand?.size).toBe(11)
  })

  it('maakt een nieuwe versie bij een tweede upload met dezelfde naam', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'notitie.txt', 'eerste')
    await upload(c, map.id, 'notitie.txt', 'tweede versie')

    const listing = (await c.get(`/api/nodes/${map.id}`)).body as Listing
    const bestanden = listing.children?.filter((k) => k.name === 'notitie.txt')
    expect(bestanden).toHaveLength(1)
    expect(bestanden?.[0]?.size).toBe(13)

    const versies = await harness.sql`
      SELECT version FROM file_versions ORDER BY version
    `
    expect(versies.map((v) => v.version)).toEqual([1, 2])
  })

  it('weigert een upload naar een map waar de gebruiker geen editor is', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Alleen lezen')
    await grant(harness.db, map.id, { type: 'user', id: user.id }, 'viewer')

    const c = await loginAs(harness.app, user)
    const { created } = await upload(c, map.id, 'stiekem.txt', 'nee')
    expect(created.status).toBe(404)
  })

  it('weigert een upload zonder sessie', async () => {
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const anoniem = (await import('./helpers/app.js')).client(harness.app)
    await anoniem.get('/api/health')

    const { created } = await upload(anoniem, map.id, 'nee.txt', 'nee')
    expect(created.status).toBe(401)
  })

  it('laat niemand anders verder schrijven aan een lopende upload', async () => {
    const eigenaar = await createUser(harness.db, { isAdmin: true })
    const indringer = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')

    const c = await loginAs(harness.app, eigenaar)
    const created = await c.request('POST', '/api/uploads', {
      headers: {
        'tus-resumable': '1.0.0',
        'upload-length': '20',
        'upload-metadata': metadata({ parentId: map.id, filename: 'half.txt' }),
      },
    })
    const path = new URL(String(created.headers.location), 'https://app.kluis.localhost').pathname

    const kaper = await loginAs(harness.app, indringer)
    const response = await kaper.request('PATCH', path, {
      body: 'gekaapt',
      headers: {
        'tus-resumable': '1.0.0',
        'upload-offset': '0',
        'content-type': 'application/offset+octet-stream',
      },
    })
    expect(response.status).toBe(404)
  })
})

describe('downloaden', () => {
  async function uploadEnPakUrl(c: Client, mapId: string, inline: boolean) {
    await upload(c, mapId, 'notitie.txt', 'hallo kluis')
    const listing = (await c.get(`/api/nodes/${mapId}`)).body as Listing
    const bestand = listing.children!.find((k) => k.name === 'notitie.txt')!
    const response = await c.get(`/api/nodes/${bestand.id}/download-url?inline=${inline}`)
    return { bestand, response }
  }

  it('geeft een ondertekende link naar de files-origin', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { response } = await uploadEnPakUrl(c, map.id, false)
    const { url } = response.body as { url: string }
    expect(url.startsWith('https://files.kluis.localhost/d/')).toBe(true)
  })

  it('levert de inhoud op de files-origin met een attachment-header', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { response } = await uploadEnPakUrl(c, map.id, false)
    const { url } = response.body as { url: string }

    const inhoud = await harness.app.inject({
      method: 'GET',
      url: new URL(url).pathname,
      headers: { host: 'files.kluis.localhost' },
    })
    expect(inhoud.statusCode).toBe(200)
    expect(inhoud.body).toBe('hallo kluis')
    expect(inhoud.headers['content-disposition']).toContain('attachment')
    expect(inhoud.headers['content-security-policy']).toContain("default-src 'none'")
  })

  it('weigert dezelfde link op de app-origin', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { response } = await uploadEnPakUrl(c, map.id, false)
    const { url } = response.body as { url: string }

    const inhoud = await harness.app.inject({
      method: 'GET',
      url: new URL(url).pathname,
      headers: { host: 'app.kluis.localhost' },
    })
    expect(inhoud.statusCode).toBe(404)
  })

  it('weigert een geknoeid token', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { response } = await uploadEnPakUrl(c, map.id, false)
    const { url } = response.body as { url: string }
    const geknoeid = new URL(url).pathname.replace('attachment', 'inline')

    const inhoud = await harness.app.inject({
      method: 'GET',
      url: geknoeid,
      headers: { host: 'files.kluis.localhost' },
    })
    expect(inhoud.statusCode).toBe(404)
  })

  it('geeft geen download-url aan iemand zonder recht op het bestand', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const buitenstaander = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { bestand } = await uploadEnPakUrl(c, map.id, false)

    const b = await loginAs(harness.app, buitenstaander)
    expect((await b.get(`/api/nodes/${bestand.id}/download-url`)).status).toBe(404)
  })

  it('ondersteunt een range-verzoek voor media', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    const { response } = await uploadEnPakUrl(c, map.id, false)
    const { url } = response.body as { url: string }

    const deel = await harness.app.inject({
      method: 'GET',
      url: new URL(url).pathname,
      headers: { host: 'files.kluis.localhost', range: 'bytes=0-4' },
    })
    expect(deel.statusCode).toBe(206)
    expect(deel.body).toBe('hallo')
    expect(deel.headers['content-range']).toBe('bytes 0-4/11')
  })
})
