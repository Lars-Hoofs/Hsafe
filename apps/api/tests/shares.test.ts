import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { client, createTestApp, loginAs } from './helpers/app.js'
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
beforeEach(() => resetDb(harness.sql))

type Client = Awaited<ReturnType<typeof loginAs>>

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
  const listing = (await c.get(`/api/nodes/${parentId}`)).body as {
    children: { id: string; name: string }[]
  }
  return listing.children.find((k) => k.name === filename)!.id
}

/** Een bezoeker zonder account, met het csrf-cookie dat de SPA ook zou hebben. */
async function bezoeker() {
  const b = client(harness.app)
  await b.get('/api/health')
  return b
}

async function tokenVan(url: string): Promise<string> {
  return new URL(url).pathname.split('/').at(-1)!
}

describe('deellinks maken', () => {
  it('geeft het token maar een keer terug en bewaart alleen de hash', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)
    const bestand = await upload(c, map.id, 'deelbaar.txt', 'inhoud om te delen')

    const gemaakt = await c.post(`/api/nodes/${bestand}/shares`, {})
    expect(gemaakt.status).toBe(200)
    const { url } = gemaakt.body as { url: string }
    const token = await tokenVan(url)

    const [rij] = await harness.sql`SELECT token_hash FROM share_links LIMIT 1`
    expect(String(rij!.token_hash)).not.toBe(token)
    expect(token.length).toBeGreaterThanOrEqual(43)

    const lijst = (await c.get(`/api/nodes/${bestand}/shares`)).body as { shares: unknown[] }
    expect(lijst.shares).toHaveLength(1)
  })

  it('laat een viewer geen link maken en een editor geen upload-link', async () => {
    const kijker = await createUser(harness.db)
    const schrijver = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    await grant(harness.db, map.id, { type: 'user', id: kijker.id }, 'viewer')
    await grant(harness.db, map.id, { type: 'user', id: schrijver.id }, 'editor')

    const zijn = await loginAs(harness.app, kijker)
    expect((await zijn.post(`/api/nodes/${map.id}/shares`, {})).status).toBe(403)

    const hare = await loginAs(harness.app, schrijver)
    expect((await hare.post(`/api/nodes/${map.id}/shares`, { level: 'editor' })).status).toBe(200)
  })

  it('weigert een upload-link op een los bestand', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Documenten')
    const c = await loginAs(harness.app, admin)
    const bestand = await upload(c, map.id, 'los.txt', 'inhoud')

    const response = await c.post(`/api/nodes/${bestand}/shares`, { level: 'editor' })
    expect(response.status).toBe(400)
  })
})

