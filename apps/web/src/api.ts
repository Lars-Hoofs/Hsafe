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
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

export type User = {
  id: string
  email: string
  displayName: string
  isAdmin: boolean
}

export type Entry = {
  id: string
  kind: 'folder' | 'file'
  name: string
  size: number | null
  mime: string | null
  updatedAt: string
  level: PermissionLevel | null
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
