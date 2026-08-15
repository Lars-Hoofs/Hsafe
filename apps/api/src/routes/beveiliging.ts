import { createHmac } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import type { FastifyRequest } from 'fastify'
import { verifyPassword } from '../auth/password.js'
import { createSession, SESSION_COOKIE } from '../auth/session.js'
import { safeEqual } from '../auth/tokens.js'
import { sessionCookieOptions } from './auth.js'
import { adminOnly, anyone, loggedIn, onNode } from '../authz/policies.js'
import type { Db } from '../db/client.js'
import {
  loginNetworks,
  nodes,
  passkeys,
  sessions,
  users,
  webauthnChallenges,
} from '../db/schema.js'
import { badRequest, forbidden, notFound, unauthorized } from '../http/errors.js'
import { defineRoute, type AppContext, type Route } from '../http/route.js'

/** Sessies van deze gebruiker, met de huidige eruit gelicht. */
const mijnSessies = defineRoute({
  method: 'GET',
  url: '/api/account/sessies',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select({
        id: sessions.id,
        ip: sessions.ip,
        userAgent: sessions.userAgent,
        label: sessions.label,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, extra.user.id), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastSeenAt))

    return {
      sessions: rijen.map((rij) => ({ ...rij, current: rij.id === extra.sessionId })),
    }
  },
})

const trekSessieIn = defineRoute({
  method: 'DELETE',
  url: '/api/account/sessies/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const weg = await app.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.id, input.params.id),
          eq(sessions.userId, extra.user.id),
          isNull(sessions.revokedAt),
        ),
      )
      .returning({ id: sessions.id })
    if (!weg.length) throw notFound()

    await audit(app.db, req, {
      action: 'session.revoked',
      actorId: extra.user.id,
      detail: { session: input.params.id, self: input.params.id === extra.sessionId },
    })
    return { ok: true }
  },
})

/**
 * Vanaf welke adressen dit account mag inloggen.
 *
 * Per account en niet globaal: een tikfout in een masker sluit dan hooguit een
 * account buiten, en een andere beheerder kan het weer openzetten. Globaal zou
 * dezelfde tikfout de hele installatie dichtdoen.
 */
const netwerken = defineRoute({
  method: 'GET',
  url: '/api/account/netwerken',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select()
      .from(loginNetworks)
      .where(eq(loginNetworks.userId, extra.user.id))
      .orderBy(loginNetworks.cidr)
    return { networks: rijen }
  },
})

const voegNetwerkToe = defineRoute({
  method: 'POST',
  url: '/api/account/netwerken',
  body: z.object({ cidr: z.string().min(7).max(50), note: z.string().max(200).default('') }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const [adres, masker] = input.body.cidr.split('/')
    if (!adres || (!isIPv4(adres) && !isIPv6(adres))) {
      throw badRequest('geen_adres', 'Dat is geen geldig adres')
    }
    if (masker !== undefined && !/^\d{1,3}$/.test(masker)) {
      throw badRequest('geen_masker', 'Het masker klopt niet')
    }

    // Jezelf buitensluiten met het adres waar je nu vandaan komt is bijna
    // altijd een vergissing, en de gevolgen merk je pas bij de volgende keer
    // inloggen. Vandaar deze controle vooraf.
    const bestaand = await app.db
      .select()
      .from(loginNetworks)
      .where(eq(loginNetworks.userId, extra.user.id))
    const straksToegestaan = [...bestaand.map((rij) => rij.cidr), input.body.cidr]
    if (!(await binnenBereik(app.db, req.ip, straksToegestaan))) {
      throw badRequest(
        'sluit_jezelf_buiten',
        `Je huidige adres (${req.ip}) valt hier niet onder; voeg dat eerst toe`,
      )
    }

    const [rij] = await app.db
      .insert(loginNetworks)
      .values({ userId: extra.user.id, cidr: input.body.cidr, note: input.body.note })
      .onConflictDoNothing()
      .returning()

    await audit(app.db, req, {
      action: 'login.network.added',
      actorId: extra.user.id,
      detail: { cidr: input.body.cidr },
    })
    return { network: rij }
  },
})

