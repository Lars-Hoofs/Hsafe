import { Queue, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'
import { purgeExpiredTrash, pruneVersions } from './files/purge.js'
import { LocalStorage } from './storage/storage.js'

const config = loadConfig()
const { sql, db } = createDb(config.DATABASE_URL, 4)
const storage = new LocalStorage(config.STORAGE_PATH)

const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null })
const QUEUE = 'onderhoud'

const taken = {
  async 'prullenbak-legen'() {
    const resultaat = await purgeExpiredTrash(db, storage, config.TRASH_RETENTION_DAYS)
    return `${resultaat.nodes} knopen en ${resultaat.blobs} bestanden definitief verwijderd`
  },
  async 'versies-opruimen'() {
    const resultaat = await pruneVersions(
      db,
      storage,
      config.VERSION_RETENTION_COUNT,
      config.VERSION_RETENTION_DAYS,
    )
    return `${resultaat.versions} versies en ${resultaat.blobs} bestanden opgeruimd`
  },
} satisfies Record<string, () => Promise<string>>

type TaakNaam = keyof typeof taken

const queue = new Queue(QUEUE, { connection })

// Elke nacht, met een uur ertussen zodat ze elkaar niet in de weg zitten.
await queue.upsertJobScheduler('prullenbak-legen', { pattern: '0 3 * * *' })
await queue.upsertJobScheduler('versies-opruimen', { pattern: '0 4 * * *' })

const worker = new Worker(
  QUEUE,
  async (job) => {
    const taak = taken[job.name as TaakNaam]
    if (!taak) throw new Error(`onbekende taak: ${job.name}`)
    return taak()
  },
  { connection, concurrency: 1 },
)

worker.on('completed', (job, resultaat) => {
  console.error(`${job.name}: ${String(resultaat)}`)
})
worker.on('failed', (job, error) => {
  console.error(`${job?.name ?? 'taak'} mislukt: ${error.message}`)
})

console.error('kluis worker gestart')

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void worker
      .close()
      .then(() => queue.close())
      .then(() => connection.quit())
      .then(() => sql.end())
      .then(() => process.exit(0))
  })
}
