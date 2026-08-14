import { createHmac } from 'node:crypto'
import { safeEqual } from '../auth/tokens.js'

/**
 * Welke bestanden OnlyOffice kan openen, en in welke editor.
 *
 * De lijst is expres kort: precies de formaten waarvan het bewerken werkt.
 * Alles daarbuiten blijft downloaden, want een editor die een bestand opent en
 * vervolgens kapot terugschrijft is erger dan geen editor.
 */
const TYPES: Record<string, 'word' | 'cell' | 'slide'> = {
  docx: 'word',
  doc: 'word',
  odt: 'word',
  rtf: 'word',
  txt: 'word',
  xlsx: 'cell',
  xls: 'cell',
  ods: 'cell',
  csv: 'cell',
  pptx: 'slide',
  ppt: 'slide',
  odp: 'slide',
}

/** Formaten die OnlyOffice wel kan tonen maar niet terugschrijven. */
const ALLEEN_LEZEN = new Set(['doc', 'xls', 'ppt', 'rtf', 'csv', 'txt'])

export function extensieVan(naam: string): string {
  const punt = naam.lastIndexOf('.')
  return punt < 0 ? '' : naam.slice(punt + 1).toLowerCase()
}

export function officeType(naam: string): 'word' | 'cell' | 'slide' | null {
  return TYPES[extensieVan(naam)] ?? null
}

export function bewerkbaar(naam: string): boolean {
  const extensie = extensieVan(naam)
  return extensie in TYPES && !ALLEEN_LEZEN.has(extensie)
}

// --- JWT, alleen wat OnlyOffice ervan gebruikt -------------------------------

const base64url = (waarde: Buffer | string) =>
  Buffer.from(waarde).toString('base64url').replace(/=+$/, '')

/**
 * OnlyOffice ondertekent zijn verzoeken met HS256 en verwacht dat wij dat ook
 * doen. Dat is een handtekening over een json-payload; daar is geen bibliotheek
 * voor nodig, en eentje minder is er eentje minder die je moet vertrouwen.
 */
export function signJwt(payload: object, secret: string): string {
  const kop = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const inhoud = base64url(JSON.stringify(payload))
  const handtekening = createHmac('sha256', secret).update(`${kop}.${inhoud}`).digest('base64url')
  return `${kop}.${inhoud}.${handtekening}`
}

export function verifyJwt(token: string, secret: string): Record<string, unknown> | null {
  const delen = token.split('.')
  if (delen.length !== 3) return null

  const [kop, inhoud, handtekening] = delen as [string, string, string]
  const verwacht = createHmac('sha256', secret).update(`${kop}.${inhoud}`).digest('base64url')
  if (!safeEqual(handtekening, verwacht)) return null

  try {
    const payload = JSON.parse(Buffer.from(inhoud, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >
    const exp = payload.exp
    if (typeof exp === 'number' && exp * 1000 < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

// --- Het terugschrijf-adres --------------------------------------------------

const CALLBACK_TTL_SECONDS = 12 * 60 * 60

/**
 * Het adres waar de Document Server het opgeslagen bestand naartoe stuurt, is
 * onvermijdelijk zonder sessie: de server belt ons, niet de browser. Het token
 * legt daarom vast om welke knoop en welke gebruiker het gaat, en verloopt na
 * een halve dag, zodat een oud bewerkingsvenster niet eeuwig kan blijven
 * terugschrijven.
 */
export function signCallback(
  nodeId: string,
  userId: string,
  secret: string,
  now = Date.now(),
): string {
  const expires = Math.floor(now / 1000) + CALLBACK_TTL_SECONDS
  const payload = `${nodeId}.${userId}.${expires}`
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
}

export function verifyCallback(
  token: string,
  secret: string,
  now = Date.now(),
): { nodeId: string; userId: string } | null {
  const delen = token.split('.')
  if (delen.length !== 4) return null

  const [nodeId, userId, expires, handtekening] = delen as [string, string, string, string]
  const verwacht = createHmac('sha256', secret)
    .update(`${nodeId}.${userId}.${expires}`)
    .digest('base64url')
  if (!safeEqual(handtekening, verwacht)) return null
  if (Number(expires) * 1000 < now) return null

  return { nodeId, userId }
}
