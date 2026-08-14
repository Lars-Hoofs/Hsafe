import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { verwerkVersie } from '../src/files/process.js'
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
  await rm('/tmp/kluis-test-storage', { recursive: true, force: true })
})
beforeEach(async () => {
  await resetDb(harness.sql)
  harness.aangemeld.length = 0
})

type Client = Awaited<ReturnType<typeof loginAs>>

function metadata(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',')
}

async function upload(
  c: Client,
  parentId: string,
  filename: string,
  content: string | Buffer,
  filetype = 'text/plain',
) {
  const created = await c.request('POST', '/api/uploads', {
    headers: {
      'tus-resumable': '1.0.0',
      'upload-length': String(Buffer.byteLength(content)),
      'upload-metadata': metadata({ parentId, filename, filetype }),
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

/** Doet wat de worker zou doen: alles verwerken wat de api heeft aangemeld. */
async function verwerkAlles() {
  for (const versionId of harness.aangemeld) {
    await verwerkVersie(harness.db, harness.storage, versionId)
  }
  harness.aangemeld.length = 0
}

type Resultaten = {
  results: { id: string; name: string; path: string; fragment: string | null }[]
}

describe('zoeken op naam', () => {
  it('vindt mappen en bestanden met het pad erbij', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Facturen')
    await createFolder(harness.db, map.id, 'Kwartaal een')

    const c = await loginAs(harness.app, admin)
    const gevonden = (await c.get('/api/search?q=kwartaal')).body as Resultaten

    expect(gevonden.results).toHaveLength(1)
    expect(gevonden.results[0]!.name).toBe('Kwartaal een')
    expect(gevonden.results[0]!.path).toBe('/Facturen/Kwartaal een')
  })

  it('toont alleen wat de zoeker mag zien', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const collega = await createUser(harness.db)
    const open = await createFolder(harness.db, ROOT_NODE_ID, 'Gedeeld verslag')
    await createFolder(harness.db, ROOT_NODE_ID, 'Geheim verslag')
    await grant(harness.db, open.id, { type: 'user', id: collega.id }, 'viewer')

    const beheer = await loginAs(harness.app, admin)
    expect(((await beheer.get('/api/search?q=verslag')).body as Resultaten).results).toHaveLength(2)

    const zijn = await loginAs(harness.app, collega)
    const gevonden = (await zijn.get('/api/search?q=verslag')).body as Resultaten
    expect(gevonden.results.map((r) => r.name)).toEqual(['Gedeeld verslag'])
  })

  it('vindt niets in de prullenbak', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Weggegooid rapport')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${map.id}`)

    expect(((await c.get('/api/search?q=rapport')).body as Resultaten).results).toHaveLength(0)
  })

  it('behandelt jokertekens in de zoekterm als gewone tekens', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    await createFolder(harness.db, ROOT_NODE_ID, 'Gewone map')

    const c = await loginAs(harness.app, admin)
    const gevonden = (await c.get('/api/search?q=%25%25')).body as Resultaten
    expect(gevonden.results).toHaveLength(0)
  })
})

describe('zoeken in de inhoud', () => {
  it('vindt een woord in een tekstbestand en toont een fragment', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(
      c,
      map.id,
      'notulen.txt',
      'De vergadering besprak de begroting voor het volgende kalenderjaar uitgebreid.',
    )
    await verwerkAlles()

    const gevonden = (await c.get('/api/search?q=begroting')).body as Resultaten
    expect(gevonden.results).toHaveLength(1)
    expect(gevonden.results[0]!.name).toBe('notulen.txt')
    expect(gevonden.results[0]!.fragment).toContain('[[begroting]]')
  })

  it('stemt op de Nederlandse woordvorm', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'brief.txt', 'Wij hebben de facturen van vorig jaar verzonden.')
    await verwerkAlles()

    const gevonden = (await c.get('/api/search?q=factuur')).body as Resultaten
    expect(gevonden.results.map((r) => r.name)).toEqual(['brief.txt'])
  })

  it('laat de inhoud van een ander niet doorzoekbaar zijn', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const buitenstaander = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Prive')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'geheim.txt', 'Het codewoord is nachtegaal.')
    await verwerkAlles()

    const zijn = await loginAs(harness.app, buitenstaander)
    expect(((await zijn.get('/api/search?q=nachtegaal')).body as Resultaten).results).toHaveLength(
      0,
    )
  })
})

describe('voorbeeldplaatjes', () => {
  // Een geldige, kleine png van 1 bij 1 pixel.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )

  it('maakt een webp van een afbeelding en levert die alleen aan wie hem mag zien', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const buitenstaander = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Beeld')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'punt.png', png, 'image/png')
    await verwerkAlles()

    const listing = (await c.get(`/api/nodes/${map.id}`)).body as {
      children: { id: string; name: string }[]
    }
    const bestand = listing.children.find((k) => k.name === 'punt.png')!

    const plaatje = await c.get(`/api/nodes/${bestand.id}/thumbnail`)
    expect(plaatje.status).toBe(200)
    expect(plaatje.headers['content-type']).toBe('image/webp')

    const zijn = await loginAs(harness.app, buitenstaander)
    expect((await zijn.get(`/api/nodes/${bestand.id}/thumbnail`)).status).toBe(404)
  })

  it('geeft 404 voor een bestand zonder voorbeeld', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'plat.txt', 'gewoon tekst')
    await verwerkAlles()

    const listing = (await c.get(`/api/nodes/${map.id}`)).body as {
      children: { id: string; name: string }[]
    }
    const bestand = listing.children.find((k) => k.name === 'plat.txt')!
    expect((await c.get(`/api/nodes/${bestand.id}/thumbnail`)).status).toBe(404)
  })
})
