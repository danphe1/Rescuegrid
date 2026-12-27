import { defineConfig } from '@playwright/test'

// Runs against the local stack only: scripts/stack/up.sh first, then npm run build, then npm run e2e.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 3,
  fullyParallel: true,
  reporter: [['list'], ['json', { outputFile: 'test-results/report.json' }]],
  use: { baseURL: 'http://127.0.0.1:4173', permissions: ['geolocation'], geolocation: { latitude: 28.1, longitude: 85.3, accuracy: 12 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'npm run preview', url: 'http://127.0.0.1:4173', reuseExistingServer: true },
})
