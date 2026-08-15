import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pruneVersions, purgeExpiredTrash } from '../src/files/purge.js'
import { LocalStorage } from '../src/storage/storage.js'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>
let storage: LocalStorage

beforeAll(async () => {
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
  harness = await createTestApp()
  storage = new LocalStorage(harness.config.STORAGE_PATH)
})
afterAll(async () => {
  await harness.close()
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
})
beforeEach(() => resetDb(harness.sql))

type Client = Awaited<ReturnType<typeof loginAs>>
type Listing = { children: { id: string; name: string }[] }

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
  const path = new URL(String(created.headers.location), 'https://app.kluis.localhost').pathname
  await c.request('PATCH', path, {
    body: content,
    headers: {
      'tus-resumable': '1.0.0',
      'upload-offset': '0',
      'content-type': 'application/offset+octet-stream',
    },
  })
}

async function vindBestand(c: Client, mapId: string, naam: string): Promise<string> {
  const listing = (await c.get(`/api/nodes/${mapId}`)).body as Listing
  return listing.children.find((k) => k.name === naam)!.id
}

async function inhoudVan(c: Client, bestandId: string, versionId?: string): Promise<string> {
  const query = versionId ? `?versionId=${versionId}` : ''
  const { url } = (await c.get(`/api/nodes/${bestandId}/download-url${query}`)).body as {
    url: string
  }
  const response = await harness.app.inject({
    method: 'GET',
    url: new URL(url).pathname,
    headers: { host: 'files.kluis.localhost' },
  })
  return response.body
}

describe('versies', () => {
  it('bewaart elke overschrijving en kan er een terugzetten', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'brief.txt', 'eerste versie')
    await upload(c, map.id, 'brief.txt', 'tweede versie')
    const bestand = await vindBestand(c, map.id, 'brief.txt')

    const versies = (await c.get(`/api/nodes/${bestand}/versions`)).body as {
      versions: { id: string; version: number; current: boolean }[]
    }
    expect(versies.versions).toHaveLength(2)
    expect(versies.versions.find((v) => v.current)?.version).toBe(2)
    expect(await inhoudVan(c, bestand)).toBe('tweede versie')

    const oude = versies.versions.find((v) => v.version === 1)!
    expect((await c.post(`/api/nodes/${bestand}/versions/${oude.id}/restore`)).status).toBe(200)
    expect(await inhoudVan(c, bestand)).toBe('eerste versie')
  })

  it('laat een viewer de versies zien maar niet terugzetten', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const kijker = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    await grant(harness.db, map.id, { type: 'user', id: kijker.id }, 'viewer')

    const beheer = await loginAs(harness.app, admin)
    await upload(beheer, map.id, 'brief.txt', 'een')
    await upload(beheer, map.id, 'brief.txt', 'twee')
    const bestand = await vindBestand(beheer, map.id, 'brief.txt')
    const versies = (await beheer.get(`/api/nodes/${bestand}/versions`)).body as {
      versions: { id: string; version: number }[]
    }
    const oude = versies.versions.find((v) => v.version === 1)!

    const zijn = await loginAs(harness.app, kijker)
    expect((await zijn.get(`/api/nodes/${bestand}/versions`)).status).toBe(200)
    expect((await zijn.post(`/api/nodes/${bestand}/versions/${oude.id}/restore`)).status).toBe(403)
  })

  it('geeft geen versie van een ander bestand vrij', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'een.txt', 'inhoud een')
    await upload(c, map.id, 'twee.txt', 'inhoud twee')
    const een = await vindBestand(c, map.id, 'een.txt')
    const twee = await vindBestand(c, map.id, 'twee.txt')

    const versiesVanTwee = (await c.get(`/api/nodes/${twee}/versions`)).body as {
      versions: { id: string }[]
    }
    const response = await c.get(
      `/api/nodes/${een}/download-url?versionId=${versiesVanTwee.versions[0]!.id}`,
    )
    expect(response.status).toBe(404)
  })

  it('ruimt oude versies op maar laat de huidige staan', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    for (const inhoud of ['een', 'twee', 'drie', 'vier']) {
      await upload(c, map.id, 'brief.txt', inhoud)
    }
    const bestand = await vindBestand(c, map.id, 'brief.txt')

    const resultaat = await pruneVersions(harness.db, storage, 2, 3650)
    expect(resultaat.versions).toBe(1)

    const over = (await c.get(`/api/nodes/${bestand}/versions`)).body as {
      versions: { version: number; current: boolean }[]
    }
    expect(over.versions.map((v) => v.version).sort()).toEqual([2, 3, 4])
    expect(await inhoudVan(c, bestand)).toBe('vier')
  })
})

