import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fileVersions, ROOT_NODE_ID } from '../src/db/schema.js'
import { pruneVersions } from '../src/files/purge.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFile, createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

describe('versies benoemen en vastzetten', () => {
  it('geeft een versie een naam en toont die terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'eerste')

    const c = await loginAs(harness.app, admin)
    const versies = await c.get(`/api/nodes/${bestand.id}/versions`)
    const id = (versies.body as { versions: { id: string }[] }).versions[0]!.id

    await c.patch(`/api/nodes/${bestand.id}/versions/${id}`, {
      label: 'verstuurd naar de klant',
      pinned: true,
    })

    const opnieuw = await c.get(`/api/nodes/${bestand.id}/versions`)
    const versie = (opnieuw.body as { versions: { label: string; pinned: boolean }[] }).versions[0]
    expect(versie?.label).toBe('verstuurd naar de klant')
    expect(versie?.pinned).toBe(true)
  })

  /**
   * Het opschonen houdt de laatste zoveel versies. Een vastgezette versie hoort
   * daar niet aan mee te doen: die is er juist om over drie jaar nog te kunnen
   * laten zien wat er verstuurd is.
   */
  it('laat een vastgezette versie staan bij het opschonen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'eerste')

    const c = await loginAs(harness.app, admin)
    // Drie extra versies erbij, zodat de eerste ruim buiten de bewaarcount valt.
    for (const tekst of ['tweede', 'derde', 'vierde']) {
      await c.put(`/api/nodes/${bestand.id}/tekst`, { text: tekst })
    }

    const versies = await c.get(`/api/nodes/${bestand.id}/versions`)
    const oudste = (versies.body as { versions: { id: string; version: number }[] }).versions.find(
      (v) => v.version === 1,
    )!
    await c.patch(`/api/nodes/${bestand.id}/versions/${oudste.id}`, { pinned: true })

    // Alleen de nieuwste bewaren, en toch blijft de vastgezette staan.
    await pruneVersions(harness.db, harness.storage, 1, 365)

    const na = await harness.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.nodeId, bestand.id))
    expect(na.map((v) => v.version).sort()).toContain(1)
  })

  it('vergelijkt twee versies en geeft allebei de tekst terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'eerste')

    const c = await loginAs(harness.app, admin)
    await c.put(`/api/nodes/${bestand.id}/tekst`, { text: 'tweede' })

    const versies = (await c.get(`/api/nodes/${bestand.id}/versions`)).body as {
      versions: { id: string; version: number }[]
    }
    const een = versies.versions.find((v) => v.version === 1)!
    const twee = versies.versions.find((v) => v.version === 2)!

    const vergelijking = await c.get(
      `/api/nodes/${bestand.id}/versions/vergelijk?a=${een.id}&b=${twee.id}`,
    )
    const teksten = (vergelijking.body as { versions: { text: string }[] }).versions.map(
      (v) => v.text,
    )
    expect(teksten).toEqual(['eerste', 'tweede'])
  })

  /** Een geraden versie-id van een ander bestand mag niets teruggeven. */
  it('weigert een versie te vergelijken die bij een ander bestand hoort', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const een = await createFile(harness.db, harness.storage, map.id, 'een.txt', 'een')
    const twee = await createFile(harness.db, harness.storage, map.id, 'twee.txt', 'twee')

    const c = await loginAs(harness.app, admin)
    const versiesEen = (await c.get(`/api/nodes/${een.id}/versions`)).body as {
      versions: { id: string }[]
    }
    const versiesTwee = (await c.get(`/api/nodes/${twee.id}/versions`)).body as {
      versions: { id: string }[]
    }

    const poging = await c.get(
      `/api/nodes/${een.id}/versions/vergelijk?a=${versiesEen.versions[0]!.id}&b=${versiesTwee.versions[0]!.id}`,
    )
    expect(poging.status).toBe(404)
  })
})

