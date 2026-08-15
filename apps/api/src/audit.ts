import type { FastifyRequest } from 'fastify'
import type { Db } from './db/client.js'
import { auditLog } from './db/schema.js'

export type AuditEntry = {
  action: string
  actorId?: string | null
  nodeId?: string | null
  detail?: Record<string, unknown>
}

export async function audit(db: Db, req: FastifyRequest, entry: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    action: entry.action,
    actorId: entry.actorId ?? null,
    actorIp: req.ip,
    nodeId: entry.nodeId ?? null,
    detail: entry.detail ?? {},
  })

  // Ook naar het proceslog, in een vorm die een verzamelaar kan lezen.
  //
  // Waarom dubbel: het log in de database is voor de beheerder in de applicatie
  // en verdwijnt met de bewaartermijn. Wat naar buiten gaat kan naar een plek
  // waar niemand van deze installatie bij kan, en dat is precies het punt van
  // een audit log: wie hier inbreekt kan zijn eigen sporen niet uitwissen.
  //
  // Er wordt niets extra's aangesloten. Docker vangt stdout al op en stuurt het
  // door naar wat je in de logdriver hebt ingesteld, syslog inbegrepen.
  req.log.info(
    {
      audit: {
        action: entry.action,
        actor: entry.actorId ?? null,
        node: entry.nodeId ?? null,
        ip: req.ip,
        ...entry.detail,
      },
    },
    `audit ${entry.action}`,
  )
}
