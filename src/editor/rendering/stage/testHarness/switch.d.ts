/**
 * Whether this build holds the e2e test harness: true on the dev server, in
 * Vitest and in a build made with VITE_BB_TEST=1; false in any other build,
 * so the harness is dropped from it. Set by `define` in vite.config.ts.
 */
declare const __BB_TEST_HARNESS__: boolean;
