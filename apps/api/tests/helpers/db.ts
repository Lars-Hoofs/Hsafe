import postgres from 'postgres'
import { createDb } from '../../src/db/client.js'
import { ROOT_NODE_ID } from '../../src/db/schema.js'
import { testConfig } from './config.js'

const url = testConfig().DATABASE_URL

export function connect() {
  return createDb(url, 4)
}

/** Leegt alle tabellen en zet de wortelknoop terug. */
export async function resetDb(sql: postgres.Sql): Promise<void> {
  await sql`
    TRUNCATE users, groups, group_members, sessions, nodes, file_versions,
             permissions, share_links, audit_log, settings, invitations,
             password_resets, recovery_codes
    RESTART IDENTITY CASCADE
  `
  await sql`
    INSERT INTO nodes (id, parent_id, kind, name)
    VALUES (${ROOT_NODE_ID}, NULL, 'folder', '')
  `
}
