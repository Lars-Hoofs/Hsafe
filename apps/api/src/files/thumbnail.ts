import { spawn } from 'node:child_process'
import sharp from 'sharp'

export const THUMBNAIL_BREEDTE = 320

const AFBEELDINGEN = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/tiff',
])

export function canThumbnail(mime: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase()
  return AFBEELDINGEN.has(type) || type === 'application/pdf'
}

/**
 * Maakt een klein voorbeeldplaatje. Altijd webp, altijd opnieuw gecodeerd:
 * wat eruit komt is ons eigen plaatje en niet de bytes van de uploader, dus
 * het kan zonder bezwaar inline getoond worden.
 */
export async function makeThumbnail(buffer: Buffer, mime: string): Promise<Buffer | null> {
  const type = mime.split(';')[0]!.trim().toLowerCase()
  const bron = type === 'application/pdf' ? await pdfEersteBladzijde(buffer) : buffer
  if (!bron) return null

  try {
    return await sharp(bron, { limitInputPixels: 100_000_000 })
      .rotate()
      .resize({ width: THUMBNAIL_BREEDTE, withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer()
  } catch {
    // Een kapotte of onbegrijpelijke afbeelding krijgt geen voorbeeld. Het
    // bestand zelf blijft gewoon te downloaden.
    return null
  }
}

function pdfEersteBladzijde(buffer: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const proces = spawn('pdftoppm', ['-png', '-f', '1', '-l', '1', '-r', '72', '-'], {
      timeout: 30_000,
    })
    const stukken: Buffer[] = []

    proces.stdout.on('data', (stuk: Buffer) => stukken.push(stuk))
    proces.on('error', () => resolve(null))
    proces.on('close', (code) =>
      resolve(code === 0 && stukken.length ? Buffer.concat(stukken) : null),
    )

    proces.stdin.on('error', () => resolve(null))
    proces.stdin.end(buffer)
  })
}
