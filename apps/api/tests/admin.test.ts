import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { nodes, users } from '../src/db/schema.js'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFolder, createUser, grant } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

describe('afscherming van het beheer', () => {
  it('weigert elke beheerroute aan een gewone gebruiker', async () => {
    const user = await createUser(harness.db)
    const c = await loginAs(harness.app, user)

    expect((await c.get('/api/admin/users')).status).toBe(403)
    expect((await c.get('/api/admin/groups')).status).toBe(403)
    expect((await c.get('/api/admin/audit')).status).toBe(403)
    expect((await c.post('/api/admin/groups', { name: 'Stiekem' })).status).toBe(403)
    expect((await c.post('/api/admin/users/invite', { email: 'x@example.org' })).status).toBe(403)
  })

  it('weigert de beheerroutes zonder sessie', async () => {
    const c = client(harness.app)
    await c.get('/api/health')
    expect((await c.get('/api/admin/users')).status).toBe(401)
  })
})

describe('uitnodigen', () => {
  it('geeft de link terug als er geen smtp is ingesteld', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const response = await c.post('/api/admin/users/invite', { email: 'nieuw@example.org' })
    expect(response.status).toBe(200)
    const body = response.body as { sent: boolean; url: string | null }
    expect(body.sent).toBe(false)
    expect(body.url).toContain('/uitnodiging?token=')
  })

  it('laat de genodigde een account maken met een eigen map', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    const uitnodiging = await c.post('/api/admin/users/invite', { email: 'nieuw@example.org' })
    const token = new URL((uitnodiging.body as { url: string }).url).searchParams.get('token')!

    const genodigde = client(harness.app)
    await genodigde.get('/api/health')
    const aangemaakt = await genodigde.post('/api/invitations/accept', {
      token,
      displayName: 'Nieuwe Collega',
      password: 'een lang genoeg wachtwoord',
    })
    expect(aangemaakt.status).toBe(200)

    // Meteen ingelogd, en met een eigen map waarin hij manager is.
    const eigen = await genodigde.get('/api/nodes/root')
    expect(eigen.status).toBe(200)
    const home = (eigen.body as { children: { name: string }[] }).children
    expect(home.map((k) => k.name)).toContain('Home')

    const mappen = await harness.db.select().from(nodes).where(eq(nodes.name, 'nieuw'))
    expect(mappen).toHaveLength(1)
  })

  it('accepteert een uitnodiging maar een keer', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    const uitnodiging = await c.post('/api/admin/users/invite', { email: 'nieuw@example.org' })
    const token = new URL((uitnodiging.body as { url: string }).url).searchParams.get('token')!

    const eerste = client(harness.app)
    await eerste.get('/api/health')
    await eerste.post('/api/invitations/accept', {
      token,
      displayName: 'Eerste',
      password: 'een lang genoeg wachtwoord',
    })

    const tweede = client(harness.app)
    await tweede.get('/api/health')
    const nogmaals = await tweede.post('/api/invitations/accept', {
      token,
      displayName: 'Tweede',
      password: 'een lang genoeg wachtwoord',
    })
    expect(nogmaals.status).toBe(400)
  })

  it('weigert een verzonnen token', async () => {
    const c = client(harness.app)
    await c.get('/api/health')
    const response = await c.post('/api/invitations/accept', {
      token: 'x'.repeat(43),
      displayName: 'Indringer',
      password: 'een lang genoeg wachtwoord',
    })
    expect(response.status).toBe(400)
  })

  it('nodigt geen bestaand adres opnieuw uit', async () => {
    const admin = await createUser(harness.db, { isAdmin: true, email: 'bestaat@example.org' })
    const c = await loginAs(harness.app, admin)
    const response = await c.post('/api/admin/users/invite', { email: 'bestaat@example.org' })
    expect(response.status).toBe(409)
  })
})

