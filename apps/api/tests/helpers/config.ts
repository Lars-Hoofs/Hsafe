import { loadConfig, type Config } from '../../src/config.js'

const base: Record<string, string> = {
  NODE_ENV: 'test',
  APP_ORIGIN: 'https://app.kluis.localhost',
  FILES_ORIGIN: 'https://files.kluis.localhost',
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://kluis:kluis@127.0.0.1:5434/kluis_test',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6380',
  SESSION_SECRET: 'test-session-secret-must-be-long-enough-000',
  SIGNED_URL_SECRET: 'test-signed-url-secret-must-be-long-enough',
  STORAGE_PATH: '/tmp/kluis-test-storage',
}

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({ ...base, ...overrides })
}
