import { defineConfig } from '@playwright/test'

// Checks the deployed staging site from the outside. It creates no data.
export default defineConfig({
  testDir: 'staging',
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: { baseURL: process.env.STAGING_URL || 'https://rescuegrid-staging.vercel.app', screenshot: 'only-on-failure' },
})
