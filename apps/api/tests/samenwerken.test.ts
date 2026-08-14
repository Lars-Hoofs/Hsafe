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

describe('opmerkingen', () => {
  it('plaatst een opmerking en toont hem terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const c = await loginAs(harness.app, admin)
    await c.post(`/api/nodes/${bestand.id}/opmerkingen`, { body: 'Klopt dit bedrag nog?' })

    const gelezen = await c.get(`/api/nodes/${bestand.id}/opmerkingen`)
    const lijst = (gelezen.body as { comments: { body: string; author: string }[] }).comments
    expect(lijst).toHaveLength(1)
    expect(lijst[0]?.body).toBe('Klopt dit bedrag nog?')
    expect(lijst[0]?.author).toBe(admin.displayName)
  })

  /**
   * Een vermelding is een melding aan iemand. Iemand noemen die het bestand
   * niet mag zien zou een manier zijn om te laten weten dat het bestaat.
   */
  it('noemt alleen mensen die het bestand mogen zien', async () => {
    const admin = await createUser(harness.db, { isAdmin: true, email: 'baas@example.org' })
    const mag = await createUser(harness.db, { email: 'mag@example.org' })
    await createUser(harness.db, { email: 'magniet@example.org' })

    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')
    await grant(harness.db, map.id, { type: 'user', id: mag.id }, 'viewer')

    const c = await loginAs(harness.app, admin)
    const geplaatst = await c.post(`/api/nodes/${bestand.id}/opmerkingen`, {
      body: 'Kijken jullie even mee @mag@example.org @magniet@example.org',
    })

    expect((geplaatst.body as { mentioned: number }).mentioned).toBe(1)

    const client = await loginAs(harness.app, mag)
    const open = await client.get('/api/vermeldingen')
    expect((open.body as { mentions: unknown[] }).mentions).toHaveLength(1)
  })

  /**
   * Een beheerder ziet alles, ook zonder eigen toekenning op de map, en hoort
   * dus gewoon genoemd te kunnen worden. Dit ging een keer mis omdat de
   * rechtentoets een vaste isAdmin: false meekreeg.
   */
  it('noemt ook een beheerder die geen eigen toekenning heeft', async () => {
    const schrijver = await createUser(harness.db, { isAdmin: true, email: 'een@example.org' })
    await createUser(harness.db, { isAdmin: true, email: 'baas@example.org' })

    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const c = await loginAs(harness.app, schrijver)
    const geplaatst = await c.post(`/api/nodes/${bestand.id}/opmerkingen`, {
      body: 'Kijk je mee @baas@example.org',
    })
    expect((geplaatst.body as { mentioned: number }).mentioned).toBe(1)
  })

  it('laat een vreemde de opmerking van een ander niet wissen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const ander = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')
    await grant(harness.db, map.id, { type: 'user', id: ander.id }, 'editor')

    const eersteClient = await loginAs(harness.app, admin)
    const geplaatst = await eersteClient.post(`/api/nodes/${bestand.id}/opmerkingen`, {
      body: 'Van de baas',
    })
    const id = (geplaatst.body as { comment: { id: string } }).comment.id

    const tweedeClient = await loginAs(harness.app, ander)
    expect((await tweedeClient.del(`/api/opmerkingen/${id}`)).status).toBe(403)
  })

  it('geeft geen opmerkingen aan wie het bestand niet mag zien', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const c = await loginAs(harness.app, user)
    expect((await c.get(`/api/nodes/${bestand.id}/opmerkingen`)).status).toBe(404)
  })
})

describe('vergrendelen', () => {
  it('houdt een tweede bewerker tegen en laat de eigenaar door', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const eersteClient = await loginAs(harness.app, een)
    expect((await eersteClient.post(`/api/nodes/${bestand.id}/slot`)).status).toBe(200)
    // Nog een keer door dezelfde is gewoon verlengen.
    expect((await eersteClient.post(`/api/nodes/${bestand.id}/slot`)).status).toBe(200)

    const tweedeClient = await loginAs(harness.app, twee)
    const botsing = await tweedeClient.post(`/api/nodes/${bestand.id}/slot`)
    expect(botsing.status).toBe(409)
    expect((botsing.body as { message: string }).message).toContain(een.displayName)
  })

  it('laat het slot los als de eigenaar hem teruggeeft', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const eersteClient = await loginAs(harness.app, een)
    await eersteClient.post(`/api/nodes/${bestand.id}/slot`)
    await eersteClient.del(`/api/nodes/${bestand.id}/slot`)

    const tweedeClient = await loginAs(harness.app, twee)
    expect((await tweedeClient.post(`/api/nodes/${bestand.id}/slot`)).status).toBe(200)
  })

  it('vertelt wie het slot heeft', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'x')

    const eersteClient = await loginAs(harness.app, een)
    await eersteClient.post(`/api/nodes/${bestand.id}/slot`)

    const tweedeClient = await loginAs(harness.app, twee)
    const stand = await tweedeClient.get(`/api/nodes/${bestand.id}/slot`)
    const lock = (stand.body as { lock: { by: string; mine: boolean } | null }).lock
    expect(lock?.by).toBe(een.displayName)
    expect(lock?.mine).toBe(false)
  })
})

