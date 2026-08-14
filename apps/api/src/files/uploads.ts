import { mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeName } from '@kluis/shared'
import { FileStore } from '@tus/file-store'
import { Server } from '@tus/server'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { resolveSession, SESSION_COOKIE } from '../auth/session.js'
import { hashToken } from '../auth/tokens.js'
import { resolveShare, verifyGrant, withinShare } from './share.js'
import { requireLevel } from '../authz/permissions.js'
import { pastErnog } from './quota.js'
import { auditLog, fileVersions, nodes } from '../db/schema.js'
import type { AppContext } from '../http/route.js'
import type { Storage } from '../storage/storage.js'

/** tus verwacht fouten in dit formaat; een gewone Error wordt een 500. */
function tusError(status: number, message: string): { status_code: number; body: string } {
  return { status_code: status, body: message }
}

function cookieValue(header: string | null, name: string): string | undefined {
  return header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

/**
 * Resumable uploads via het tus-protocol.
 *
 * Elk verzoek wordt opnieuw geauthenticeerd: het upload-id is onraadbaar, maar
 * onraadbaar is geen autorisatie. Een lopende upload hoort bij de gebruiker die
 * hem begon en bij niemand anders.
 */
export function createUploadServer(ctx: AppContext, storage: Storage): Server {
  const incoming = join(ctx.config.STORAGE_PATH, 'incoming')
  mkdirSync(incoming, { recursive: true })
  const store = new FileStore({ directory: incoming })
  const appOrigin = new URL(ctx.config.APP_ORIGIN).origin

  async function requireSession(request: Request) {
    const token = cookieValue(request.headers.get('cookie'), SESSION_COOKIE)
    const session = token ? await resolveSession(ctx.db, token) : null
    if (!session) throw tusError(401, 'Niet ingelogd')
    return session
  }

  /**
   * Weigert de upload voor hij begint als hij niet meer bij het quotum past.
   * Bij een upload via een deellink telt hij mee bij wie de link maakte: die
   * heeft de ruimte weggegeven, niet de bezoeker.
   */
  async function bewaakQuota(userId: string, bytes: number) {
    if (await pastErnog(ctx.db, userId, bytes, ctx.config.DEFAULT_QUOTA_BYTES)) return
    throw tusError(413, 'Hiervoor is niet genoeg opslagruimte meer')
  }

  const server = new Server({
    path: '/api/uploads',
    datastore: store,
    maxSize: ctx.config.MAX_UPLOAD_BYTES,
    respectForwardedHeaders: true,
    allowedCredentials: true,
    allowedOrigins: [appOrigin],

    async onIncomingRequest(request, uploadId) {
      // Uploads wijzigen de toestand, dus dezelfde origin-eis als elders.
      const origin = request.headers.get('origin')
      if (origin !== null && origin !== appOrigin)
        throw tusError(403, 'Verzoek van een andere origin')

      if (!uploadId) return

      // Bestaat de upload niet, dan handelt tus dat zelf af met een 404. Wij
      // gaan alleen over de vraag van wie een bestaande upload is.
      const upload = await store.getUpload(uploadId).catch(() => null)
      if (!upload) return

      // Een upload van een ingelogde gebruiker hoort alleen bij hem. Een upload
      // via een deellink loopt door zolang het token klopt; dat is bij het
      // aanmaken gecontroleerd en het upload-id is onraadbaar.
      if (!upload.metadata?.shareToken) {
        const session = await requireSession(request)
        if (upload.metadata?.userId !== session.user.id) throw tusError(404, 'Onbekende upload')
      }
    },

    async onUploadCreate(request, upload) {
      const parentId = upload.metadata?.parentId
      const filename = upload.metadata?.filename
      if (!parentId || !filename) throw tusError(400, 'parentId en filename zijn verplicht')

      let name: string
      try {
        name = normalizeName(filename)
      } catch {
        throw tusError(400, 'Ongeldige bestandsnaam')
      }

      const [parent] = await ctx.db
        .select()
        .from(nodes)
        .where(and(eq(nodes.id, parentId), isNull(nodes.deletedAt)))
        .limit(1)
      if (!parent || parent.kind !== 'folder') throw tusError(404, 'Doelmap bestaat niet')

      // Uploaden kan op twee manieren: als ingelogde gebruiker met editor-recht
      // op de map, of via een deellink waarin uploaden is toegestaan. Beide
      // eindigen hier met de vraag wie de eigenaar van de upload is.
      const shareToken = upload.metadata?.shareToken
      if (shareToken) {
        const resolved = await resolveShare(ctx.db, hashToken(shareToken)).catch(() => {
          throw tusError(404, 'Deze link doet het niet')
        })
        if (resolved.share.level !== 'editor')
          throw tusError(403, 'Deze link staat geen uploads toe')
        if (
          resolved.share.passwordHash &&
          !verifyGrant(
            upload.metadata?.shareGrant ?? undefined,
            resolved.share.id,
            ctx.config.SESSION_SECRET,
          )
        ) {
          throw tusError(401, 'Wachtwoord vereist')
        }
        await withinShare(ctx.db, resolved, parent.id).catch(() => {
          throw tusError(404, 'Doelmap bestaat niet')
        })

        await bewaakQuota(resolved.share.createdBy, upload.size ?? 0)
        return {
          metadata: { ...upload.metadata, filename: name, userId: resolved.share.createdBy },
        }
      }

      const session = await requireSession(request)
      await requireLevel(ctx.db, session.user, parent.id, 'editor').catch(() => {
        throw tusError(404, 'Doelmap bestaat niet')
      })
      await bewaakQuota(session.user.id, upload.size ?? 0)

      return { metadata: { ...upload.metadata, filename: name, userId: session.user.id } }
    },

    async onUploadFinish(_request, upload) {
      const parentId = upload.metadata!.parentId!
      const name = upload.metadata!.filename!
      const userId = upload.metadata!.userId!
      const mime = upload.metadata?.filetype ?? 'application/octet-stream'

      const blob = await storage.adopt(join(incoming, upload.id))
      await rm(join(incoming, `${upload.id}.json`), { force: true })

      const { node, versionId } = await attachVersion(ctx, { parentId, name, userId, mime, blob })
      await ctx.jobs.verwerkVersie(versionId)
      await ctx.db.insert(auditLog).values({
        action: 'node.uploaded',
        actorId: userId,
        nodeId: node.id,
        detail: { name, size: blob.size, mime },
      })
      return { status_code: 200, body: JSON.stringify({ nodeId: node.id }), headers: {} }
    },
  })

  return server
}

type Blob = { key: string; size: number; checksum: string }

/**
 * Zet de geuploade inhoud vast aan een knoop. Bestaat er al een bestand met
 * deze naam in deze map, dan wordt dit een nieuwe versie ervan; anders komt er
 * een nieuwe knoop. Overschrijven verliest dus nooit de vorige inhoud.
 */
async function attachVersion(
  ctx: AppContext,
  input: { parentId: string; name: string; userId: string; mime: string; blob: Blob },
) {
  const [existing] = await ctx.db
    .select()
    .from(nodes)
    .where(
      and(eq(nodes.parentId, input.parentId), eq(nodes.name, input.name), isNull(nodes.deletedAt)),
    )
    .limit(1)

  if (existing && existing.kind !== 'file') {
    throw tusError(409, 'Er bestaat hier al een map met die naam')
  }

  const node =
    existing ??
    (
      await ctx.db
        .insert(nodes)
        .values({ parentId: input.parentId, kind: 'file', name: input.name, ownerId: input.userId })
        .returning()
    )[0]!

  const versions = await ctx.db.execute<{ next: number }>(
    sql`SELECT coalesce(max(version), 0) + 1 AS next FROM file_versions WHERE node_id = ${node.id}`,
  )
  const next = versions[0]?.next ?? 1

  const [version] = await ctx.db
    .insert(fileVersions)
    .values({
      nodeId: node.id,
      version: next,
      storageKey: input.blob.key,
      size: input.blob.size,
      mime: input.mime,
      checksum: input.blob.checksum,
      scanStatus: ctx.config.CLAMAV_HOST ? 'pending' : 'skipped',
      createdBy: input.userId,
    })
    .returning()

  await ctx.db
    .update(nodes)
    .set({ currentVersionId: version!.id, updatedAt: new Date() })
    .where(eq(nodes.id, node.id))

  return { node, versionId: version!.id }
}
