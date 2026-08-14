import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { splitPath } from '../src/webdav/paths.js'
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
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
})
beforeEach(() => resetDb(harness.sql))

/** Maakt een app-wachtwoord aan en geeft de basic-auth-header terug. */
async function davAuth(gebruiker: { email: string; password: string }) {
  const c = await loginAs(harness.app, gebruiker)
  const gemaakt = await c.post('/api/app-passwords', { name: 'Verkenner' })
  const { username, password } = gemaakt.body as { username: string; password: string }
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
}

function dav(
  method: string,
  url: string,
  options: { auth?: string; body?: string | Buffer; headers?: Record<string, string> } = {},
) {
  return harness.app.inject({
    method: method as 'GET',
    url,
    headers: {
      ...(options.auth ? { authorization: options.auth } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { payload: options.body }),
  })
}

describe('toegang', () => {
  it('vraagt om inloggegevens zonder app-wachtwoord', async () => {
    const response = await dav('PROPFIND', '/dav/')
    expect(response.statusCode).toBe(401)
    expect(response.headers['www-authenticate']).toContain('Basic')
  })

  it('weigert het gewone accountwachtwoord', async () => {
    const user = await createUser(harness.db, { isAdmin: true })
    const auth = `Basic ${Buffer.from(`${user.email}:${user.password}`).toString('base64')}`
    expect((await dav('PROPFIND', '/dav/', { auth })).statusCode).toBe(401)
  })

  it('weigert een ingetrokken app-wachtwoord', async () => {
    const user = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, user)
    const gemaakt = await c.post('/api/app-passwords', { name: 'Tijdelijk' })
    const { id, username, password } = gemaakt.body as {
      id: string
      username: string
      password: string
    }
    const auth = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
    expect((await dav('PROPFIND', '/dav/', { auth })).statusCode).toBe(207)

    await c.del(`/api/app-passwords/${id}`)
    expect((await dav('PROPFIND', '/dav/', { auth })).statusCode).toBe(401)
  })

  it('meldt zich met OPTIONS als een dav-server', async () => {
    const response = await dav('OPTIONS', '/dav/')
    expect(response.statusCode).toBe(204)
    expect(response.headers.dav).toBe('1')
    expect(String(response.headers.allow)).toContain('PROPFIND')
  })
})

describe('bladeren', () => {
  it('toont de inhoud van een map', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Projecten')
    await createFolder(harness.db, map.id, 'Binnenin')
    const auth = await davAuth(admin)

    const response = await dav('PROPFIND', '/dav/', { auth, headers: { depth: '1' } })
    expect(response.statusCode).toBe(207)
    expect(response.body).toContain('<D:displayname>Projecten</D:displayname>')
    expect(response.body).toContain('<D:collection/>')

    const diep = await dav('PROPFIND', '/dav/Projecten', { auth, headers: { depth: '1' } })
    expect(diep.body).toContain('Binnenin')
  })

  it('laat een gebruiker niets zien waar hij geen recht op heeft', async () => {
    const user = await createUser(harness.db)
    const eigen = await createFolder(harness.db, ROOT_NODE_ID, 'Van mij')
    await createFolder(harness.db, ROOT_NODE_ID, 'Van een ander')
    await grant(harness.db, eigen.id, { type: 'user', id: user.id }, 'editor')
    const auth = await davAuth(user)

    expect((await dav('PROPFIND', '/dav/Van een ander', { auth })).statusCode).toBe(404)
    expect((await dav('PROPFIND', '/dav/Van mij', { auth })).statusCode).toBe(207)
  })

  it('weigert paden met . of .. en alles buiten /dav', () => {
    expect(splitPath('/dav/Projecten/Binnenin')).toEqual(['Projecten', 'Binnenin'])
    expect(splitPath('/dav')).toEqual([])
    expect(splitPath('/dav/Map%20met%20spaties')).toEqual(['Map met spaties'])

    expect(splitPath('/dav/Projecten/../geheim')).toBeNull()
    expect(splitPath('/dav/./Projecten')).toBeNull()
    expect(splitPath('/dav/Projecten/%2e%2e/geheim')).toBeNull()
    expect(splitPath('/dav/Map%2Fmet%2Fschuine')).toBeNull()
    expect(splitPath('/etc/passwd')).toBeNull()
    expect(splitPath('/davver/iets')).toBeNull()
  })
})

