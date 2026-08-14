import { unzipSync } from 'fflate'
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

type Uitkomsten = { results: { id: string; name: string; ok: boolean; error?: string }[] }

describe('bulkacties', () => {
  it('verwijdert de hele selectie in een keer', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const een = await createFile(harness.db, harness.storage, map.id, 'een.txt', 'een')
    const twee = await createFile(harness.db, harness.storage, map.id, 'twee.txt', 'twee')

    const c = await loginAs(harness.app, admin)
    const response = await c.post('/api/bulk/trash', { ids: [een.id, twee.id] })

    expect(response.status).toBe(200)
    expect((response.body as Uitkomsten).results.every((r) => r.ok)).toBe(true)

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    expect((inhoud.body as { children: unknown[] }).children).toHaveLength(0)
  })

  /**
   * De kern van het partiele antwoord: wat mag gaat door, wat niet mag komt met
   * naam en reden terug. Zou dit alles-of-niets zijn, dan blokkeert een enkel
   * bestand zonder recht de hele actie.
   */
  it('doet wat mag en meldt per knoop wat niet mocht', async () => {
    const user = await createUser(harness.db)
    const mijn = await createFolder(harness.db, ROOT_NODE_ID, 'Mijn')
    const leesbaar = await createFolder(harness.db, ROOT_NODE_ID, 'Leesbaar')
    await grant(harness.db, mijn.id, { type: 'user', id: user.id }, 'editor')
    await grant(harness.db, leesbaar.id, { type: 'user', id: user.id }, 'viewer')

    const magWeg = await createFile(harness.db, harness.storage, mijn.id, 'weg.txt', 'x')
    const magNiet = await createFile(harness.db, harness.storage, leesbaar.id, 'blijft.txt', 'y')

    const c = await loginAs(harness.app, user)
    const response = await c.post('/api/bulk/trash', { ids: [magWeg.id, magNiet.id] })

    const uitkomsten = (response.body as Uitkomsten).results
    expect(uitkomsten.find((r) => r.id === magWeg.id)?.ok).toBe(true)
    expect(uitkomsten.find((r) => r.id === magNiet.id)?.ok).toBe(false)
    expect(uitkomsten.find((r) => r.id === magNiet.id)?.error).toMatch(/editor/)

    // En het bestand staat er echt nog.
    const nog = await c.get(`/api/nodes/${leesbaar.id}`)
    expect((nog.body as { children: { name: string }[] }).children.map((k) => k.name)).toEqual([
      'blijft.txt',
    ])
  })

  it('weigert verplaatsen naar een map zonder schrijfrecht', async () => {
    const user = await createUser(harness.db)
    const bron = await createFolder(harness.db, ROOT_NODE_ID, 'Bron')
    const doel = await createFolder(harness.db, ROOT_NODE_ID, 'Doel')
    await grant(harness.db, bron.id, { type: 'user', id: user.id }, 'editor')
    await grant(harness.db, doel.id, { type: 'user', id: user.id }, 'viewer')
    const bestand = await createFile(harness.db, harness.storage, bron.id, 'a.txt', 'a')

    const c = await loginAs(harness.app, user)
    const response = await c.post('/api/bulk/move', { ids: [bestand.id], targetId: doel.id })

    expect(response.status).toBe(403)
  })

  it('verplaatst en kopieert een selectie naar een andere map', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const bron = await createFolder(harness.db, ROOT_NODE_ID, 'Bron')
    const doel = await createFolder(harness.db, ROOT_NODE_ID, 'Doel')
    const een = await createFile(harness.db, harness.storage, bron.id, 'een.txt', 'een')
    const twee = await createFile(harness.db, harness.storage, bron.id, 'twee.txt', 'twee')

    const c = await loginAs(harness.app, admin)

    const gekopieerd = await c.post('/api/bulk/copy', { ids: [een.id], targetId: doel.id })
    expect((gekopieerd.body as Uitkomsten).results[0]?.ok).toBe(true)

    const verplaatst = await c.post('/api/bulk/move', { ids: [twee.id], targetId: doel.id })
    expect((verplaatst.body as Uitkomsten).results[0]?.ok).toBe(true)

    const inhoud = await c.get(`/api/nodes/${doel.id}`)
    const namen = (inhoud.body as { children: { name: string }[] }).children.map((k) => k.name)
    expect(namen.sort()).toEqual(['een.txt', 'twee.txt'])
  })

  it('hernoemt volgens een patroon en houdt de nummering aan de selectie vast', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Facturen')
    const een = await createFile(harness.db, harness.storage, map.id, 'scan1.pdf', 'a')
    const twee = await createFile(harness.db, harness.storage, map.id, 'scan2.pdf', 'b')

    const c = await loginAs(harness.app, admin)
    const response = await c.post('/api/bulk/rename', {
      ids: [een.id, twee.id],
      pattern: 'factuur-{n}',
    })

    expect((response.body as Uitkomsten).results.every((r) => r.ok)).toBe(true)

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const namen = (inhoud.body as { children: { name: string }[] }).children.map((k) => k.name)
    expect(namen.sort()).toEqual(['factuur-1.pdf', 'factuur-2.pdf'])
  })
})

