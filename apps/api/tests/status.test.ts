import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { nodes, ROOT_NODE_ID } from '../src/db/schema.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFile, createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

type Status = {
  ok: boolean
  onderdelen: { naam: string; ok: boolean; detail: string }[]
  wachtrij: { wachtend: number; achterstandMs: number } | null
  backup: { hoursAgo: number } | null
}

describe('statuspagina', () => {
  it('meet database, redis, worker, schijf, virusscanner en backup', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const response = await c.get('/api/admin/status')
    expect(response.status).toBe(200)

    const status = response.body as Status
    const namen = status.onderdelen.map((deel) => deel.naam)
    expect(namen).toEqual(['database', 'redis', 'worker', 'schijf', 'virusscanner', 'backup'])
    expect(status.onderdelen.find((deel) => deel.naam === 'database')?.ok).toBe(true)
  })

  /** Zonder merkje is er nooit een backup gezien, en dat hoort op te vallen. */
  it('meldt het als er nog geen geslaagde backup is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const status = (await c.get('/api/admin/status')).body as Status
    const backup = status.onderdelen.find((deel) => deel.naam === 'backup')
    expect(backup?.ok).toBe(false)
    expect(backup?.detail).toContain('nog geen')
  })

  it('is niet voor gewone gebruikers', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)
    expect((await c.get('/api/admin/status')).status).toBe(403)
  })
})

describe('opslagoverzicht', () => {
  it('telt per gebruiker en per map van het eerste niveau', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    await createFile(harness.db, harness.storage, map.id, 'a.txt', 'aaaaa')
    await createFile(harness.db, harness.storage, map.id, 'b.txt', 'bb')

    const c = await loginAs(harness.app, admin)
    const overzicht = (await c.get('/api/admin/opslag')).body as {
      folders: { name: string; bytes: number }[]
      total: { bytes: number }
    }

    expect(overzicht.folders.find((m) => m.name === 'Werk')?.bytes).toBe(7)
    expect(overzicht.total.bytes).toBe(7)
  })

  it('vindt de grootste bestanden en de dubbelen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const sub = await createFolder(harness.db, map.id, 'Onder')

    await createFile(harness.db, harness.storage, map.id, 'groot.txt', 'x'.repeat(500))
    // Twee keer dezelfde inhoud op twee plekken: dat is een dubbele.
    await createFile(harness.db, harness.storage, map.id, 'dubbel.txt', 'zelfde inhoud')
    await createFile(harness.db, harness.storage, sub.id, 'kopie.txt', 'zelfde inhoud')

    const c = await loginAs(harness.app, admin)
    const opvallend = (await c.get('/api/admin/opslag/opvallend')).body as {
      largest: { name: string; path: string }[]
      duplicates: { count: number; names: string[]; wasted: number }[]
    }

    expect(opvallend.largest[0]?.name).toBe('groot.txt')
    expect(opvallend.largest[0]?.path).toContain('/Werk/groot.txt')

    const dubbel = opvallend.duplicates[0]
    expect(dubbel?.count).toBe(2)
    expect(dubbel?.names.sort()).toEqual(['dubbel.txt', 'kopie.txt'])
    expect(dubbel?.wasted).toBe('zelfde inhoud'.length)
  })
})

