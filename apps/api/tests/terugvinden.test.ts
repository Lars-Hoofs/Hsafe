import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFile, createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

type Lijst = { results: { id: string; name: string; by: string | null }[] }

describe('recent', () => {
  it('onthoudt welke mappen je opende, de laatste eerst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const een = await createFolder(harness.db, ROOT_NODE_ID, 'Een')
    const twee = await createFolder(harness.db, ROOT_NODE_ID, 'Twee')

    const c = await loginAs(harness.app, admin)
    await c.get(`/api/nodes/${een.id}`)
    await c.get(`/api/nodes/${twee.id}`)

    const namen = ((await c.get('/api/recent')).body as Lijst).results.map((r) => r.name)
    expect(namen.slice(0, 2)).toEqual(['Twee', 'Een'])
  })

  it('zet dezelfde map niet twee keer in de lijst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Een')

    const c = await loginAs(harness.app, admin)
    await c.get(`/api/nodes/${map.id}`)
    await c.get(`/api/nodes/${map.id}`)
    await c.get(`/api/nodes/${map.id}`)

    const namen = ((await c.get('/api/recent')).body as Lijst).results.map((r) => r.name)
    expect(namen.filter((naam) => naam === 'Een')).toHaveLength(1)
  })

  it('houdt de recente lijst van de een uit die van de ander', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Van een')

    const eersteClient = await loginAs(harness.app, een)
    await eersteClient.get(`/api/nodes/${map.id}`)

    const tweedeClient = await loginAs(harness.app, twee)
    expect(((await tweedeClient.get('/api/recent')).body as Lijst).results).toHaveLength(0)
  })

  it('toont bij wijzigingen van anderen niet je eigen werk', async () => {
    const ik = await createUser(harness.db, { isAdmin: true })
    const ander = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Samen')

    // createFile schrijft geen created_by, dus zetten we dat hier expliciet.
    const vanMij = await createFile(harness.db, harness.storage, map.id, 'van-mij.txt', 'a')
    const vanAnder = await createFile(harness.db, harness.storage, map.id, 'van-ander.txt', 'b')

    const { fileVersions } = await import('../src/db/schema.js')
    const { eq } = await import('drizzle-orm')
    await harness.db
      .update(fileVersions)
      .set({ createdBy: ik.id })
      .where(eq(fileVersions.nodeId, vanMij.id))
    await harness.db
      .update(fileVersions)
      .set({ createdBy: ander.id })
      .where(eq(fileVersions.nodeId, vanAnder.id))

    const c = await loginAs(harness.app, ik)
    const lijst = ((await c.get('/api/recent/anderen')).body as Lijst).results

    expect(lijst.map((r) => r.name)).toEqual(['van-ander.txt'])
    expect(lijst[0]?.by).toBe(ander.displayName)
  })
})

describe('favorieten', () => {
  it('pint en ontpint', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Belangrijk')

    const c = await loginAs(harness.app, admin)
    await c.request('PUT', `/api/favorites/${map.id}`)
    expect(((await c.get('/api/favorites')).body as Lijst).results.map((r) => r.name)).toEqual([
      'Belangrijk',
    ])

    await c.del(`/api/favorites/${map.id}`)
    expect(((await c.get('/api/favorites')).body as Lijst).results).toHaveLength(0)
  })

  it('laat je niets pinnen wat je niet mag zien', async () => {
    const user = await createUser(harness.db)
    const geheim = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    const c = await loginAs(harness.app, user)
    expect((await c.request('PUT', `/api/favorites/${geheim.id}`)).status).toBe(404)
  })
})

