import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { client, createTestApp } from './helpers/app.js'

let harness: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  harness = await createTestApp()
})
afterAll(() => harness.close())

describe('health', () => {
  it('antwoordt met ok', async () => {
    const response = await client(harness.app).get('/api/health')
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ status: 'ok' })
  })
})
