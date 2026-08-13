import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { sessions, users } from '../db/schema.js'
import { generateToken, hashToken } from './tokens.js'

export const SESSION_COOKIE = 'kluis_session'
export const CSRF_COOKIE = 'kluis_csrf'

const TTL_DAYS = 30
/** Onder deze drempel wordt last_seen_at niet bijgewerkt; scheelt een schrijf per verzoek. */
const TOUCH_INTERVAL_MS = 60_000

export type SessionUser = {
  id: string
  email: string
  displayName: string
  isAdmin: boolean
  totpEnabled: boolean
}

export type AuthenticatedSession = {
  sessionId: string
  user: SessionUser
}

export async function createSession(
  db: Db,
  userId: string,
  meta: { ip?: string | undefined; userAgent?: string | undefined },
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateToken()
  const expiresAt = new Date(Date.now() + TTL_DAYS * 24 * 60 * 60 * 1000)
  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 500) ?? null,
    expiresAt,
  })
  return { token, expiresAt }
}

export async function resolveSession(db: Db, token: string): Promise<AuthenticatedSession | null> {
  const [row] = await db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      isAdmin: users.isAdmin,
      isActive: users.isActive,
      totpEnabled: users.totpEnabled,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        isNull(sessions.revokedAt),
        sql`${sessions.expiresAt} > now()`,
      ),
    )
    .limit(1)

  if (!row || !row.isActive) return null

  if (Date.now() - row.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.sessionId))
  }

  return {
    sessionId: row.sessionId,
    user: {
      id: row.id,
      email: row.email,
      displayName: row.displayName,
      isAdmin: row.isAdmin,
      totpEnabled: row.totpEnabled,
    },
  }
}

export async function revokeSession(db: Db, sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId))
}

/** Gebruikt bij wachtwoordwijziging, deactiveren en het intrekken door een beheerder. */
export async function revokeAllSessions(db: Db, userId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
}
