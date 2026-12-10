import { defineConfig, devices } from '@playwright/test';

// Browser runs on this machine go one at a time, through the e2e queue in
// scripts/run-e2e.mjs (see scripts/e2eQueue.mjs). It passes its ticket in
// BB_E2E_QUEUE_TICKET; without one, refuse to start, so a bare
// `npx playwright test` cannot run beside another session's suite. Workers
// evaluate this file again and inherit the variable.
if (!process.env.BB_E2E_QUEUE_TICKET) {
  throw new Error(
    'Browser runs on this machine go one at a time through the e2e queue. ' +
      'Run `npm run e2e -- <playwright args>` instead of `npx playwright test` ' +
      '(for example `npm run e2e -- e2e/foo.spec.ts -g "title"`).',
  );
}

// Worker count. BB_E2E_WORKERS (a positive integer) turns it down without a
// code change; anything else, or nothing, means 8.
const requestedWorkers = Number(process.env.BB_E2E_WORKERS);
const workers =
  Number.isInteger(requestedWorkers) && requestedWorkers > 0 ? requestedWorkers : 8;

// What draws the canvas. Nothing, or `gpu`: the machine's GPU through D3D11,
// which is the local gate's. `software`: Windows' software renderer (WARP),
// which is what a GitHub runner has, and what .github/workflows/e2e.yml sets;
// set it on a developer's machine to see a test as the runners draw it. Where
// it draws, every test that passed is checked for a canvas that was not drawn
// again (e2e/support/drawnCanvas.ts), which no GPU run checks.
const renderer = process.env.BB_E2E_RENDERER || 'gpu';
if (renderer !== 'gpu' && renderer !== 'software') {
  throw new Error(`BB_E2E_RENDERER is "${renderer}": it is "gpu" (the default) or "software".`);
}
// WARP is Direct3D, so only Windows has it. Elsewhere Chromium gave the page
// no WebGL at all, Pixi fell back to its 2D canvas renderer, and every test
// that exports threw inside Pixi ("reading 'push'", B103). A Linux cloud
// session needs no switch: its Chromium already draws in software (SwiftShader).
if (renderer === 'software' && process.platform !== 'win32') {
  throw new Error(
    'BB_E2E_RENDERER=software asks for Windows\' software renderer (WARP), which only Windows has. ' +
      'Unset it: off Windows the default already draws in software (SwiftShader in a cloud session).',
  );
}

// GitHub sets CI on its runners. Their four cores are the software renderer's:
// no video is recorded there, and the build gets longer to finish.
const onCi = Boolean(process.env.CI);

// The e2e server has no fixed port. scripts/e2e-server.mjs serves this
// checkout's build on a free port assigned by the operating system and prints
// its address; `webServer.wait` below captures that address into
// process.env.E2E_BASE_URL. Playwright starts the server before it starts any
// worker, and every worker evaluates this file again, so `use.baseURL` below
// resolves to the server this run started. (In the main process the variable
// is still unset when this file is first evaluated; nothing there needs it.)
//
// Do not add `port`, `url` or `reuseExistingServer` to `webServer`: with any
// of them Playwright probes an address and accepts whatever answers there,
// which is how a run used to end up testing another checkout's build.
//
// The build under test is given a placeholder key for the Google Fonts API, in
// place of whatever key the machine has: "Import font from Google…" is only in
// the font menu of a build that has a key. No spec reaches Google with it: the
// specs whose pages ask Google answer its requests themselves (see
// e2e/support/googleFonts.ts), and the browser can reach no outside host (see
// --host-resolver-rules below).
//
// VITE_BB_TEST=1 compiles the test harness (window.__BB_TEST__: .state and .point,
// the synthetic pointer dispatcher, the proof kit's capture;
// src/editor/rendering/stage/testHarness) into the build under test;
// no other build has it (scripts/check-bundle.mjs, run by `npm run build`).
const playwrightEnv: Record<string, string> = {
  ...process.env,
  VITE_GOOGLE_FONTS_API_KEY: 'e2e-placeholder-key',
  VITE_BB_TEST: '1',
};

// Playwright child processes set FORCE_COLOR, which makes Node warn if NO_COLOR is inherited too.
delete playwrightEnv.NO_COLOR;
delete process.env.NO_COLOR;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers,
  retries: 1,
  // The JSON report is what the gate reads to print the run's wall time, its
  // slowest tests and the tests that passed only on retry (see
  // scripts/preflight.mjs, which names the same file). test-results/ is
  // git-ignored, and Playwright empties it at the start of every run.
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-report.json' }]],
  reportSlowTests: { max: 10, threshold: 20_000 },
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: process.env.E2E_BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: onCi ? 'off' : 'retain-on-failure',
    launchOptions: {
      // The canvas is drawn with WebGL through D3D11: by the GPU in the local
      // gate, by WARP on GitHub's runners (see "E2E on GitHub" in CLAUDE.md).
      //
      // --force_high_performance_gpu: on laptops with two GPUs, Chromium's
      // D3D11 backend otherwise picks the integrated one, and eight workers
      // drawing WebGL on it starve the desktop compositor until the machine
      // stops responding to input. With one GPU the flag changes nothing.
      //
      // --host-resolver-rules: the browser resolves no host name but this
      // machine's own, so a request that no spec answers for fails at once
      // (net::ERR_NAME_NOT_RESOLVED) and never leaves the machine. Without it
      // a test's page can reach Google unasked: the editor looks up every font
      // a canvas is missing (e2e/editor.no-network.spec.ts).
      args: [
        ...(renderer === 'software'
          ? ['--use-angle=d3d11-warp', '--enable-gpu', '--ignore-gpu-blocklist']
          : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu']),
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      ],
    },
  },
  webServer: {
    command: 'npm run build && node scripts/e2e-server.mjs',
    env: playwrightEnv,
    // Ready when this run's own server process says so. The named group is
    // stored in process.env under its upper-cased name.
    wait: {
      stderr: /^E2E preview server: serving .* at (?<E2E_BASE_URL>http:\/\/127\.0\.0\.1:\d+)/m,
    },
    timeout: onCi ? 300_000 : 120_000,
  },
  projects: [
    {
      name: 'chromium',
      // The preset's viewport, 1280 by 720, is the size every test runs at. (A
      // viewport of 1600 by 1200 set above, under `use`, never applied: the
      // preset's replaced it.)
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],
});