const wisNetwerk = defineRoute({
  method: 'DELETE',
  url: '/api/account/netwerken/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app }) {
    const weg = await app.db
      .delete(loginNetworks)
      .where(and(eq(loginNetworks.id, input.params.id), eq(loginNetworks.userId, extra.user.id)))
      .returning({ id: loginNetworks.id })
    if (!weg.length) throw notFound()
    return { ok: true }
  },
})

/**
 * Valt dit adres binnen wat er voor deze gebruiker is toegestaan?
 *
 * Postgres kan dit met het cidr-type zelf, en beter dan wij: subnetrekenen met
 * de hand is een klassieke bron van fouten, zeker bij ipv6.
 */
export async function binnenBereik(db: Db, ip: string, reeksen: string[]): Promise<boolean> {
  if (!reeksen.length) return true
  const [rij] = await db.execute<{ mag: boolean }>(sql`
    SELECT bool_or(${ip}::inet <<= reeks::cidr) AS mag
      FROM unnest(${sql.param(reeksen)}::text[]) AS reeks
  `)
  return rij?.mag === true
}

/** Mag deze gebruiker vanaf dit adres inloggen? Geen reeksen betekent overal. */
export async function magVanafAdres(db: Db, userId: string, ip: string): Promise<boolean> {
  const reeksen = await db
    .select({ cidr: loginNetworks.cidr })
    .from(loginNetworks)
    .where(eq(loginNetworks.userId, userId))
  return binnenBereik(
    db,
    ip,
    reeksen.map((rij) => rij.cidr),
  )
}

/**
 * De vorm van wat de browser teruggeeft.
 *
 * Uitgeschreven en niet als losse cast: dit is invoer van buiten, en de vorm
 * hoort aan de grens getoetst te worden. De inhoud van de velden controleert
 * de bibliotheek; wij controleren dat de velden er zijn.
 */
const b64 = z.string().max(20_000)

const registratieAntwoord = z.object({
  id: z.string().max(1000),
  rawId: z.string().max(1000),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).loose(),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  response: z.object({
    clientDataJSON: b64,
    attestationObject: b64,
    authenticatorData: b64.optional(),
    transports: z.array(z.enum(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'])).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: b64.optional(),
  }),
})

const aanmeldAntwoord = z.object({
  id: z.string().max(1000),
  rawId: z.string().max(1000),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).loose(),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  response: z.object({
    clientDataJSON: b64,
    authenticatorData: b64,
    signature: b64,
    userHandle: b64.optional(),
  }),
})

const rpNaam = 'Kluis'
const rpId = (origin: string) => new URL(origin).hostname

/** De passkeys van deze gebruiker. */
const mijnPasskeys = defineRoute({
  method: 'GET',
  url: '/api/account/passkeys',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rijen = await app.db
      .select({
        id: passkeys.id,
        name: passkeys.name,
        createdAt: passkeys.createdAt,
        lastUsedAt: passkeys.lastUsedAt,
      })
      .from(passkeys)
      .where(eq(passkeys.userId, extra.user.id))
      .orderBy(desc(passkeys.createdAt))
    return { passkeys: rijen }
  },
})

async function bewaarUitdaging(
  db: Db,
  challenge: string,
  userId: string | null,
  soort: 'registratie' | 'aanmelden',
) {
  await db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, new Date()))
  await db
    .insert(webauthnChallenges)
    .values({ challenge, userId, soort, expiresAt: new Date(Date.now() + 300_000) })
}

/**
 * Haalt een uitdaging op en verwijdert hem meteen. Eenmalig gebruik is het
 * hele punt: een uitdaging die twee keer werkt, is een antwoord dat herhaald
 * kan worden.
 */
async function neemUitdaging(db: Db, challenge: string, soort: 'registratie' | 'aanmelden') {
  const [rij] = await db
    .delete(webauthnChallenges)
    .where(and(eq(webauthnChallenges.challenge, challenge), eq(webauthnChallenges.soort, soort)))
    .returning()
  if (!rij || rij.expiresAt.getTime() < Date.now()) throw unauthorized('De uitdaging is verlopen')
  return rij
}

