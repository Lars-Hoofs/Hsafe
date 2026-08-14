import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { fileVersions, nodes } from '../db/schema.js'
import { conflict } from '../http/errors.js'

export type Blob = { key: string; size: number; checksum: string }

export type AttachInput = {
  parentId: string
  name: string
  userId: string
  mime: string
  blob: Blob
}

/**
 * Zet geuploade inhoud vast aan een knoop. Bestaat er al een bestand met deze
 * naam in deze map, dan wordt dit een nieuwe versie ervan; anders komt er een
 * nieuwe knoop. Overschrijven verliest dus nooit de vorige inhoud.
 *
 * Gedeeld door de tus-upload en WebDAV, zodat een bestand dat via Verkenner
 * binnenkomt precies dezelfde versiegeschiedenis krijgt als een bestand uit de
 * browser.
 */
export async function attachVersion(
  db: Db,
  config: Config,
  input: AttachInput,
): Promise<{ node: typeof nodes.$inferSelect; versionId: string }> {
  const [existing] = await db
    .select()
    .from(nodes)
    .where(
      and(eq(nodes.parentId, input.parentId), eq(nodes.name, input.name), isNull(nodes.deletedAt)),
    )
    .limit(1)

  if (existing && existing.kind !== 'file') {
    throw conflict('is_a_folder', 'Er bestaat hier al een map met die naam')
  }

  const node =
    existing ??
    (
      await db
        .insert(nodes)
        .values({ parentId: input.parentId, kind: 'file', name: input.name, ownerId: input.userId })
        .returning()
    )[0]!

  const versions = await db.execute<{ next: number }>(
    sql`SELECT coalesce(max(version), 0) + 1 AS next FROM file_versions WHERE node_id = ${node.id}`,
  )

  const [version] = await db
    .insert(fileVersions)
    .values({
      nodeId: node.id,
      version: versions[0]?.next ?? 1,
      storageKey: input.blob.key,
      size: input.blob.size,
      mime: input.mime,
      checksum: input.blob.checksum,
      scanStatus: config.CLAMAV_HOST ? 'pending' : 'skipped',
      createdBy: input.userId,
    })
    .returning()

  await db
    .update(nodes)
    .set({ currentVersionId: version!.id, updatedAt: new Date() })
    .where(eq(nodes.id, node.id))

  return { node, versionId: version!.id }
}
