import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts'],
  format: ['esm'],
  target: 'node22',
  outDir: 'dist',
  clean: true,
  // Eigen workspace-pakketten meebundelen: in de container bestaat de
  // symlink naar packages/shared niet, en meenemen is simpeler dan meesturen.
  noExternal: [/^@kluis\//],
  sourcemap: true,
})
