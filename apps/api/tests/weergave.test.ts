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

type Kind = {
  id: string
  name: string
  owner: string | null
  color: string | null
  icon: string | null
  hasFolders: boolean
  hasThumbnail: boolean
}

describe('gegevens voor de weergaven', () => {
  it('geeft eigenaar, kleur, teken en of er submappen zijn', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const metSub = await createFolder(harness.db, map.id, 'Met sub')
    await createFolder(harness.db, metSub.id, 'Diep')
    await createFolder(harness.db, map.id, 'Zonder sub')

    const c = await loginAs(harness.app, admin)
    await c.patch(`/api/nodes/${metSub.id}`, { color: 'roze', icon: '📷' })

    const inhoud = await c.get(`/api/nodes/${map.id}`)
    const kinderen = (inhoud.body as { children: Kind[] }).children
    const eersteKind = kinderen.find((k) => k.name === 'Met sub')

    expect(eersteKind?.color).toBe('roze')
    expect(eersteKind?.icon).toBe('📷')
    expect(eersteKind?.hasFolders).toBe(true)
    expect(kinderen.find((k) => k.name === 'Zonder sub')?.hasFolders).toBe(false)
  })

  it('weigert een kleur die niet bestaat en een teken dat een zin is', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    expect((await c.patch(`/api/nodes/${map.id}`, { color: 'knalgeel' })).status).toBe(400)
    expect((await c.patch(`/api/nodes/${map.id}`, { icon: 'hele lange tekst' })).status).toBe(400)
  })

  it('laat het uiterlijk met rust als alleen de naam wijzigt', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    const c = await loginAs(harness.app, admin)

    await c.patch(`/api/nodes/${map.id}`, { color: 'groen', icon: '💰' })
    const na = await c.patch(`/api/nodes/${map.id}`, { name: 'Boekhouding' })

    const node = (na.body as { node: { name: string; color: string; icon: string } }).node
    expect(node.name).toBe('Boekhouding')
    expect(node.color).toBe('groen')
    expect(node.icon).toBe('💰')
  })

  it('vereist editor om het uiterlijk te wijzigen', async () => {
    const user = await createUser(harness.db)
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Kijken mag')
    await grant(harness.db, map.id, { type: 'user', id: user.id }, 'viewer')

    const c = await loginAs(harness.app, user)
    expect((await c.patch(`/api/nodes/${map.id}`, { color: 'blauw' })).status).toBe(403)
  })
})

describe('omvang van een map', () => {
  it('telt alles onder de map, submappen meegerekend', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    const sub = await createFolder(harness.db, map.id, 'Bijlagen')
    await createFolder(harness.db, sub.id, 'Nog dieper')
    await createFile(harness.db, harness.storage, map.id, 'a.txt', 'aaaa')
    await createFile(harness.db, harness.storage, sub.id, 'b.txt', 'bb')

    const c = await loginAs(harness.app, admin)
    const response = await c.get(`/api/nodes/${map.id}/omvang`)

    expect(response.body).toEqual({ bytes: 6, files: 2, folders: 2 })
  })

  it('telt niet mee wat in de prullenbak zit', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Project')
    const weg = await createFile(harness.db, harness.storage, map.id, 'weg.txt', 'xxxx')
    await createFile(harness.db, harness.storage, map.id, 'blijft.txt', 'yy')

    const c = await loginAs(harness.app, admin)
    await c.del(`/api/nodes/${weg.id}`)

    expect((await c.get(`/api/nodes/${map.id}/omvang`)).body).toEqual({
      bytes: 2,
      files: 1,
      folders: 0,
    })
  })

  it('geeft 404 op een map waar je niets te zoeken hebt', async () => {
    const user = await createUser(harness.db)
    const geheim = await createFolder(harness.db, ROOT_NODE_ID, 'Geheim')
    const c = await loginAs(harness.app, user)
    expect((await c.get(`/api/nodes/${geheim.id}/omvang`)).status).toBe(404)
  })
})

describe('submappen voor de boom', () => {
  it('geeft alleen mappen terug, geen bestanden', async () => {
    const admin = await createUser(harness.db, { isAdmin: true })
    const map = await createFolder(harness.db, ROOT_NODE_ID, 'Werk')
    await createFolder(harness.db, map.id, 'Een map')
    await createFile(harness.db, harness.storage, map.id, 'een-bestand.txt', 'x')

    const c = await loginAs(harness.app, admin)
    const response = await c.get(`/api/nodes/${map.id}/mappen`)

    expect((response.body as { folders: { name: string }[] }).folders.map((f) => f.name)).toEqual([
      'Een map',
    ])
  })

  it('toont in de boom alleen wat de gebruiker mag zien', async () => {
    const user = await createUser(harness.db)
    const zichtbaar = await createFolder(harness.db, ROOT_NODE_ID, 'Zichtbaar')
    const gedeeld = await createFolder(harness.db, zichtbaar.id, 'Gedeeld')
    await createFolder(harness.db, zichtbaar.id, 'Geheim')
    await grant(harness.db, gedeeld.id, { type: 'user', id: user.id }, 'viewer')

    const c = await loginAs(harness.app, user)
    const response = await c.get(`/api/nodes/${zichtbaar.id}/mappen`)

    expect((response.body as { folders: { name: string }[] }).folders.map((f) => f.name)).toEqual([
      'Gedeeld',
    ])
  })
})