describe('kopieren', () => {
  it('neemt een hele tak mee, met de inhoud van de bestanden', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const bron = await createFolder(harness.db, ROOT_NODE_ID, 'Bron')
    const diep = await createFolder(harness.db, bron.id, 'Diep')
    const dieper = await createFolder(harness.db, diep.id, 'Dieper')
    const doel = await createFolder(harness.db, ROOT_NODE_ID, 'Doel')

    const c = await loginAs(harness.app, admin)
    await upload(c, bron.id, 'boven.txt', 'inhoud boven')
    await upload(c, dieper.id, 'onder.txt', 'inhoud onder')

    const kopie = await c.post(`/api/nodes/${bron.id}/copy`, { targetId: doel.id })
    expect(kopie.status).toBe(200)
    const kopieId = (kopie.body as { node: { id: string; name: string } }).node.id

    const boven = (await c.get(`/api/nodes/${kopieId}`)).body as Listing
    expect(boven.children.map((k) => k.name).sort()).toEqual(['Diep', 'boven.txt'])
    expect(await inhoudVan(c, await vindBestand(c, kopieId, 'boven.txt'))).toBe('inhoud boven')

    const diepId = boven.children.find((k) => k.name === 'Diep')!.id
    const dieperId = ((await c.get(`/api/nodes/${diepId}`)).body as Listing).children[0]!.id
    const onderId = await vindBestand(c, dieperId, 'onder.txt')
    expect(await inhoudVan(c, onderId)).toBe('inhoud onder')

    // De kopie deelt de opslag met het origineel: een inhoud, twee versies.
    const sleutels = await harness.sql`SELECT DISTINCT storage_key FROM file_versions`
    expect(sleutels).toHaveLength(2)
    const versies = await harness.sql`SELECT count(*)::int AS n FROM file_versions`
    expect(versies[0]!.n).toBe(4)
  })

  it('laat het origineel ongemoeid als de kopie wordt gewijzigd', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const bron = await createFolder(harness.db, ROOT_NODE_ID, 'Bron')
    const doel = await createFolder(harness.db, ROOT_NODE_ID, 'Doel')

    const c = await loginAs(harness.app, admin)
    await upload(c, bron.id, 'brief.txt', 'origineel')
    const kopie = await c.post(`/api/nodes/${bron.id}/copy`, { targetId: doel.id })
    const kopieId = (kopie.body as { node: { id: string } }).node.id

    const kopieBestand = await vindBestand(c, kopieId, 'brief.txt')
    await c.patch(`/api/nodes/${kopieBestand}`, { name: 'hernoemd.txt' })

    expect(await vindBestand(c, bron.id, 'brief.txt')).toBeTruthy()
  })
})

