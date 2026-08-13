import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { connect, resetDb } from './helpers/db.js'
import { nodes, ROOT_NODE_ID } from '../src/db/schema.js'

const { sql, db } = connect()

beforeAll(() => resetDb(sql))
afterAll(() => sql.end())

describe('schema', () => {
  it('heeft precies een wortelknoop', async () => {
    const roots = await db.select().from(nodes).where(eq(nodes.id, ROOT_NODE_ID))
    expect(roots).toHaveLength(1)
    expect(roots[0]!.parentId).toBeNull()
    expect(roots[0]!.name).toBe('')
  })

  it('weigert een tweede wortel', async () => {
    await expect(
      sql`INSERT INTO nodes (parent_id, kind, name) VALUES (NULL, 'folder', '')`,
    ).rejects.toThrow(/nodes_single_root_key/)
  })

  it('weigert een naam met een padseparator', async () => {
    await expect(
      sql`INSERT INTO nodes (parent_id, kind, name) VALUES (${ROOT_NODE_ID}, 'folder', 'a/b')`,
    ).rejects.toThrow(/nodes_name_no_separators/)
  })

  it('weigert twee levende broertjes met dezelfde naam', async () => {
    await sql`INSERT INTO nodes (parent_id, kind, name) VALUES (${ROOT_NODE_ID}, 'folder', 'dubbel')`
    await expect(
      sql`INSERT INTO nodes (parent_id, kind, name) VALUES (${ROOT_NODE_ID}, 'folder', 'dubbel')`,
    ).rejects.toThrow(/nodes_sibling_name_key/)
  })
})
