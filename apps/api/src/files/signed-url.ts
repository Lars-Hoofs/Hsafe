import { createHmac } from 'node:crypto'
import { safeEqual } from '../auth/tokens.js'

const TTL_SECONDS = 300

export type SignedTarget = {
  versionId: string
  /** Alleen types waarvan inline tonen veilig is krijgen 'inline'. */
  disposition: 'attachment' | 'inline'
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Een kortlevende, ondertekende verwijzing naar bestandsinhoud. Geldig op de
 * files-origin, die geen cookies kent: de link zelf is het bewijs van toegang,
 * en hij vervalt na vijf minuten.
 */
export function signDownload(target: SignedTarget, secret: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + TTL_SECONDS
  const payload = `${target.versionId}.${expires}.${target.disposition}`
  return `${payload}.${sign(payload, secret)}`
}

export function verifyDownload(
  token: string,
  secret: string,
  now = Date.now(),
): SignedTarget | null {
  const parts = token.split('.')
  if (parts.length !== 4) return null

  const [versionId, expires, disposition, signature] = parts as [string, string, string, string]
  if (disposition !== 'attachment' && disposition !== 'inline') return null

  const payload = `${versionId}.${expires}.${disposition}`
  if (!safeEqual(signature, sign(payload, secret))) return null
  if (Number(expires) * 1000 < now) return null

  return { versionId, disposition }
}