describe('prullenbak', () => {
  it('toont wat je zelf mocht zien en niets anders', async () => {
    const anna = await createUser(harness.db, { email: 'anna@example.org' })
    const bram = await createUser(harness.db, { email: 'bram@example.org' })
    const vanAnna = await createFolder(harness.db, ROOT_NODE_ID, 'Van Anna')
    await grant(harness.db, vanAnna.id, { type: 'user', id: anna.id }, 'manager')
    const sub = await createFolder(harness.db, vanAnna.id, 'Weg hiermee')

    const hare = await loginAs(harness.app, anna)
    await hare.del(`/api/nodes/${sub.id}`)

    const haar = (await hare.get('/api/trash')).body as { items: { name: string }[] }
    expect(haar.items.map((i) => i.name)).toEqual(['Weg hiermee'])

    const zijne = await loginAs(harness.app, bram)
    expect(((await zijne.get('/api/trash')).body as { items: unknown[] }).items).toHaveLength(0)
  })

  it('toont alleen de bovenkant van een weggegooide tak', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const top = await createFolder(harness.db, ROOT_NODE_ID, 'Top')
    await createFolder(harness.db, top.id, 'Binnenin')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${top.id}`)

    const bak = (await c.get('/api/trash')).body as { items: { name: string }[] }
    expect(bak.items.map((i) => i.name)).toEqual(['Top'])
  })

  it('zet een tak in zijn geheel terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const top = await createFolder(harness.db, ROOT_NODE_ID, 'Top')
    const binnen = await createFolder(harness.db, top.id, 'Binnenin')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${top.id}`)
    expect((await c.get(`/api/nodes/${binnen.id}`)).status).toBe(404)

    expect((await c.post(`/api/trash/${top.id}/restore`)).status).toBe(200)
    expect((await c.get(`/api/nodes/${binnen.id}`)).status).toBe(200)
  })

  /**
   * Dit weigerde eerder met een conflict. Sinds punt 78 komt het pad terug: de
   * map waar het in stond wordt opnieuw zichtbaar, maar leeg. Zijn andere
   * inhoud blijft in de prullenbak, want daar is niet om gevraagd.
   */
  it('maakt de bovenliggende map opnieuw aan, zonder zijn andere inhoud', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const top = await createFolder(harness.db, ROOT_NODE_ID, 'Top')
    const binnen = await createFolder(harness.db, top.id, 'Binnenin')
    const rest = await createFolder(harness.db, top.id, 'De rest')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${top.id}`)

    expect((await c.post(`/api/trash/${binnen.id}/restore`)).status).toBe(200)
    expect((await c.get(`/api/nodes/${binnen.id}`)).status).toBe(200)
    expect((await c.get(`/api/nodes/${rest.id}`)).status).toBe(404)
  })

  it('laat alleen een manager definitief verwijderen', async () => {
    const editor = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werkmap')
    const sub = await createFolder(harness.db, map.id, 'Weg')
    await grant(harness.db, map.id, { type: 'user', id: editor.id }, 'editor')

    const c = await loginAs(harness.app, editor)
    await c.del(`/api/nodes/${sub.id}`)
    expect((await c.del(`/api/trash/${sub.id}`)).status).toBe(403)
  })

  it('verwijdert bij het legen ook de inhoud van de schijf', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'weg.txt', 'deze inhoud gaat eraan')
    const bestand = await vindBestand(c, map.id, 'weg.txt')
    const [versie] = await harness.sql`SELECT storage_key FROM file_versions LIMIT 1`
    const key = String(versie!.storage_key)
    expect(await storage.size(key)).toBeGreaterThan(0)

    await c.del(`/api/nodes/${bestand}`)
    const geleegd = await c.del(`/api/trash/${bestand}`)
    expect(geleegd.status).toBe(200)
    expect(geleegd.body).toEqual({ nodes: 1, blobs: 1 })
    await expect(storage.size(key)).rejects.toThrow()
  })

  it('laat de inhoud staan zolang een kopie er nog naar wijst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const elders = await createFolder(harness.db, ROOT_NODE_ID, 'Elders')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'gedeeld.txt', 'een inhoud, twee knopen')
    const origineel = await vindBestand(c, map.id, 'gedeeld.txt')
    await c.post(`/api/nodes/${origineel}/copy`, { targetId: elders.id })
    const kopie = await vindBestand(c, elders.id, 'gedeeld.txt')

    await c.del(`/api/nodes/${kopie}`)
    const geleegd = await c.del(`/api/trash/${kopie}`)
    expect(geleegd.body).toEqual({ nodes: 1, blobs: 0 })

    // Het origineel moet nog te lezen zijn.
    expect(await inhoudVan(c, origineel)).toBe('een inhoud, twee knopen')
  })

  it('leegt vanzelf wat over de bewaartermijn is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const oud = await createFolder(harness.db, map.id, 'Lang geleden')
    const vers = await createFolder(harness.db, map.id, 'Net weg')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${oud.id}`)
    await c.del(`/api/nodes/${vers.id}`)
    await harness.sql`UPDATE nodes SET deleted_at = now() - interval '40 days' WHERE id = ${oud.id}`

    const resultaat = await purgeExpiredTrash(harness.db, storage, 30)
    expect(resultaat.nodes).toBe(1)

    const bak = (await c.get('/api/trash')).body as { items: { name: string }[] }
    expect(bak.items.map((i) => i.name)).toEqual(['Net weg'])
  })
})
