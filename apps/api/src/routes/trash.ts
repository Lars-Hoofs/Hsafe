import { atLeast, type PermissionLevel } from '@kluis/shared'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { adminOnly, loggedIn, onNode } from '../authz/policies.js'
import { settings } from '../db/schema.js'
import { purgeSubtree } from '../files/purge.js'
import { badRequest, conflict } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { Storage } from '../storage/storage.js'

const pick = (input: { params: { id: string } }) => input.params.id

/**
 * De prullenbak toont alleen de bovenkant van elke weggegooide tak: gooi je een
 * map weg, dan zie je die map en niet ook alles wat erin zat.
 *
 * Het recht per regel wordt in dezelfde query bepaald. De CTE `omhoog` loopt
 * vanaf elke weggegooide tak naar de wortel en onthoudt waar hij begon; de
 * dichtstbijzijnde voorouder met een toekenning wint, precies zoals
 * effectiveLevel dat voor een enkele knoop doet.
 */
const list = defineRoute({
  method: 'GET',
  url: '/api/trash',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rows = await app.db.execute<{
      id: string
      kind: 'folder' | 'file'
      name: string
      deleted_at: Date
      size: string | null
      level: PermissionLevel
    }>(sql`
      WITH RECURSIVE subject AS (
        SELECT 'user'::text AS kind, ${extra.user.id}::uuid AS id
        UNION ALL
        SELECT 'group', group_id FROM group_members WHERE user_id = ${extra.user.id}
      ),
      wortels AS (
        SELECT n.id, n.kind, n.name, n.deleted_at, n.current_version_id
          FROM nodes n
          LEFT JOIN nodes p ON p.id = n.parent_id
         WHERE n.deleted_at IS NOT NULL
           AND (p.id IS NULL OR p.deleted_at IS NULL)
         ORDER BY n.deleted_at DESC
         LIMIT 500
      ),
      omhoog AS (
        SELECT w.id AS start, w.id AS knoop, n.parent_id, 0 AS diepte
          FROM wortels w JOIN nodes n ON n.id = w.id
        UNION ALL
        SELECT o.start, p.id, p.parent_id, o.diepte + 1
          FROM omhoog o JOIN nodes p ON p.id = o.parent_id
      ),
      dichtstbij AS (
        SELECT DISTINCT ON (o.start) o.start, p.level
          FROM omhoog o
          JOIN permissions p ON p.node_id = o.knoop
          JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
         ORDER BY o.start, o.diepte,
                  CASE p.level WHEN 'manager' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC
      )
      SELECT w.id, w.kind, w.name, w.deleted_at, v.size::text AS size,
             ${extra.user.isAdmin ? sql`'manager'::text` : sql`d.level`} AS level
        FROM wortels w
        LEFT JOIN file_versions v ON v.id = w.current_version_id
        ${extra.user.isAdmin ? sql`LEFT JOIN` : sql`JOIN`} dichtstbij d ON d.start = w.id
       ORDER BY w.deleted_at DESC
    `)

    return {
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        size: row.size === null ? null : Number(row.size),
        deletedAt: row.deleted_at,
        canPurge: atLeast(row.level, 'manager'),
      })),
    }
  },
})

/**
 * Haalt een tak terug uit de prullenbak.
 *
 * Staat de map waar hij in stond zelf in de prullenbak, dan komt die map terug
 * en verder niets: alleen de lege huls, niet de rest van wat erin zat. Anders
 * zou terugzetten van een enkel bestand ongemerkt de hele weggegooide map
 * terugbrengen, en dat is meer dan iemand vraagt.
 */
const restore = defineRoute({
  method: 'POST',
  url: '/api/trash/:id/restore',
  params: z.object({ id: z.guid() }),
  policy: onNode('editor', pick, { includeDeleted: true }),
  async handler({ extra, app, req }) {
    if (extra.node.deletedAt === null) return { ok: true }

    // Het pad terug naar boven weer zichtbaar maken: elke voorouder die in de
    // prullenbak zit komt zelf terug, zonder zijn andere inhoud.
    const pad = await app.db.execute<{ id: string }>(sql`
      WITH RECURSIVE omhoog AS (
        SELECT id, parent_id, deleted_at FROM nodes WHERE id = ${extra.node.parentId ?? null}
        UNION ALL
        SELECT n.id, n.parent_id, n.deleted_at
          FROM nodes n JOIN omhoog o ON n.id = o.parent_id
      )
      UPDATE nodes SET deleted_at = NULL, deleted_by = NULL
       WHERE id IN (SELECT id FROM omhoog WHERE deleted_at IS NOT NULL)
      RETURNING id
    `)

    const teruggezet = await app.db.execute<{ id: string }>(sql`
      WITH RECURSIVE down AS (
        SELECT id FROM nodes WHERE id = ${extra.node.id}
        UNION ALL
        SELECT n.id FROM nodes n JOIN down d ON n.parent_id = d.id WHERE n.deleted_at IS NOT NULL
      )
      UPDATE nodes SET deleted_at = NULL, deleted_by = NULL
       WHERE id IN (SELECT id FROM down)
      RETURNING id
    `)

    await audit(app.db, req, {
      action: 'trash.restored',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { name: extra.node.name, nodes: teruggezet.length, pad: pad.length },
    })
    return { restored: teruggezet.length, recreatedPath: pad.length }
  },
})