const beginRegistratie = defineRoute({
  method: 'POST',
  url: '/api/account/passkeys/begin',
  policy: loggedIn,
  async handler({ extra, app }) {
    const bestaand = await app.db
      .select({ credentialId: passkeys.credentialId })
      .from(passkeys)
      .where(eq(passkeys.userId, extra.user.id))

    const opties = await generateRegistrationOptions({
      rpName: rpNaam,
      rpID: rpId(app.config.APP_ORIGIN),
      userName: extra.user.email,
      userDisplayName: extra.user.displayName,
      attestationType: 'none',
      // Een sleutel die er al is niet nog een keer aanbieden.
      excludeCredentials: bestaand.map((rij) => ({ id: rij.credentialId })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    })

    await bewaarUitdaging(app.db, opties.challenge, extra.user.id, 'registratie')
    return { options: opties }
  },
})

const rondRegistratieAf = defineRoute({
  method: 'POST',
  url: '/api/account/passkeys',
  body: z.object({
    response: registratieAntwoord,
    challenge: z.string().max(500),
    name: z.string().max(80).default('Passkey'),
  }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const uitdaging = await neemUitdaging(app.db, input.body.challenge, 'registratie')
    if (uitdaging.userId !== extra.user.id) throw unauthorized()

    const uitkomst = await verifyRegistrationResponse({
      response: input.body.response,
      expectedChallenge: input.body.challenge,
      expectedOrigin: app.config.APP_ORIGIN,
      expectedRPID: rpId(app.config.APP_ORIGIN),
    })

    if (!uitkomst.verified || !uitkomst.registrationInfo) {
      throw badRequest('niet_geldig', 'Deze passkey kon niet gecontroleerd worden')
    }

    const { credential } = uitkomst.registrationInfo
    await app.db.insert(passkeys).values({
      userId: extra.user.id,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: (credential.transports ?? []).join(','),
      name: input.body.name,
    })

    await audit(app.db, req, {
      action: 'passkey.added',
      actorId: extra.user.id,
      detail: { name: input.body.name },
    })
    return { ok: true }
  },
})

const wisPasskey = defineRoute({
  method: 'DELETE',
  url: '/api/account/passkeys/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const weg = await app.db
      .delete(passkeys)
      .where(and(eq(passkeys.id, input.params.id), eq(passkeys.userId, extra.user.id)))
      .returning({ name: passkeys.name })
    if (!weg.length) throw notFound()

    await audit(app.db, req, {
      action: 'passkey.removed',
      actorId: extra.user.id,
      detail: { name: weg[0]!.name },
    })
    return { ok: true }
  },
})

const beginAanmelden = defineRoute({
  method: 'POST',
  url: '/api/auth/passkey/begin',
  policy: anyone,
  rateLimit: { max: 30, timeWindow: '5 minutes' },
  async handler({ app }) {
    // Geen gebruikersnaam vooraf: de sleutel zelf zegt straks wie het is. Dat
    // scheelt ook een manier om te ontdekken welke adressen bestaan.
    const opties = await generateAuthenticationOptions({
      rpID: rpId(app.config.APP_ORIGIN),
      userVerification: 'preferred',
    })
    await bewaarUitdaging(app.db, opties.challenge, null, 'aanmelden')
    return { options: opties }
  },
})

