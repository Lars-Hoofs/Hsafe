import { nextFreeName, type PermissionLevel } from '@kluis/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Actor } from '../authz/permissions.js'
import type { Db } from '../db/client.js'
import { nodes } from '../db/schema.js'
import { badRequest, conflict, forbidden } from '../http/errors.js'

export type NodeRow = typeof nodes.$inferSelect

/**
 * Een datum uit een ruwe query leesbaar maken.
 *
 * Drizzle geeft bij db.execute geen Date terug maar de tekst zoals Postgres hem
 * levert; alleen bij een select via het schema wordt hij omgezet. Dat is een
 * makkelijke om over te struikelen.
 */
const datum = (waarde: string | Date) =>
  (waarde instanceof Date ? waarde : new Date(waarde)).toLocaleDateString('nl-NL')

export type Listing = {
  id: string
  kind: 'folder' | 'file' | 'link'
  name: string
  size: number | null
  mime: string | null
  updatedAt: Date
  /** Null bij een doorgangsmap: zichtbaar om doorheen te lopen, verder niets. */
  level: PermissionLevel | null
  /** De labels die deze gebruiker er zelf op heeft geplakt. */
  tags: { id: string; name: string; color: string }[]
  owner: string | null
  color: string | null
  icon: string | null
  /** Alleen bij mappen: heeft hij submappen? Voor het uitklappen in de zijbalk. */
  hasFolders: boolean
  /** Of er een voorbeeldplaatje klaarstaat, zodat het raster geen 404's ophaalt. */
  hasThumbnail: boolean
  /**
   * Wat de worker nog met dit bestand moet doen. 'klaar' als de virusscan en de
   * zoekindex allebei achter de rug zijn, anders 'bezig'; 'besmet' als de scan
   * iets vond. Zonder dit lijkt een net geupload bestand stuk: geen voorbeeld,
   * niet te vinden, en nergens staat waarom.
   */
  state: 'klaar' | 'bezig' | 'besmet' | null
  description: string | null
  /**
   * Bij een snelkoppeling: waar hij naartoe wijst. De snelkoppeling geeft geen
   * rechten; of je er mag komen blijkt pas als je hem volgt.
   */
  target: { id: string; kind: 'folder' | 'file'; name: string } | null
}

const RANK = sql`CASE level WHEN 'manager' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END`

/**
 * De inhoud van een map, gefilterd op wat deze gebruiker mag zien.
 *
 * Twee gevallen. Heeft de gebruiker recht op de map zelf, dan ziet hij alles
 * erin: er zijn geen deny-regels, dus een kind kan het geerfde recht alleen
 * verhogen of gelijk houden. Heeft hij dat recht niet, dan ziet hij alleen de
 * kinderen die op weg liggen naar iets waar hij wel recht op heeft. Zonder die
 * doorgangsmappen zou een map die met jou gedeeld is onbereikbaar zijn.
 */
