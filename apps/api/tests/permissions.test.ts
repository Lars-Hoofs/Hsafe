import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { effectiveLevel, requireLevel } from '../src/authz/permissions.js'
import { ROOT_NODE_ID } from '../src/db/schema.js'
import { connect, resetDb } from './helpers/db.js'
import { addToGroup, createFolder, createGroup, createUser, grant } from './helpers/seed.js'

const { sql, db } = connect()

beforeEach(() => resetDb(sql))
afterAll(() => sql.end())

describe('effectief recht', () => {
  it('geeft niets zonder enige toekenning', async () => {
    const user = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    expect(await effectiveLevel(db, user, map.id)).toBeNull()
  })

  it('geeft een beheerder overal manager, ook zonder toekenning', async () => {
    const admin = await createUser(db, { isAdmin: true })
    const map = await createFolder(db, ROOT_NODE_ID)
    expect(await effectiveLevel(db, admin, map.id)).toBe('manager')
  })

  it('geeft een directe toekenning terug', async () => {
    const user = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    await grant(db, map.id, { type: 'user', id: user.id }, 'editor')
    expect(await effectiveLevel(db, user, map.id)).toBe('editor')
  })

  it('erft naar willekeurig diepe submappen', async () => {
    const user = await createUser(db)
    const top = await createFolder(db, ROOT_NODE_ID)
    await grant(db, top.id, { type: 'user', id: user.id }, 'editor')

    let huidig = top
    for (let diepte = 0; diepte < 12; diepte++) {
      huidig = await createFolder(db, huidig.id)
    }
    expect(await effectiveLevel(db, user, huidig.id)).toBe('editor')
  })

  it('laat een toekenning op een submap de geerfde vervangen, ook omlaag', async () => {
    const user = await createUser(db)
    const top = await createFolder(db, ROOT_NODE_ID)
    const sub = await createFolder(db, top.id)
    const diep = await createFolder(db, sub.id)

    await grant(db, top.id, { type: 'user', id: user.id }, 'manager')
    await grant(db, sub.id, { type: 'user', id: user.id }, 'viewer')

    expect(await effectiveLevel(db, user, top.id)).toBe('manager')
    expect(await effectiveLevel(db, user, sub.id)).toBe('viewer')
    expect(await effectiveLevel(db, user, diep.id)).toBe('viewer')
  })

  it('erft via groepslidmaatschap', async () => {
    const user = await createUser(db)
    const groep = await createGroup(db)
    await addToGroup(db, groep.id, user.id)

    const map = await createFolder(db, ROOT_NODE_ID)
    const sub = await createFolder(db, map.id)
    await grant(db, map.id, { type: 'group', id: groep.id }, 'editor')

    expect(await effectiveLevel(db, user, sub.id)).toBe('editor')
  })

  it('laat op dezelfde knoop het hoogste recht winnen', async () => {
    const user = await createUser(db)
    const groep = await createGroup(db)
    await addToGroup(db, groep.id, user.id)

    const map = await createFolder(db, ROOT_NODE_ID)
    await grant(db, map.id, { type: 'user', id: user.id }, 'viewer')
    await grant(db, map.id, { type: 'group', id: groep.id }, 'manager')

    expect(await effectiveLevel(db, user, map.id)).toBe('manager')
  })

  it('kijkt niet naar toekenningen van een andere gebruiker', async () => {
    const user = await createUser(db)
    const ander = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    await grant(db, map.id, { type: 'user', id: ander.id }, 'manager')

    expect(await effectiveLevel(db, user, map.id)).toBeNull()
  })

  it('erft niet zijwaarts naar een zustermap', async () => {
    const user = await createUser(db)
    const links = await createFolder(db, ROOT_NODE_ID)
    const rechts = await createFolder(db, ROOT_NODE_ID)
    await grant(db, links.id, { type: 'user', id: user.id }, 'manager')

    expect(await effectiveLevel(db, user, rechts.id)).toBeNull()
  })

  it('erft niet omhoog naar de bovenliggende map', async () => {
    const user = await createUser(db)
    const top = await createFolder(db, ROOT_NODE_ID)
    const sub = await createFolder(db, top.id)
    await grant(db, sub.id, { type: 'user', id: user.id }, 'manager')

    expect(await effectiveLevel(db, user, top.id)).toBeNull()
  })
})

describe('requireLevel', () => {
  it('geeft 404 bij geen enkel recht, zodat het bestaan niet uitlekt', async () => {
    const user = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    await expect(requireLevel(db, user, map.id, 'viewer')).rejects.toMatchObject({ status: 404 })
  })

  it('geeft 403 bij te weinig recht', async () => {
    const user = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    await grant(db, map.id, { type: 'user', id: user.id }, 'viewer')
    await expect(requireLevel(db, user, map.id, 'editor')).rejects.toMatchObject({ status: 403 })
  })

  it('laat een hoger recht toe waar een lager gevraagd wordt', async () => {
    const user = await createUser(db)
    const map = await createFolder(db, ROOT_NODE_ID)
    await grant(db, map.id, { type: 'user', id: user.id }, 'manager')
    expect(await requireLevel(db, user, map.id, 'viewer')).toBe('manager')
  })
})