const rondAanmeldenAf = defineRoute({
  method: 'POST',
  url: '/api/auth/passkey',
  body: z.object({
    response: aanmeldAntwoord,
    challenge: z.string().max(500),
  }),
  policy: anyone,
  rateLimit: { max: 30, timeWindow: '5 minutes' },
  async handler({ input, app, req, reply }) {
    await neemUitdaging(app.db, input.body.challenge, 'aanmelden')

    const [sleutel] = await app.db
      .select()
      .from(passkeys)
      .where(eq(passkeys.credentialId, input.body.response.id))
    if (!sleutel) throw unauthorized('Deze passkey is hier niet bekend')

    const uitkomst = await verifyAuthenticationResponse({
      response: input.body.response,
      expectedChallenge: input.body.challenge,
      expectedOrigin: app.config.APP_ORIGIN,
      expectedRPID: rpId(app.config.APP_ORIGIN),
      credential: {
        id: sleutel.credentialId,
        publicKey: new Uint8Array(Buffer.from(sleutel.publicKey, 'base64url')),
        counter: sleutel.counter,
        transports: sleutel.transports
          ? (sleutel.transports.split(',') as ('usb' | 'nfc' | 'ble' | 'internal')[])
          : undefined,
      },
    })

    if (!uitkomst.verified) throw unauthorized('Deze passkey klopt niet')

    // De teller hoort op te lopen. Blijft hij staan of gaat hij omlaag, dan is
    // er een tweede exemplaar van deze sleutel in omloop.
    const nieuweTeller = uitkomst.authenticationInfo.newCounter
    if (sleutel.counter > 0 && nieuweTeller <= sleutel.counter) {
      await audit(app.db, req, {
        action: 'passkey.counter.suspect',
        actorId: sleutel.userId,
        detail: { was: sleutel.counter, werd: nieuweTeller },
      })
      throw unauthorized('Deze passkey lijkt gekopieerd en is geblokkeerd')
    }

    const [gebruiker] = await app.db.select().from(users).where(eq(users.id, sleutel.userId))
    if (!gebruiker?.isActive) throw unauthorized()
    if (!(await magVanafAdres(app.db, gebruiker.id, req.ip))) {
      throw forbidden('Van dit adres mag je niet inloggen')
    }

    await app.db
      .update(passkeys)
      .set({ counter: nieuweTeller, lastUsedAt: new Date() })
      .where(eq(passkeys.id, sleutel.id))

    const { token, expiresAt } = await createSession(app.db, gebruiker.id, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt))
    await audit(app.db, req, {
      action: 'auth.login.passkey',
      actorId: gebruiker.id,
      detail: { passkey: sleutel.id },
    })

    return {
      user: {
        id: gebruiker.id,
        email: gebruiker.email,
        displayName: gebruiker.displayName,
        isAdmin: gebruiker.isAdmin,
        totpEnabled: gebruiker.totpEnabled,
      },
    }
  },
})

/**
 * Een bewaartermijn op een map: hierbinnen kan er niets weg, ook niet door een
 * beheerder. Dat laatste is het punt; een bewaarplicht die de beheerder kan
 * omzeilen stelt tegenover een auditor niets voor.
 *
 * Verlengen mag, inkorten niet. Anders is het geen termijn maar een suggestie.
 */
const zetBewaartermijn = defineRoute({
  method: 'PUT',
  url: '/api/nodes/:id/bewaartermijn',
  params: z.object({ id: z.guid() }),
  body: z.object({ until: z.iso.datetime() }),
  policy: onNode('manager', (input: { params: { id: string } }) => input.params.id),
  async handler({ input, extra, app, req }) {
    const tot = new Date(input.body.until)
    if (tot.getTime() < Date.now()) {
      throw badRequest('verleden', 'Een bewaartermijn loopt vooruit, niet achteruit')
    }
    if (extra.node.retainUntil && tot < extra.node.retainUntil) {
      throw forbidden('Een bewaartermijn kan wel verlengd worden, niet ingekort')
    }

    await app.db.update(nodes).set({ retainUntil: tot }).where(eq(nodes.id, extra.node.id))
    await audit(app.db, req, {
      action: 'node.retention.set',
      actorId: extra.user.id,
      nodeId: extra.node.id,
      detail: { until: tot.toISOString() },
    })
    return { until: tot }
  },
})

/**
 * Deellinks die ruimer staan dan verstandig is.
 *
 * Niet omdat elke ruime link fout is, maar omdat niemand ze na een half jaar
 * nog uit zichzelf nakijkt. Dit is de lijst die je een keer per kwartaal langs
 * wilt lopen.
 */
