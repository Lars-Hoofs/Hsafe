import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * 32 bytes, base64url. Ruim boven de geeiste 128 bit entropie en niet afgeleid
 * van enig id. Wordt gebruikt voor sessies, deellinks, uitnodigingen en resets.
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Tokens gaan gehasht de database in, zodat een databaselek geen geldige
 * sessies of deellinks oplevert. SHA-256 volstaat: een token van 256 bit
 * random is niet te brute-forcen, dus een trage hash voegt niets toe.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
