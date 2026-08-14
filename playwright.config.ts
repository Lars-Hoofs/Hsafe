import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['html'], ['list']] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'https://app.localhost',
    trace: 'retain-on-failure',
    // Caddy gebruikt lokaal zijn eigen ca, en niet elk systeem lost
    // *.localhost op; dat regelen we hier zodat het overal hetzelfde loopt.
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1,MAP files.localhost 127.0.0.1'],
    },
  },
})
