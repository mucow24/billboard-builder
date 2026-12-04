import { defineConfig, devices } from '@playwright/test';

import base from './playwright.config';

// The computed-style dump (scripts/css-dump.mjs, e2e/css-dump.dump.ts): the
// suite's config, with its build, server, browser flags and queue check, but
// only the dump, on one worker, with no retries, at a fixed window size.
export default defineConfig({
  ...base,
  testMatch: 'css-dump.dump.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { ...base.use, trace: 'off', video: 'off' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    },
  ],
});
