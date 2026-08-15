import { readFile, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { adminOnly } from '../authz/policies.js'
import { badRequest } from '../http/errors.js'
import { BESTANDEN, ONDERHOUD } from '../jobs.js'
import { defineRoute, type Route } from '../http/route.js'

type Onderdeel = { naam: string; ok: boolean; detail: string }

/**
 * Of de onderdelen waar Kluis op leunt het nog doen.
 *
 * De gewone /api/health zegt alleen dat het proces draait. Dat is precies wat
 * een load balancer moet weten en precies niet wat een beheerder moet weten:
 * uploads blijven werken terwijl de worker al drie dagen stilstaat, en dan
 * lopen alleen voorbeelden, zoekindex en virusscan stilletjes achter tot
 * iemand iets niet kan vinden.
 */
async function meet(
  app: Parameters<Parameters<typeof defineRoute>[0]['handler']>[0]['app'],
): Promise<{ onderdelen: Onderdeel[]; wachtrij: unknown; backup: unknown }> {
  const onderdelen: Onderdeel[] = []

  const begin = Date.now()
  try {
    await app.db.execute(sql`SELECT 1`)
    onderdelen.push({ naam: 'database', ok: true, detail: `${Date.now() - begin} ms` })
  } catch (probleem) {
    onderdelen.push({
      naam: 'database',
      ok: false,
      detail: probleem instanceof Error ? probleem.message : 'onbereikbaar',
    })
  }

  // Een eigen verbinding, kortlevend: de wachtrijen van de applicatie zijn
  // hiervoor niet bedoeld en een meting hoort ze niet in de weg te zitten.
  const redis = new Redis(app.config.REDIS_URL, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    connectTimeout: 2000,
  })

  let wachtrij: unknown = null
  try {
    await redis.connect()
    await redis.ping()
    onderdelen.push({ naam: 'redis', ok: true, detail: 'antwoordt' })

    const bestanden = new Queue(BESTANDEN, { connection: redis })
    const onderhoud = new Queue(ONDERHOUD, { connection: redis })
    const [wachtend, bezig, mislukt, onderhoudMislukt] = await Promise.all([
      bestanden.getWaitingCount(),
      bestanden.getActiveCount(),
      bestanden.getFailedCount(),
      onderhoud.getFailedCount(),
    ])

    // De oudste wachtende taak zegt of de worker bijblijft; een lange rij die
    // snel doorstroomt is geen probleem, een korte rij van gisteren wel.
    const [oudste] = await bestanden.getWaiting(0, 0)
    const achterstandMs = oudste?.timestamp ? Date.now() - oudste.timestamp : 0

    wachtrij = { wachtend, bezig, mislukt, onderhoudMislukt, achterstandMs }
    onderdelen.push({
      naam: 'worker',
      // Meer dan een kwartier achterstand betekent dat er iets niet draait.
      ok: achterstandMs < 15 * 60_000,
      detail:
        achterstandMs > 0
          ? `oudste taak wacht ${Math.round(achterstandMs / 1000)} seconden`
          : 'niets in de wacht',
    })

    await bestanden.close()
    await onderhoud.close()
  } catch (probleem) {
    onderdelen.push({
      naam: 'redis',
      ok: false,
      detail: probleem instanceof Error ? probleem.message : 'onbereikbaar',
    })
  } finally {
    redis.disconnect()
  }

  try {
    const ruimte = await statfs(app.config.STORAGE_PATH)
    const vrij = ruimte.bavail * ruimte.bsize
    const totaal = ruimte.blocks * ruimte.bsize
    onderdelen.push({
      naam: 'schijf',
      // Onder de vijf procent vrij is het te laat om nog rustig te handelen.
      ok: vrij / totaal > 0.05,
      detail: `${Math.round(vrij / 1e9)} GB vrij van ${Math.round(totaal / 1e9)} GB`,
    })
  } catch {
    onderdelen.push({ naam: 'schijf', ok: false, detail: 'kan de opslag niet lezen' })
  }

  onderdelen.push({
    naam: 'virusscanner',
    ok: true,
    detail: app.config.CLAMAV_HOST ? `ingesteld op ${app.config.CLAMAV_HOST}` : 'niet ingesteld',
  })

  let backup: unknown = null
  try {
    const merkje = await readFile(
      join(app.config.STORAGE_PATH, 'state', 'laatste-backup.json'),
      'utf8',
    )
    const gelezen = JSON.parse(merkje) as { at: string; kilobytes: number }
    const uren = (Date.now() - Date.parse(gelezen.at)) / 3_600_000
    backup = { ...gelezen, hoursAgo: Math.round(uren) }
    onderdelen.push({
      naam: 'backup',
      // Ouder dan anderhalve dag betekent dat de nachtelijke run overslaat.
      ok: uren < 36,
      detail: `laatste ${Math.round(uren)} uur geleden`,
    })
  } catch {
    onderdelen.push({
      naam: 'backup',
      ok: false,
      detail: 'nog geen geslaagde backup gezien',
    })
  }

  return { onderdelen, wachtrij, backup }
}

