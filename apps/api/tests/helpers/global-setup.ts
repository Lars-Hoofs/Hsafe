import postgres from 'postgres'
import { migrate } from '../../src/db/migrate.js'
import { testConfig } from './config.js'

// Maakt de testdatabase aan als die nog niet bestaat en brengt hem op schema.
export default async function setup() {
  const url = new URL(testConfig().DATABASE_URL)
  const database = url.pathname.slice(1)

  const adminUrl = new URL(url)
  adminUrl.pathname = '/postgres'
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} })
  const [existing] = await admin`SELECT 1 FROM pg_database WHERE datname = ${database}`
  if (!existing) await admin.unsafe(`CREATE DATABASE "${database}"`)
  await admin.end()

  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} })
  await migrate(sql)
  await sql.end()
}
