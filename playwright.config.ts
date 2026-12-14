import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4176'
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL, viewport: { width: 1366, height: 940 } },
  webServer: {
    command: 'npm start',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
    env: { PORT: '4176', DB_PATH: ':memory:', NODE_ENV: 'test' }
  }
})