describe('een link gebruiken', () => {
  let mapTeller = 0
  async function gedeeldBestand(extra: Record<string, unknown> = {}) {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, `Documenten ${++mapTeller}`)
    const c = await loginAs(harness.app, admin)
    const bestand = await upload(c, map.id, 'deelbaar.txt', 'inhoud om te delen')
    const { url } = (await c.post(`/api/nodes/${bestand}/shares`, extra)).body as { url: string }
    return { admin, c, map, bestand, token: await tokenVan(url) }
  }

  it('laat een bezoeker zonder account downloaden', async () => {
    const { token } = await gedeeldBestand()
    const b = await bezoeker()

    const info = await b.get(`/api/public/${token}`)
    expect(info.status).toBe(200)
    expect((info.body as { requiresPassword: boolean }).requiresPassword).toBe(false)

    const link = await b.post(`/api/public/${token}/download`, {})
    expect(link.status).toBe(200)

    const inhoud = await harness.app.inject({
      method: 'GET',
      url: new URL((link.body as { url: string }).url).pathname,
      headers: { host: 'files.kluis.localhost' },
    })
    expect(inhoud.body).toBe('inhoud om te delen')
  })

  it('vraagt eerst het wachtwoord en geeft daarna pas inhoud', async () => {
    const { token } = await gedeeldBestand({ password: 'geheim wachtwoord' })
    const b = await bezoeker()

    const dicht = await b.get(`/api/public/${token}`)
    expect((dicht.body as { requiresPassword: boolean }).requiresPassword).toBe(true)
    expect((await b.post(`/api/public/${token}/download`, {})).status).toBe(401)

    expect((await b.post(`/api/public/${token}/unlock`, { password: 'fout' })).status).toBe(401)

    const open = await b.post(`/api/public/${token}/unlock`, { password: 'geheim wachtwoord' })
    expect(open.status).toBe(200)
    const { grant } = open.body as { grant: string }

    expect((await b.post(`/api/public/${token}/download`, { grant })).status).toBe(200)
  })

  it('accepteert het bewijs van de ene link niet voor de andere', async () => {
    const eerste = await gedeeldBestand({ password: 'geheim wachtwoord' })
    const tweede = await gedeeldBestand({ password: 'ander wachtwoord' })

    const b = await bezoeker()
    const { grant } = (
      await b.post(`/api/public/${eerste.token}/unlock`, {
        password: 'geheim wachtwoord',
      })
    ).body as { grant: string }

    expect((await b.post(`/api/public/${tweede.token}/download`, { grant })).status).toBe(401)
  })

  it('houdt op na de downloadlimiet', async () => {
    const { token } = await gedeeldBestand({ maxDownloads: 2 })
    const b = await bezoeker()

    expect((await b.post(`/api/public/${token}/download`, {})).status).toBe(200)
    expect((await b.post(`/api/public/${token}/download`, {})).status).toBe(200)
    expect((await b.post(`/api/public/${token}/download`, {})).status).toBe(404)
    expect((await b.get(`/api/public/${token}`)).status).toBe(404)
  })

  it('werkt niet meer na de vervaldatum', async () => {
    const { token } = await gedeeldBestand({
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    await harness.sql`UPDATE share_links SET expires_at = now() - interval '1 minute'`

    const b = await bezoeker()
    expect((await b.get(`/api/public/${token}`)).status).toBe(404)
  })

  it('werkt niet meer na intrekken', async () => {
    const { c, token, bestand } = await gedeeldBestand()
    const lijst = (await c.get(`/api/nodes/${bestand}/shares`)).body as { shares: { id: string }[] }

    expect((await c.del(`/api/shares/${lijst.shares[0]!.id}`)).status).toBe(200)
    expect((await (await bezoeker()).get(`/api/public/${token}`)).status).toBe(404)
  })

  it('geeft 404 op een verzonnen token', async () => {
    expect((await (await bezoeker()).get(`/api/public/${'x'.repeat(43)}`)).status).toBe(404)
  })
})

describe('een gedeelde map', () => {
  it('geeft toegang tot alles eronder en tot niets erbuiten', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const gedeeld = await createFolder(harness.db, ROOT_NODE_ID, 'Gedeeld')
    const binnen = await createFolder(harness.db, gedeeld.id, 'Binnenin')
    const buiten = await createFolder(harness.db, ROOT_NODE_ID, 'Prive')

    const c = await loginAs(harness.app, admin)
    const erin = await upload(c, binnen.id, 'binnen.txt', 'mag gezien worden')
    const eruit = await upload(c, buiten.id, 'buiten.txt', 'mag niet')

    const { url } = (await c.post(`/api/nodes/${gedeeld.id}/shares`, {})).body as { url: string }
    const token = await tokenVan(url)
    const b = await bezoeker()

    const wortel = await b.get(`/api/public/${token}`)
    expect((wortel.body as { children: { name: string }[] }).children.map((k) => k.name)).toEqual([
      'Binnenin',
    ])

    const dieper = await b.get(`/api/public/${token}?nodeId=${binnen.id}`)
    expect((dieper.body as { children: { name: string }[] }).children.map((k) => k.name)).toEqual([
      'binnen.txt',
    ])

    expect((await b.post(`/api/public/${token}/download`, { nodeId: erin })).status).toBe(200)
    expect((await b.post(`/api/public/${token}/download`, { nodeId: eruit })).status).toBe(404)
    expect((await b.get(`/api/public/${token}?nodeId=${buiten.id}`)).status).toBe(404)
  })
})

