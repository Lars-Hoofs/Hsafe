/**
 * Welke bestandstypen mogen inline in de browser getoond worden.
 *
 * De lijst is bewust kort en werkt met exacte types, geen prefixen. Alles wat
 * er niet op staat gaat als download de deur uit. HTML en SVG staan er
 * uitdrukkelijk niet op: die voeren script uit. Dat is op de files-origin al
 * afgeschermd, maar een tweede slot kost hier niets.
 */
const INLINE_SAFE = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'application/pdf',
  'text/plain',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'video/ogg',
])

export function canShowInline(mime: string): boolean {
  return INLINE_SAFE.has(mime.split(';')[0]!.trim().toLowerCase())
}

/**
 * Wat we als Content-Type terugsturen. Niet wat de uploader beweerde, tenzij
 * dat op de veilige lijst staat: een verkeerd type laat de browser iets anders
 * doen dan de bedoeling is.
 */
export function serveAs(mime: string): string {
  return canShowInline(mime) ? mime : 'application/octet-stream'
}

/** RFC 5987, voor namen met tekens buiten ASCII. */
export function contentDisposition(kind: 'attachment' | 'inline', filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}
