import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { users } from '../db/schema.js'
import { forbidden } from '../http/errors.js'

export type Claims = {
  sub: string
  email?: string | undefined
  emailVerified?: boolean | undefined
  name?: string | undefined
}

export type Koppeling =
  | { soort: 'bestaand'; userId: string }
  | { soort: 'gekoppeld'; userId: string }
  | { soort: 'nieuw'; userId: string }

/**
 * Zoekt of maakt de gebruiker die bij deze claims hoort.
 *
 * Volgorde, en die is niet willekeurig:
 *
 *  1. Is dit externe account al aan iemand gekoppeld, dan is die het. Het
 *     e-mailadres doet dan niet meer mee; de koppeling is vastgelegd.
 *  2. Anders zoeken we op e-mailadres, maar alleen als de provider zegt dat hij
 *     dat adres heeft geverifieerd. Zonder die eis kan iemand bij een provider
 *     die dat niet controleert een adres opgeven en zo het account van een
 *     collega overnemen.
 *  3. Bestaat er niemand met dat adres, dan hangt het van de instelling af of
 *     er een account bijkomt. Standaard niet: dan blijft uitnodigen de enige
 *     manier om binnen te komen.
 */
export async function koppelOidcGebruiker(
  db: Db,
  claims: Claims,
  opties: { allowSignup: boolean },
): Promise<Koppeling> {
  const [gekoppeld] = await db
    .select()
    .from(users)
    .where(and(eq(users.authProvider, 'oidc'), eq(users.externalId, claims.sub)))
    .limit(1)

  if (gekoppeld) {
    if (!gekoppeld.isActive) throw forbidden('Dit account is gedeactiveerd')
    return { soort: 'bestaand', userId: gekoppeld.id }
  }

  const adres = claims.email?.toLowerCase()
  if (!adres) throw forbidden('De identity provider gaf geen e-mailadres terug')
  if (claims.emailVerified !== true) {
    throw forbidden('De identity provider heeft dit e-mailadres niet geverifieerd')
  }

  const [bestaand] = await db.select().from(users).where(eq(users.email, adres)).limit(1)
  if (bestaand) {
    if (!bestaand.isActive) throw forbidden('Dit account is gedeactiveerd')

    // Koppelen, maar het wachtwoord laten staan: wie al een wachtwoord had, kan
    // daar mee blijven inloggen als de provider onbereikbaar is.
    await db
      .update(users)
      .set({ authProvider: 'oidc', externalId: claims.sub, updatedAt: new Date() })
      .where(eq(users.id, bestaand.id))
    return { soort: 'gekoppeld', userId: bestaand.id }
  }

  if (!opties.allowSignup) {
    throw forbidden('Dit adres heeft nog geen account. Vraag om een uitnodiging.')
  }

  const [nieuw] = await db
    .insert(users)
    .values({
      email: adres,
      displayName: claims.name ?? adres,
      authProvider: 'oidc',
      externalId: claims.sub,
    })
    .returning()

  return { soort: 'nieuw', userId: nieuw!.id }
}
