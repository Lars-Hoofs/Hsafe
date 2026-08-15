import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { nodes, ROOT_NODE_ID } from '../src/db/schema.js'
import { purgeSubtree } from '../src/files/purge.js'
import {
  binnenBereik,
  tekenHerbevestiging,
  toetsHerbevestiging,
} from '../src/routes/beveiliging.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFile, createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

describe('sessies', () => {
  it('toont je eigen sessies en markeert de huidige', async () => {
    const gebruiker = await createUser(harness.db, { isAdmin: true })
    const een = await loginAs(harness.app, gebruiker)
    await loginAs(harness.app, gebruiker)

    const lijst = await een.get('/api/account/sessies')
    const sessies = (lijst.body as { sessions: { current: boolean }[] }).sessions
    expect(sessies).toHaveLength(2)
    expect(sessies.filter((s) => s.current)).toHaveLength(1)
  })

  it('trekt een sessie in, waarna die niets meer kan', async () => {
    const gebruiker = await createUser(harness.db, { isAdmin: true })
    const een = await loginAs(harness.app, gebruiker)
    const twee = await loginAs(harness.app, gebruiker)

    const lijst = await een.get('/api/account/sessies')
    const andere = (lijst.body as { sessions: { id: string; current: boolean }[] }).sessions.find(
      (s) => !s.current,
    )!

    await een.del(`/api/account/sessies/${andere.id}`)
    expect((await twee.get('/api/auth/me')).status).toBe(401)
  })

  it('laat je de sessie van een ander niet intrekken', async () => {
    const een = await createUser(harness.db, { isAdmin: true })
    const twee = await createUser(harness.db, { isAdmin: true })

    const eersteClient = await loginAs(harness.app, een)
    await loginAs(harness.app, twee)

    const lijst = await eersteClient.get('/api/account/sessies')
    const eigen = (lijst.body as { sessions: { id: string }[] }).sessions[0]!

    const tweedeClient = await loginAs(harness.app, twee)
    expect((await tweedeClient.del(`/api/account/sessies/${eigen.id}`)).status).toBe(404)
  })
})

describe('adresbeperking', () => {
  it('rekent reeksen uit zoals Postgres dat doet', async () => {
    expect(await binnenBereik(harness.db, '10.1.2.3', ['10.0.0.0/8'])).toBe(true)
    expect(await binnenBereik(harness.db, '11.1.2.3', ['10.0.0.0/8'])).toBe(false)
    expect(await binnenBereik(harness.db, '192.168.1.9', ['192.168.1.0/24'])).toBe(true)
    // Geen reeksen betekent overal vandaan.
    expect(await binnenBereik(harness.db, '8.8.8.8', [])).toBe(true)
  })

  /** Jezelf buitensluiten merk je pas de volgende keer; dus niet toestaan. */
  it('weigert een reeks waar je eigen adres niet in valt', async () => {
    const gebruiker = await createUser(harness.db, { isAdmin: true })
    const c = client(harness.app, 'https://app.kluis.localhost', '203.0.113.5')
    await c.get('/api/health')
    await c.post('/api/auth/login', { email: gebruiker.email, password: gebruiker.password })

    const poging = await c.post('/api/account/netwerken', { cidr: '10.0.0.0/8' })
    expect(poging.status).toBe(400)
    expect((poging.body as { message: string }).message).toContain('203.0.113.5')
  })

  it('houdt een aanmelding van buiten de reeks tegen', async () => {
    const gebruiker = await createUser(harness.db, { isAdmin: true })

    const thuis = client(harness.app, 'https://app.kluis.localhost', '203.0.113.5')
    await thuis.get('/api/health')
    await thuis.post('/api/auth/login', { email: gebruiker.email, password: gebruiker.password })
    expect(
      (await thuis.post('/api/account/netwerken', { cidr: '203.0.113.0/24' })).status,
    ).toBe(200)

    // Van binnen de reeks mag het nog.
    const opnieuw = client(harness.app, 'https://app.kluis.localhost', '203.0.113.9')
    await opnieuw.get('/api/health')
    expect(
      (await opnieuw.post('/api/auth/login', { email: gebruiker.email, password: gebruiker.password }))
        .status,
    ).toBe(200)

    // Van buiten niet.
    const elders = client(harness.app, 'https://app.kluis.localhost', '198.51.100.7')
    await elders.get('/api/health')
    const geweigerd = await elders.post('/api/auth/login', {
      email: gebruiker.email,
      password: gebruiker.password,
    })
    expect(geweigerd.status).toBe(403)
  })
})

