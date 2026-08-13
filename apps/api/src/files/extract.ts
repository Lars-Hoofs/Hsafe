import { spawn } from 'node:child_process'
import { unzipSync } from 'fflate'

/** Meer tekst dan dit indexeren levert niets op en kost geheugen. */
const MAX_TEKST = 1_000_000

const PLATTE_TEKST = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
  'application/xml',
  'text/xml',
])

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export function canExtract(mime: string): boolean {
  const type = mime.split(';')[0]!.trim().toLowerCase()
  return PLATTE_TEKST.has(type) || type === 'application/pdf' || type === DOCX
}

/**
 * Haalt doorzoekbare tekst uit een bestand. Geeft null als het type niet
 * ondersteund wordt of als er niets uit komt.
 *
 * Voor PDF gebruiken we pdftotext uit poppler, dat in de container zit. Dat is
 * een los proces dat op zichzelf al een zandbak vormt: het krijgt de bytes op
 * stdin en kan niets terugschrijven.
 */
export async function extractText(buffer: Buffer, mime: string): Promise<string | null> {
  const type = mime.split(';')[0]!.trim().toLowerCase()

  if (PLATTE_TEKST.has(type)) return schoon(buffer.subarray(0, MAX_TEKST).toString('utf8'))
  if (type === 'application/pdf') return extractPdf(buffer)
  if (type === DOCX) return extractDocx(buffer)
  return null
}

function extractPdf(buffer: Buffer): Promise<string | null> {
  return new Promise((resolve) => {
    const proces = spawn('pdftotext', ['-q', '-l', '50', '-', '-'], { timeout: 30_000 })
    const stukken: Buffer[] = []
    let lengte = 0

    proces.stdout.on('data', (stuk: Buffer) => {
      if (lengte >= MAX_TEKST) return
      stukken.push(stuk)
      lengte += stuk.length
    })
    // Een pdf die pdftotext niet aankan (versleuteld, kapot, alleen scans)
    // levert geen tekst op. Dat is geen fout in de upload.
    proces.on('error', () => resolve(null))
    proces.on('close', (code) => {
      resolve(
        code === 0 ? schoon(Buffer.concat(stukken).toString('utf8').slice(0, MAX_TEKST)) : null,
      )
    })

    proces.stdin.on('error', () => resolve(null))
    proces.stdin.end(buffer)
  })
}

function extractDocx(buffer: Buffer): string | null {
  try {
    const bestanden = unzipSync(new Uint8Array(buffer), {
      filter: (f) => f.name === 'word/document.xml',
    })
    const xml = bestanden['word/document.xml']
    if (!xml) return null

    const tekst = Buffer.from(xml)
      .toString('utf8')
      .replace(/<w:p[ >]/g, '\n<w:p ')
      .replace(/<[^>]+>/g, '')
    return schoon(tekst.slice(0, MAX_TEKST))
  } catch {
    return null
  }
}

function schoon(tekst: string): string | null {
  // Null-bytes kunnen niet in een Postgres-tekstkolom, en witruimte-oerwoud
  // maakt de index alleen maar groter.
  const opgeschoond = tekst
    .split('\u0000')
    .join(' ')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .trim()
  return opgeschoond === '' ? null : opgeschoond
}
