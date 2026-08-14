import { createHmac, randomBytes } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import { safeEqual } from './tokens.js'

const UITGEVER = 'Kluis'

export function newSecret(): string {
  return new Secret({ size: 20 }).base32
}

export function otpauthUri(secret: string, account: string): string {
  return new TOTP({
    issuer: UITGEVER,
    label: account,
    secret: Secret.fromBase32(secret),
  }).toString()
}

/**
 * Een venster van een stap voor en na, zodat een klok die een halve minuut
 * verloopt geen probleem is. Groter maken vergroot het aantal codes dat op
 * enig moment geldig is, en dus wat een aanvaller kan raden.
 */
export function verifyTotp(secret: string, code: string): boolean {
  const opgeschoond = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(opgeschoond)) return false

  const totp = new TOTP({ issuer: UITGEVER, secret: Secret.fromBase32(secret) })
  return totp.validate({ token: opgeschoond, window: 1 }) !== null
}

/** Tien codes van tien tekens, om binnen te komen als het toestel weg is. */
export function newRecoveryCodes(): string[] {
  const alfabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 10 }, () => {
    const bytes = randomBytes(10)
    return Array.from(bytes, (byte) => alfabet[byte % alfabet.length]).join('')
  })
}

export function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * Een sessie die nog niet af is: het wachtwoord klopte, de tweede stap staat
 * open. Kortlevend, ondertekend, en niet inwisselbaar voor iets anders dan
 * deze ene inlogpoging.
 */
export function signChallenge(userId: string, secret: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + 300
  const payload = `${userId}.${expires}`
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
}

export function verifyChallenge(
  challenge: string,
  secret: string,
  now = Date.now(),
): string | null {
  const parts = challenge.split('.')
  if (parts.length !== 3) return null

  const [userId, expires, signature] = parts as [string, string, string]
  if (Number(expires) * 1000 < now) return null

  const verwacht = createHmac('sha256', secret).update(`${userId}.${expires}`).digest('base64url')
  return safeEqual(signature, verwacht) ? userId : null
}
