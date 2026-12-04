#!/usr/bin/env node
/**
 * A stand-in for an e2e run, used by e2eQueue.test.mjs. It takes a turn in
 * the queue named by BB_E2E_QUEUE_DIR and does pretend work in place of
 * Playwright, logging what happens as JSON lines.
 *
 * Usage:
 *   node e2eQueue.testChild.mjs run <label> <log file> <work>
 *     <work> is a number of milliseconds, or "until:<path>" to work until
 *     that file exists.
 *   node e2eQueue.testChild.mjs spawn <label> <log file> <work>
 *     Starts a `run` child with the same arguments, then stays alive until
 *     killed (the intermediate parent in the parent-death test).
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { E2eQueueParentGone, withE2eTurn } from "./e2eQueue.mjs";

const [mode, label, logFile, work] = process.argv.slice(2);
const log = (event, extra = {}) =>
  appendFileSync(logFile, JSON.stringify({ event, label, pid: process.pid, t: Date.now(), ...extra }) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === "spawn") {
  // Detached: on Windows, Node puts the children it spawns in a job that
  // kills them when the parent dies. A shell (the real case: an agent's
  // stopped task) does not, and neither does a detached child.
  const child = spawn(process.execPath, [import.meta.filename, "run", label, logFile, work], {
    stdio: "inherit",
    detached: true,
  });
  log("spawned", { child: child.pid });
  setInterval(() => {}, 60_000);
} else {
  try {
    await withE2eTurn(label, async () => {
      log("start");
      if (work.startsWith("until:")) {
        const path = work.slice("until:".length);
        while (!existsSync(path)) await sleep(20);
      } else {
        await sleep(Number(work));
      }
      log("end");
    });
    process.exit(0);
  } catch (e) {
    if (e instanceof E2eQueueParentGone) {
      log("aborted", { message: e.message });
      console.log(e.message);
      process.exit(3);
    }
    throw e;
  }
}
