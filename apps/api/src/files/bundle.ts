import { once } from 'node:events'
import { PassThrough, type Readable } from 'node:stream'
import { sql } from 'drizzle-orm'
import { Zip, ZipPassThrough } from 'fflate'
import type { Actor } from '../authz/permissions.js'
import { requireLevel } from '../authz/permissions.js'
import type { Db } from '../db/client.js'
import { badRequest } from '../http/errors.js'
import type { Storage } from '../storage/storage.js'

/**
 * Zip kent geen 64-bit velden zonder de zip64-uitbreiding, en die schrijft
 * fflate niet. Boven de vier gigabyte zou er een archief uitrollen dat er heel
 * wordt afgeleverd maar niet uit te pakken is. Dat is erger dan een weigering,
 * dus weigeren we.
 */
const MAX_BUNDLE_BYTES = 4 * 1024 ** 3

export type BundleEntry = { path: string; storageKey: string; size: number }

export type Bundle = {
  files: BundleEntry[]
  /** Mappen zonder inhoud; zonder deze zouden ze uit het archief verdwijnen. */
  dirs: string[]
  totalBytes: number
}

/**
 * Zet een selectie om in de vlakke lijst die in een zip gaat.
 *
 * Per aangeklikte knoop wordt `viewer` getoetst. Wat daaronder hangt hoeft niet
 * apart getoetst: een toekenning dieper in de boom vervangt de geerfde, en er
 * zijn geen deny-regels, dus alles onder een map die je mag zien mag je zien.
 * De hele tak komt daarom in een enkele recursieve query naar boven.
 */
export async function collect(db: Db, actor: Actor, ids: string[]): Promise<Bundle> {
  for (const id of ids) await requireLevel(db, actor, id, 'viewer')

  const rows = await db.execute<{
    pad: string
    kind: 'folder' | 'file'
    storage_key: string | null
    size: string | null
    heeft_kind: boolean
  }>(sql`
    WITH RECURSIVE gekozen AS (
      SELECT id, name, kind, current_version_id, name AS pad
        FROM nodes
       WHERE id = ANY(${sql.param(ids)}::uuid[]) AND deleted_at IS NULL
      UNION ALL
      SELECT n.id, n.name, n.kind, n.current_version_id, g.pad || '/' || n.name
        FROM nodes n JOIN gekozen g ON n.parent_id = g.id
       WHERE n.deleted_at IS NULL
    )
    SELECT g.pad, g.kind, v.storage_key, v.size::text AS size,
           EXISTS (SELECT 1 FROM nodes k WHERE k.parent_id = g.id AND k.deleted_at IS NULL)
             AS heeft_kind
      FROM gekozen g
      LEFT JOIN file_versions v ON v.id = g.current_version_id
     ORDER BY g.pad
  `)

  const files: BundleEntry[] = []
  const dirs: string[] = []
  let totalBytes = 0

  for (const row of rows) {
    if (row.kind === 'folder') {
      if (!row.heeft_kind) dirs.push(`${row.pad}/`)
      continue
    }
    if (!row.storage_key) continue
    const size = Number(row.size ?? 0)
    totalBytes += size
    files.push({ path: row.pad, storageKey: row.storage_key, size })
  }

  if (!files.length && !dirs.length) {
    throw badRequest('leeg', 'Er valt hier niets te downloaden')
  }
  if (totalBytes > MAX_BUNDLE_BYTES) {
    throw badRequest(
      'te_groot',
      'Een zip kan tot 4 GB. Kies minder bestanden, of haal de grootste los op.',
    )
  }

  return { files, dirs, totalBytes }
}

/**
 * Schrijft de zip terwijl hij verstuurd wordt, zodat er nooit een compleet
 * archief in het geheugen of op schijf staat.
 *
 * Zonder compressie. Wat mensen in bulk ophalen is doorgaans al gecomprimeerd
 * (foto's, video, kantoorbestanden zijn zelf zips), en deflate zou daar cpu aan
 * besteden voor een archief dat net zo groot blijft.
 */
export function zipStream(storage: Storage, bundle: Bundle): Readable {
  const out = new PassThrough()
  let vol = false

  const zip = new Zip((error, chunk, final) => {
    if (error) {
      out.destroy(error)
      return
    }
    vol = !out.write(chunk)
    if (final) out.end()
  })

  const schrijf = async () => {
    for (const pad of bundle.dirs) {
      const map = new ZipPassThrough(pad)
      zip.add(map)
      map.push(new Uint8Array(0), true)
    }

    for (const entry of bundle.files) {
      const item = new ZipPassThrough(entry.path)
      zip.add(item)
      for await (const chunk of storage.read(entry.storageKey)) {
        item.push(chunk as Uint8Array, false)
        if (vol) await once(out, 'drain')
      }
      item.push(new Uint8Array(0), true)
    }

    zip.end()
  }

  void schrijf().catch((error: Error) => out.destroy(error))
  return out
}
