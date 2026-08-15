// Spiegelt migrations/*.sql. De SQL is de bron van waarheid; dit bestand geeft
// de queries hun types. Bij een nieuwe migratie past dit bestand mee.
import {
  bigint,
  bigserial,
  boolean,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow()

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  isAdmin: boolean('is_admin').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  totpSecret: text('totp_secret'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  authProvider: text('auth_provider').notNull().default('local'),
  externalId: text('external_id'),
  quotaBytes: bigint('quota_bytes', { mode: 'number' }),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: now(),
  updatedAt: now(),
})

export const recoveryCodes = pgTable('recovery_codes', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
})

export const invitations = pgTable('invitations', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  isAdmin: boolean('is_admin').notNull().default(false),
  invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  createdAt: now(),
})

export const passwordResets = pgTable('password_resets', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: now(),
})

export const groups = pgTable('groups', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().unique(),
  description: text().notNull().default(''),
  createdAt: now(),
})

export const groupMembers = pgTable(
  'group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index('group_members_user_idx').on(t.userId),
  ],
)

export const sessions = pgTable('sessions', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  ip: inet(),
  userAgent: text('user_agent'),
  createdAt: now(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /** Hoe deze sessie in het overzicht heet, bijvoorbeeld "Chrome op Mac". */
  label: text(),
})

export const passkeys = pgTable('passkeys', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  credentialId: text('credential_id').notNull().unique(),
  publicKey: text('public_key').notNull(),
  counter: bigint({ mode: 'number' }).notNull().default(0),
  transports: text().notNull().default(''),
  name: text().notNull().default('Passkey'),
  createdAt: now(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
})

