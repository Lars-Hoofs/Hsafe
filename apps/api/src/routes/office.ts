import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode } from '../authz/policies.js'
import { requireLevel } from '../authz/permissions.js'
import { fileVersions, nodes, users } from '../db/schema.js'
import { attachVersion } from '../files/attach.js'
import { pastErnog } from '../files/quota.js'
import { signDownload } from '../files/signed-url.js'
import { anyone } from '../authz/policies.js'
import {
  bewerkbaar,
  extensieVan,
  officeType,
  signCallback,
  signJwt,
  verifyCallback,
  verifyJwt,
} from '../office/onlyoffice.js'
import type { Storage } from '../storage/storage.js'
import { badRequest, notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const pick = (input: { params: { id: string } }) => input.params.id

/**
 * De configuratie waarmee de browser de OnlyOffice-editor start.
 *
 * De Document Server haalt het bestand zelf op met een ondertekende link naar
 * de files-origin, en stuurt het resultaat terug naar een adres met een eigen
 * token erin. Beide zijn kortlevend en aan deze ene knoop gebonden.
 */
const editorConfig = defineRoute({
  method: 'GET',
  url: '/api/nodes/:id/office',
  params: z.object({ id: z.guid() }),
  policy: onNode('viewer', pick),
  async handler({ extra, app }) {
    if (!app.config.ONLYOFFICE_URL) throw notFound('Bewerken in de browser staat uit')
    if (extra.node.kind !== 'file' || !extra.node.currentVersionId) {
      throw badRequest('not_a_file', 'Dit is geen bestand')
    }

    const type = officeType(extra.node.name)
    if (!type) throw badRequest('not_supported', 'Dit bestandstype kan niet in de browser open')

    const [version] = await app.db
      .select()
      .from(fileVersions)
      .where(eq(fileVersions.id, extra.node.currentVersionId))
    if (!version) throw notFound()
    if (version.scanStatus === 'infected') throw notFound()

    const magSchrijven = extra.level !== 'viewer' && bewerkbaar(extra.node.name)
    const download = signDownload(
      { versionId: version.id, disposition: 'attachment' },
      app.config.SIGNED_URL_SECRET,
    )

    const config = {
      document: {
        fileType: extensieVan(extra.node.name),
        // De sleutel moet veranderen zodra de inhoud verandert, anders serveert
        // de Document Server een oude versie uit zijn eigen cache.
        key: version.id.replace(/-/g, ''),
        title: extra.node.name,
        url: `${app.config.FILES_ORIGIN}/d/${download}`,
        permissions: { edit: magSchrijven, download: true, print: true },
      },
      documentType: type,
      editorConfig: {
        lang: 'nl',
        mode: magSchrijven ? 'edit' : 'view',
        callbackUrl: magSchrijven
          ? `${app.config.APP_ORIGIN}/api/office/callback/${signCallback(
              extra.node.id,
              extra.user.id,
              app.config.SIGNED_URL_SECRET,
            )}`
          : undefined,
        user: { id: extra.user.id, name: extra.user.displayName },
        customization: { forcesave: true, autosave: true },
      },
    }

    return {
      serverUrl: app.config.ONLYOFFICE_URL,
      config: app.config.ONLYOFFICE_JWT_SECRET
        ? { ...config, token: signJwt(config, app.config.ONLYOFFICE_JWT_SECRET) }
        : config,
    }
  },
})

type CallbackBody = {
  status?: number
  url?: string
  key?: string
  token?: string
}

/**
 * De Document Server meldt hier dat er iets is opgeslagen.
 *
 * Dit verzoek komt van server naar server en heeft dus geen sessie. Er zijn
 * twee sloten: het token in het adres, dat vastlegt om welke knoop en welke
 * gebruiker het gaat, en de JWT-handtekening van de Document Server zelf. Dat
 * tweede slot is er alleen als er een gedeeld geheim is ingesteld, en dat hoort
 * dus altijd te gebeuren; zonder is het adres het enige bewijs.
 */
export function officeCallbackRoute(storage: Storage): Route {
  return defineRoute({
    method: 'POST',
    url: '/api/office/callback/:token',
    params: z.object({ token: z.string().min(10).max(500) }),
    body: z.object({}).loose(),
    policy: anyone,
    // De Document Server belt ons van server naar server; die heeft geen
    // cookie en dus ook geen csrf-token. Dat kan hier omdat deze route zijn
    // autorisatie niet uit een cookie haalt maar uit het ondertekende token in
    // het adres plus de handtekening van de Document Server zelf.
    csrf: false,
    async handler({ input, app, req }) {
      if (!app.config.ONLYOFFICE_URL) throw notFound()

      const doel = verifyCallback(input.params.token, app.config.SIGNED_URL_SECRET)
      if (!doel) throw notFound()

      const body = input.body as CallbackBody
      if (app.config.ONLYOFFICE_JWT_SECRET) {
        const header = req.headers.authorization
        const rauw = body.token ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined)
        if (!rauw || !verifyJwt(rauw, app.config.ONLYOFFICE_JWT_SECRET)) throw notFound()
      }

      // 2 is "klaar met bewerken, hier is het bestand", 6 is een tussentijdse
      // bewaaractie. De rest is voortgang waar wij niets mee hoeven.
      if (body.status !== 2 && body.status !== 6) return { error: 0 }
      if (!body.url) return { error: 0 }

      const [node] = await app.db.select().from(nodes).where(eq(nodes.id, doel.nodeId))
      if (!node || node.deletedAt !== null || node.parentId === null) throw notFound()

      const [gebruiker] = await app.db.select().from(users).where(eq(users.id, doel.userId))
      if (!gebruiker?.isActive) throw notFound()

      // Het recht wordt hier opnieuw getoetst: tussen het openen en het opslaan
      // kan het zijn ingetrokken.
      await requireLevel(app.db, gebruiker, node.id, 'editor')

      // Het adres komt van de Document Server en wijst naar zijn eigen cache.
      // Lukt dat ophalen niet, dan is de reden bijna altijd dat de api die
      // hostnaam niet kan bereiken; zeg dat dan ook, want een kale 500 laat de
      // Document Server het eindeloos opnieuw proberen en zegt niemand iets.
      const opgehaald = await fetch(body.url).catch((probleem: unknown) => {
        throw badRequest(
          'fetch_failed',
          `Het opgeslagen document kon niet worden opgehaald bij ${new URL(body.url!).origin}: ${
            probleem instanceof Error ? probleem.message : 'onbekende fout'
          }`,
        )
      })
      if (!opgehaald.ok || !opgehaald.body) {
        throw badRequest('fetch_failed', `Ophalen gaf ${opgehaald.status}`)
      }

      const inhoud = Buffer.from(await opgehaald.arrayBuffer())
      if (!(await pastErnog(app.db, gebruiker.id, inhoud.length, app.config.DEFAULT_QUOTA_BYTES))) {
        throw badRequest('quota', 'Niet genoeg opslagruimte')
      }

      const { Readable } = await import('node:stream')
      const blob = await storage.put(Readable.from(inhoud))
      const { versionId } = await attachVersion(app.db, app.config, {
        parentId: node.parentId,
        name: node.name,
        userId: gebruiker.id,
        mime: opgehaald.headers.get('content-type') ?? 'application/octet-stream',
        blob,
      })

      await app.jobs.verwerkVersie(versionId)
      await audit(app.db, req, {
        action: 'node.uploaded',
        actorId: gebruiker.id,
        nodeId: node.id,
        detail: { name: node.name, size: blob.size, via: 'onlyoffice' },
      })

      // OnlyOffice verwacht dit antwoord; iets anders laat het opnieuw proberen.
      return { error: 0 }
    },
  })
}

export const officeRoutes: Route[] = [editorConfig]

/** Wat er in deze installatie aan staat, zodat de frontend niet hoeft te raden. */
export const featuresRoute = defineRoute({
  method: 'GET',
  url: '/api/features',
  policy: anyone,
  async handler({ app }) {
    return {
      office: Boolean(app.config.ONLYOFFICE_URL),
      webdav: true,
      virusscan: Boolean(app.config.CLAMAV_HOST),
      // Zodat de browser een te groot bestand kan tegenhouden voordat er een
      // uur uploaden in gaat zitten dat toch op een 413 eindigt.
      maxUploadBytes: app.config.MAX_UPLOAD_BYTES,
    }
  },
})
