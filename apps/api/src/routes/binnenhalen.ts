import { Readable } from 'node:stream'
import { InvalidNameError, normalizeName } from '@kluis/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { onNode } from '../authz/policies.js'
import type { Db } from '../db/client.js'
import { fileVersions, nodes, ROOT_NODE_ID } from '../db/schema.js'
import { attachVersion } from '../files/attach.js'
import { haalOp, OnveiligAdres } from '../files/ophalen.js'
import { pastErnog } from '../files/quota.js'
import { pakUit } from '../files/uitpakken.js'
import { badRequest, forbidden } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'
import type { Storage } from '../storage/storage.js'

const nodeId = z.union([z.literal('root'), z.guid()]).transform((v) => (v === 'root' ? ROOT_NODE_ID : v))

/** Zorgt dat een pad uit een archief als mappen bestaat, en levert de diepste. */
async function zorgVoorPad(db: Db, wortelId: string, pad: string[], userId: string) {
  let huidig = wortelId
  for (const deel of pad) {
    const [bestaand] = await db
      .select()
      .from(nodes)
      .where(and(eq(nodes.parentId, huidig), eq(nodes.name, deel), isNull(nodes.deletedAt)))
      .limit(1)

    if (bestaand) {
      if (bestaand.kind !== 'folder') {
        throw badRequest('naam_bezet', `${deel} bestaat al als bestand`)
      }
      huidig = bestaand.id
      continue
    }

    const [gemaakt] = await db
      .insert(nodes)
      .values({ parentId: huidig, kind: 'folder', name: deel, ownerId: userId })
      .returning()
    huidig = gemaakt!.id
  }
  return huidig
}

/**
 * Haalt een bestand op vanaf een URL en zet het in deze map.
 *
 * De server maakt hier een verbinding naar een adres dat de gebruiker kiest;
 * alle maatregelen daartegen staan in files/ophalen.ts.
 */
export function ophaalRoute(storage: Storage): Route {
  return defineRoute({
    method: 'POST',
    url: '/api/nodes/:id/ophalen',
    params: z.object({ id: nodeId }),
    body: z.object({ url: z.url().max(2000), name: z.string().min(1).max(300).optional() }),
    // Een verzoek dat de server laat verbinden verdient een eigen, lage limiet.
    rateLimit: { max: 10, timeWindow: '1 minute' },
    policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
    async handler({ input, extra, app, req }) {
      if (extra.node.kind !== 'folder') throw badRequest('not_a_folder', 'Doel is geen map')

      let opgehaald
      try {
        opgehaald = await haalOp(input.body.url, app.config.MAX_UPLOAD_BYTES)
      } catch (probleem) {
        if (probleem instanceof OnveiligAdres) throw badRequest('ophalen', probleem.message)
        throw probleem
      }

      if (
        opgehaald.bytes !== null &&
        !(await pastErnog(app.db, extra.user.id, opgehaald.bytes, app.config.DEFAULT_QUOTA_BYTES))
      ) {
        opgehaald.stroom.destroy()
        throw forbidden('Hiervoor is niet genoeg opslagruimte meer')
      }

      let naam: string
      try {
        naam = normalizeName(input.body.name ?? opgehaald.naam)
      } catch (probleem) {
        opgehaald.stroom.destroy()
        if (probleem instanceof InvalidNameError) throw badRequest('naam', probleem.message)
        throw probleem
      }

      const blob = await storage.put(opgehaald.stroom)
      const { node, versionId } = await attachVersion(app.db, app.config, {
        parentId: extra.node.id,
        name: naam,
        userId: extra.user.id,
        mime: opgehaald.mime,
        blob,
      })
      await app.jobs.verwerkVersie(versionId)

      await audit(app.db, req, {
        action: 'node.fetched',
        actorId: extra.user.id,
        nodeId: node.id,
        detail: { url: input.body.url, size: blob.size },
      })
      return { node: { id: node.id, name: node.name }, size: blob.size }
    },
  })
}

/** Pakt een geuploade zip uit in de map waar hij staat. */
export function uitpakRoute(storage: Storage): Route {
  return defineRoute({
    method: 'POST',
    url: '/api/nodes/:id/uitpakken',
    params: z.object({ id: z.guid() }),
    policy: onNode('editor', (input: { params: { id: string } }) => input.params.id),
    async handler({ extra, app, req }) {
      if (extra.node.kind !== 'file' || !extra.node.currentVersionId) {
        throw badRequest('not_a_file', 'Dit is geen bestand')
      }
      if (!extra.node.parentId) throw badRequest('geen_ouder', 'Dit bestand heeft geen map')

      const [versie] = await app.db
        .select()
        .from(fileVersions)
        .where(eq(fileVersions.id, extra.node.currentVersionId))
      if (!versie) throw badRequest('geen_versie', 'Dit bestand heeft geen inhoud')
      if (!/\.zip$/i.test(extra.node.name)) throw badRequest('geen_zip', 'Dit is geen zip-bestand')

      // De map waar het archief in uitgepakt wordt, naar het archief genoemd.
      const doelnaam = extra.node.name.replace(/\.zip$/i, '')
      const doelId = await zorgVoorPad(app.db, extra.node.parentId, [doelnaam], extra.user.id)

      // Alles bij elkaar mag niet meer worden dan een enkele upload zou mogen,
      // en het moet binnen het quotum van de uitpakker passen.
      const ruimte = app.config.MAX_UPLOAD_BYTES

      const gemaakt: string[] = []
      const uitkomst = await pakUit(
        Readable.from(storage.read(versie.storageKey)),
        ruimte,
        async (entry) => {
          const mapId = await zorgVoorPad(app.db, doelId, entry.pad, extra.user.id)
          if (!(await pastErnog(app.db, extra.user.id, entry.inhoud.length, app.config.DEFAULT_QUOTA_BYTES))) {
            throw forbidden('Hiervoor is niet genoeg opslagruimte meer')
          }

          const blob = await storage.put(Readable.from([entry.inhoud]))
          const { versionId } = await attachVersion(app.db, app.config, {
            parentId: mapId,
            name: entry.naam,
            userId: extra.user.id,
            mime: 'application/octet-stream',
            blob,
          })
          await app.jobs.verwerkVersie(versionId)
          gemaakt.push(entry.naam)
        },
      )

      await audit(app.db, req, {
        action: 'node.unzipped',
        actorId: extra.user.id,
        nodeId: extra.node.id,
        detail: { bestanden: uitkomst.bestanden, bytes: uitkomst.bytes },
      })
      return { folderId: doelId, files: uitkomst.bestanden, bytes: uitkomst.bytes }
    },
  })
}