export async function listChildren(
  db: Db,
  actor: Actor,
  parentId: string,
  parentLevel: PermissionLevel | null,
): Promise<Listing[]> {
  const rows = await db.execute<{
    id: string
    kind: 'folder' | 'file' | 'link'
    name: string
    size: string | null
    mime: string | null
    updated_at: Date
    own_level: PermissionLevel | null
    passthrough: boolean
    tags: { id: string; name: string; color: string }[] | null
    owner: string | null
    color: string | null
    icon: string | null
    has_folders: boolean
    has_thumbnail: boolean
    description: string | null
    scan_status: 'skipped' | 'pending' | 'clean' | 'infected' | null
    indexed_at: Date | null
    target_id: string | null
    target_kind: 'folder' | 'file' | null
    target_name: string | null
  }>(sql`
    WITH RECURSIVE subject AS (
      SELECT 'user'::text AS kind, ${actor.id}::uuid AS id
      UNION ALL
      SELECT 'group', group_id FROM group_members WHERE user_id = ${actor.id}
    ),
    granted AS (
      SELECT DISTINCT p.node_id
        FROM permissions p
        JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
    ),
    reachable AS (
      SELECT n.id, n.parent_id FROM nodes n WHERE n.id IN (SELECT node_id FROM granted)
      UNION
      SELECT n.id, n.parent_id FROM nodes n JOIN reachable r ON n.id = r.parent_id
    ),
    own AS (
      SELECT p.node_id, (
        SELECT p2.level
          FROM permissions p2
          JOIN subject s2 ON s2.kind = p2.subject_type AND s2.id = p2.subject_id
         WHERE p2.node_id = p.node_id
         ORDER BY ${RANK} DESC
         LIMIT 1
      ) AS level
        FROM permissions p
        JOIN subject s ON s.kind = p.subject_type AND s.id = p.subject_id
       GROUP BY p.node_id
    )
    SELECT n.id, n.kind, n.name, v.size::text AS size, v.mime, n.updated_at,
           coalesce(v.has_thumbnail, false) AS has_thumbnail,
           v.scan_status, v.indexed_at,
           own.level AS own_level,
           (r.id IS NOT NULL) AS passthrough,
           (SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'color', t.color)
                             ORDER BY t.name)
              FROM node_tags nt
              JOIN tags t ON t.id = nt.tag_id
             WHERE nt.node_id = n.id AND t.owner_id = ${actor.id}) AS tags,
           eigenaar.display_name AS owner,
           n.color, n.icon, n.description,
           EXISTS (SELECT 1 FROM nodes m
                    WHERE m.parent_id = n.id AND m.kind = 'folder' AND m.deleted_at IS NULL)
             AS has_folders,
           doel.id AS target_id, doel.kind AS target_kind, doel.name AS target_name
      FROM nodes n
      LEFT JOIN file_versions v ON v.id = n.current_version_id
      LEFT JOIN own ON own.node_id = n.id
      LEFT JOIN reachable r ON r.id = n.id
      LEFT JOIN users eigenaar ON eigenaar.id = n.owner_id
      LEFT JOIN nodes doel ON doel.id = n.target_id AND doel.deleted_at IS NULL
     WHERE n.parent_id = ${parentId}
       AND n.deleted_at IS NULL
     ORDER BY n.kind DESC, n.name
  `)

  return rows
    .filter((row) => parentLevel !== null || row.own_level !== null || row.passthrough)
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      size: row.size === null ? null : Number(row.size),
      mime: row.mime,
      updatedAt: row.updated_at,
      level: actor.isAdmin ? 'manager' : (row.own_level ?? parentLevel),
      tags: row.tags ?? [],
      owner: row.owner,
      color: row.color,
      icon: row.icon,
      hasFolders: row.has_folders,
      hasThumbnail: row.has_thumbnail,
      state:
        row.kind !== 'file'
          ? null
          : row.scan_status === 'infected'
            ? 'besmet'
            : row.scan_status === 'pending' || row.indexed_at === null
              ? 'bezig'
              : 'klaar',
      description: row.description,
      target:
        row.target_id && row.target_kind && row.target_name
          ? { id: row.target_id, kind: row.target_kind, name: row.target_name }
          : null,
    }))
}

