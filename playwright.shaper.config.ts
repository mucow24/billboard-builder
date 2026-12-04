import { defineConfig, devices } from '@playwright/test';

import e2eConfig from './playwright.config';

// The text shaper's check in every browser (condition I of decision 12,
// docs/reviews/a10-harfbuzz-diff.md): HarfBuzz's WASM file loads and an SVG
// export completes in Chromium, Firefox and WebKit. Run through the e2e queue,
// with the browser builds Playwright has installed:
//
//   npm run e2e -- --config playwright.shaper.config.ts
//
// Its spec ends in .shaper.ts, which the e2e config and the gate do not match.
// Everything else is the e2e config's, imported: the queue guard, and the build
// and server of this checkout.
export default defineConfig({
  ...e2eConfig,
  testDir: './e2e/shaper',
  testMatch: '**/*.shaper.ts',
  outputDir: 'tmp/shaper/test-results',
  reporter: [['list']],
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: e2eConfig.use?.launchOptions } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: {} } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], launchOptions: {} } },
  ],
});
