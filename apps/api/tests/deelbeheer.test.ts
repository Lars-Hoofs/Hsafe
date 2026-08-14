import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { naarSlug } from '../src/routes/shares.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFile, createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

type Gemaakt = { share: { id: string }; url: string }

async function deel(
  c: Awaited<ReturnType<typeof loginAs>>,
  nodeId: string,
  opties: Record<string, unknown> = {},
) {
  const response = await c.post(`/api/nodes/${nodeId}/shares`, opties)
  if (response.status !== 200) throw new Error(`delen mislukt: ${JSON.stringify(response.body)}`)
  const body = response.body as Gemaakt
  return { id: body.share.id, url: body.url, token: body.url.split('/').pop()! }
}

describe('leesbare link', () => {
  it('maakt van een naam een stuk dat in een url past', () => {
    expect(naarSlug('Kwartaalcijfers 2026')).toBe('kwartaalcijfers-2026')
    expect(naarSlug('Café/Meeting?')).toBe('cafe-meeting')
    expect(naarSlug('...')).toBeNull()
  })

  it('zet de naam in de link en negeert hem bij het openen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Kwartaalcijfers')
    const c = await loginAs(harness.app, admin)

    const gedeeld = await deel(c, map.id)
    expect(gedeeld.url).toContain('/gedeeld/kwartaalcijfers-')

    // Het token telt, het leesbare stuk niet: openen kan gewoon.
    const bezoeker = client(harness.app)
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(200)
  })
})

describe('pauzeren en verlengen', () => {
  it('zet een link uit en weer aan zonder hem weg te gooien', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id)

    const bezoeker = client(harness.app)
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(200)

    await c.patch(`/api/shares/${gedeeld.id}`, { paused: true })
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(404)

    await c.patch(`/api/shares/${gedeeld.id}`, { paused: false })
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(200)
  })

  it('verlengt een verlopen link zonder een nieuwe te maken', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    const gisteren = new Date(Date.now() - 86_400_000).toISOString()
    const gedeeld = await deel(c, map.id, { expiresAt: gisteren })

    const bezoeker = client(harness.app)
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(404)

    const morgen = new Date(Date.now() + 86_400_000).toISOString()
    await c.patch(`/api/shares/${gedeeld.id}`, { expiresAt: morgen })
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(200)
  })

  it('laat een vreemde de link van iemand anders niet bijstellen', async () => {
    const eigenaar = await createUser(harness.db, { isAdmin: true })
    const vreemde = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    await grant(harness.db, map.id, { type: 'user', id: vreemde.id }, 'viewer')

    const eersteClient = await loginAs(harness.app, eigenaar)
    const gedeeld = await deel(eersteClient, map.id)

    const tweedeClient = await loginAs(harness.app, vreemde)
    expect((await tweedeClient.patch(`/api/shares/${gedeeld.id}`, { paused: true })).status).toBe(
      403,
    )
  })
})

describe('aanleverlink', () => {
  it('toont niets en staat alleen uploaden toe', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Aanleveren')
    await createFile(harness.db, harness.storage, map.id, 'geheim.txt', 'niet voor jou')

    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id, { level: 'editor', uploadOnly: true })

    const bezoeker = client(harness.app)
    const gezien = await bezoeker.get(`/api/public/${gedeeld.token}`)

    expect(gezien.status).toBe(200)
    const body = gezien.body as { uploadOnly: boolean; allowUpload: boolean; children: unknown[] }
    expect(body.uploadOnly).toBe(true)
    expect(body.allowUpload).toBe(true)
    expect(body.children).toHaveLength(0)
  })

  it('geeft ook niets vrij via de downloadroute', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Aanleveren')
    const bestand = await createFile(harness.db, harness.storage, map.id, 'geheim.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id, { level: 'editor', uploadOnly: true })

    // Eerst de pagina openen, zoals een echte bezoeker doet; anders sneuvelt
    // het verzoek al op de csrf-controle en toont de test niets.
    const bezoeker = client(harness.app)
    await bezoeker.get(`/api/public/${gedeeld.token}`)

    const poging = await bezoeker.post(`/api/public/${gedeeld.token}/download`, {
      nodeId: bestand.id,
    })
    expect(poging.status).toBe(404)
  })

  it('eist dat een aanleverlink ook echt mag uploaden', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    const response = await c.post(`/api/nodes/${map.id}/shares`, {
      level: 'viewer',
      uploadOnly: true,
    })
    expect(response.status).toBe(400)
  })
})

describe('bezoekers', () => {
  it('houdt bij wie er langskwam en telt de verschillende bezoekers', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id)

    // Twee bezoeken van hetzelfde adres, een van een ander.
    const een = client(harness.app, 'https://app.kluis.localhost', '203.0.113.5')
    await een.get(`/api/public/${gedeeld.token}`)
    await een.get(`/api/public/${gedeeld.token}`)
    const twee = client(harness.app, 'https://app.kluis.localhost', '203.0.113.9')
    await twee.get(`/api/public/${gedeeld.token}`)

    const log = await c.get(`/api/shares/${gedeeld.id}/bezoeken`)
    const body = log.body as { visits: { visitor: number }[]; visitors: number }

    expect(body.visitors).toBe(2)
    expect(body.visits).toHaveLength(3)
    expect(new Set(body.visits.map((v) => v.visitor)).size).toBe(2)
  })

  it('sluit een nieuwe bezoeker buiten zodra de grens bereikt is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id, { maxVisitors: 1 })

    const een = client(harness.app, 'https://app.kluis.localhost', '203.0.113.5')
    expect((await een.get(`/api/public/${gedeeld.token}`)).status).toBe(200)
    // Dezelfde bezoeker mag terugkomen.
    expect((await een.get(`/api/public/${gedeeld.token}`)).status).toBe(200)

    const twee = client(harness.app, 'https://app.kluis.localhost', '203.0.113.9')
    expect((await twee.get(`/api/public/${gedeeld.token}`)).status).toBe(404)
  })

  /** Het log mag geen adressen bevatten, alleen dat het dezelfde bezoeker was. */
  it('bewaart geen ip-adressen in het bezoeklog', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id)

    const bezoeker = client(harness.app, 'https://app.kluis.localhost', '203.0.113.5')
    await bezoeker.get(`/api/public/${gedeeld.token}`)

    const rijen = await harness.sql`SELECT visitor_hash FROM share_visits`
    expect(rijen[0]?.visitor_hash).not.toContain('203.0.113')
  })
})