describe('wachtwoord vergeten', () => {
  it('antwoordt hetzelfde voor een bestaand en een onbekend adres', async () => {
    await createUser(harness.db, { email: 'bestaat@example.org' })
    const c = client(harness.app)
    await c.get('/api/health')

    const bestaat = await c.post('/api/auth/forgot', { email: 'bestaat@example.org' })
    const niet = await c.post('/api/auth/forgot', { email: 'niemand@example.org' })

    expect(bestaat.status).toBe(200)
    expect(bestaat.body).toEqual(niet.body)
  })

  it('zet een nieuw wachtwoord en logt bestaande sessies uit', async () => {
    const user = await createUser(harness.db, { email: 'vergeetachtig@example.org' })
    const oude = await loginAs(harness.app, user)

    const c = client(harness.app)
    await c.get('/api/health')
    await c.post('/api/auth/forgot', { email: user.email })

    const [rij] = await harness.sql`SELECT id FROM password_resets LIMIT 1`
    expect(rij).toBeTruthy()

    // De ruwe token staat alleen in de e-mail, dus die halen we hier uit de
    // database door hem opnieuw te zetten met een bekende waarde.
    const bekend = 'k'.repeat(43)
    const hash = (await import('../src/auth/tokens.js')).hashToken(bekend)
    await harness.sql`UPDATE password_resets SET token_hash = ${hash} WHERE id = ${rij!.id}`

    const gezet = await c.post('/api/auth/reset', {
      token: bekend,
      password: 'een heel ander wachtwoord',
    })
    expect(gezet.status).toBe(200)
    expect((await oude.get('/api/auth/me')).status).toBe(401)

    const nieuw = await loginAs(harness.app, {
      email: user.email,
      password: 'een heel ander wachtwoord',
    })
    expect((await nieuw.get('/api/auth/me')).status).toBe(200)
  })
})

describe('gebruikersbeheer', () => {
  it('sluit een gedeactiveerde gebruiker meteen buiten', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const user = await createUser(harness.db)
    const zijn = await loginAs(harness.app, user)
    expect((await zijn.get('/api/auth/me')).status).toBe(200)

    const c = await loginAs(harness.app, admin)
    expect((await c.patch(`/api/admin/users/${user.id}`, { isActive: false })).status).toBe(200)

    expect((await zijn.get('/api/auth/me')).status).toBe(401)
    const [rij] = await harness.db.select().from(users).where(eq(users.id, user.id))
    expect(rij?.isActive).toBe(false)
  })

  it('laat een beheerder zichzelf niet uitsluiten', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)

    expect((await c.patch(`/api/admin/users/${admin.id}`, { isAdmin: false })).status).toBe(400)
    expect((await c.patch(`/api/admin/users/${admin.id}`, { isActive: false })).status).toBe(400)
  })
})

describe('groepen', () => {
  it('geeft toegang via een groepslidmaatschap en neemt die weer terug', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Team')

    const c = await loginAs(harness.app, admin)
    const groep = await c.post('/api/admin/groups', { name: 'Redactie' })
    const groepId = (groep.body as { group: { id: string } }).group.id

    await c.post(`/api/nodes/${map.id}/permissions`, undefined)
    await c.request('PUT', `/api/nodes/${map.id}/permissions`, {
      body: { subjectType: 'group', subjectId: groepId, level: 'editor' },
    })

    const zijn = await loginAs(harness.app, user)
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(404)

    await c.post(`/api/admin/groups/${groepId}/members`, { userId: user.id })
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(200)

    await c.del(`/api/admin/groups/${groepId}/members/${user.id}`)
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(404)
  })

  it('neemt de toekenningen mee als een groep verdwijnt', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Team')

    const c = await loginAs(harness.app, admin)
    const groep = await c.post('/api/admin/groups', { name: 'Tijdelijk' })
    const groepId = (groep.body as { group: { id: string } }).group.id
    await c.post(`/api/admin/groups/${groepId}/members`, { userId: user.id })
    await c.request('PUT', `/api/nodes/${map.id}/permissions`, {
      body: { subjectType: 'group', subjectId: groepId, level: 'editor' },
    })

    const zijn = await loginAs(harness.app, user)
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(200)

    await c.del(`/api/admin/groups/${groepId}`)
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(404)
    const over =
      await harness.sql`SELECT count(*)::int AS n FROM permissions WHERE subject_id = ${groepId}`
    expect(over[0]!.n).toBe(0)
  })

  it('weigert twee groepen met dezelfde naam', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    await c.post('/api/admin/groups', { name: 'Dubbel' })
    expect((await c.post('/api/admin/groups', { name: 'Dubbel' })).status).toBe(409)
  })
})

