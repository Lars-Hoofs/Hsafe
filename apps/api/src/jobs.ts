import { Queue } from 'bullmq'
import { Redis } from 'ioredis'

export const BESTANDEN = 'bestanden'
export const ONDERHOUD = 'onderhoud'

/** Naverwerking van een upload: tekst indexeren, voorbeeldplaatje maken, scannen. */
export const VERWERK_VERSIE = 'versie-verwerken'

export interface Jobs {
  verwerkVersie(versionId: string): Promise<void>
  close(): Promise<void>
}

/**
 * De api zet werk klaar, de worker doet het. Mislukt het klaarzetten, dan is
 * dat geen reden om de upload te laten mislukken: het bestand staat er al, en
 * zonder index is het alleen nog niet doorzoekbaar.
 */
export function createJobs(redisUrl: string, log: (message: string) => void): Jobs {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true })
  const queue = new Queue(BESTANDEN, { connection })

  return {
    async verwerkVersie(versionId) {
      try {
        await queue.add(VERWERK_VERSIE, { versionId }, { removeOnComplete: 100, attempts: 3 })
      } catch (error) {
        log(`versie ${versionId} niet in de wachtrij gezet: ${String(error)}`)
      }
    },
    async close() {
      await queue.close()
      connection.disconnect()
    },
  }
}
