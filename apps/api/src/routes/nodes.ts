import { InvalidNameError, normalizeName } from '@kluis/shared'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode, onNodeBrowse } from '../authz/policies.js'
import { requireLevel } from '../authz/permissions.js'
import { nodes, ROOT_NODE_ID } from '../db/schema.js'
import {
  copy,
  createFolder,
  listChildren,
  move,
  pathTo,
  rename,
  subtreeSize,
  trash,
} from '../files/tree.js'
import { noteerBezoek } from './terugvinden.js'
import { badRequest, forbidden } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

// De hoofdmap heeft een vast id; de client hoeft dat niet te kennen en vraagt
// gewoon /api/nodes/root op.
// z.guid() en niet z.uuid(): die laatste eist een geldig versienummer, en het
// vaste id van de hoofdmap is bewust een herkenbaar patroon zonder versie.
const nodeId = z
  .union([z.literal('root'), z.guid()])
  .transform((value) => (value === 'root' ? ROOT_NODE_ID : value))

const params = z.object({ id: nodeId })

const name = z.string().min(1).max(300).transform(toValidName)

function toValidName(raw: string, ctx: z.RefinementCtx): string {
  try {
    return normalizeName(raw)
  } catch (error) {
    if (error instanceof InvalidNameError) {
      ctx.addIssue({ code: 'custom', message: error.message })
      return z.NEVER
    }
    throw error
  }
}

const browse = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id',
  params,
  policy: onNodeBrowse((input: { params: { id: string } }) => input.params.id),
  async handler({ extra, app }) {
    const [path, children] = await Promise.all([
      pathTo(app.db, extra.node.id),
      listChildren(app.db, extra.user, extra.node.id, extra.level),
      // Alleen mappen waar je echt recht op hebt; een doorgangsmap is geen
      // plek waar je geweest bent, die liep je alleen doorheen.
      extra.level === null ? undefined : noteerBezoek(app.db, extra.user.id, extra.node.id),
    ])

    return {
      node: {
        id: extra.node.id,
        kind: extra.node.kind,
        name: extra.node.name,
        parentId: extra.node.parentId,
        level: extra.level,
      },
      path,
      children,
    }
  },
})

const create = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/folders',
  params,
  body: z.object({ name }),
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    if (extra.node.kind !== 'folder') throw badRequest('not_a_folder', 'Doel is geen map')

    const folder = await createFolder(app.db, extra.node.id, input.body.name, extra.user.id)
    await audit(app.db, req, {
      action: 'node.folder.created',
      actorId: extra.user.id,
      nodeId: folder.id,
      detail: { name: folder.name, parentId: extra.node.id },
    })
    return { node: folder }
  },
})

/** De kleuren die een map mag dragen; vrije tekst zou de stylesheet openzetten. */
const KLEUREN = ['blauw', 'groen', 'roze', 'amber', 'paars', 'grijs'] as const

const renameRoute = defineRoute({
  method: 'PATCH',
  url: '/api/nodes/:id',
  params,
  body: z.object({
    name: name.optional(),
    color: z.enum(KLEUREN).nullable().optional(),
    // Een enkel teken, zodat er geen zin in het mapje past. De lengte in
    // codepoints en niet in bytes: een emoji is er een, maar telt er vier.
    icon: z
      .string()
      .refine((waarde) => [...waarde].length <= 2, 'Hooguit twee tekens')
      .nullable()
      .optional(),
  }),
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    let node = extra.node

    if (input.body.name !== undefined && input.body.name !== node.name) {
      const before = node.name
      node = await rename(app.db, node, input.body.name)
      await audit(app.db, req, {
        action: 'node.renamed',
        actorId: extra.user.id,
        nodeId: node.id,
        detail: { from: before, to: node.name },
      })
    }

    if (input.body.color !== undefined || input.body.icon !== undefined) {
      const [rij] = await app.db
        .update(nodes)
        .set({
          ...(input.body.color === undefined ? {} : { color: input.body.color }),
          ...(input.body.icon === undefined ? {} : { icon: input.body.icon || null }),
        })
        .where(eq(nodes.id, node.id))
        .returning()
      node = rij!
    }

    return { node }
  },
})

const omvang = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/omvang',
  params,
  policy: onNode('viewer', (input: { params: { id: string } }) => input.params.id),
  async handler({ extra, app }) {
    if (extra.node.kind !== 'folder') throw badRequest('not_a_folder', 'Dit is geen map')
    return subtreeSize(app.db, extra.node.id)
  },
})

/**
 * Alleen de submappen. De boom in de zijbalk en de kolomweergave klappen per
 * niveau uit, en die hebben niets aan de bestanden en hun versies.
 */
const submappen = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/mappen',
  params,
  policy: onNodeBrowse((input: { params: { id: string } }) => input.params.id),
  async handler({ extra, app }) {
    const kinderen = await listChildren(app.db, extra.user, extra.node.id, extra.level)
    return {
      folders: kinderen
        .filter((kind) => kind.kind === 'folder')
        .map((kind) => ({
          id: kind.id,
          name: kind.name,
          color: kind.color,
          icon: kind.icon,
          hasFolders: kind.hasFolders,
        })),
    }
  },
})

const moveRoute = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/move',
  params,
  body: z.object({ targetId: nodeId }),
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    // Weghalen mag met editor op de bron, neerzetten vereist editor op het
    // doel. Beide worden apart getoetst; de policy dekt alleen de bron.
    await requireLevel(app.db, extra.user, input.body.targetId, 'editor')

    const node = await move(app.db, extra.node, input.body.targetId)
    await audit(app.db, req, {
      action: 'node.moved',
      actorId: extra.user.id,
      nodeId: node.id,
      detail: { from: extra.node.parentId, to: input.body.targetId },
    })
    return { node }
  },
})

const copyRoute = defineRoute({
  method: 'POST',
  url: '/api/nodes/:id/copy',
  params,
  body: z.object({ targetId: nodeId }),
  policy: onNode('viewer', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    await requireLevel(app.db, extra.user, input.body.targetId, 'editor')

    const node = await copy(app.db, extra.node, input.body.targetId, extra.user.id)
    await audit(app.db, req, {
      action: 'node.copied',
      actorId: extra.user.id,
      nodeId: node.id,
      detail: { source: extra.node.id, target: input.body.targetId },
    })
    return { node }
  },
})

const remove = defineRoute({
  method: 'DELETE',
  url: '/api/nodes/:id',
  params,
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ extra, app, req }) {
    if (extra.node.parentId === null) throw forbidden('De hoofdmap kan niet verwijderd worden')

    const count = await trash(app.db, extra.node, extra.user.id)
    await audit(app.db, req, {
      action: 'node.trashed',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { name: extra.node.name, nodes: count },
    })
    return { trashed: count }
  },
})

export const nodeRoutes: Route[] = [
  browse,
  create,
  renameRoute,
  moveRoute,
  copyRoute,
  remove,
  omvang,
  submappen,
]
