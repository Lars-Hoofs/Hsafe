#!/usr/bin/env node
// Faalt als er stub-markeringen in de broncode staan. Onderdeel van `pnpm verify`.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

const ROOTS = ['apps', 'packages', 'scripts', 'e2e']
const EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.sql'])
const SKIP = new Set(['node_modules', 'dist', '.git'])
const PATTERNS = [
  /\bTODO\b/,
  /\bFIXME\b/,
  /\bXXX\b/,
  /not implemented/i,
  /@ts-ignore/,
  /@ts-nocheck/,
  /\bas unknown as\b/,
  /\bit\.skip\b|\bdescribe\.skip\b|\btest\.skip\b/,
]

const hits = []

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      walk(path)
      continue
    }
    if (!EXTS.has(extname(path))) continue
    const lines = readFileSync(path, 'utf8').split('\n')
    lines.forEach((line, i) => {
      // Deze scanner bevat de patronen zelf; sla het bestand over.
      if (path.endsWith('no-stubs.mjs')) return
      for (const pattern of PATTERNS) {
        if (pattern.test(line)) hits.push(`${path}:${i + 1}: ${line.trim()}`)
      }
    })
  }
}

for (const root of ROOTS) {
  try {
    walk(root)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

if (hits.length) {
  console.error(`no-stubs: ${hits.length} markering(en) gevonden\n${hits.join('\n')}`)
  process.exit(1)
}
console.log('no-stubs: schoon')