describe('labels', () => {
  it('zet een label op een selectie en toont het in de maplijst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'a.txt', 'a')

    const c = await loginAs(harness.app, admin)
    const gemaakt = await c.post('/api/tags', { name: 'urgent', color: 'roze' })
    const tagId = (gemaakt.body as { tag: { id: string } }).tag.id

    await c.post('/api/bulk/tags', { ids: [bestand.id], add: [tagId] })

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const rij = (inhoud.body as { children: { tags: { name: string }[] }[] }).children[0]
    expect(rij?.tags.map((t) => t.name)).toEqual(['urgent'])
  })

  /**
   * Labels zijn persoonlijk. Een geraden id van andermans label mag niet op
   * jouw bestanden belanden, en je mag het al helemaal niet van hun bestanden
   * halen.
   */
  it('negeert een label dat van iemand anders is', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'a.txt', 'a')

    const eersteClient = await loginAs(harness.app, een)
    const gemaakt = await eersteClient.post('/api/tags', { name: 'van mij' })
    const tagId = (gemaakt.body as { tag: { id: string } }).tag.id

    const tweedeClient = await loginAs(harness.app, twee)
    const poging = await tweedeClient.post('/api/bulk/tags', { ids: [bestand.id], add: [tagId] })
    expect((poging.body as { added: number }).added).toBe(0)

    const inhoud = await eersteClient.get(`/api/nodes/${map.id}`)
    expect((inhoud.body as { children: { tags: unknown[] }[] }).children[0]?.tags).toEqual([])
  })

  it('toont alleen je eigen labels', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })

    const eersteClient = await loginAs(harness.app, een)
    await eersteClient.post('/api/tags', { name: 'van mij' })

    const tweedeClient = await loginAs(harness.app, twee)
    expect((await tweedeClient.get('/api/tags')).body).toEqual({ tags: [] })
  })
})

describe('zip van een selectie', () => {
  async function haalZip(url: string) {
    const response = await harness.app.inject({
      method: 'GET',
      url: new URL(url).pathname,
      headers: { host: 'files.kluis.localhost' },
    })
    return response
  }

  it('pakt een map met alles eronder in, met de paden erin', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    const sub = await createFolder(harness.db, map.id, 'Bijlagen')
    await createFile(harness.db, harness.storage, map.id, 'plan.txt', 'het plan')
    await createFile(harness.db, harness.storage, sub.id, 'foto.txt', 'de foto')

    const c = await loginAs(harness.app, admin)
    const gemaakt = await c.post('/api/downloads/zip', { ids: [map.id], name: 'project' })
    expect(gemaakt.status).toBe(200)

    const { url, files } = gemaakt.body as { url: string; files: number }
    expect(files).toBe(2)

    const response = await haalZip(url)
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/zip')

    const inhoud = unzipSync(new Uint8Array(response.rawPayload))
    expect(Object.keys(inhoud).sort()).toEqual(['Project/Bijlagen/foto.txt', 'Project/plan.txt'])
    expect(Buffer.from(inhoud['Project/plan.txt']!).toString()).toBe('het plan')
  })

  it('houdt een lege map in het archief', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await createFolder(harness.db, map.id, 'Nog leeg')
    await createFile(harness.db, harness.storage, map.id, 'plan.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const { url } = (await c.post('/api/downloads/zip', { ids: [map.id] })).body as { url: string }

    const inhoud = unzipSync(new Uint8Array((await haalZip(url)).rawPayload))
    expect(Object.keys(inhoud)).toContain('Project/Nog leeg/')
  })

  it('pakt niets in waar de aanvrager geen recht op heeft', async () => {
    const user = await createUser(harness.db)
    const geheim = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    await createFile(harness.db, harness.storage, geheim.id, 'niet.txt', 'niet')

    const c = await loginAs(harness.app, user)
    expect((await c.post('/api/downloads/zip', { ids: [geheim.id] })).status).toBe(404)
  })

  it('serveert de zip niet op de app-origin', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await createFile(harness.db, harness.storage, map.id, 'plan.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const { url } = (await c.post('/api/downloads/zip', { ids: [map.id] })).body as { url: string }

    const response = await harness.app.inject({
      method: 'GET',
      url: new URL(url).pathname,
      headers: { host: 'app.kluis.localhost' },
    })
    expect(response.statusCode).toBe(404)
  })

  it('weigert een token met een gesleutelde handtekening', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await createFile(harness.db, harness.storage, map.id, 'plan.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const { url } = (await c.post('/api/downloads/zip', { ids: [map.id] })).body as { url: string }

    const response = await harness.app.inject({
      method: 'GET',
      url: `${new URL(url).pathname.slice(0, -3)}xyz`,
      headers: { host: 'files.kluis.localhost' },
    })
    expect(response.statusCode).toBe(404)
  })
})
