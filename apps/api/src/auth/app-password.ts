import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { appPasswords, users } from '../db/schema.js'
import type { SessionUser } from './session.js'
import { generateToken, hashToken } from './tokens.js'

export type AppPasswordUser = SessionUser & { appPasswordId: string }

export async function createAppPassword(
  db: Db,
  userId: string,
  name: string,
): Promise<{ id: string; token: string }> {
  const token = generateToken()
  const [row] = await db
    .insert(appPasswords)
    .values({ userId, name, tokenHash: hashToken(token) })
    .returning()
  return { id: row!.id, token }
}

/**
 * Zoekt de gebruiker bij een app-wachtwoord. Geeft null als het niet bestaat,
 * is ingetrokken, of bij een gedeactiveerde gebruiker hoort.
 */
export async function resolveAppPassword(db: Db, token: string): Promise<AppPasswordUser | null> {
  const [row] = await db
    .select({
      appPasswordId: appPasswords.id,
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      isAdmin: users.isAdmin,
      isActive: users.isActive,
      totpEnabled: users.totpEnabled,
    })
    .from(appPasswords)
    .innerJoin(users, eq(users.id, appPasswords.userId))
    .where(and(eq(appPasswords.tokenHash, hashToken(token)), isNull(appPasswords.revokedAt)))
    .limit(1)

  if (!row || !row.isActive) return null

  await db
    .update(appPasswords)
    .set({ lastUsedAt: new Date() })
    .where(eq(appPasswords.id, row.appPasswordId))

  return {
    appPasswordId: row.appPasswordId,
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    isAdmin: row.isAdmin,
    totpEnabled: row.totpEnabled,
  }
}