describe('schrijven', () => {
  it('zet een bestand neer en leest het terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const auth = await davAuth(admin)

    const gezet = await dav('PUT', '/dav/Documenten/notitie.txt', {
      auth,
      body: 'hallo via webdav',
      headers: { 'content-type': 'text/plain' },
    })
    expect(gezet.statusCode).toBe(201)

    const terug = await dav('GET', '/dav/Documenten/notitie.txt', { auth })
    expect(terug.statusCode).toBe(200)
    expect(terug.body).toBe('hallo via webdav')
    expect(terug.headers['content-disposition']).toBe('attachment')
  })

  it('maakt een nieuwe versie bij overschrijven', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const auth = await davAuth(admin)

    await dav('PUT', '/dav/Documenten/brief.txt', { auth, body: 'eerste' })
    await dav('PUT', '/dav/Documenten/brief.txt', { auth, body: 'tweede versie' })

    expect((await dav('GET', '/dav/Documenten/brief.txt', { auth })).body).toBe('tweede versie')
    const versies = await harness.sql`SELECT version FROM file_versions ORDER BY version`
    expect(versies.map((v) => v.version)).toEqual([1, 2])
  })

  it('maakt en verwijdert een map', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const auth = await davAuth(admin)

    expect((await dav('MKCOL', '/dav/Nieuw', { auth })).statusCode).toBe(201)
    expect((await dav('MKCOL', '/dav/Nieuw', { auth })).statusCode).toBe(405)
    expect((await dav('PROPFIND', '/dav/Nieuw', { auth })).statusCode).toBe(207)

    expect((await dav('DELETE', '/dav/Nieuw', { auth })).statusCode).toBe(204)
    expect((await dav('PROPFIND', '/dav/Nieuw', { auth })).statusCode).toBe(404)
  })

  it('gooit verwijderde bestanden in de prullenbak in plaats van weg', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const auth = await davAuth(admin)
    await dav('PUT', '/dav/Documenten/weg.txt', { auth, body: 'per ongeluk' })
    await dav('DELETE', '/dav/Documenten/weg.txt', { auth })

    const c = await loginAs(harness.app, admin)
    const bak = (await c.get('/api/trash')).body as { items: { name: string }[] }
    expect(bak.items.map((i) => i.name)).toContain('weg.txt')
  })

  it('verplaatst en hernoemt', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    await createFolder(harness.db, ROOT_NODE_ID, 'Archief')
    const auth = await davAuth(admin)
    await dav('PUT', '/dav/Documenten/brief.txt', { auth, body: 'inhoud' })

    const verplaatst = await dav('MOVE', '/dav/Documenten/brief.txt', {
      auth,
      headers: { destination: 'https://app.kluis.localhost/dav/Archief/oude-brief.txt' },
    })
    expect(verplaatst.statusCode).toBe(201)

    expect((await dav('GET', '/dav/Documenten/brief.txt', { auth })).statusCode).toBe(404)
    expect((await dav('GET', '/dav/Archief/oude-brief.txt', { auth })).body).toBe('inhoud')
  })

  it('kopieert met inhoud en al', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    await createFolder(harness.db, ROOT_NODE_ID, 'Archief')
    const auth = await davAuth(admin)
    await dav('PUT', '/dav/Documenten/brief.txt', { auth, body: 'inhoud' })

    const gekopieerd = await dav('COPY', '/dav/Documenten/brief.txt', {
      auth,
      headers: { destination: 'https://app.kluis.localhost/dav/Archief/kopie.txt' },
    })
    expect(gekopieerd.statusCode).toBe(201)
    expect((await dav('GET', '/dav/Archief/kopie.txt', { auth })).body).toBe('inhoud')
    expect((await dav('GET', '/dav/Documenten/brief.txt', { auth })).body).toBe('inhoud')
  })

  it('laat een viewer lezen maar niet schrijven', async () => {
    const kijker = await createUser(harness.db)
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Alleen lezen')
    await grant(harness.db, map.id, { type: 'user', id: kijker.id }, 'viewer')

    const beheerAuth = await davAuth(admin)
    await dav('PUT', '/dav/Alleen lezen/brief.txt', { auth: beheerAuth, body: 'inhoud' })

    const auth = await davAuth(kijker)
    expect((await dav('GET', '/dav/Alleen lezen/brief.txt', { auth })).statusCode).toBe(200)
    expect(
      (await dav('PUT', '/dav/Alleen lezen/nieuw.txt', { auth, body: 'nee' })).statusCode,
    ).toBe(403)
    expect((await dav('DELETE', '/dav/Alleen lezen/brief.txt', { auth })).statusCode).toBe(403)
    expect((await dav('MKCOL', '/dav/Alleen lezen/map', { auth })).statusCode).toBe(403)
  })

  it('weigert een naam die de database ook niet zou accepteren', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const auth = await davAuth(admin)
    expect((await dav('MKCOL', '/dav/einde.', { auth })).statusCode).toBe(400)
  })
})
