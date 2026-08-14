import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { audit } from '../audit.js'
import { createAppPassword } from '../auth/app-password.js'
import { loggedIn } from '../authz/policies.js'
import { appPasswords } from '../db/schema.js'
import { notFound } from '../http/errors.js'
import { defineRoute, type Route } from '../http/route.js'

const list = defineRoute({
  method: 'GET',
  url: '/api/app-passwords',
  policy: loggedIn,
  async handler({ extra, app }) {
    const rows = await app.db
      .select({
        id: appPasswords.id,
        name: appPasswords.name,
        createdAt: appPasswords.createdAt,
        lastUsedAt: appPasswords.lastUsedAt,
      })
      .from(appPasswords)
      .where(and(eq(appPasswords.userId, extra.user.id), isNull(appPasswords.revokedAt)))
      .orderBy(desc(appPasswords.createdAt))

    return { appPasswords: rows, davUrl: `${app.config.APP_ORIGIN}/dav` }
  },
})

const create = defineRoute({
  method: 'POST',
  url: '/api/app-passwords',
  policy: loggedIn,
  body: z.object({ name: z.string().min(1).max(100) }),
  async handler({ input, extra, app, req }) {
    const gemaakt = await createAppPassword(app.db, extra.user.id, input.body.name)
    await audit(app.db, req, {
      action: 'app-password.created',
      actorId: extra.user.id,
      detail: { name: input.body.name },
    })

    // Het wachtwoord komt hier een keer terug en staat daarna alleen gehasht in
    // de database.
    return { id: gemaakt.id, password: gemaakt.token, username: extra.user.email }
  },
})

const revoke = defineRoute({
  method: 'DELETE',
  url: '/api/app-passwords/:id',
  params: z.object({ id: z.guid() }),
  policy: loggedIn,
  async handler({ input, extra, app, req }) {
    const [ingetrokken] = await app.db
      .update(appPasswords)
      .set({ revokedAt: new Date() })
      .where(and(eq(appPasswords.id, input.params.id), eq(appPasswords.userId, extra.user.id)))
      .returning()
    if (!ingetrokken) throw notFound()

    await audit(app.db, req, {
      action: 'app-password.revoked',
      actorId: extra.user.id,
      detail: { name: ingetrokken.name },
    })
    return { ok: true }
  },
})

export const appPasswordRoutes: Route[] = [list, create, revoke]
