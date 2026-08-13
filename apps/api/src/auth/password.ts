import { hash, verify } from '@node-rs/argon2'

// OWASP-richtlijn voor Argon2id: 19 MiB geheugen, 2 iteraties, 1 thread.
// @node-rs/argon2 gebruikt Argon2id als standaardvariant; de enum importeren
// kan niet met verbatimModuleSyntax, dus dat borgen we met een test die
// controleert dat de hash met $argon2id$ begint.
const OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS)
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password, OPTIONS)
  } catch {
    // Een onleesbare hash is geen match, geen crash. Dit is de enige plek waar
    // we een fout wegslikken, en alleen omdat "ongeldige hash" en "verkeerd
    // wachtwoord" voor de aanroeper hetzelfde betekenen.
    return false
  }
}
