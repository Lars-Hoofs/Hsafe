import { zipSync } from 'fflate'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { begrens, haalOp, OnveiligAdres } from '../src/files/ophalen.js'
import { MAX_ENTRIES, pakUit, veiligPad } from '../src/files/uitpakken.js'
import { createTestApp, loginAs } from './helpers/app.js'
import { resetDb } from './helpers/db.js'
import { createFolder, createUser } from './helpers/seed.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())
beforeEach(() => resetDb(harness.sql))

/**
 * De server een verbinding laten maken naar een adres dat de gebruiker kiest is
 * het gevaarlijkste wat deze applicatie doet. Deze tests dekken de gevallen af
 * waarmee zoiets normaal misbruikt wordt.
 */
describe('ophalen vanaf een url', () => {
  const gevallen: [string, string][] = [
    ['loopback', 'https://127.0.0.1/iets'],
    ['loopback via ipv6', 'https://[::1]/iets'],
    ['privé netwerk', 'https://10.1.2.3/iets'],
    ['privé netwerk 192.168', 'https://192.168.1.1/iets'],
    ['privé netwerk 172.16', 'https://172.16.9.9/iets'],
    ['metadata-dienst van de cloud', 'https://169.254.169.254/latest/meta-data/'],
    ['ipv4 vermomd als ipv6', 'https://[::ffff:127.0.0.1]/iets'],
    ['unique local ipv6', 'https://[fd00::1]/iets'],
    ['geen https', 'http://example.org/iets'],
    ['bestand op de server', 'file:///etc/passwd'],
  ]

  for (const [wat, url] of gevallen) {
    it(`weigert ${wat}`, async () => {
      await expect(haalOp(url, 1000)).rejects.toBeInstanceOf(OnveiligAdres)
    })
  }

  it('weigert de route ook via de api, met een nette fout', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')

    const c = await loginAs(harness.app, admin)
    const response = await c.post(`/api/nodes/${map.id}/ophalen`, {
      url: 'https://169.254.169.254/latest/meta-data/',
    })

    expect(response.status).toBe(400)
    expect((response.body as { error: string }).error).toBe('ophalen')
  })

  it('vereist editor op de doelmap', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Niet van jou')
    const c = await loginAs(harness.app, user)
    expect(
      (await c.post(`/api/nodes/${map.id}/ophalen`, { url: 'https://example.org/x.txt' })).status,
    ).toBe(404)
  })
})

describe('de grens op wat er binnenkomt', () => {
  /**
   * De teller mag de stroom niet leegtrekken voordat iemand hem leest. Doet hij
   * dat wel, dan komt het bestand leeg aan; dat is precies een keer gebeurd.
   */
  it('laat alle bytes door, ook als er pas later gelezen wordt', async () => {
    const begrensd = begrens(Readable.from([Buffer.from('een'), Buffer.from('twee')]), 100)
    await new Promise((klaar) => setTimeout(klaar, 20))

    const stukken: Buffer[] = []
    for await (const blok of begrensd) stukken.push(blok as Buffer)
    expect(Buffer.concat(stukken).toString()).toBe('eentwee')
  })

  it('breekt af zodra de grens overschreden wordt', async () => {
    const begrensd = begrens(Readable.from([Buffer.alloc(60), Buffer.alloc(60)]), 100)
    await expect(
      (async () => {
        for await (const _ of begrensd) void _
      })(),
    ).rejects.toBeInstanceOf(OnveiligAdres)
  })
})

describe('padnamen in een archief', () => {
  it('weigert namen die omhoog of naar buiten wijzen', () => {
    expect(veiligPad('../geheim.txt')).toBeNull()
    expect(veiligPad('map/../../geheim.txt')).toBeNull()
    expect(veiligPad('/etc/passwd')).toBeNull()
    expect(veiligPad('C:\\Windows\\iets')).toBeNull()
    expect(veiligPad('..\\..\\iets')).toBeNull()
    expect(veiligPad('')).toBeNull()
  })

  it('laat gewone namen door en splitst het pad', () => {
    expect(veiligPad('map/onder/bestand.txt')).toEqual({
      pad: ['map', 'onder'],
      naam: 'bestand.txt',
    })
    expect(veiligPad('./bestand.txt')).toEqual({ pad: [], naam: 'bestand.txt' })
  })
})

