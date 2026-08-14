import { applyPattern, InvalidNameError, normalizeName } from '@kluis/shared'
import { and, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { requireLevel } from '../authz/permissions.js'
import { loggedIn } from '../authz/policies.js'
import type { Db } from '../db/client.js'
import { nodes, ROOT_NODE_ID } from '../db/schema.js'
import { copy, move, rename, trash, type NodeRow } from '../files/tree.js'
import { HttpError, badRequest } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const ids = z.array(z.guid()).min(1).max(500)
const doelId = z.union([z.literal('root'), z.guid()]).transform((v) => (v === 'root' ? ROOT_NODE_ID : v))

/** Per knoop: gelukt, of waarom niet. */
type Uitkomst = { id: string; name: string; ok: true } | { id: string; name: string; ok: false; error: string }

/**
 * Voert een actie uit op elke knoop apart en rapporteert per knoop.
 *
 * Bewust geen alles-of-niets. Wie vijftig bestanden aanvinkt en er twee zitten
 * in een map waar hij alleen mag kijken, wil dat de andere achtenveertig gewoon
 * verplaatst worden en dat hij hoort welke twee niet. Een transactie die op de
 * laatste struikelt en alles terugdraait is hier het slechtere antwoord.
 *
 * De fout per knoop wordt gerapporteerd, niet weggeslikt: hij komt in het
 * antwoord terecht en de gebruiker ziet hem.
 */
async function perKnoop(
  rijen: NodeRow[],
  doe: (node: NodeRow) => Promise<unknown>,
): Promise<Uitkomst[]> {
  const uitkomsten: Uitkomst[] = []
  for (const node of rijen) {
    try {
      await doe(node)
      uitkomsten.push({ id: node.id, name: node.name, ok: true })
    } catch (probleem) {
      if (!(probleem instanceof HttpError)) throw probleem
      uitkomsten.push({ id: node.id, name: node.name, ok: false, error: probleem.message })
    }
  }
  return uitkomsten
}

/** Haalt de gevraagde knopen op. Wat niet bestaat of al weg is, valt af. */
async function laad(db: Db, gevraagd: string[]): Promise<NodeRow[]> {
  const rijen = await db
    .select()
    .from(nodes)
    .where(and(inArray(nodes.id, gevraagd), isNull(nodes.deletedAt)))
  const volgorde = new Map(gevraagd.map((id, index) => [id, index]))
  return rijen.sort((a, b) => volgorde.get(a.id)! - volgorde.get(b.id)!)
}

const verwijder = defineRoute({
  method: 'POST',
  url: '/api/bulk/trash',
  body: z.object({ ids }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const rijen = await laad(app.db, input.body.ids)
    const uitkomsten = await perKnoop(rijen, async (node) => {
      await requireLevel(app.db, extra.user, node.id, 'editor')
      await trash(app.db, node, extra.user.id)
    })

    await audit(app.db, req, {
      action: 'bulk.trashed',
      actorId: extra.user.id,
      detail: { gevraagd: input.body.ids.length, gelukt: uitkomsten.filter((u) => u.ok).length },
    })
    return { results: uitkomsten }
  },
})

const verplaats = defineRoute({
  method: 'POST',
  url: '/api/bulk/move',
  body: z.object({ ids, targetId: doelId }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    // Het doel wordt een keer getoetst en niet per knoop: het is voor alle
    // knopen hetzelfde, en zonder recht daarop heeft de hele actie geen zin.
    await requireLevel(app.db, extra.user, input.body.targetId, 'editor')

    const rijen = await laad(app.db, input.body.ids)
    const uitkomsten = await perKnoop(rijen, async (node) => {
      await requireLevel(app.db, extra.user, node.id, 'editor')
      await move(app.db, node, input.body.targetId)
    })

    await audit(app.db, req, {
      action: 'bulk.moved',
      actorId: extra.user.id,
      nodeId: input.body.targetId,
      detail: { gevraagd: input.body.ids.length, gelukt: uitkomsten.filter((u) => u.ok).length },
    })
    return { results: uitkomsten }
  },
})

const kopieer = defineRoute({
  method: 'POST',
  url: '/api/bulk/copy',
  body: z.object({ ids, targetId: doelId }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    await requireLevel(app.db, extra.user, input.body.targetId, 'editor')

    const rijen = await laad(app.db, input.body.ids)
    const uitkomsten = await perKnoop(rijen, async (node) => {
      await requireLevel(app.db, extra.user, node.id, 'viewer')
      await copy(app.db, node, input.body.targetId, extra.user.id)
    })

    await audit(app.db, req, {
      action: 'bulk.copied',
      actorId: extra.user.id,
      nodeId: input.body.targetId,
      detail: { gevraagd: input.body.ids.length, gelukt: uitkomsten.filter((u) => u.ok).length },
    })
    return { results: uitkomsten }
  },
})

const hernoem = defineRoute({
  method: 'POST',
  url: '/api/bulk/rename',
  body: z.object({ ids, pattern: z.string().min(1).max(200) }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const rijen = await laad(app.db, input.body.ids)
    const breedte = String(rijen.length).length

    // De nummering volgt de plek in de selectie en niet het aantal geslaagde
    // hernoemingen: anders schuift alles op zodra er een misgaat.
    const nieuweNamen = new Map(
      rijen.map((node, index) => [
        node.id,
        applyPattern(input.body.pattern, node.name, index, breedte),
      ]),
    )

    const uitkomsten = await perKnoop(rijen, async (node) => {
      await requireLevel(app.db, extra.user, node.id, 'editor')
      try {
        await rename(app.db, node, normalizeName(nieuweNamen.get(node.id)!))
      } catch (probleem) {
        if (probleem instanceof InvalidNameError) throw badRequest('naam', probleem.message)
        throw probleem
      }
    })

    await audit(app.db, req, {
      action: 'bulk.renamed',
      actorId: extra.user.id,
      detail: { patroon: input.body.pattern, gelukt: uitkomsten.filter((u) => u.ok).length },
    })
    return { results: uitkomsten }
  },
})

export const bulkRoutes: Route[] = [verwijder, verplaats, kopieer, hernoem]
