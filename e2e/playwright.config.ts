import { defineConfig } from '@playwright/test';

// End-to-end tests for guest mode. They boot a real API (against the local
// Postgres from server/.env) and a Vite dev server on dedicated ports, with
// Cloudflare's public Turnstile test keys: the site key always passes
// invisibly and the secret accepts any token, so no real Cloudflare account
// is needed. Run with: npm run test:e2e
const API_PORT = 4100;
const CLIENT_PORT = 5180;
const CLIENT_NO_KEY_PORT = 5181;

export const API_URL = `http://localhost:${API_PORT}`;
export const CLIENT_URL = `http://localhost:${CLIENT_PORT}`;
/** Same client built without a Turnstile site key, to prove guest mode fails closed. */
export const CLIENT_NO_KEY_URL = `http://localhost:${CLIENT_NO_KEY_PORT}`;

export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
  use: {
    baseURL: CLIENT_URL,
    // Uses the locally installed Chrome; no Playwright browser download needed.
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npx tsc -p tsconfig.json && node dist/index.js',
      cwd: '../server',
      url: `${API_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: String(API_PORT),
        CLIENT_ORIGIN: CLIENT_URL,
        API_BASE_URL: API_URL,
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      },
    },
    {
      command: `npx vite --port ${CLIENT_PORT} --strictPort`,
      cwd: '../client',
      url: CLIENT_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_BASE_URL: `${API_URL}/api`,
        VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
        // The E2E run exercises guest mode only; keep the login page free of
        // third-party sign-in widgets.
        VITE_GOOGLE_CLIENT_ID: '',
        VITE_FACEBOOK_APP_ID: '',
      },
    },
    {
      command: `npx vite --port ${CLIENT_NO_KEY_PORT} --strictPort`,
      cwd: '../client',
      url: CLIENT_NO_KEY_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_BASE_URL: `${API_URL}/api`,
        VITE_TURNSTILE_SITE_KEY: '',
        VITE_GOOGLE_CLIENT_ID: '',
        VITE_FACEBOOK_APP_ID: '',
      },
    },
  ],
});