const ruimeLinks = defineRoute({
  method: 'GET',
  url: '/api/admin/ruime-links',
  policy: adminOnly,
  async handler({ app }) {
    const rijen = await app.db.execute<{
      id: string
      naam: string
      maker: string | null
      created_at: Date
      downloads: number
      redenen: string[]
      diepte: number
    }>(sql`
      WITH RECURSIVE omhoog AS (
        SELECT s.id AS share, n.id AS knoop, n.parent_id, 0 AS diepte
          FROM share_links s JOIN nodes n ON n.id = s.node_id
         WHERE s.revoked_at IS NULL
        UNION ALL
        SELECT o.share, p.id, p.parent_id, o.diepte + 1
          FROM omhoog o JOIN nodes p ON p.id = o.parent_id
      ),
      diepte AS (SELECT share, max(diepte) AS diepte FROM omhoog GROUP BY share)
      SELECT s.id, n.name AS naam, u.display_name AS maker, s.created_at, s.downloads,
             d.diepte,
             array_remove(ARRAY[
               CASE WHEN s.expires_at IS NULL THEN 'geen vervaldatum' END,
               CASE WHEN s.password_hash IS NULL THEN 'geen wachtwoord' END,
               CASE WHEN s.max_downloads IS NULL AND s.max_visitors IS NULL
                    THEN 'geen limiet' END,
               CASE WHEN d.diepte <= 1 THEN 'hoog in de boom' END,
               CASE WHEN s.level = 'editor' AND s.upload_only = false
                    THEN 'bezoekers mogen schrijven' END,
               CASE WHEN s.created_at < now() - interval '180 days'
                    THEN 'ouder dan een half jaar' END
             ], NULL) AS redenen
        FROM share_links s
        JOIN nodes n ON n.id = s.node_id
        JOIN diepte d ON d.share = s.id
        LEFT JOIN users u ON u.id = s.created_by
       WHERE s.revoked_at IS NULL AND n.deleted_at IS NULL
       ORDER BY s.created_at
    `)

    // Een enkele reden is normaal; drie tegelijk is een link die je wilt zien.
    const opvallend = rijen.filter((rij) => rij.redenen.length >= 3)
    return {
      links: opvallend.map((rij) => ({
        id: rij.id,
        name: rij.naam,
        creator: rij.maker,
        createdAt: rij.created_at,
        downloads: rij.downloads,
        reasons: rij.redenen,
      })),
      checked: rijen.length,
    }
  },
})


/**
 * Een mail bij iets wat je hoort te merken.
 *
 * Bewust niet in de weg: mislukt de mail, dan gaat de handeling gewoon door en
 * blijft het in het log staan. Anders zou een haperende mailserver betekenen
 * dat niemand meer zijn wachtwoord kan wijzigen.
 */
export async function meldAanGebruiker(
  app: AppContext,
  req: FastifyRequest,
  userId: string,
  onderwerp: string,
  tekst: string,
): Promise<void> {
  const [gebruiker] = await app.db.select().from(users).where(eq(users.id, userId))
  if (!gebruiker) return

  try {
    await app.mailer.send({
      to: gebruiker.email,
      subject: onderwerp,
      text: `${tekst}\n\nDit gebeurde vanaf ${req.ip}.\nWas jij dit niet? Wijzig dan meteen je wachtwoord en trek je sessies in.`,
    })
  } catch (probleem) {
    req.log.warn({ err: probleem, user: userId }, 'beveiligingsmelding mislukt')
  }
}

/**
 * Bevestigen met je wachtwoord, voor iets wat je niet per ongeluk wilt doen.
 *
 * Levert een kortlevend bewijs op dat een zware route kan eisen. Zo hoeft die
 * route zelf niet met wachtwoorden om te gaan, en werkt hetzelfde bewijs voor
 * elke handeling die erom vraagt.
 */
const HERBEVESTIGING_SECONDEN = 300

export function tekenHerbevestiging(userId: string, secret: string, now = Date.now()): string {
  const tot = Math.floor(now / 1000) + HERBEVESTIGING_SECONDEN
  const inhoud = `${userId}.${tot}`
  return `${inhoud}.${createHmac('sha256', secret).update(inhoud).digest('base64url')}`
}

export function toetsHerbevestiging(
  bewijs: string | undefined,
  userId: string,
  secret: string,
  now = Date.now(),
): boolean {
  if (!bewijs) return false
  const delen = bewijs.split('.')
  if (delen.length !== 3) return false

  const [wie, tot, handtekening] = delen as [string, string, string]
  if (wie !== userId) return false
  if (Number(tot) * 1000 < now) return false
  return safeEqual(handtekening, createHmac('sha256', secret).update(`${wie}.${tot}`).digest('base64url'))
}