describe('tekst bewerken', () => {
  it('leest de inhoud en schrijft hem terug als nieuwe versie', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'plan.md', '# Plan')

    const c = await loginAs(harness.app, admin)
    const gelezen = await c.get(`/api/nodes/${bestand.id}/tekst`)
    expect((gelezen.body as { text: string }).text).toBe('# Plan')

    await c.put(`/api/nodes/${bestand.id}/tekst`, { text: '# Plan\n\nMet een regel erbij.' })

    const opnieuw = await c.get(`/api/nodes/${bestand.id}/tekst`)
    expect((opnieuw.body as { text: string }).text).toContain('Met een regel erbij')

    const versies = await c.get(`/api/nodes/${bestand.id}/versions`)
    expect((versies.body as { versions: unknown[] }).versions).toHaveLength(2)
  })

  /** Anders schrijft de een de wijziging van de ander weg zonder het te merken. */
  it('weigert te schrijven terwijl een ander het slot heeft', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'plan.md', '# Plan')

    const eersteClient = await loginAs(harness.app, een)
    await eersteClient.post(`/api/nodes/${bestand.id}/slot`)

    const tweedeClient = await loginAs(harness.app, twee)
    const poging = await tweedeClient.put(`/api/nodes/${bestand.id}/tekst`, { text: 'overschreven' })
    expect(poging.status).toBe(409)

    const nog = await eersteClient.get(`/api/nodes/${bestand.id}/tekst`)
    expect((nog.body as { text: string }).text).toBe('# Plan')
  })

  it('weigert een bestand dat geen tekst is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'plaatje.bin', 'x')

    const { fileVersions } = await import('../src/db/schema.js')
    const { eq } = await import('drizzle-orm')
    await harness.db
      .update(fileVersions)
      .set({ mime: 'application/octet-stream' })
      .where(eq(fileVersions.nodeId, bestand.id))

    const c = await loginAs(harness.app, admin)
    expect((await c.get(`/api/nodes/${bestand.id}/tekst`)).status).toBe(400)
  })
})

describe('aanwezigheid en activiteit', () => {
  it('toont wie er nog meer in dezelfde map kijkt', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Samen')

    const eersteClient = await loginAs(harness.app, een)
    const tweedeClient = await loginAs(harness.app, twee)

    await eersteClient.post(`/api/nodes/${map.id}/aanwezig`)
    const gezien = await tweedeClient.post(`/api/nodes/${map.id}/aanwezig`)

    expect((gezien.body as { others: string[] }).others).toEqual([een.displayName])
  })

  it('laat de activiteit in een map zien, met wat eronder gebeurde', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const sub = await createFolder(harness.db, map.id, 'Onder')

    const c = await loginAs(harness.app, admin)
    await c.post(`/api/nodes/${sub.id}/folders`, { name: 'Nog dieper' })

    const stroom = await c.get(`/api/nodes/${map.id}/activiteit`)
    const regels = (stroom.body as { activity: { action: string }[] }).activity
    expect(regels.some((regel) => regel.action === 'node.folder.created')).toBe(true)
  })
})

describe('akkoord vragen', () => {
  it('vraagt akkoord op een versie en legt het antwoord vast', async () => {
    const vrager = await createUser(harness.db, { isAdmin: true })
    const tekenaar = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Contracten')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'contract.txt', 'x')
    await grant(harness.db, map.id, { type: 'user', id: tekenaar.id }, 'viewer')

    const c = await loginAs(harness.app, vrager)
    const verzoek = await c.post(`/api/nodes/${bestand.id}/akkoord`, {
      note: 'Graag voor vrijdag',
      ask: [tekenaar.id],
    })
    const id = (verzoek.body as { approval: { id: string } }).approval.id

    const tekenClient = await loginAs(harness.app, tekenaar)
    await tekenClient.post(`/api/akkoord/${id}`, { decision: 'akkoord', note: 'Prima' })

    const overzicht = await c.get(`/api/nodes/${bestand.id}/akkoord`)
    const verzoeken = (
      overzicht.body as { approvals: { responses: { who: string; decision: string }[] }[] }
    ).approvals

    expect(verzoeken[0]?.responses).toHaveLength(1)
    expect(verzoeken[0]?.responses[0]?.decision).toBe('akkoord')
    expect(verzoeken[0]?.responses[0]?.who).toBe(tekenaar.displayName)
  })

  it('laat niemand tekenen die het document niet mag zien', async () => {
    const vrager = await createUser(harness.db, { isAdmin: true })
    const vreemde = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Contracten')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'contract.txt', 'x')

    const c = await loginAs(harness.app, vrager)
    const verzoek = await c.post(`/api/nodes/${bestand.id}/akkoord`, { note: '', ask: [] })
    const id = (verzoek.body as { approval: { id: string } }).approval.id

    const vreemdeClient = await loginAs(harness.app, vreemde)
    expect((await vreemdeClient.post(`/api/akkoord/${id}`, { decision: 'akkoord' })).status).toBe(
      404,
    )
  })
})
