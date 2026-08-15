import type { PermissionLevel } from '@kluis/shared'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)kluis_csrf=([^;]+)/)
  return match?.[1] ?? ''
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'x-csrf-token': csrfToken() }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  const payload: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = payload as { error?: string; message?: string }
    throw new ApiError(response.status, error.error ?? 'error', error.message ?? 'Er ging iets mis')
  }
  return payload as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

export type User = {
  id: string
  email: string
  displayName: string
  isAdmin: boolean
  totpEnabled: boolean
}

export type Tag = { id: string; name: string; color: string; count: number }

export type Entry = {
  id: string
  kind: 'folder' | 'file' | 'link'
  name: string
  size: number | null
  mime: string | null
  updatedAt: string
  level: PermissionLevel | null
  tags: { id: string; name: string; color: string }[]
  owner: string | null
  color: string | null
  icon: string | null
  hasFolders: boolean
  hasThumbnail: boolean
  /** Wat de worker nog met dit bestand moet doen. */
  state: 'klaar' | 'bezig' | 'besmet' | null
  description: string | null
  /** Bij een snelkoppeling: waar hij naartoe wijst. Geeft zelf geen rechten. */
  target: { id: string; kind: 'folder' | 'file'; name: string } | null
}

/** Een rij die niet uit een maplijst komt, met alles wat de lijst wel invult. */
export function alsEntry(deel: Partial<Entry> & Pick<Entry, 'id' | 'kind' | 'name'>): Entry {
  return {
    size: null,
    mime: null,
    updatedAt: new Date().toISOString(),
    level: null,
    tags: [],
    owner: null,
    color: null,
    icon: null,
    hasFolders: false,
    hasThumbnail: false,
    state: null,
    description: null,
    target: null,
    ...deel,
  }
}

/** Wat een bulkactie per knoop terugmeldt. */
export type BulkUitkomst = { id: string; name: string; ok: boolean; error?: string }

/** Vat de uitkomsten samen in een zin die de gebruiker iets zegt. */
export function bulkSamenvatting(uitkomsten: BulkUitkomst[], werkwoord: string): string {
  const mislukt = uitkomsten.filter((u) => !u.ok)
  const gelukt = uitkomsten.length - mislukt.length
  if (!mislukt.length) return `${gelukt} ${gelukt === 1 ? 'item' : 'items'} ${werkwoord}.`
  return `${gelukt} ${werkwoord}, ${mislukt.length} niet: ${mislukt
    .slice(0, 3)
    .map((u) => `${u.name} (${u.error ?? 'mislukt'})`)
    .join(', ')}${mislukt.length > 3 ? ', en meer' : ''}.`
}

export type Folder = {
  node: {
    id: string
    kind: 'folder' | 'file'
    name: string
    parentId: string | null
    level: PermissionLevel | null
  }
  path: { id: string; name: string }[]
  children: Entry[]
}

export type Version = {
  id: string
  version: number
  size: number
  mime: string
  createdAt: string
  current: boolean
  scanStatus: 'skipped' | 'pending' | 'clean' | 'infected'
  label: string | null
  pinned: boolean
}

export type Share = {
  id: string
  level: 'viewer' | 'editor'
  expiresAt: string | null
  maxDownloads: number | null
  maxVisitors: number | null
  downloads: number
  createdAt: string
  creator: string | null
  hasPassword: boolean
  pausedAt: string | null
  uploadOnly: boolean
  notify: boolean
  watermark: boolean
  name?: string
  nodeId?: string
}

export type Permission = {
  id: string
  subjectType: 'user' | 'group'
  subjectId: string
  name: string
  level: PermissionLevel
}

export type TrashItem = {
  id: string
  kind: 'folder' | 'file'
  name: string
  size: number | null
  deletedAt: string
  canPurge: boolean
}

export type SearchResult = {
  id: string
  kind: 'folder' | 'file'
  name: string
  parentId: string | null
  path: string
  fragment: string | null
  size: number | null
  mime: string | null
}

export type Ruimte = { used: number; quota: number; unlimited: boolean }

export type Directory = {
  users: { id: string; displayName: string }[]
  groups: { id: string; name: string }[]
}

export const opgemaakt = new Intl.DateTimeFormat('nl-NL', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function grootte(bytes: number | null): string {
  if (bytes === null) return ''
  const eenheden = ['B', 'kB', 'MB', 'GB', 'TB']
  let waarde = bytes
  let index = 0
  while (waarde >= 1000 && index < eenheden.length - 1) {
    waarde /= 1000
    index++
  }
  return `${index === 0 ? waarde : waarde.toFixed(1)} ${eenheden[index]}`
}

const OFFICE = new Set([
  'docx',
  'doc',
  'odt',
  'rtf',
  'xlsx',
  'xls',
  'ods',
  'csv',
  'pptx',
  'ppt',
  'odp',
])

/** Kan dit bestand in de browser open? De server beslist of dat ook mag. */
export function kantoorbestand(naam: string): boolean {
  const punt = naam.lastIndexOf('.')
  return punt > 0 && OFFICE.has(naam.slice(punt + 1).toLowerCase())
}

/** Types die de browser zelf kan tonen; de rest wordt gedownload. */
export function toonbaar(mime: string | null): boolean {
  if (!mime) return false
  const type = mime.split(';')[0]!.trim()
  return (
    type.startsWith('image/') ||
    type.startsWith('video/') ||
    type.startsWith('audio/') ||
    type === 'application/pdf' ||
    type === 'text/plain'
  )
}