describe('ontvangers met een eigen code', () => {
  it('laat niemand binnen zonder code zodra er ontvangers zijn', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id)

    const bezoeker = client(harness.app)
    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(200)

    await c.post(`/api/shares/${gedeeld.id}/ontvangers`, {
      emails: ['klant@example.org'],
      url: gedeeld.url,
    })

    expect((await bezoeker.get(`/api/public/${gedeeld.token}`)).status).toBe(404)
    expect((await bezoeker.get(`/api/public/${gedeeld.token}?code=verzonnen`)).status).toBe(404)
  })

  it('trekt een enkele ontvanger in zonder de rest te storen', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id)

    await c.post(`/api/shares/${gedeeld.id}/ontvangers`, {
      emails: ['een@example.org', 'twee@example.org'],
      url: gedeeld.url,
    })

    const lijst = await c.get(`/api/shares/${gedeeld.id}/ontvangers`)
    const ontvangers = (lijst.body as { recipients: { id: string; email: string }[] }).recipients
    expect(ontvangers).toHaveLength(2)

    const eerste = ontvangers.find((o) => o.email === 'een@example.org')!
    await c.del(`/api/shares/${gedeeld.id}/ontvangers/${eerste.id}`)

    const na = await c.get(`/api/shares/${gedeeld.id}/ontvangers`)
    const bijgewerkt = (na.body as { recipients: { email: string; revokedAt: string | null }[] })
      .recipients
    expect(bijgewerkt.find((o) => o.email === 'een@example.org')?.revokedAt).not.toBeNull()
    expect(bijgewerkt.find((o) => o.email === 'twee@example.org')?.revokedAt).toBeNull()
  })
})

describe('watermerk', () => {
  /**
   * Het punt van een watermerk is dat er geen schoon exemplaar rondgaat. De
   * downloadknop staat niet in de weergave, maar dat is geen slot; de route
   * moet het zelf weigeren.
   */
  it('geeft een gewatermerkte pdf niet als bestand mee', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const pdf = await createFile(harness.db, harness.storage, map.id, 'rapport.pdf', '%PDF-1.4')

    const { fileVersions } = await import('../src/db/schema.js')
    const { eq } = await import('drizzle-orm')
    await harness.db
      .update(fileVersions)
      .set({ mime: 'application/pdf' })
      .where(eq(fileVersions.nodeId, pdf.id))

    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, pdf.id, { watermark: true })

    const bezoeker = client(harness.app)
    await bezoeker.get(`/api/public/${gedeeld.token}`)
    const poging = await bezoeker.post(`/api/public/${gedeeld.token}/download`, {})

    expect(poging.status).toBe(403)
  })

  it('laat een gewoon bestand in dezelfde deling wel door', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const tekst = await createFile(harness.db, harness.storage, map.id, 'nota.txt', 'gewoon')

    const c = await loginAs(harness.app, admin)
    const gedeeld = await deel(c, map.id, { watermark: true })

    const bezoeker = client(harness.app)
    await bezoeker.get(`/api/public/${gedeeld.token}`)
    const poging = await bezoeker.post(`/api/public/${gedeeld.token}/download`, {
      nodeId: tekst.id,
    })
    expect(poging.status).toBe(200)
  })
})

describe('qr-code', () => {
  it('maakt er een van een eigen link', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const response = await c.post('/api/shares/qr', {
      url: 'https://app.kluis.localhost/gedeeld/abcdefghij',
    })
    expect((response.body as { dataUrl: string }).dataUrl).toMatch(/^data:image\/png;base64,/)
  })

  /** Anders wordt dit een qr-generator voor andermans phishing-pagina. */
  it('weigert een adres buiten deze installatie', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    expect((await c.post('/api/shares/qr', { url: 'https://kwaad.example/' })).status).toBe(403)
  })
})

describe('huisstijl', () => {
  it('bewaart naam en kleur, en toont ze zonder sessie', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    await c.put('/api/huisstijl', { naam: 'Hoofs Studio', kleur: '#1a6fe0' })

    const bezoeker = client(harness.app)
    const gezien = await bezoeker.get('/api/huisstijl')
    expect((gezien.body as { huisstijl: { naam: string } }).huisstijl.naam).toBe('Hoofs Studio')
  })

  it('weigert een logo dat svg is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const response = await c.put('/api/huisstijl', {
      naam: 'Test',
      logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    })
    expect(response.status).toBe(400)
  })

  it('laat een gewone gebruiker de huisstijl niet zetten', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)
    expect((await c.put('/api/huisstijl', { naam: 'Van mij' })).status).toBe(403)
  })
})