describe('eigendom overdragen', () => {
  it('zet knopen en rechten op naam van de ander', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const vertrekt = await createUser(harness.db)
    const blijft = await createUser(harness.db)

    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Van de vertrekker')
    await harness.db.update(nodes).set({ ownerId: vertrekt.id }).where(eq(nodes.id, map.id))
    await grant(harness.db, map.id, { type: 'user', id: vertrekt.id }, 'manager')

    const c = await loginAs(harness.app, admin)
    const uitkomst = await c.post(`/api/admin/users/${vertrekt.id}/overdragen`, {
      toUserId: blijft.id,
    })
    expect(uitkomst.status).toBe(200)

    // De ontvanger kan er nu bij, de vertrekker niet meer.
    const blijftClient = await loginAs(harness.app, blijft)
    expect((await blijftClient.get(`/api/nodes/${map.id}`)).status).toBe(200)

    const vertrektClient = await loginAs(harness.app, vertrekt)
    expect((await vertrektClient.get(`/api/nodes/${map.id}`)).status).toBe(404)
  })

  /**
   * Heeft de ontvanger al een recht op dezelfde knoop, dan botst de overdracht
   * op de unieke sleutel. Die regel hoort te verdwijnen, niet de hele actie.
   */
  it('gaat door als de ontvanger op dezelfde map al rechten had', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const vertrekt = await createUser(harness.db)
    const blijft = await createUser(harness.db)

    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Samen')
    await grant(harness.db, map.id, { type: 'user', id: vertrekt.id }, 'editor')
    await grant(harness.db, map.id, { type: 'user', id: blijft.id }, 'manager')

    const c = await loginAs(harness.app, admin)
    const uitkomst = await c.post(`/api/admin/users/${vertrekt.id}/overdragen`, {
      toUserId: blijft.id,
    })
    expect(uitkomst.status).toBe(200)

    const blijftClient = await loginAs(harness.app, blijft)
    const gezien = await blijftClient.get(`/api/nodes/${map.id}`)
    expect((gezien.body as { node: { level: string } }).node.level).toBe('manager')
  })

  it('weigert overdragen aan dezelfde persoon', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const iemand = await createUser(harness.db)

    const c = await loginAs(harness.app, admin)
    const poging = await c.post(`/api/admin/users/${iemand.id}/overdragen`, {
      toUserId: iemand.id,
    })
    expect(poging.status).toBe(400)
  })
})

describe('uitnodigingen', () => {
  it('toont openstaande uitnodigingen en markeert de verlopen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    await c.post('/api/admin/users/invite', { email: 'nieuw@example.org', isAdmin: false })

    const lijst = await c.get('/api/admin/invites')
    const invites = (lijst.body as { invites: { email: string; expired: boolean }[] }).invites
    expect(invites).toHaveLength(1)
    expect(invites[0]?.email).toBe('nieuw@example.org')
    expect(invites[0]?.expired).toBe(false)
  })

  /** Een uitnodiging die twee keer geldig is, is er een te veel. */
  it('vervangt het token bij opnieuw versturen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const eerste = await c.post('/api/admin/users/invite', { email: 'nieuw@example.org' })
    const oudeUrl = (eerste.body as { url: string | null }).url!

    const lijst = await c.get('/api/admin/invites')
    const id = (lijst.body as { invites: { id: string }[] }).invites[0]!.id

    const opnieuw = await c.post(`/api/admin/invites/${id}/opnieuw`)
    const nieuweUrl = (opnieuw.body as { url: string | null }).url!
    expect(nieuweUrl).not.toBe(oudeUrl)

    // Het oude token doet het niet meer.
    const oudToken = oudeUrl.split('/').pop()!
    const poging = await c.post('/api/auth/accept-invite', {
      token: oudToken,
      displayName: 'Nieuw',
      password: 'een lang genoeg wachtwoord',
    })
    expect(poging.status).toBe(404)
  })

  it('trekt een uitnodiging in', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    await c.post('/api/admin/users/invite', { email: 'weg@example.org' })
    const lijst = await c.get('/api/admin/invites')
    const id = (lijst.body as { invites: { id: string }[] }).invites[0]!.id

    await c.del(`/api/admin/invites/${id}`)
    expect((await c.get('/api/admin/invites')).body).toEqual({ invites: [] })
  })
})

describe('instellingen', () => {
  it('toont de instelbare waarden met hun vertrekpunt', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const lijst = (await c.get('/api/admin/instellingen')).body as {
      settings: { key: string; value: number | null; fallback: number | null }[]
    }
    const prullenbak = lijst.settings.find((s) => s.key === 'prullenbak.dagen')
    expect(prullenbak?.value).toBeNull()
    expect(prullenbak?.fallback).toBe(30)
  })

  it('bewaart een waarde en weigert er een buiten het bereik', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    await c.put('/api/admin/instellingen/versies.aantal', { value: 25 })
    const lijst = (await c.get('/api/admin/instellingen')).body as {
      settings: { key: string; value: number | null }[]
    }
    expect(lijst.settings.find((s) => s.key === 'versies.aantal')?.value).toBe(25)

    expect(
      (await c.put('/api/admin/instellingen/versies.aantal', { value: 99999 })).status,
    ).toBe(400)
  })

  it('weigert een sleutel die niet instelbaar is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    expect((await c.put('/api/admin/instellingen/SESSION_SECRET', { value: 1 })).status).toBe(400)
  })
})
