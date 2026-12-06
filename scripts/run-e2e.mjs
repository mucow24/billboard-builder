#!/usr/bin/env node
/**
 * E2E test runner — thin wrapper around `playwright test` so the npm
 * scripts have a single entrypoint to call.
 *
 * It waits for its turn in the e2e queue (scripts/e2eQueue.mjs) first, so
 * only one browser run is ever going on this machine. Playwright refuses to
 * start without the ticket this passes it (see playwright.config.ts).
 *
 * Usage:  node scripts/run-e2e.mjs [playwright args...]
 *   e.g.  node scripts/run-e2e.mjs --headed
 *         node scripts/run-e2e.mjs e2e/foo.spec.ts -g "some title"
 */
import { spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
import { resolve } from "node:path";
import { E2eQueueParentGone, withE2eTurn } from "./e2eQueue.mjs";

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
const args = process.argv.slice(2);

// Run the suite below normal priority. Every process started from here
// (Playwright, its workers, the build, the server, the browsers) inherits
// it, so the tests still use every idle core but give way to whatever the
// person at the machine is doing. Nobody is at a GitHub runner (it sets CI):
// there the suite keeps the priority it was started with.
if (!process.env.CI) {
  try {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here; run at the inherited priority.
  }
}

// An async spawn, not execFileSync: the queue's heartbeat timer has to keep
// running while the suite does.
let code;
try {
  code = await withE2eTurn(
    ["e2e", ...args].join(" "),
    ({ env, track }) =>
      new Promise((resolveExit, reject) => {
        const child = spawn(process.execPath, [cli, "test", ...args], {
          stdio: "inherit",
          cwd: root,
          env,
        });
        track(child);
        child.on("error", reject);
        child.on("exit", (status) => resolveExit(status ?? 1));
      }),
    { checkout: root },
  );
} catch (e) {
  console.error(e instanceof E2eQueueParentGone ? e.message : e);
  process.exit(1);
}
process.exit(code);
