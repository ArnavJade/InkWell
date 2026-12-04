import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against an isolated server (port 4300) + Vite dev server (5300)
 * with a throwaway data dir and the mock AI provider.
 */
const API_PORT = 4300;
const WEB_PORT = 5300;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/start-server.mjs',
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(API_PORT),
        WEB_ORIGIN: `http://localhost:${WEB_PORT}`,
        DATA_DIR: './.tmp/e2e-data',
        AI_API_KEY: '',
        AI_MOCK: '1',
        LOG_LEVEL: 'warn',
        E2E_FRESH: '1',
        ADMIN_EMAILS: 'e2e-admin@e2e.test',
      },
    },
    {
      command: `pnpm --filter @inkwell/web exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { INKWELL_API: `http://localhost:${API_PORT}` },
    },
  ],
});