export const webauthnChallenges = pgTable('webauthn_challenges', {
  challenge: text().primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  soort: text().$type<'registratie' | 'aanmelden'>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

export const loginNetworks = pgTable(
  'login_networks',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cidr: text().notNull(),
    note: text().notNull().default(''),
    createdAt: now(),
  },
  (t) => [unique('login_networks_user_id_cidr_key').on(t.userId, t.cidr)],
)

export const appPasswords = pgTable('app_passwords', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: now(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
})

export const nodes = pgTable('nodes', {
  id: uuid().primaryKey().defaultRandom(),
  parentId: uuid('parent_id'),
  kind: text().$type<'folder' | 'file' | 'link'>().notNull(),
  /** Alleen bij soort 'link': waar de snelkoppeling naartoe wijst. */
  targetId: uuid('target_id'),
  name: text().notNull(),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
  currentVersionId: uuid('current_version_id'),
  /** Binnen deze termijn kan er niets weg, ook niet door een beheerder. */
  retainUntil: timestamp('retain_until', { withTimezone: true }),
  /** Alleen uiterlijk, om een map in een lange lijst terug te vinden. */
  color: text(),
  icon: text(),
  description: text(),
  createdAt: now(),
  updatedAt: now(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
})

export const fileVersions = pgTable(
  'file_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    // Bewust niet uniek: een kopie wijst naar dezelfde bytes. Zie migratie 0003.
    storageKey: uuid('storage_key').notNull(),
    size: bigint({ mode: 'number' }).notNull(),
    mime: text().notNull().default('application/octet-stream'),
    checksum: text(),
    scanStatus: text('scan_status')
      .$type<'skipped' | 'pending' | 'clean' | 'infected'>()
      .notNull()
      .default('skipped'),
    textContent: text('text_content'),
    indexedAt: timestamp('indexed_at', { withTimezone: true }),
    hasThumbnail: boolean('has_thumbnail').notNull().default(false),
    /** Een naam voor deze versie, bijvoorbeeld "verstuurd naar de klant". */
    label: text(),
    /** Vastgezet: het opschonen laat hem staan. */
    pinned: boolean().notNull().default(false),
    createdAt: now(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [unique('file_versions_node_id_version_key').on(t.nodeId, t.version)],
)

export const permissions = pgTable(
  'permissions',
  {
    id: uuid().primaryKey().defaultRandom(),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').$type<'user' | 'group'>().notNull(),
    subjectId: uuid('subject_id').notNull(),
    level: text().$type<'viewer' | 'editor' | 'manager'>().notNull(),
    createdAt: now(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    unique('permissions_node_id_subject_type_subject_id_key').on(
      t.nodeId,
      t.subjectType,
      t.subjectId,
    ),
  ],
)

export const shareLinks = pgTable('share_links', {
  id: uuid().primaryKey().defaultRandom(),
  nodeId: uuid('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  passwordHash: text('password_hash'),
  level: text().$type<'viewer' | 'editor'>().notNull().default('viewer'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  maxDownloads: integer('max_downloads'),
  downloads: integer().notNull().default(0),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: now(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /** Leesbaar stukje voor in de URL; alleen versiering, het token telt. */
  slug: text(),
  /** Bezoeker kan uploaden en ziet verder niets. */
  uploadOnly: boolean('upload_only').notNull().default(false),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  maxVisitors: integer('max_visitors'),
  notify: boolean().notNull().default(false),
  watermark: boolean().notNull().default(false),
})

export const shareVisits = pgTable(
  'share_visits',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    shareId: uuid('share_id')
      .notNull()
      .references(() => shareLinks.id, { onDelete: 'cascade' }),
    nodeId: uuid('node_id').references(() => nodes.id, { onDelete: 'set null' }),
    action: text().$type<'bekeken' | 'gedownload' | 'geupload'>().notNull(),
    /** Hash van het adres met een geheim; genoeg om dezelfde te herkennen. */
    visitorHash: text('visitor_hash').notNull(),
    at: now(),
  },
  (t) => [index('share_visits_share_idx').on(t.shareId, t.at)],
)

export const shareRecipients = pgTable(
  'share_recipients',
  {
    id: uuid().primaryKey().defaultRandom(),
    shareId: uuid('share_id')
      .notNull()
      .references(() => shareLinks.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    codeHash: text('code_hash').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    firstUse: timestamp('first_use', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: now(),
  },
  (t) => [unique('share_recipients_share_id_email_key').on(t.shareId, t.email)],
)

export const comments = pgTable(
  'comments',
  {
    id: uuid().primaryKey().defaultRandom(),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text().notNull(),
    createdAt: now(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('comments_node_idx').on(t.nodeId, t.createdAt)],
)

export const mentions = pgTable(
  'mentions',
  {
    commentId: uuid('comment_id')
      .notNull()
      .references(() => comments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.userId] })],
)

export const nodeLocks = pgTable('node_locks', {
  nodeId: uuid('node_id')
    .primaryKey()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  acquiredAt: now(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})

export const presence = pgTable(
  'presence',
  {
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seenAt: now(),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.userId] })],
)

export const approvals = pgTable(
  'approvals',
  {
    id: uuid().primaryKey().defaultRandom(),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    versionId: uuid('version_id')
      .notNull()
      .references(() => fileVersions.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    note: text().notNull().default(''),
    createdAt: now(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('approvals_node_idx').on(t.nodeId, t.createdAt)],
)

export const approvalResponses = pgTable(
  'approval_responses',
  {
    approvalId: uuid('approval_id')
      .notNull()
      .references(() => approvals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    decision: text().$type<'akkoord' | 'niet akkoord'>().notNull(),
    note: text().notNull().default(''),
    at: now(),
  },
  (t) => [primaryKey({ columns: [t.approvalId, t.userId] })],
)

export const auditLog = pgTable('audit_log', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  at: now(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorIp: inet('actor_ip'),
  action: text().notNull(),
  nodeId: uuid('node_id').references(() => nodes.id, { onDelete: 'set null' }),
  detail: jsonb().notNull().default({}),
})

export const nodeViews = pgTable(
  'node_views',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    openedAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.nodeId] })],
)

export const favorites = pgTable(
  'favorites',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    createdAt: now(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.nodeId] })],
)

export const savedSearches = pgTable(
  'saved_searches',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    filters: jsonb().notNull().default({}),
    createdAt: now(),
  },
  (t) => [unique('saved_searches_user_id_name_key').on(t.userId, t.name)],
)

export const tags = pgTable(
  'tags',
  {
    id: uuid().primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    color: text().notNull().default('grijs'),
    createdAt: now(),
  },
  (t) => [unique('tags_owner_id_name_key').on(t.ownerId, t.name)],
)

export const nodeTags = pgTable(
  'node_tags',
  {
    nodeId: uuid('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.tagId] }), index('node_tags_tag_idx').on(t.tagId)],
)

export const downloadBundles = pgTable('download_bundles', {
  id: uuid().primaryKey().defaultRandom(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  storageKeys: uuid('storage_keys').array().notNull(),
  paths: text().array().notNull(),
  dirPaths: text('dir_paths').array().notNull(),
  totalBytes: bigint('total_bytes', { mode: 'number' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: now(),
})

export const settings = pgTable('settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
})

export const ROOT_NODE_ID = '00000000-0000-0000-0000-000000000001'