const herbevestig = defineRoute({
  method: 'POST',
  url: '/api/account/herbevestigen',
  body: z.object({ password: z.string().max(1024) }),
  rateLimit: { max: 10, timeWindow: '5 minutes' },
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const [gebruiker] = await app.db.select().from(users).where(eq(users.id, extra.user.id))
    if (!gebruiker?.passwordHash) {
      throw badRequest('geen_wachtwoord', 'Dit account heeft geen wachtwoord om mee te bevestigen')
    }
    if (!(await verifyPassword(gebruiker.passwordHash, input.body.password))) {
      await audit(app.db, req, {
        action: 'account.reconfirm.failed',
        actorId: extra.user.id,
        detail: {},
      })
      throw unauthorized('Onjuist wachtwoord')
    }

    return {
      proof: tekenHerbevestiging(extra.user.id, app.config.SESSION_SECRET),
      validForSeconds: HERBEVESTIGING_SECONDEN,
    }
  },
})

/**
 * Het audit log als csv, om het buiten Kluis te bewaren of aan een auditor te
 * geven. Bewust csv en geen json: dit gaat naar een spreadsheet, niet naar een
 * ander programma.
 */
const exporteerLog = defineRoute({
  method: 'GET',
  url: '/api/admin/audit/export',
  query: z.object({
    van: z.iso.date().optional(),
    tot: z.iso.date().optional(),
    proof: z.string().max(500).optional(),
  }),
  policy: adminOnly,
  async handler({ input, extra, app, req, reply }) {
    // Het hele log meenemen is een handeling met gewicht: het bevat wie wat
    // wanneer deed met welke bestanden.
    if (!toetsHerbevestiging(input.query.proof, extra.user.id, app.config.SESSION_SECRET)) {
      throw forbidden('Bevestig eerst met je wachtwoord')
    }

    const rijen = await app.db.execute<{
      at: string
      action: string
      actor: string | null
      ip: string | null
      naam: string | null
      detail: unknown
    }>(sql`
      SELECT a.at, a.action, u.display_name AS actor, host(a.actor_ip) AS ip,
             n.name AS naam, a.detail
        FROM audit_log a
        LEFT JOIN users u ON u.id = a.actor_id
        LEFT JOIN nodes n ON n.id = a.node_id
       WHERE (${input.query.van ?? null}::date IS NULL OR a.at >= ${input.query.van ?? null}::date)
         AND (${input.query.tot ?? null}::date IS NULL OR a.at < ${input.query.tot ?? null}::date + 1)
       ORDER BY a.at
    `)

    const veld = (waarde: unknown) => {
      const tekst = waarde === null || waarde === undefined ? '' : String(waarde)
      // Een veld dat met = of + begint wordt in een spreadsheet een formule.
      const veilig = /^[=+\-@]/.test(tekst) ? `'${tekst}` : tekst
      return `"${veilig.replace(/"/g, '""')}"`
    }

    const csv = [
      'wanneer,handeling,wie,adres,bestand,details',
      ...rijen.map((rij) =>
        [
          new Date(rij.at).toISOString(),
          rij.action,
          rij.actor ?? '',
          rij.ip ?? '',
          rij.naam ?? '',
          JSON.stringify(rij.detail),
        ]
          .map(veld)
          .join(','),
      ),
    ].join('\n')

    await audit(app.db, req, {
      action: 'audit.exported',
      actorId: extra.user.id,
      detail: { regels: rijen.length },
    })

    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="kluis-auditlog.csv"')
    return reply.send(csv)
  },
})

export const beveiligingRoutes: Route[] = [
  herbevestig,
  exporteerLog,
  mijnSessies,
  trekSessieIn,
  netwerken,
  voegNetwerkToe,
  wisNetwerk,
  mijnPasskeys,
  beginRegistratie,
  rondRegistratieAf,
  wisPasskey,
  beginAanmelden,
  rondAanmeldenAf,
  zetBewaartermijn,
  ruimeLinks,
]

/**
 * Kenden we dit apparaat al?
 *
 * Aan de user-agent en het adres samen: geen vingerafdruk om trots op te zijn,
 * maar genoeg om een aanmelding vanaf de andere kant van de wereld op te
 * merken, en het bewaart niets extra's, want sessies leggen dit toch al vast.
 */
export async function nieuwApparaat(db: Db, userId: string, req: FastifyRequest): Promise<boolean> {
  const [eerder] = await db.execute<{ eerder: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM sessions
       WHERE user_id = ${userId}
         AND user_agent IS NOT DISTINCT FROM ${req.headers['user-agent'] ?? null}
         AND host(ip) = ${req.ip}
         AND created_at < now() - interval '5 seconds'
    ) AS eerder
  `)
  return eerder?.eerder !== true
}