describe('snelkoppelingen', () => {
  it('maakt een wegwijzer naar een map elders', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const hier = await createFolder(harness.db, ROOT_NODE_ID, 'Hier')
    const daar = await createFolder(harness.db, ROOT_NODE_ID, 'Daar')

    const c = await loginAs(harness.app, admin)
    const gemaakt = await c.post(`/api/nodes/${hier.id}/links`, { targetId: daar.id })
    expect(gemaakt.status).toBe(200)

    const inhoud = await c.get(`/api/nodes/${hier.id}`)
    const link = (
      inhoud.body as { children: { kind: string; name: string; target: { id: string } | null }[] }
    ).children[0]

    expect(link?.kind).toBe('link')
    expect(link?.name).toBe('Daar')
    expect(link?.target?.id).toBe(daar.id)
  })

  /**
   * De kern: een snelkoppeling is een wegwijzer, geen sleutel. Wie hem volgt
   * krijgt dezelfde toets als wie er rechtstreeks naartoe gaat.
   */
  it('geeft geen toegang tot waar hij naar wijst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const user = await createUser(harness.db)
    const open = await createFolder(harness.db, ROOT_NODE_ID, 'Open')
    const geheim = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    await grant(harness.db, open.id, { type: 'user', id: user.id }, 'editor')

    const beheer = await loginAs(harness.app, admin)
    await beheer.post(`/api/nodes/${open.id}/links`, { targetId: geheim.id })

    const c = await loginAs(harness.app, user)
    const inhoud = await c.get(`/api/nodes/${open.id}`)
    expect((inhoud.body as { children: unknown[] }).children).toHaveLength(1)

    // De wegwijzer is zichtbaar, de bestemming niet.
    expect((await c.get(`/api/nodes/${geheim.id}`)).status).toBe(404)
  })

  it('weigert een snelkoppeling naar iets wat je zelf niet mag zien', async () => {
    const user = await createUser(harness.db)
    const mijn = await createFolder(harness.db, ROOT_NODE_ID, 'Mijn')
    const geheim = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    await grant(harness.db, mijn.id, { type: 'user', id: user.id }, 'editor')

    const c = await loginAs(harness.app, user)
    expect((await c.post(`/api/nodes/${mijn.id}/links`, { targetId: geheim.id })).status).toBe(404)
  })
})

describe('zoekfilters', () => {
  async function vulling() {
    const admin = await createUser(harness.db, { isAdmin: true })
    const projecten = await createFolder(harness.db, ROOT_NODE_ID, 'Projecten')
    const archief = await createFolder(harness.db, ROOT_NODE_ID, 'Archief')
    await createFile(harness.db, harness.storage, projecten.id, 'begroting-nieuw.txt', 'x')
    await createFile(harness.db, harness.storage, archief.id, 'begroting-oud.txt', 'yyyyyyyyyy')
    return { admin, projecten, archief }
  }

  it('beperkt tot een map en alles eronder', async () => {
    const { admin, projecten } = await vulling()
    const c = await loginAs(harness.app, admin)

    const alles = await c.get('/api/search?q=begroting')
    expect((alles.body as { results: unknown[] }).results).toHaveLength(2)

    const beperkt = await c.get(`/api/search?q=begroting&in=${projecten.id}`)
    expect(
      (beperkt.body as { results: { name: string }[] }).results.map((r) => r.name),
    ).toEqual(['begroting-nieuw.txt'])
  })

  it('filtert op grootte', async () => {
    const { admin } = await vulling()
    const c = await loginAs(harness.app, admin)

    const groot = await c.get('/api/search?q=begroting&minBytes=5')
    expect((groot.body as { results: { name: string }[] }).results.map((r) => r.name)).toEqual([
      'begroting-oud.txt',
    ])
  })

  it('filtert op soort', async () => {
    const { admin } = await vulling()
    const c = await loginAs(harness.app, admin)

    const mappen = await c.get('/api/search?q=Projecten&soort=folder')
    expect((mappen.body as { results: { kind: string }[] }).results.every((r) => r.kind === 'folder')).toBe(
      true,
    )

    const afbeeldingen = await c.get('/api/search?q=begroting&soort=afbeelding')
    expect((afbeeldingen.body as { results: unknown[] }).results).toHaveLength(0)
  })

  it('laat een filter nooit meer tonen dan je mag zien', async () => {
    const { projecten } = await vulling()
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)

    const response = await c.get(`/api/search?q=begroting&in=${projecten.id}`)
    expect((response.body as { results: unknown[] }).results).toHaveLength(0)
  })
})

describe('bewaarde zoekopdrachten', () => {
  it('bewaart, toont en wist', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const gemaakt = await c.post('/api/searches', {
      name: 'Grote bestanden',
      filters: { q: 'txt', minBytes: 1000 },
    })
    const id = (gemaakt.body as { search: { id: string } }).search.id

    const lijst = await c.get('/api/searches')
    expect((lijst.body as { searches: { name: string }[] }).searches.map((s) => s.name)).toEqual([
      'Grote bestanden',
    ])

    await c.del(`/api/searches/${id}`)
    expect((await c.get('/api/searches')).body).toEqual({ searches: [] })
  })

  it('laat je die van iemand anders niet wissen', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })

    const eersteClient = await loginAs(harness.app, een)
    const gemaakt = await eersteClient.post('/api/searches', { name: 'Van mij', filters: {} })
    const id = (gemaakt.body as { search: { id: string } }).search.id

    const tweedeClient = await loginAs(harness.app, twee)
    expect((await tweedeClient.del(`/api/searches/${id}`)).status).toBe(404)
  })
})
