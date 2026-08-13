import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../src/auth/password.js'

describe('wachtwoorden', () => {
  it('hasht met argon2id', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(stored.startsWith('$argon2id$')).toBe(true)
  })

  it('accepteert het juiste wachtwoord en weigert de rest', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true)
    expect(await verifyPassword(stored, 'correct horse battery stapl')).toBe(false)
  })

  it('geeft false bij een onleesbare hash in plaats van te crashen', async () => {
    expect(await verifyPassword('geen-hash', 'wat dan ook')).toBe(false)
  })

  it('geeft per keer een andere hash', async () => {
    const [a, b] = await Promise.all([hashPassword('zelfde'), hashPassword('zelfde')])
    expect(a).not.toBe(b)
  })
})
