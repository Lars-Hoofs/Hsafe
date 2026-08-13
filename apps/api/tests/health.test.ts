import { describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { testConfig } from './helpers/config.js'

describe('health', () => {
  it('antwoordt met ok', async () => {
    const app = await buildApp(testConfig())
    const response = await app.inject({ method: 'GET', url: '/api/health' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok' })
    await app.close()
  })
})
