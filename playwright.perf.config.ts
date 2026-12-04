import { defineConfig } from '@playwright/test';

import proofConfig from './playwright.proof.config';

// The proof kit's performance probe (CLAUDE.md "Proof kit", `npm run
// proof:perf`), run only by scripts/proof.mjs. Its spec ends in .perf.ts,
// which neither the e2e config nor the proof config matches.
//
// The proof config's, with two changes. The browser keeps Chromium's own
// choice of GPU, which on a laptop with two is the integrated one (no
// --force_high_performance_gpu): that is where the canvas is slow. And 2D
// canvases are drawn on the GPU, as in a user's Chrome (no
// --disable-accelerated-2d-canvas): the probe measures time, not pixels.
const dropped = new Set(['--force_high_performance_gpu', '--disable-accelerated-2d-canvas']);

export default defineConfig({
  ...proofConfig,
  testMatch: '**/*.perf.ts',
  outputDir: 'tmp/proof/perf-results',
  use: {
    ...proofConfig.use,
    launchOptions: {
      ...proofConfig.use?.launchOptions,
      args: (proofConfig.use?.launchOptions?.args ?? []).filter((arg) => !dropped.has(arg)),
    },
  },
});