describe('terugzetten uit de prullenbak', () => {
  /**
   * Vroeger weigerde dit als de map er niet meer was. Nu komt het pad terug,
   * maar alleen het pad: de rest van wat er in die map stond blijft weg.
   */
  it('maakt de map opnieuw aan zonder de rest van zijn inhoud', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    const sub = await createFolder(harness.db, map.id, 'Bijlagen')
    const gewild = await createFile(harness.db, harness.storage, sub.id, 'gewild.txt', 'x')
    await createFile(harness.db, harness.storage, sub.id, 'rest.txt', 'y')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${map.id}`)

    const terug = await c.post(`/api/trash/${gewild.id}/restore`)
    expect(terug.status).toBe(200)

    // Het pad staat er weer.
    const inhoud = await c.get(`/api/nodes/${sub.id}`)
    expect(inhoud.status).toBe(200)
    const namen = (inhoud.body as { children: { name: string }[] }).children.map((k) => k.name)
    expect(namen).toEqual(['gewild.txt'])
  })
})

describe('een map terugzetten naar een moment', () => {
  it('haalt terug wat weg was, zet weg wat nieuw is, en draait versies terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    const oud = await createFile(harness.db, harness.storage, map.id, 'oud.txt', 'eerste inhoud')

    // Dit bestond al voor het moment en wordt er daarna uit gegooid; het hoort
    // dus terug te komen.
    const weg = await createFile(harness.db, harness.storage, map.id, 'weggegooid.txt', 'z')

    const c = await loginAs(harness.app, admin)

    // Het moment waar we straks naar terug willen.
    await new Promise((klaar) => setTimeout(klaar, 20))
    const moment = new Date().toISOString()
    await new Promise((klaar) => setTimeout(klaar, 20))

    // Daarna: oud.txt gewijzigd, een map erbij, en weggegooid.txt weggegooid.
    await c.put(`/api/nodes/${oud.id}/tekst`, { text: 'tweede inhoud' })
    await c.post(`/api/nodes/${map.id}/folders`, { name: 'Nieuw' })
    await c.del(`/api/nodes/${weg.id}`)

    const uitkomst = await c.post(`/api/nodes/${map.id}/terug-naar`, { moment })
    expect(uitkomst.status).toBe(200)

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const namen = (inhoud.body as { children: { name: string }[] }).children.map((k) => k.name)

    expect(namen.sort()).toEqual(['oud.txt', 'weggegooid.txt'])

    const tekst = await c.get(`/api/nodes/${oud.id}/tekst`)
    expect((tekst.body as { text: string }).text).toBe('eerste inhoud')
  })

  it('vereist manager, want het haalt werk van anderen weg', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await grant(harness.db, map.id, { type: 'user', id: user.id }, 'editor')

    const c = await loginAs(harness.app, user)
    const poging = await c.post(`/api/nodes/${map.id}/terug-naar`, {
      moment: new Date(Date.now() - 1000).toISOString(),
    })
    expect(poging.status).toBe(403)
  })

  it('weigert een moment in de toekomst', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')

    const c = await loginAs(harness.app, admin)
    const poging = await c.post(`/api/nodes/${map.id}/terug-naar`, {
      moment: new Date(Date.now() + 86_400_000).toISOString(),
    })
    expect(poging.status).toBe(400)
  })
})

describe('bewaartermijn van de prullenbak', () => {
  it('valt terug op de omgeving en onthoudt wat je instelt', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const eerst = await c.get('/api/trash/termijn')
    expect((eerst.body as { custom: boolean }).custom).toBe(false)

    await c.put('/api/trash/termijn', { days: 7 })
    const daarna = await c.get('/api/trash/termijn')
    expect(daarna.body).toEqual({ days: 7, custom: true })
  })

  it('laat een gewone gebruiker de termijn niet zetten', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)
    expect((await c.put('/api/trash/termijn', { days: 1 })).status).toBe(403)
  })
})

describe('beheerder en de prullenbak van anderen', () => {
  it('toont de beheerder wat een ander weggooide, met het recht om te legen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const ander = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Van de ander')
    await grant(harness.db, map.id, { type: 'user', id: ander.id }, 'editor')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'weg.txt', 'x')

    const anderClient = await loginAs(harness.app, ander)
    await anderClient.del(`/api/nodes/${bestand.id}`)

    const beheer = await loginAs(harness.app, admin)
    const lijst = await beheer.get('/api/trash')
    const items = (lijst.body as { items: { name: string; canPurge: boolean }[] }).items

    expect(items.map((i) => i.name)).toContain('weg.txt')
    expect(items.find((i) => i.name === 'weg.txt')?.canPurge).toBe(true)
  })
})
