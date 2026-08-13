import type { PermissionLevel } from '@kluis/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { SessionUser } from '../auth/session.js'
import { nodes } from '../db/schema.js'
import { forbidden, notFound, unauthorized } from '../http/errors.js'
import type { Policy } from '../http/route.js'
import { browseLevel, requireLevel } from './permissions.js'

/**
 * Wat een geslaagde policy oplevert. Handlers werken hiermee in plaats van met
 * de nullable sessie, zodat er nergens een `session!` hoeft te staan.
 */
export type Authenticated = {
  user: SessionUser
  sessionId: string
}

/** Open voor iedereen, ook zonder sessie. Gebruik dit spaarzaam. */
export const anyone: Policy<unknown, Record<string, never>> = {
  anonymous: true,
  async check() {
    return {}
  },
}

/** Elke ingelogde gebruiker. */
export const loggedIn: Policy<unknown, Authenticated> = {
  async check({ session }) {
    if (!session) throw unauthorized()
    return { user: session.user, sessionId: session.sessionId }
  },
}

/** Alleen systeembeheerders. */
export const adminOnly: Policy<unknown, Authenticated> = {
  async check({ session }) {
    if (!session) throw unauthorized()
    if (!session.user.isAdmin) throw forbidden('Alleen voor beheerders')
    return { user: session.user, sessionId: session.sessionId }
  },
}

export type NodeRow = typeof nodes.$inferSelect

/**
 * Toegang tot een specifieke knoop, met het gevraagde minimumrecht. De knoop
 * wordt hier geladen en aan de handler doorgegeven, zodat die hem niet opnieuw
 * ophaalt en daarbij per ongeluk de controle overslaat.
 */
export function onNode<In>(
  required: PermissionLevel,
  pick: (input: In) => string,
  options: { includeDeleted?: boolean } = {},
): Policy<In, Authenticated & { node: NodeRow; level: PermissionLevel }> {
  return {
    async check({ app, session, input }) {
      if (!session) throw unauthorized()
      const nodeId = pick(input)

      const where = options.includeDeleted
        ? eq(nodes.id, nodeId)
        : and(eq(nodes.id, nodeId), isNull(nodes.deletedAt))
      const [node] = await app.db.select().from(nodes).where(where).limit(1)
      if (!node) throw notFound()

      const level = await requireLevel(app.db, session.user, node.id, required)
      return { user: session.user, sessionId: session.sessionId, node, level }
    },
  }
}

/**
 * Openen van een map om erdoorheen te lopen. Levert `level: null` op bij een
 * doorgangsmap: zichtbaar op weg naar iets waar de gebruiker wel recht op
 * heeft, maar verder leeg.
 */
export function onNodeBrowse<In>(
  pick: (input: In) => string,
): Policy<In, Authenticated & { node: NodeRow; level: PermissionLevel | null }> {
  return {
    async check({ app, session, input }) {
      if (!session) throw unauthorized()
      const [node] = await app.db
        .select()
        .from(nodes)
        .where(and(eq(nodes.id, pick(input)), isNull(nodes.deletedAt)))
        .limit(1)
      if (!node) throw notFound()

      const level = await browseLevel(app.db, session.user, node.id)
      return { user: session.user, sessionId: session.sessionId, node, level }
    },
  }
}
