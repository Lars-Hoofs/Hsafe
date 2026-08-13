import { PERMISSION_LEVELS, atLeast } from '@kluis/shared'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { effectiveLevel } from '../authz/permissions.js'
import { onNode } from '../authz/policies.js'
import { groups, permissions, users, ROOT_NODE_ID } from '../db/schema.js'
import { badRequest, forbidden, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const nodeId = z
  .union([z.literal('root'), z.guid()])
  .transform((value) => (value === 'root' ? ROOT_NODE_ID : value))

const params = z.object({ id: nodeId })
const level = z.enum(PERMISSION_LEVELS)
const pick = (input: { params: { id: string } }) => input.params.id

const list = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/permissions',
  params,
  policy: onNode('manager', pick),
  async handler({ extra, app }) {
    const rows = await app.db
      .select({
        id: permissions.id,
        subjectType: permissions.subjectType,
        subjectId: permissions.subjectId,
        level: permissions.level,
        createdAt: permissions.createdAt,
        userName: users.displayName,
        groupName: groups.name,
      })
      .from(permissions)
      .leftJoin(users, eq(users.id, permissions.subjectId))
      .leftJoin(groups, eq(groups.id, permissions.subjectId))
      .where(eq(permissions.nodeId, extra.node.id))

    return {
      permissions: rows.map((row) => ({
        id: row.id,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        name: (row.subjectType === 'user' ? row.userName : row.groupName) ?? 'onbekend',
        level: row.level,
        createdAt: row.createdAt,
      })),
    }
  },
})

/**
 * Kent een recht toe of past het aan.
 *
 * Niemand mag meer weggeven dan hij zelf heeft. Een manager kan dus geen
 * manager-recht uitdelen als hij dat op deze knoop zelf niet heeft; alleen een
 * beheerder omzeilt dat, want die heeft overal manager.
 */
const upsert = defineRoute({
  method: 'PUT',
  url: '/api/nodes/:id/permissions',
  params,
  policy: onNode('manager', pick),
  body: z.object({
    subjectType: z.enum(['user', 'group']),
    subjectId: z.guid(),
    level,
  }),
  async handler({ input, extra, app, req }) {
    if (!atLeast(extra.level, input.body.level)) {
      throw forbidden('Je kunt geen recht toekennen dat hoger is dan het jouwe')
    }

    const bestaat =
      input.body.subjectType === 'user'
        ? await app.db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, input.body.subjectId))
        : await app.db
            .select({ id: groups.id })
            .from(groups)
            .where(eq(groups.id, input.body.subjectId))
    if (!bestaat.length) throw badRequest('unknown_subject', 'Onbekende gebruiker of groep')

    await app.db
      .insert(permissions)
      .values({
        nodeId: extra.node.id,
        subjectType: input.body.subjectType,
        subjectId: input.body.subjectId,
        level: input.body.level,
        createdBy: extra.user.id,
      })
      .onConflictDoUpdate({
        target: [permissions.nodeId, permissions.subjectType, permissions.subjectId],
        set: { level: input.body.level, createdBy: extra.user.id },
      })

    await audit(app.db, req, {
      action: 'permission.granted',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { ...input.body },
    })
    return { ok: true }
  },
})

const revoke = defineRoute({
  method: 'DELETE',
  url: '/api/nodes/:id/permissions/:permissionId',
  params: z.object({ id: nodeId, permissionId: z.guid() }),
  // Het type van de pick-functie bepaalt hier het params-type van de route, dus
  // die moet alle padparameters noemen.
  policy: onNode(
    'manager',
    (input: { params: { id: string; permissionId: string } }) => input.params.id,
  ),
  async handler({ input, extra, app, req }) {
    const [verwijderd] = await app.db
      .delete(permissions)
      .where(
        and(eq(permissions.id, input.params.permissionId), eq(permissions.nodeId, extra.node.id)),
      )
      .returning()
    if (!verwijderd) throw notFound()

    // Wie zichzelf per ongeluk buitensluit, merkt dat pas bij het volgende
    // verzoek. Beter meteen weigeren dan een map achterlaten die niemand meer
    // kan beheren.
    const overgebleven = await effectiveLevel(app.db, extra.user, extra.node.id)
    if (overgebleven === null || !atLeast(overgebleven, 'manager')) {
      await app.db.insert(permissions).values({
        id: verwijderd.id,
        nodeId: verwijderd.nodeId,
        subjectType: verwijderd.subjectType,
        subjectId: verwijderd.subjectId,
        level: verwijderd.level,
        createdBy: verwijderd.createdBy,
      })
      throw badRequest('self_lockout', 'Hiermee zou je jezelf buitensluiten')
    }

    await audit(app.db, req, {
      action: 'permission.revoked',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { subjectType: verwijderd.subjectType, subjectId: verwijderd.subjectId },
    })
    return { ok: true }
  },
})

export const permissionRoutes: Route[] = [list, upsert, revoke]