/** Definitief weg, inclusief de bestanden op schijf. Alleen voor een manager. */
export function purgeRoute(storage: Storage): Route {
  return defineRoute({
    method: 'DELETE',
    url: '/api/trash/:id',
    params: z.object({ id: z.guid() }),
    policy: onNode('manager', pick, { includeDeleted: true }),
    async handler({ extra, app, req }) {
      if (extra.node.deletedAt === null) {
        throw conflict('not_trashed', 'Dit staat niet in de prullenbak')
      }

      const verwijderd = await purgeSubtree(app.db, storage, extra.node.id)
      await audit(app.db, req, {
        action: 'trash.purged',
        actorId: extra.user.id,
        detail: { name: extra.node.name, ...verwijderd },
      })
      return verwijderd
    },
  })
}

/**
 * Zet een map terug naar hoe hij op een moment was.
 *
 * Drie dingen tegelijk: wat na dat moment is weggegooid komt terug, elk bestand
 * wijst weer naar de versie die er toen was, en wat er sindsdien bij is gekomen
 * gaat naar de prullenbak. Dat laatste is de reden dat dit manager vereist en
 * niet editor: het haalt werk van anderen weg. Het gaat naar de prullenbak en
 * niet naar het niets, dus een vergissing is terug te draaien.
 */
const naarDatum = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/terug-naar',
  params: z.object({ id: z.guid() }),
  body: z.object({ moment: z.iso.datetime() }),
  policy: onNode('manager', pick, { includeDeleted: true }),
  async handler({ input, extra, app, req }) {
    if (extra.node.kind !== 'folder') throw badRequest('not_a_folder', 'Dit is geen map')

    const moment = new Date(input.body.moment)
    if (moment.getTime() > Date.now()) {
      throw badRequest('toekomst', 'Kies een moment in het verleden')
    }

    const takVanaf = sql`
      WITH RECURSIVE onder AS (
        SELECT id FROM nodes WHERE id = ${extra.node.id}
        UNION ALL
        SELECT k.id FROM nodes k JOIN onder o ON k.parent_id = o.id
      ) SELECT id FROM onder
    `

    const terug = await app.db.execute<{ id: string }>(sql`
      UPDATE nodes SET deleted_at = NULL, deleted_by = NULL
       WHERE id IN (${takVanaf})
         AND deleted_at IS NOT NULL
         AND deleted_at > ${moment.toISOString()}
      RETURNING id
    `)

    const weg = await app.db.execute<{ id: string }>(sql`
      UPDATE nodes SET deleted_at = now(), deleted_by = ${extra.user.id}
       WHERE id IN (${takVanaf})
         AND id <> ${extra.node.id}
         AND deleted_at IS NULL
         AND created_at > ${moment.toISOString()}
      RETURNING id
    `)

    const versies = await app.db.execute<{ id: string }>(sql`
      UPDATE nodes SET current_version_id = toen.id
        FROM (
          SELECT DISTINCT ON (v.node_id) v.node_id, v.id
            FROM file_versions v
           WHERE v.node_id IN (${takVanaf})
             AND v.created_at <= ${moment.toISOString()}
           ORDER BY v.node_id, v.created_at DESC
        ) AS toen
       WHERE nodes.id = toen.node_id
         AND nodes.current_version_id IS DISTINCT FROM toen.id
      RETURNING nodes.id
    `)

    await audit(app.db, req, {
      action: 'node.rolled.back',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: {
        moment: moment.toISOString(),
        teruggehaald: terug.length,
        weggezet: weg.length,
        versies: versies.length,
      },
    })
    return { restored: terug.length, trashed: weg.length, versions: versies.length }
  },
})

/**
 * Hoe lang de prullenbak dingen bewaart.
 *
 * Staat in de instellingen en niet alleen in een env-variabele, zodat een
 * beheerder het kan wijzigen zonder de container opnieuw te starten. De
 * env-waarde blijft het vertrekpunt als er niets is ingesteld.
 */
const BEWAARTERMIJN = 'prullenbak.dagen'

const termijnLezen = defineRoute({
  method: 'GET',
  url: '/api/trash/termijn',
  policy: loggedIn,
  async handler({ app }) {
    const [rij] = await app.db.select().from(settings).where(eq(settings.key, BEWAARTERMIJN))
    const ingesteld = typeof rij?.value === 'number' ? rij.value : null
    return { days: ingesteld ?? app.config.TRASH_RETENTION_DAYS, custom: ingesteld !== null }
  },
})

const termijnZetten = defineRoute({
  method: 'PUT',
  url: '/api/trash/termijn',
  body: z.object({ days: z.number().int().min(1).max(3650) }),
  policy: adminOnly,
  async handler({ input, app, req, extra }) {
    await app.db
      .insert(settings)
      .values({ key: BEWAARTERMIJN, value: input.body.days })
      .onConflictDoUpdate({ target: settings.key, set: { value: input.body.days } })

    await audit(app.db, req, {
      action: 'settings.trash.retention',
      actorId: extra.user.id,
      detail: { days: input.body.days },
    })
    return { days: input.body.days }
  },
})

export const trashRoutes: Route[] = [list, restore, naarDatum, termijnLezen, termijnZetten]
