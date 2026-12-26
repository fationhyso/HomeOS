import { defineConfig } from '@playwright/test'

/** Runs against real CasaOS in the test machine (see test-vm/). Tests build on each other, in order. */
export default defineConfig({
  testDir: 'e2e-real', timeout: 60_000, expect: { timeout: 15_000 }, workers: 1, reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:8180', viewport: { width: 1366, height: 850 }, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }, { name: 'firefox', use: { browserName: 'firefox' } }, { name: 'webkit', use: { browserName: 'webkit' } }],
})
