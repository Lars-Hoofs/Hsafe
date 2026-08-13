import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'
import { migrate } from './db/migrate.js'

const config = loadConfig()
const { sql, db } = createDb(config.DATABASE_URL)

const applied = await migrate(sql)
if (applied.length) console.error(`migraties toegepast: ${applied.join(', ')}`)

const app = await buildApp(config, db)
await app.listen({ port: config.PORT, host: '0.0.0.0' })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app
      .close()
      .then(() => sql.end())
      .then(() => process.exit(0))
  })
}
