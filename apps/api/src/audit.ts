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
}
