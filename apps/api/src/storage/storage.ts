import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type StoredBlob = {
  key: string
  size: number
  checksum: string
}

/**
 * Bestandsinhoud. Sleutels zijn random UUID's, nooit iets wat van een
 * gebruikersnaam of bestandsnaam afhangt: er is dus geen pad om te traverseren.
 *
 * Een interface met een implementatie, omdat de sleutel-abstractie sowieso
 * nodig is. Een S3-driver komt er pas als iemand hem vraagt.
 */
export interface Storage {
  put(source: Readable): Promise<StoredBlob>
  /** Neemt een bestand over dat al op schijf staat, bijvoorbeeld van de tus-upload. */
  adopt(path: string): Promise<StoredBlob>
  read(key: string, range?: { start: number; end: number }): Readable
  size(key: string): Promise<number>
  remove(key: string): Promise<void>

  /**
   * Voorbeeldplaatjes staan apart van de originelen: ze zijn afgeleid, mogen
   * weggegooid worden en worden opnieuw gemaakt als ze ontbreken.
   */
  putThumbnail(versionId: string, data: Buffer): Promise<void>
  readThumbnail(versionId: string): Readable
  hasThumbnail(versionId: string): Promise<boolean>
}

export class LocalStorage implements Storage {
  private readonly blobs: string
  private readonly thumbs: string

  constructor(root: string) {
    this.blobs = join(resolve(root), 'blobs')
    this.thumbs = join(resolve(root), 'thumbs')
  }

  /**
   * Verdeelt over submappen op de eerste vier tekens van de sleutel, zodat geen
   * enkele map miljoenen entries krijgt.
   */
  private pathFor(key: string): string {
    if (!UUID.test(key)) throw new Error(`Ongeldige opslagsleutel: ${key}`)
    return join(this.blobs, key.slice(0, 2), key.slice(2, 4), key)
  }

  async put(source: Readable): Promise<StoredBlob> {
    const key = randomUUID()
    const path = this.pathFor(key)
    await mkdir(dirname(path), { recursive: true })

    const hash = createHash('sha256')
    let size = 0
    source.on('data', (chunk: Buffer) => {
      hash.update(chunk)
      size += chunk.length
    })
    await pipeline(source, createWriteStream(path))

    return { key, size, checksum: hash.digest('hex') }
  }

  async adopt(path: string): Promise<StoredBlob> {
    const key = randomUUID()
    const target = this.pathFor(key)
    await mkdir(dirname(target), { recursive: true })

    const hash = createHash('sha256')
    let size = 0
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk as Buffer)
      size += (chunk as Buffer).length
    }
    await rename(path, target)

    return { key, size, checksum: hash.digest('hex') }
  }

  read(key: string, range?: { start: number; end: number }): Readable {
    return createReadStream(this.pathFor(key), range)
  }

  async size(key: string): Promise<number> {
    return (await stat(this.pathFor(key))).size
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true })
  }

  private thumbPathFor(versionId: string): string {
    if (!UUID.test(versionId)) throw new Error(`Ongeldige versiesleutel: ${versionId}`)
    return join(this.thumbs, versionId.slice(0, 2), `${versionId}.webp`)
  }

  async putThumbnail(versionId: string, data: Buffer): Promise<void> {
    const path = this.thumbPathFor(versionId)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }

  readThumbnail(versionId: string): Readable {
    return createReadStream(this.thumbPathFor(versionId))
  }

  async hasThumbnail(versionId: string): Promise<boolean> {
    try {
      await stat(this.thumbPathFor(versionId))
      return true
    } catch {
      return false
    }
  }
}
