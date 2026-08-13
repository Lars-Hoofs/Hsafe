import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Sql } from 'postgres'

// Migraties worden gevonden ten opzichte van de werkdirectory: in de container
// is dat /app, lokaal apps/api. Beide hebben er een map `migrations`.
const MIGRATIONS_DIR = resolve(process.cwd(), 'migrations')

// Willekeurig maar vast getal; voorkomt dat twee containers tegelijk migreren.
const LOCK_KEY = 8_224_419_075_311_002

export async function migrate(sql: Sql): Promise<string[]> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort()
  const applied = new Set(
    (await sql<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name),
  )

  const ran: string[] = []
  await sql`SELECT pg_advisory_lock(${LOCK_KEY})`
  try {
    for (const file of files) {
      if (applied.has(file)) continue
      const statements = await readFile(join(MIGRATIONS_DIR, file), 'utf8')
      await sql.begin(async (tx) => {
        await tx.unsafe(statements)
        await tx`INSERT INTO schema_migrations (name) VALUES (${file})`
      })
      ran.push(file)
    }
  } finally {
    await sql`SELECT pg_advisory_unlock(${LOCK_KEY})`
  }
  return ran
}
