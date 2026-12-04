#!/usr/bin/env node
/**
 * Condition J of decision 12 (docs/spikes/a10-harfbuzz-diff.md): export the
 * whole corpus of the differential test with every bundled font through the
 * GSUB port and through HarfBuzz, compare the SVG path data, and fail on a
 * difference outside the declared classes. The table of differences is the
 * file snapshot src/editor/text/__snapshots__/harfbuzzSafetyNet.md; pass -u
 * to rewrite it. About a minute; no browser.
 *
 * Usage:  npm run harfbuzz:safety-net [-- -u]
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const vitest = resolve(root, "node_modules", "vitest", "vitest.mjs");
const result = spawnSync(
  process.execPath,
  [vitest, "run", "src/editor/text/harfbuzzSafetyNet.test.ts", ...process.argv.slice(2)],
  { cwd: root, stdio: "inherit", env: { ...process.env, BB_HARFBUZZ_SAFETY_NET: "1" } },
);
process.exit(result.status ?? 1);