const status = defineRoute({
  method: 'GET',
  url: '/api/admin/status',
  policy: adminOnly,
  async handler({ app }) {
    const gemeten = await meet(app)
    return { ...gemeten, ok: gemeten.onderdelen.every((deel) => deel.ok) }
  },
})

/** Opslag per gebruiker en de grootste mappen, voor wie ruimte zoekt. */
const opslag = defineRoute({
  method: 'GET',
  url: '/api/admin/opslag',
  policy: adminOnly,
  async handler({ app }) {
    const perGebruiker = await app.db.execute<{
      id: string
      naam: string
      bytes: string
      bestanden: string
      quota: string | null
    }>(sql`
      SELECT u.id, u.display_name AS naam,
             coalesce(sum(v.size), 0)::text AS bytes,
             count(v.id)::text AS bestanden,
             u.quota_bytes::text AS quota
        FROM users u
        LEFT JOIN file_versions v ON v.created_by = u.id
       GROUP BY u.id, u.display_name, u.quota_bytes
       ORDER BY coalesce(sum(v.size), 0) DESC
    `)

    // De grootste mappen op het eerste niveau: dat is waar iemand die ruimte
    // zoekt begint te kijken.
    const perMap = await app.db.execute<{ id: string; naam: string; bytes: string }>(sql`
      WITH RECURSIVE top AS (
        SELECT id, name FROM nodes WHERE parent_id IS NOT NULL AND deleted_at IS NULL
           AND parent_id = (SELECT id FROM nodes WHERE parent_id IS NULL)
      ),
      onder AS (
        SELECT t.id AS wortel, t.id AS knoop FROM top t
        UNION ALL
        SELECT o.wortel, k.id FROM onder o JOIN nodes k ON k.parent_id = o.knoop
         WHERE k.deleted_at IS NULL
      )
      SELECT t.id, t.name AS naam, coalesce(sum(v.size), 0)::text AS bytes
        FROM top t
        LEFT JOIN onder o ON o.wortel = t.id
        LEFT JOIN nodes n ON n.id = o.knoop
        LEFT JOIN file_versions v ON v.id = n.current_version_id
       GROUP BY t.id, t.name
       ORDER BY coalesce(sum(v.size), 0) DESC
       LIMIT 25
    `)

    const [totaal] = await app.db.execute<{ bytes: string; versies: string }>(sql`
      SELECT coalesce(sum(size), 0)::text AS bytes, count(*)::text AS versies FROM file_versions
    `)

    return {
      users: perGebruiker.map((rij) => ({
        id: rij.id,
        name: rij.naam,
        bytes: Number(rij.bytes),
        files: Number(rij.bestanden),
        quota: rij.quota === null ? null : Number(rij.quota),
      })),
      folders: perMap.map((rij) => ({ id: rij.id, name: rij.naam, bytes: Number(rij.bytes) })),
      total: { bytes: Number(totaal?.bytes ?? 0), versions: Number(totaal?.versies ?? 0) },
    }
  },
})

/**
 * De grootste bestanden en de dubbelen.
 *
 * Dubbel wil hier zeggen: dezelfde checksum. Kluis bewaart identieke inhoud al
 * maar een keer op schijf zodra hij via kopieren ontstaat, maar twee mensen die
 * hetzelfde bestand los uploaden krijgen wel twee blobs. Deze lijst laat zien
 * waar dat gebeurt.
 */
const grootstEnDubbel = defineRoute({
  method: 'GET',
  url: '/api/admin/opslag/opvallend',
  query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(25) }),
  policy: adminOnly,
  async handler({ input, app }) {
    const grootste = await app.db.execute<{
      id: string
      naam: string
      bytes: string
      pad: string
    }>(sql`
      WITH RECURSIVE omhoog AS (
        SELECT n.id AS start, n.parent_id, n.name, 0 AS diepte
          FROM nodes n WHERE n.deleted_at IS NULL AND n.kind = 'file'
        UNION ALL
        SELECT o.start, p.parent_id, p.name, o.diepte + 1
          FROM omhoog o JOIN nodes p ON p.id = o.parent_id
      ),
      paden AS (
        SELECT start, string_agg(name, '/' ORDER BY diepte DESC) AS pad
          FROM omhoog GROUP BY start
      )
      SELECT n.id, n.name AS naam, v.size::text AS bytes, paden.pad
        FROM nodes n
        JOIN file_versions v ON v.id = n.current_version_id
        JOIN paden ON paden.start = n.id
       WHERE n.deleted_at IS NULL
       ORDER BY v.size DESC
       LIMIT ${input.query.limit}
    `)

    // Groeperen op checksum en niet ook op opslagsleutel: twee mensen die
    // hetzelfde bestand los uploaden krijgen juist verschillende sleutels, en
    // dat is het geval dat we willen vinden.
    const dubbel = await app.db.execute<{
      checksum: string
      aantal: string
      blobs: string
      bytes: string
      namen: string[]
    }>(sql`
      SELECT v.checksum,
             count(DISTINCT n.id)::text AS aantal,
             count(DISTINCT v.storage_key)::text AS blobs,
             max(v.size)::text AS bytes,
             array_agg(DISTINCT n.name) AS namen
        FROM file_versions v
        JOIN nodes n ON n.id = v.node_id AND n.deleted_at IS NULL
       WHERE v.checksum IS NOT NULL
         AND v.id = n.current_version_id
       GROUP BY v.checksum
      HAVING count(DISTINCT n.id) > 1
       ORDER BY max(v.size) * (count(DISTINCT v.storage_key) - 1) DESC, max(v.size) DESC
       LIMIT ${input.query.limit}
    `)

    return {
      largest: grootste.map((rij) => ({
        id: rij.id,
        name: rij.naam,
        bytes: Number(rij.bytes),
        path: `/${rij.pad}`,
      })),
      duplicates: dubbel.map((rij) => ({
        checksum: rij.checksum,
        count: Number(rij.aantal),
        bytes: Number(rij.bytes),
        names: rij.namen,
        // Wat er werkelijk dubbel op schijf staat. Kopieren binnen Kluis deelt
        // de bytes al, dus dan is er wel dubbele naamgeving maar geen dubbele
        // opslag; dat verschil hoort zichtbaar te zijn.
        wasted: Number(rij.bytes) * (Number(rij.blobs) - 1),
      })),
    }
  },
})


