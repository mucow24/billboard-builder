#!/usr/bin/env node
/**
 * Checks that a build holds the e2e test harness exactly when it should: the
 * build `npm run e2e` makes (VITE_BB_TEST=1) must hold it, and every other
 * build, the deployed one among them, must hold none of it.
 *
 * The harness (src/editor/rendering/stage/testHarness) and the synthetic dispatcher
 * it mounts (src/editor/rendering/stage/testHarness/canvasTestApi.ts) each carry a text
 * that survives minifying; this looks for those texts in the built scripts.
 * `npm run build` runs it after `vite build`, so GitHub CI (the gate's build
 * step) and the Pages deploy run it too.
 *
 * Usage:  node scripts/check-bundle.mjs [dist directory]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");

/** A text of each harness module that a build keeps, with the file it is in. */
export const MARKERS = [
  { text: "BB test harness", source: "src/editor/rendering/stage/testHarness/TestHarness.tsx" },
  { text: "__BB_TEST__: no rendered item", source: "src/editor/rendering/stage/testHarness/canvasTestApi.ts" },
  { text: "proof kit: nothing to capture in", source: "src/editor/rendering/stage/testHarness/exportCapture.ts" },
  {
    text: "so the probe cannot count what the renderer holds",
    source: "src/editor/rendering/stage/testHarness/rendererStats.ts",
  },
];

function scriptsUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scriptsUnder(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });
}

/** The markers found in the scripts of a build, by text. */
export function findMarkers(distDir) {
  const scripts = scriptsUnder(distDir).map((path) => readFileSync(path, "utf8"));
  return MARKERS.filter(({ text }) => scripts.some((script) => script.includes(text))).map(({ text }) => text);
}

/** The problems with a build: an empty list when it holds the harness exactly when `withHarness`. */
export function checkBundle(distDir, withHarness) {
  if (!existsSync(distDir)) return [`No build at ${distDir}.`];
  const found = findMarkers(distDir);
  if (withHarness) {
    return MARKERS.filter(({ text }) => !found.includes(text)).map(
      ({ text, source }) => `The e2e build lacks the test harness: "${text}" (${source}) is in none of its scripts.`,
    );
  }
  return found.map(
    (text) => `The build holds test harness code: "${text}" (${MARKERS.find((m) => m.text === text).source}).`,
  );
}

export function main(argv, env = process.env) {
  const distDir = resolve(root, argv[0] ?? "dist");
  const withHarness = env.VITE_BB_TEST === "1";
  const problems = checkBundle(distDir, withHarness);
  if (problems.length > 0) {
    problems.forEach((problem) => console.error(`check-bundle: ${problem}`));
    return 1;
  }
  console.log(`check-bundle: the build ${withHarness ? "holds" : "holds no"} test harness, as it should.`);
  return 0;
}

// Run when executed, not when imported by the tests.
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