describe('rechten toekennen', () => {
  it('laat een manager delen, maar niet meer dan hij zelf heeft', async () => {
    const eigenaar = await createUser(harness.db)
    const collega = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await grant(harness.db, map.id, { type: 'user', id: eigenaar.id }, 'manager')

    const c = await loginAs(harness.app, eigenaar)
    const gedeeld = await c.request('PUT', `/api/nodes/${map.id}/permissions`, {
      body: { subjectType: 'user', subjectId: collega.id, level: 'editor' },
    })
    expect(gedeeld.status).toBe(200)

    const zijn = await loginAs(harness.app, collega)
    expect((await zijn.get(`/api/nodes/${map.id}`)).status).toBe(200)
    expect((await zijn.post(`/api/nodes/${map.id}/folders`, { name: 'Van mij' })).status).toBe(200)
  })

  it('laat een editor geen rechten uitdelen', async () => {
    const editor = await createUser(harness.db)
    const collega = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await grant(harness.db, map.id, { type: 'user', id: editor.id }, 'editor')

    const c = await loginAs(harness.app, editor)
    const response = await c.request('PUT', `/api/nodes/${map.id}/permissions`, {
      body: { subjectType: 'user', subjectId: collega.id, level: 'viewer' },
    })
    expect(response.status).toBe(403)
  })

  it('laat een manager zichzelf niet uit zijn eigen map werken', async () => {
    const eigenaar = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await grant(harness.db, map.id, { type: 'user', id: eigenaar.id }, 'manager')

    const c = await loginAs(harness.app, eigenaar)
    const lijst = await c.get(`/api/nodes/${map.id}/permissions`)
    const eigen = (
      lijst.body as { permissions: { id: string; subjectId: string }[] }
    ).permissions.find((p) => p.subjectId === eigenaar.id)!

    const response = await c.del(`/api/nodes/${map.id}/permissions/${eigen.id}`)
    expect(response.status).toBe(400)
    expect((await c.get(`/api/nodes/${map.id}`)).status).toBe(200)
  })

  it('toont de rechten alleen aan wie de map beheert', async () => {
    const beheerder = await createUser(harness.db)
    const kijker = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    await grant(harness.db, map.id, { type: 'user', id: beheerder.id }, 'manager')
    await grant(harness.db, map.id, { type: 'user', id: kijker.id }, 'viewer')

    const zijn = await loginAs(harness.app, kijker)
    expect((await zijn.get(`/api/nodes/${map.id}/permissions`)).status).toBe(403)
  })
})

describe('audit log', () => {
  it('legt vast wie wat deed en is alleen voor beheerders', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const c = await loginAs(harness.app, admin)
    await c.post('/api/nodes/root/folders', { name: 'Gelogd' })

    const log = await c.get('/api/admin/audit')
    expect(log.status).toBe(200)
    const acties = (log.body as { entries: { action: string; actor: string | null }[] }).entries
    expect(acties.map((e) => e.action)).toContain('node.folder.created')
    expect(acties.find((e) => e.action === 'node.folder.created')?.actor).toBe(admin.displayName)
  })
})