/**
 * De instellingen die zonder herstart te wijzigen zijn.
 *
 * Bewust een korte lijst. Alles wat de applicatie bij het opstarten nodig heeft
 * (adressen, geheimen, verbindingen) blijft in de omgeving staan: dat verandert
 * niet tijdens het draaien, en het in een formulier zetten zou betekenen dat een
 * fout pas bij de volgende herstart blijkt. Wat hier staat is beleid, geen
 * bedrading.
 */
const INSTELBAAR = {
  'prullenbak.dagen': { naam: 'Prullenbak legen na (dagen)', soort: 'getal', min: 1, max: 3650 },
  'versies.aantal': { naam: 'Versies bewaren per bestand', soort: 'getal', min: 1, max: 500 },
  'versies.dagen': { naam: 'Versies bewaren (dagen)', soort: 'getal', min: 1, max: 3650 },
  'delen.maxdagen': { naam: 'Deellink vervalt uiterlijk na (dagen)', soort: 'getal', min: 1, max: 3650 },
} as const

const instellingenLezen = defineRoute({
  method: 'GET',
  url: '/api/admin/instellingen',
  policy: adminOnly,
  async handler({ app }) {
    const { settings } = await import('../db/schema.js')
    const rijen = await app.db.select().from(settings)
    const gezet = new Map(rijen.map((rij) => [rij.key, rij.value]))

    return {
      settings: Object.entries(INSTELBAAR).map(([sleutel, beschrijving]) => ({
        key: sleutel,
        ...beschrijving,
        value: gezet.get(sleutel) ?? null,
        fallback: standaardVoor(sleutel, app.config),
      })),
    }
  },
})

function standaardVoor(sleutel: string, config: { [k: string]: unknown }): number | null {
  const uitOmgeving: Record<string, string> = {
    'prullenbak.dagen': 'TRASH_RETENTION_DAYS',
    'versies.aantal': 'VERSION_RETENTION_COUNT',
    'versies.dagen': 'VERSION_RETENTION_DAYS',
  }
  const naam = uitOmgeving[sleutel]
  const waarde = naam ? config[naam] : null
  return typeof waarde === 'number' ? waarde : null
}

const instellingZetten = defineRoute({
  method: 'PUT',
  url: '/api/admin/instellingen/:key',
  params: z.object({ key: z.enum(Object.keys(INSTELBAAR) as [string, ...string[]]) }),
  body: z.object({ value: z.number().int().nullable() }),
  policy: adminOnly,
  async handler({ input, extra, app, req }) {
    const beschrijving = INSTELBAAR[input.params.key as keyof typeof INSTELBAAR]
    const { settings } = await import('../db/schema.js')

    if (input.body.value === null) {
      await app.db.delete(settings).where(eq(settings.key, input.params.key))
    } else {
      if (input.body.value < beschrijving.min || input.body.value > beschrijving.max) {
        throw badRequest(
          'buiten_bereik',
          `${beschrijving.naam} moet tussen ${beschrijving.min} en ${beschrijving.max} liggen`,
        )
      }
      await app.db
        .insert(settings)
        .values({ key: input.params.key, value: input.body.value })
        .onConflictDoUpdate({ target: settings.key, set: { value: input.body.value } })
    }

    await audit(app.db, req, {
      action: 'settings.changed',
      actorId: extra.user.id,
      detail: { key: input.params.key, value: input.body.value },
    })
    return { ok: true }
  },
})

export const statusRoutes: Route[] = [
  status,
  opslag,
  grootstEnDubbel,
  instellingenLezen,
  instellingZetten,
]
