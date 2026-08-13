import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema.js'

export type Db = ReturnType<typeof createDb>['db']

export function createDb(url: string, max = 10) {
  const sql = postgres(url, { max, onnotice: () => {} })
  const db = drizzle(sql, { schema, casing: 'snake_case' })
  return { sql, db }
}
