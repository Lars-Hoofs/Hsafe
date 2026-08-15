import { Queue, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'
import { opruimenAuditLog, opruimenHalveUploads, opruimenSessies } from './files/opruimen.js'
import { verwerkVersie } from './files/process.js'
import { purgeExpiredTrash, pruneVersions } from './files/purge.js'
import { BESTANDEN, ONDERHOUD, VERWERK_VERSIE } from './jobs.js'
import { eq } from 'drizzle-orm'
import { settings } from './db/schema.js'
import { LocalStorage } from './storage/storage.js'

const config = loadConfig()
const { sql, db } = createDb(config.DATABASE_URL, 4)
const storage = new LocalStorage(config.STORAGE_PATH)

const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null })

/**
 * Een instelling uit de database, met de omgeving als vertrekpunt. Zo kan een
 * beheerder het beleid wijzigen zonder de container opnieuw te starten.
 */
async function instelling(sleutel: string, standaard: number): Promise<number> {
  const [rij] = await db.select().from(settings).where(eq(settings.key, sleutel))
  return typeof rij?.value === 'number' ? rij.value : standaard
}

const taken = {
  async 'prullenbak-legen'() {
    // De ingestelde termijn gaat voor op die uit de omgeving, zodat een
    // beheerder hem kan wijzigen zonder de container opnieuw te starten.
    const dagen = await instelling('prullenbak.dagen', config.TRASH_RETENTION_DAYS)
    const resultaat = await purgeExpiredTrash(db, storage, dagen)
    return `${resultaat.nodes} knopen en ${resultaat.blobs} bestanden definitief verwijderd`
  },
  async 'restanten-opruimen'() {
    const uploads = await opruimenHalveUploads(config.STORAGE_PATH)
    const sessies = await opruimenSessies(db)
    const audit = await opruimenAuditLog(db, config.AUDIT_RETENTION_DAYS)
    return `${uploads} halve uploads, ${sessies} sessies en ${audit} auditregels opgeruimd`
  },
  async 'versies-opruimen'() {
    const resultaat = await pruneVersions(
      db,
      storage,
      await instelling('versies.aantal', config.VERSION_RETENTION_COUNT),
      await instelling('versies.dagen', config.VERSION_RETENTION_DAYS),
    )
    return `${resultaat.versions} versies en ${resultaat.blobs} bestanden opgeruimd`
  },
} satisfies Record<string, () => Promise<string>>

type TaakNaam = keyof typeof taken

const onderhoud = new Queue(ONDERHOUD, { connection })

// Elke nacht, met een uur ertussen zodat ze elkaar niet in de weg zitten.
await onderhoud.upsertJobScheduler('prullenbak-legen', { pattern: '0 3 * * *' })
await onderhoud.upsertJobScheduler('versies-opruimen', { pattern: '0 4 * * *' })
await onderhoud.upsertJobScheduler('restanten-opruimen', { pattern: '0 5 * * *' })

const onderhoudWorker = new Worker(
  ONDERHOUD,
  async (job) => {
    const taak = taken[job.name as TaakNaam]
    if (!taak) throw new Error(`onbekende taak: ${job.name}`)
    return taak()
  },
  { connection, concurrency: 1 },
)

// Naverwerking van uploads: tekst indexeren en een voorbeeldplaatje maken.
// Twee tegelijk; meer maakt vooral de geheugenpiek groter.
const bestandenWorker = new Worker(
  BESTANDEN,
  async (job) => {
    if (job.name !== VERWERK_VERSIE) throw new Error(`onbekende taak: ${job.name}`)
    const { versionId } = job.data as { versionId: string }
    const resultaat = await verwerkVersie(db, storage, versionId, {
      clamavHost: config.CLAMAV_HOST,
    })
    return `${versionId}: tekst ${resultaat.indexed ? 'ja' : 'nee'}, voorbeeld ${resultaat.thumbnail ? 'ja' : 'nee'}, scan ${resultaat.scan}`
  },
  { connection, concurrency: 2 },
)

for (const worker of [onderhoudWorker, bestandenWorker]) {
  worker.on('completed', (job, resultaat) => console.error(`${job.name}: ${String(resultaat)}`))
  worker.on('failed', (job, error) =>
    console.error(`${job?.name ?? 'taak'} mislukt: ${error.message}`),
  )
}

console.error('kluis worker gestart')

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void Promise.all([onderhoudWorker.close(), bestandenWorker.close()])
      .then(() => onderhoud.close())
      .then(() => connection.quit())
      .then(() => sql.end())
      .then(() => process.exit(0))
  })
}
