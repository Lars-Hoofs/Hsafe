import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { Storage } from '../storage/storage.js'

const voerUit = promisify(execFile)

/**
 * Een pagina van een gedeelde pdf, als plaatje met de naam van de kijker erover.
 *
 * Waarom een plaatje en niet de pdf zelf: in een pdf is tekst die je eroverheen
 * legt gewoon een laag die eruit te halen is. Een afbeelding is dat niet. Dit
 * houdt niemand tegen die het scherm fotografeert, en dat is ook de bedoeling
 * niet; het maakt zichtbaar wiens exemplaar er rondslingert als er iets
 * uitlekt, en het maakt doorsturen net onhandig genoeg om bewust te zijn.
 *
 * Downloaden staat los hiervan: een link met watermerk geeft de pdf niet meer
 * als bestand mee, alleen als pagina's.
 */
export async function watermerkPagina(
  storage: Storage,
  storageKey: string,
  pagina: number,
  tekst: string,
): Promise<Buffer> {
  const werkmap = await mkdtemp(join(tmpdir(), 'kluis-wm-'))
  try {
    const bron = join(werkmap, 'bron.pdf')
    await pipeline(storage.read(storageKey), createWriteStream(bron))

    // pdftoppm rendert de pagina; -r 110 geeft een leesbare maat zonder dat
    // elke pagina een megabyte wordt.
    await voerUit('pdftoppm', [
      '-png',
      '-r',
      '110',
      '-f',
      String(pagina),
      '-l',
      String(pagina),
      '-singlefile',
      bron,
      join(werkmap, 'pagina'),
    ])

    const plaatje = sharp(await readFile(join(werkmap, 'pagina.png')))
    const { width = 1000, height = 1400 } = await plaatje.metadata()

    return plaatje
      .composite([{ input: Buffer.from(overlay(width, height, tekst)), top: 0, left: 0 }])
      .png()
      .toBuffer()
  } finally {
    await rm(werkmap, { recursive: true, force: true })
  }
}

/** Hoeveel pagina's de pdf heeft; de deelpagina bladert daar doorheen. */
export async function paginas(storage: Storage, storageKey: string): Promise<number> {
  const werkmap = await mkdtemp(join(tmpdir(), 'kluis-wm-'))
  try {
    const bron = join(werkmap, 'bron.pdf')
    await pipeline(storage.read(storageKey), createWriteStream(bron))

    const { stdout } = await voerUit('pdfinfo', [bron])
    const gevonden = /^Pages:\s+(\d+)$/m.exec(stdout)
    return gevonden ? Number(gevonden[1]) : 1
  } finally {
    await rm(werkmap, { recursive: true, force: true })
  }
}

/** Diagonale herhaalde tekst, licht genoeg om de pagina leesbaar te houden. */
function overlay(breedte: number, hoogte: number, tekst: string): string {
  const veilig = tekst.replace(/[<>&"']/g, '')
  const regels: string[] = []

  for (let y = -hoogte; y < hoogte * 2; y += 190) {
    for (let x = -breedte; x < breedte * 2; x += 520) {
      regels.push(
        `<text x="${x}" y="${y}" transform="rotate(-30 ${x} ${y})" ` +
          `font-family="sans-serif" font-size="26" fill="#1a1a1a" fill-opacity="0.13">${veilig}</text>`,
      )
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${breedte}" height="${hoogte}">${regels.join('')}</svg>`
}
