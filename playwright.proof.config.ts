import { defineConfig } from '@playwright/test';

import e2eConfig from './playwright.config';

// The proof kit's own config (CLAUDE.md "Proof kit"), run only by
// scripts/proof.mjs: never by `npm run e2e` or the gate, which use
// playwright.config.ts, whose specs end in .spec.ts. The proof kit's end in
// .proof.ts, which that config does not match.
//
// Everything else is the e2e config's, imported: the queue guard (importing it
// throws without a queue ticket, so a bare `npx playwright test --config
// playwright.proof.config.ts` refuses too), the build and server of this
// checkout, and the browser's GPU flags.
export default defineConfig({
  ...e2eConfig,
  testDir: './e2e/proof',
  testMatch: '**/*.proof.ts',
  // One test at a time, in order, and no second try: a capture that needed a
  // retry would hide the nondeterminism the kit exists to catch.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  // Not test-results/: that holds the last e2e run's report.
  outputDir: 'tmp/proof/test-results',
  timeout: 60 * 60_000,
});
