export * from './names.js'

export const PERMISSION_LEVELS = ['viewer', 'editor', 'manager'] as const
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number]

const RANK: Record<PermissionLevel, number> = { viewer: 1, editor: 2, manager: 3 }

export function atLeast(level: PermissionLevel, required: PermissionLevel): boolean {
  return RANK[level] >= RANK[required]
}

export function highest(levels: readonly PermissionLevel[]): PermissionLevel | null {
  let best: PermissionLevel | null = null
  for (const level of levels) {
    if (best === null || RANK[level] > RANK[best]) best = level
  }
  return best
}