describe('herbevestigen', () => {
  it('geeft een bewijs dat kort geldig is en bij een persoon hoort', () => {
    const bewijs = tekenHerbevestiging('11111111-1111-4111-8111-111111111111', 'geheim')

    expect(toetsHerbevestiging(bewijs, '11111111-1111-4111-8111-111111111111', 'geheim')).toBe(true)
    // Van iemand anders, met een ander geheim, of te oud: allemaal nee.
    expect(toetsHerbevestiging(bewijs, '22222222-2222-4222-8222-222222222222', 'geheim')).toBe(
      false,
    )
    expect(toetsHerbevestiging(bewijs, '11111111-1111-4111-8111-111111111111', 'anders')).toBe(
      false,
    )
    expect(
      toetsHerbevestiging(
        bewijs,
        '11111111-1111-4111-8111-111111111111',
        'geheim',
        Date.now() + 600_000,
      ),
    ).toBe(false)
  })

  it('geeft alleen een bewijs bij het juiste wachtwoord', async () => {
    const gebruiker = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, gebruiker)

    expect((await c.post('/api/account/herbevestigen', { password: 'fout' })).status).toBe(401)

    const goed = await c.post('/api/account/herbevestigen', { password: gebruiker.password })
    expect(goed.status).toBe(200)
    expect((goed.body as { proof: string }).proof).toContain('.')
  })

  it('eist een bewijs voor het uitvoeren van de auditexport', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    expect((await c.get('/api/admin/audit/export')).status).toBe(403)

    const bewijs = (
      (await c.post('/api/account/herbevestigen', { password: admin.password })).body as {
        proof: string
      }
    ).proof
    const uitvoer = await c.get(`/api/admin/audit/export?proof=${encodeURIComponent(bewijs)}`)

    expect(uitvoer.status).toBe(200)
    expect(String(uitvoer.body)).toContain('wanneer,handeling,wie,adres,bestand,details')
  })

  /**
   * Een veld dat met = begint wordt in een spreadsheet een formule. Een mapnaam
   * is door een gebruiker gekozen, dus dat is precies waar dat vandaan komt.
   */
  it('maakt velden in de export onschadelijk voor een spreadsheet', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    await c.post('/api/nodes/root/folders', { name: '=HYPERLINK("kwaad")' })

    const bewijs = (
      (await c.post('/api/account/herbevestigen', { password: admin.password })).body as {
        proof: string
      }
    ).proof
    const uitvoer = String(
      (await c.get(`/api/admin/audit/export?proof=${encodeURIComponent(bewijs)}`)).body,
    )

    expect(uitvoer).toContain(`"'=HYPERLINK(""kwaad"")"`)
    // Geen enkel veld begint met een teken dat een formule opent. Binnenin een
    // veld mag het wel: die cel is dan tekst, want hij begint met iets anders.
    expect(uitvoer).not.toMatch(/(^|,)"[=+@]/m)
  })
})

describe('bewaartermijn', () => {
  it('houdt weggooien tegen, ook voor een beheerder', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Contracten')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'contract.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const tot = new Date(Date.now() + 365 * 86_400_000).toISOString()
    expect((await c.put(`/api/nodes/${map.id}/bewaartermijn`, { until: tot })).status).toBe(200)

    // Het bestand erin, de map zelf: allebei vast.
    expect((await c.del(`/api/nodes/${bestand.id}`)).status).toBe(403)
    expect((await c.del(`/api/nodes/${map.id}`)).status).toBe(403)
  })

  it('kan verlengd worden maar niet ingekort', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Contracten')
    const c = await loginAs(harness.app, admin)

    const jaar = new Date(Date.now() + 365 * 86_400_000).toISOString()
    const maand = new Date(Date.now() + 30 * 86_400_000).toISOString()
    const tweeJaar = new Date(Date.now() + 730 * 86_400_000).toISOString()

    await c.put(`/api/nodes/${map.id}/bewaartermijn`, { until: jaar })
    expect((await c.put(`/api/nodes/${map.id}/bewaartermijn`, { until: maand })).status).toBe(403)
    expect((await c.put(`/api/nodes/${map.id}/bewaartermijn`, { until: tweeJaar })).status).toBe(200)
  })

  it('houdt ook het definitief verwijderen tegen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Contracten')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'contract.txt', 'x')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${bestand.id}`)

    // Termijn er pas na het weggooien op zetten, rechtstreeks in de database.
    await harness.db
      .update(nodes)
      .set({ retainUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(nodes.id, bestand.id))

    await expect(purgeSubtree(harness.db, harness.storage, bestand.id)).rejects.toThrow(
      /bewaartermijn/,
    )
  })

  it('vereist manager om een termijn te zetten', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    await grant(harness.db, map.id, { type: 'user', id: user.id }, 'editor')

    const c = await loginAs(harness.app, user)
    const tot = new Date(Date.now() + 86_400_000).toISOString()
    expect((await c.put(`/api/nodes/${map.id}/bewaartermijn`, { until: tot })).status).toBe(403)
  })
})

describe('ruime deellinks', () => {
  it('signaleert een link zonder datum, zonder wachtwoord, zonder limiet, hoog in de boom', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Alles')

    const c = await loginAs(harness.app, admin)
    await c.post(`/api/nodes/${map.id}/shares`, {})

    const gezien = await c.get('/api/admin/ruime-links')
    const links = (gezien.body as { links: { name: string; reasons: string[] }[] }).links

    expect(links).toHaveLength(1)
    expect(links[0]?.name).toBe('Alles')
    expect(links[0]?.reasons).toContain('geen vervaldatum')
    expect(links[0]?.reasons).toContain('geen wachtwoord')
    expect(links[0]?.reasons).toContain('hoog in de boom')
  })

  /** Een enkele reden is normaal; hier gaat het om de opeenstapeling. */
  it('laat een link met een wachtwoord en een datum met rust', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Alles')
    const diep = await createFolder(harness.db, map.id, 'Dieper')

    const c = await loginAs(harness.app, admin)
    await c.post(`/api/nodes/${diep.id}/shares`, {
      password: 'een goed wachtwoord',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      maxDownloads: 5,
    })

    expect((await c.get('/api/admin/ruime-links')).body).toEqual({ links: [], checked: 1 })
  })

  it('is niet voor gewone gebruikers', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)
    expect((await c.get('/api/admin/ruime-links')).status).toBe(403)
  })
})