describe('uploaden via een deellink', () => {
  async function gedeeldeMap(extra: Record<string, unknown> = {}) {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Inbox')
    const binnen = await createFolder(harness.db, map.id, 'Binnenin')
    const buiten = await createFolder(harness.db, ROOT_NODE_ID, 'Prive')
    const c = await loginAs(harness.app, admin)
    const { url } = (await c.post(`/api/nodes/${map.id}/shares`, extra)).body as { url: string }
    return { admin, c, map, binnen, buiten, token: await tokenVan(url) }
  }

  /** Begint een upload met een deellink in plaats van een sessie. */
  async function uploadViaLink(
    b: Awaited<ReturnType<typeof bezoeker>>,
    token: string,
    parentId: string,
    filename: string,
    content: string,
    grant?: string,
  ) {
    const created = await b.request('POST', '/api/uploads', {
      headers: {
        'tus-resumable': '1.0.0',
        'upload-length': String(Buffer.byteLength(content)),
        'upload-metadata': metadata({
          shareToken: token,
          ...(grant ? { shareGrant: grant } : {}),
          parentId,
          filename,
          filetype: 'text/plain',
        }),
      },
    })
    if (created.status !== 201) return { created, patched: null }

    const path = new URL(String(created.headers.location), 'https://app.kluis.localhost').pathname
    const patched = await b.request('PATCH', path, {
      body: content,
      headers: {
        'tus-resumable': '1.0.0',
        'upload-offset': '0',
        'content-type': 'application/offset+octet-stream',
      },
    })
    return { created, patched }
  }

  it('laat een bezoeker uploaden in een map die als editor is gedeeld', async () => {
    const { c, map, token } = await gedeeldeMap({ level: 'editor' })
    const b = await bezoeker()

    const { created, patched } = await uploadViaLink(b, token, map.id, 'van-buiten.txt', 'hallo')
    expect(created.status).toBe(201)
    expect(patched?.status).toBe(200)

    const inhoud = (await c.get(`/api/nodes/${map.id}`)).body as {
      children: { name: string; size: number | null }[]
    }
    expect(inhoud.children.find((k) => k.name === 'van-buiten.txt')?.size).toBe(5)
  })

  it('weigert uploaden via een link die alleen lezen toestaat', async () => {
    const { map, token } = await gedeeldeMap()
    const b = await bezoeker()

    const { created } = await uploadViaLink(b, token, map.id, 'stiekem.txt', 'nee')
    expect(created.status).toBe(403)
  })

  it('laat uploaden in een submap maar niet buiten de gedeelde map', async () => {
    const { binnen, buiten, token } = await gedeeldeMap({ level: 'editor' })
    const b = await bezoeker()

    expect((await uploadViaLink(b, token, binnen.id, 'mag.txt', 'ja')).created.status).toBe(201)
    expect((await uploadViaLink(b, token, buiten.id, 'mag-niet.txt', 'nee')).created.status).toBe(
      404,
    )
  })

  it('vraagt ook bij uploaden eerst het wachtwoord van de link', async () => {
    const { map, token } = await gedeeldeMap({ level: 'editor', password: 'geheim wachtwoord' })
    const b = await bezoeker()

    expect((await uploadViaLink(b, token, map.id, 'zonder.txt', 'nee')).created.status).toBe(401)

    const { grant } = (
      await b.post(`/api/public/${token}/unlock`, { password: 'geheim wachtwoord' })
    ).body as { grant: string }
    expect((await uploadViaLink(b, token, map.id, 'met.txt', 'ja', grant)).created.status).toBe(201)
  })

  it('weigert uploaden via een ingetrokken link', async () => {
    const { c, map, token } = await gedeeldeMap({ level: 'editor' })
    const lijst = (await c.get(`/api/nodes/${map.id}/shares`)).body as { shares: { id: string }[] }
    await c.del(`/api/shares/${lijst.shares[0]!.id}`)

    const b = await bezoeker()
    expect((await uploadViaLink(b, token, map.id, 'te-laat.txt', 'nee')).created.status).toBe(404)
  })

  it('schrijft de upload op naam van wie de link maakte', async () => {
    const { admin, map, token } = await gedeeldeMap({ level: 'editor' })
    const b = await bezoeker()
    await uploadViaLink(b, token, map.id, 'van-buiten.txt', 'hallo')

    const [rij] = await harness.sql`
      SELECT owner_id FROM nodes WHERE name = 'van-buiten.txt'
    `
    expect(String(rij!.owner_id)).toBe(admin.id)
  })
})

describe('overzicht van links', () => {
  it('toont een gebruiker zijn eigen links en een beheerder alles', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const collega = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Samen')
    await grant(harness.db, map.id, { type: 'user', id: collega.id }, 'editor')

    const beheer = await loginAs(harness.app, admin)
    const bestand = await upload(beheer, map.id, 'van-beheer.txt', 'iets')
    await beheer.post(`/api/nodes/${bestand}/shares`, {})

    const zijn = await loginAs(harness.app, collega)
    await zijn.post(`/api/nodes/${map.id}/shares`, {})

    const eigen = (await zijn.get('/api/shares')).body as { shares: unknown[] }
    expect(eigen.shares).toHaveLength(1)
    expect((await zijn.get('/api/shares?all=true')).status).toBe(403)

    const alles = (await beheer.get('/api/shares?all=true')).body as { shares: unknown[] }
    expect(alles.shares).toHaveLength(2)
  })
})