describe('uitpakken', () => {
  const alsStroom = (data: Uint8Array) => Readable.from([Buffer.from(data)])

  it('pakt een archief uit met zijn mappen', async () => {
    const zip = zipSync({
      'plan.txt': new TextEncoder().encode('het plan'),
      'bijlagen/foto.txt': new TextEncoder().encode('de foto'),
    })

    const gevonden: string[] = []
    const uitkomst = await pakUit(alsStroom(zip), 1_000_000, async (entry) => {
      gevonden.push([...entry.pad, entry.naam].join('/'))
    })

    expect(gevonden.sort()).toEqual(['bijlagen/foto.txt', 'plan.txt'])
    expect(uitkomst.bestanden).toBe(2)
  })

  /** Een archief dat uitgepakt veel groter is dan de grens moet stoppen. */
  it('stopt bij een archief dat te groot uitpakt', async () => {
    const groot = new Uint8Array(200_000)
    const zip = zipSync({ 'groot.bin': groot })

    await expect(pakUit(alsStroom(zip), 1000, async () => {})).rejects.toThrow(/groter/)
  })

  it('weigert een archief met een naam die naar buiten wijst', async () => {
    const zip = zipSync({ '../ontsnapt.txt': new TextEncoder().encode('x') })
    await expect(pakUit(alsStroom(zip), 1_000_000, async () => {})).rejects.toThrow(/naam/)
  })

  it('weigert een archief met te veel bestanden', async () => {
    const inhoud: Record<string, Uint8Array> = {}
    for (let n = 0; n <= MAX_ENTRIES; n++) inhoud[`b${n}.txt`] = new TextEncoder().encode('x')

    await expect(pakUit(alsStroom(zipSync(inhoud)), 10_000_000, async () => {})).rejects.toThrow(
      /meer dan/,
    )
  })
})

describe('naamconflicten bij uploaden', () => {
  async function upload(
    c: Awaited<ReturnType<typeof loginAs>>,
    parentId: string,
    naam: string,
    inhoud: string,
    conflict?: string,
  ) {
    const metadata = [
      `parentId ${Buffer.from(parentId).toString('base64')}`,
      `filename ${Buffer.from(naam).toString('base64')}`,
      `filetype ${Buffer.from('text/plain').toString('base64')}`,
      ...(conflict ? [`conflict ${Buffer.from(conflict).toString('base64')}`] : []),
    ].join(',')

    const aangemaakt = await harness.app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: {
        origin: 'https://app.kluis.localhost',
        cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        'tus-resumable': '1.0.0',
        'upload-length': String(Buffer.byteLength(inhoud)),
        'upload-metadata': metadata,
      },
    })

    const plek = aangemaakt.headers.location as string
    return harness.app.inject({
      method: 'PATCH',
      url: new URL(plek, 'https://app.kluis.localhost').pathname,
      headers: {
        origin: 'https://app.kluis.localhost',
        cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        'tus-resumable': '1.0.0',
        'upload-offset': '0',
        'content-type': 'application/offset+octet-stream',
      },
      payload: inhoud,
    })
  }

  it('maakt er standaard een nieuwe versie van', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'zelfde.txt', 'eerste')
    await upload(c, map.id, 'zelfde.txt', 'tweede')

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const kinderen = (inhoud.body as { children: { id: string; name: string }[] }).children
    expect(kinderen.map((k) => k.name)).toEqual(['zelfde.txt'])

    const versies = await c.get(`/api/nodes/${kinderen[0]!.id}/versions`)
    expect((versies.body as { versions: unknown[] }).versions).toHaveLength(2)
  })

  it('zet er een tweede naast als je hernoemen kiest', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'zelfde.txt', 'eerste')
    await upload(c, map.id, 'zelfde.txt', 'tweede', 'hernoemen')

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const namen = (inhoud.body as { children: { name: string }[] }).children.map((k) => k.name)
    expect(namen.sort()).toEqual(['zelfde (2).txt', 'zelfde.txt'])
  })

  it('laat het bestaande met rust als je overslaan kiest', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    await upload(c, map.id, 'zelfde.txt', 'eerste')
    await upload(c, map.id, 'zelfde.txt', 'tweede', 'overslaan')

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const kinderen = (inhoud.body as { children: { id: string; name: string }[] }).children
    expect(kinderen).toHaveLength(1)

    const versies = await c.get(`/api/nodes/${kinderen[0]!.id}/versions`)
    expect((versies.body as { versions: unknown[] }).versions).toHaveLength(1)
  })
})
