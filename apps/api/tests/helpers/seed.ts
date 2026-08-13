import type { PermissionLevel } from '@kluis/shared'
import { hashPassword } from '../../src/auth/password.js'
import type { Db } from '../../src/db/client.js'
import { groupMembers, groups, nodes, permissions, users } from '../../src/db/schema.js'

let counter = 0
const unique = () => `${Date.now().toString(36)}-${++counter}`

export async function createUser(
  db: Db,
  options: { email?: string; isAdmin?: boolean; password?: string } = {},
) {
  const password = options.password ?? 'een lang genoeg wachtwoord'
  const [user] = await db
    .insert(users)
    .values({
      email: options.email ?? `gebruiker-${unique()}@example.org`,
      displayName: options.email ?? `Gebruiker ${counter}`,
      passwordHash: await hashPassword(password),
      isAdmin: options.isAdmin ?? false,
    })
    .returning()
  return { ...user!, password }
}

export async function createGroup(db: Db, name = `groep-${unique()}`) {
  const [group] = await db.insert(groups).values({ name }).returning()
  return group!
}

export async function addToGroup(db: Db, groupId: string, userId: string) {
  await db.insert(groupMembers).values({ groupId, userId })
}

export async function createFolder(db: Db, parentId: string, name = `map-${unique()}`) {
  const [node] = await db.insert(nodes).values({ parentId, kind: 'folder', name }).returning()
  return node!
}

export async function grant(
  db: Db,
  nodeId: string,
  subject: { type: 'user' | 'group'; id: string },
  level: PermissionLevel,
) {
  await db
    .insert(permissions)
    .values({ nodeId, subjectType: subject.type, subjectId: subject.id, level })
}
