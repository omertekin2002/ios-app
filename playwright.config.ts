import { existsSync } from 'node:fs';
import path from 'node:path';

import { defineConfig, devices } from '@playwright/test';

// The suite runs against the static web build; it does not build it.
if (!existsSync(path.join(__dirname, 'dist', 'index.html'))) {
  throw new Error('dist/index.html is missing: run `npm run export` before `npm run e2e`.');
}

const PORT = 4317;
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: 2,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Numbers follow the browser's locale (see src/lib/separators.ts): the specs expect en-US unless
    // they set another one, as locale.spec.ts does.
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // An iPhone-sized viewport in desktop Chromium: the app is built for a phone screen.
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/serve.ts dist ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !CI,
    timeout: 30_000,
  },
});
