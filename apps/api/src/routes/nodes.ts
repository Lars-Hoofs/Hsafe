import { InvalidNameError, normalizeName } from '@kluis/shared'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode, onNodeBrowse } from '../authz/policies.js'
import { requireLevel } from '../authz/permissions.js'
import { ROOT_NODE_ID } from '../db/schema.js'
import { copy, createFolder, listChildren, move, pathTo, rename, trash } from '../files/tree.js'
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

const renameRoute = defineRoute({
  method: 'PATCH',
  url: '/api/nodes/:id',
  params,
  body: z.object({ name }),
  policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    const before = extra.node.name
    const node = await rename(app.db, extra.node, input.body.name)
    await audit(app.db, req, {
      action: 'node.renamed',
      actorId: extra.user.id,
      nodeId: node.id,
      detail: { from: before, to: node.name },
    })
    return { node }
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

export const nodeRoutes: Route[] = [browse, create, renameRoute, moveRoute, copyRoute, remove]
