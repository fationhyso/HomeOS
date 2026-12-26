import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 20_000,
  expect: { timeout: 5_000 },
  fullyParallel: true, // lets e2e.sh split the tests between containers
  maxFailures: 20,
  workers: 1, // the fake engine holds one shared state
  reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:8099', trace: 'retain-on-failure', viewport: { width: 1366, height: 850 } },
  webServer: { command: 'node fake-engine/server.mjs', url: 'http://127.0.0.1:8099/__state', reuseExistingServer: false },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
  ],
})