/** Het pad van de wortel naar deze knoop, voor de kruimelbalk. */
export async function pathTo(db: Db, nodeId: string): Promise<{ id: string; name: string }[]> {
  const rows = await db.execute<{ id: string; name: string; depth: number }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, name, 0 AS depth FROM nodes WHERE id = ${nodeId}
      UNION ALL
      SELECT n.id, n.parent_id, n.name, u.depth + 1 FROM nodes n JOIN up u ON n.id = u.parent_id
    )
    SELECT id, name, depth FROM up ORDER BY depth DESC
  `)
  return rows.map((row) => ({ id: row.id, name: row.name }))
}

/**
 * Wat er werkelijk in een map zit, submappen meegerekend.
 *
 * Apart opvraagbaar en niet in de maplijst: dit is een recursieve telling over
 * de hele tak, en die per regel uitvoeren zou een map met dertig submappen
 * dertig keer de boom laten aflopen. De lijst toont daarom wat er direct in de
 * map staat, en dit endpoint vult het aan zodra iemand het vraagt.
 *
 * Geen aparte rechtentoets op de nakomelingen: een toekenning dieper in de boom
 * vervangt de geerfde en er zijn geen deny-regels, dus alles onder een map die
 * je mag zien mag je zien.
 */
export async function subtreeSize(
  db: Db,
  nodeId: string,
): Promise<{ bytes: number; files: number; folders: number }> {
  const [row] = await db.execute<{ bytes: string; files: string; folders: string }>(sql`
    WITH RECURSIVE down AS (
      SELECT id, kind, current_version_id FROM nodes WHERE id = ${nodeId}
      UNION ALL
      SELECT n.id, n.kind, n.current_version_id
        FROM nodes n JOIN down d ON n.parent_id = d.id
       WHERE n.deleted_at IS NULL
    )
    SELECT coalesce(sum(v.size), 0)::text AS bytes,
           count(*) FILTER (WHERE d.kind = 'file')::text AS files,
           (count(*) FILTER (WHERE d.kind = 'folder') - 1)::text AS folders
      FROM down d
      LEFT JOIN file_versions v ON v.id = d.current_version_id
  `)
  return {
    bytes: Number(row?.bytes ?? 0),
    files: Number(row?.files ?? 0),
    folders: Math.max(0, Number(row?.folders ?? 0)),
  }
}

export async function createFolder(
  db: Db,
  parentId: string,
  name: string,
  ownerId: string,
): Promise<NodeRow> {
  const [row] = await withNameConflict(name, () =>
    db.insert(nodes).values({ parentId, kind: 'folder', name, ownerId }).returning(),
  )
  return row!
}

export async function rename(db: Db, node: NodeRow, name: string): Promise<NodeRow> {
  if (node.parentId === null) throw badRequest('root_immutable', 'De hoofdmap heeft geen naam')

  const [row] = await withNameConflict(name, () =>
    db.update(nodes).set({ name, updatedAt: new Date() }).where(eq(nodes.id, node.id)).returning(),
  )
  return row!
}

/**
 * Verplaatst een knoop. Een map in zichzelf of in een eigen nakomeling
 * verplaatsen zou de boom in een lus veranderen en die tak onbereikbaar maken,
 * dus dat weigeren we expliciet.
 */
export async function move(db: Db, node: NodeRow, targetId: string): Promise<NodeRow> {
  if (node.parentId === null) throw badRequest('root_immutable', 'De hoofdmap kan niet verplaatst')
  if (targetId === node.id) throw badRequest('cycle', 'Een map kan niet in zichzelf')
  if (await isDescendant(db, targetId, node.id)) {
    throw badRequest('cycle', 'Een map kan niet in een eigen submap')
  }

  const [row] = await withNameConflict(node.name, () =>
    db
      .update(nodes)
      .set({ parentId: targetId, updatedAt: new Date() })
      .where(eq(nodes.id, node.id))
      .returning(),
  )
  return row!
}

/**
 * Kopieert een knoop en, bij een map, alles eronder.
 *
 * Twee statements, ongeacht hoe groot de tak is. Het eerste maakt alle knopen
 * in een recursieve CTE en geeft terug welk nieuw id bij welk oud id hoort; het
 * tweede hangt daar de versies aan. De zelfverwijzende foreign key op parent_id
 * werkt binnen een enkele INSERT, omdat Postgres die controle pas aan het eind
 * van het statement uitvoert.
 *
 * De inhoud van bestanden wordt niet gedupliceerd: de nieuwe versie wijst naar
 * dezelfde opslagsleutel. Blobs worden nooit overschreven, alleen bijgemaakt,
 * en bij het legen van de prullenbak wordt geteld wie er nog naar wijst.
 */
export async function copy(
  db: Db,
  node: NodeRow,
  targetId: string,
  ownerId: string,
): Promise<NodeRow> {
  if (node.kind === 'folder' && (await isDescendant(db, targetId, node.id))) {
    throw badRequest('cycle', 'Een map kan niet in een eigen submap gekopieerd worden')
  }

  const taken = new Set(
    (
      await db
        .select({ name: nodes.name })
        .from(nodes)
        .where(and(eq(nodes.parentId, targetId), isNull(nodes.deletedAt)))
    ).map((row) => row.name),
  )
  const naam = nextFreeName(node.name, taken)

  const gekopieerd = await withNameConflict(naam, () =>
    db.execute<{ nieuw_id: string; oud_id: string; is_wortel: boolean }>(sql`
      WITH RECURSIVE down AS (
        SELECT id, parent_id, kind, name FROM nodes WHERE id = ${node.id}
        UNION ALL
        SELECT n.id, n.parent_id, n.kind, n.name
          FROM nodes n JOIN down d ON n.parent_id = d.id
         WHERE n.deleted_at IS NULL
      ),
      hernummerd AS (
        SELECT id AS oud_id, gen_random_uuid() AS nieuw_id, parent_id, kind, name FROM down
      )
      INSERT INTO nodes (id, parent_id, kind, name, owner_id)
      SELECT h.nieuw_id,
             CASE WHEN h.oud_id = ${node.id} THEN ${targetId}::uuid ELSE ouder.nieuw_id END,
             h.kind,
             CASE WHEN h.oud_id = ${node.id} THEN ${naam} ELSE h.name END,
             ${ownerId}::uuid
        FROM hernummerd h
        LEFT JOIN hernummerd ouder ON ouder.oud_id = h.parent_id
      RETURNING id AS nieuw_id,
                (SELECT oud_id FROM hernummerd WHERE hernummerd.nieuw_id = nodes.id) AS oud_id,
                (nodes.parent_id = ${targetId}::uuid) AS is_wortel
    `),
  )

  const nieuweIds = gekopieerd.map((row) => row.nieuw_id)
  const oudeIds = gekopieerd.map((row) => row.oud_id)

  await db.execute(sql`
    WITH koppeling AS (
      SELECT * FROM unnest(${sql.param(nieuweIds)}::uuid[], ${sql.param(oudeIds)}::uuid[])
        AS t(nieuw_id, oud_id)
    ),
    versies AS (
      INSERT INTO file_versions (node_id, version, storage_key, size, mime, checksum, scan_status, created_by)
      SELECT k.nieuw_id, 1, v.storage_key, v.size, v.mime, v.checksum, v.scan_status, ${ownerId}
        FROM koppeling k
        JOIN nodes bron ON bron.id = k.oud_id
        JOIN file_versions v ON v.id = bron.current_version_id
      RETURNING id, node_id
    )
    UPDATE nodes SET current_version_id = versies.id
      FROM versies WHERE nodes.id = versies.node_id
  `)

  const wortel = gekopieerd.find((row) => row.is_wortel)
  const [rij] = await db.select().from(nodes).where(eq(nodes.id, wortel!.nieuw_id))
  return rij!
}

/**
 * Naar de prullenbak. De knoop en alles eronder krijgen een deleted_at; de
 * inhoud blijft staan tot de prullenbak geleegd wordt.
 */
export async function trash(db: Db, node: NodeRow, actorId: string): Promise<number> {
  if (node.parentId === null) throw forbidden('De hoofdmap kan niet verwijderd worden')

  // Een bewaartermijn houdt iedereen tegen, ook een beheerder. Dat is het punt:
  // een bewaarplicht die de beheerder kan omzeilen stelt tegenover een auditor
  // niets voor. De termijn kan op de knoop zelf staan of op een voorouder.
  const vast = await db.execute<{ naam: string; tot: string }>(sql`
    WITH RECURSIVE omhoog AS (
      SELECT id, parent_id, name, retain_until FROM nodes WHERE id = ${node.id}
      UNION ALL
      SELECT n.id, n.parent_id, n.name, n.retain_until
        FROM nodes n JOIN omhoog o ON n.id = o.parent_id
    )
    SELECT name AS naam, retain_until AS tot FROM omhoog
     WHERE retain_until IS NOT NULL AND retain_until > now()
     ORDER BY retain_until DESC LIMIT 1
  `)
  if (vast.length) {
    throw forbidden(
      `Hier ligt een bewaartermijn op via ${vast[0]!.naam}, tot ${datum(vast[0]!.tot)}`,
    )
  }

  // Ook iets diep in de tak met een eigen termijn houdt het weggooien tegen.
  const eronder = await db.execute<{ naam: string; tot: string }>(sql`
    WITH RECURSIVE omlaag AS (
      SELECT id, name, retain_until FROM nodes WHERE id = ${node.id}
      UNION ALL
      SELECT k.id, k.name, k.retain_until
        FROM nodes k JOIN omlaag o ON k.parent_id = o.id WHERE k.deleted_at IS NULL
    )
    SELECT name AS naam, retain_until AS tot FROM omlaag
     WHERE retain_until IS NOT NULL AND retain_until > now()
     ORDER BY retain_until DESC LIMIT 1
  `)
  if (eronder.length) {
    throw forbidden(
      `Hier zit ${eronder[0]!.naam} in met een bewaartermijn tot ${datum(eronder[0]!.tot)}`,
    )
  }

  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE down AS (
      SELECT id FROM nodes WHERE id = ${node.id} AND deleted_at IS NULL
      UNION ALL
      SELECT n.id FROM nodes n JOIN down d ON n.parent_id = d.id WHERE n.deleted_at IS NULL
    )
    UPDATE nodes
       SET deleted_at = now(), deleted_by = ${actorId}
     WHERE id IN (SELECT id FROM down)
    RETURNING id
  `)
  return rows.length
}

export async function isDescendant(db: Db, candidate: string, ancestor: string): Promise<boolean> {
  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id FROM nodes WHERE id = ${candidate}
      UNION ALL
      SELECT n.id, n.parent_id FROM nodes n JOIN up u ON n.id = u.parent_id
    )
    SELECT id FROM up WHERE id = ${ancestor} LIMIT 1
  `)
  return rows.length > 0
}

type PostgresError = { code?: string; cause?: unknown }

/**
 * Unieke-indexschending op (parent_id, name): iets met die naam bestaat al.
 * Drizzle verpakt de fout van de driver, dus we lopen de cause-keten af.
 */
function isNameConflict(error: unknown): boolean {
  for (let current = error; current; current = (current as PostgresError).cause) {
    if ((current as PostgresError).code === '23505') return true
  }
  return false
}

async function withNameConflict<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isNameConflict(error)) {
      throw conflict('name_taken', `Er bestaat daar al iets met de naam ${name}`)
    }
    throw error
  }
}
