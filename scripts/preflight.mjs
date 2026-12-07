#!/usr/bin/env node
/**
 * Preflight gate — runs all quality checks on the checkout.
 * This file is the one definition of the gate's steps; CI runs it too, with
 * --skip-e2e (see "E2E on GitHub" in CLAUDE.md).
 *
 * A full run (no flags) reports on the pushed HEAD commit: it posts the
 * commit status `preflight` (pending, then success or failure), which main
 * requires before a pull request can merge. Push first; pushing is ungated.
 * A run with either flag posts nothing.
 *
 * Its first check is the interaction matrix (scripts/check-matrix.mjs, strict):
 * every matrix row is in a test title or marked as a gap, and every id in a
 * test title is a row.
 *
 * After the e2e step, passed or failed, it prints a summary of the run from
 * Playwright's JSON report: wall time, slowest tests, tests that passed only
 * on retry, console errors.
 *
 * Usage:  node scripts/preflight.mjs [flags]
 *
 * Flags:
 *   --skip-clean-check   Skip the clean-working-tree check
 *   --skip-e2e           Build instead of running e2e tests (the e2e run
 *                        builds the checkout itself)
 */
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");

/** Playwright's JSON report: playwright.config.ts names the same file. */
const E2E_REPORT = "test-results/e2e-report.json";

/** The commit a full run is reporting on, until its final status is posted. */
let reporting = null;
let currentChild = null;

/**
 * Runs a command in the checkout. Gate steps are one shell string each
 * (`shell: true`, no args); git and gh run without a shell. Resolves to the
 * trimmed stdout when `capture` is set, and rejects on a non-zero exit.
 */
export function run(cmd, args = [], { shell = false, capture = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd: root, shell, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    currentChild = child;
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", fail);
    child.on("close", (code) => {
      currentChild = null;
      if (code === 0) done(out.trim());
      else fail(Object.assign(new Error(`${cmd} exited with ${code}: ${err.trim()}`), { stderr: err }));
    });
  });
}

/** Posts the `preflight` commit status. Throws if GitHub does not take it. */
export async function postStatus(sha, state, description, exec = run) {
  await exec("gh", ["api", "--method", "POST", `repos/{owner}/{repo}/statuses/${sha}`,
    "-f", `state=${state}`, "-f", "context=preflight", "-f", `description=${description}`], { capture: true });
}

/** Whether GitHub has the commit (it refuses a status for one it does not have). */
export async function commitOnGitHub(sha, exec = run) {
  try {
    await exec("gh", ["api", `repos/{owner}/{repo}/commits/${sha}`, "--silent"], { capture: true });
    return true;
  } catch (e) {
    if (/HTTP 4(04|22)/.test(e.stderr ?? "")) return false;
    throw e;
  }
}

/** True when the tree is clean and HEAD is still `sha`. */
export async function treeUnchanged(sha, exec = run) {
  const status = await exec("git", ["status", "--porcelain"], { capture: true });
  const head = await exec("git", ["rev-parse", "HEAD"], { capture: true });
  return status === "" && head === sha;
}

/** Runs the gate; resolves to the exit code. */
export async function runGate(argv, exec = run) {
  const skipClean = argv.includes("--skip-clean-check");
  const skipE2e = argv.includes("--skip-e2e");
  const sh = (command) => () => exec(command, [], { shell: true });
  const steps = [
    ...(!skipClean ? [{ label: "Checking working tree is clean", fn: () => checkClean(exec) }] : []),
    // Right after the clean-tree check: it needs no build and fails fast, and
    // its report shows on CI.
    { label: "Interaction matrix", fn: sh("npm run check-matrix") },
    { label: "Lint", fn: sh("npm run lint") },
    // Dead code (knip.json): first with tests and e2e counted as users, then
    // without them, so an export only a test calls fails too.
    { label: "Dead code", fn: sh("npx knip") },
    { label: "Dead code (production)", fn: sh("npx knip --production") },
    { label: "Typecheck", fn: sh("npm run typecheck") },
    { label: "Unit/integration tests", fn: sh("npm test") },
    skipE2e
      ? { label: "Build", fn: sh("npm run build") }
      : // --forbid-only: a committed test.only fails the gate instead of
        // quietly running one test.
        { label: "E2e tests", fn: sh("npm run e2e -- --forbid-only"), after: printE2eSummary },
  ];

  console.log("\n=== Preflight Gate ===\n");
  let sha = null;
  if (skipClean || skipE2e) {
    console.log("Posting no `preflight` status: only a run without --skip-e2e and --skip-clean-check reports.\n");
  } else {
    sha = await exec("git", ["rev-parse", "HEAD"], { capture: true });
    if (!(await commitOnGitHub(sha, exec))) {
      console.log(`push first: pushing is ungated, and the gate reports on a pushed commit (GitHub does not have ${sha.slice(0, 7)}).\n`);
      return 1;
    }
    await postStatus(sha, "pending", "running", exec);
    reporting = sha;
    console.log(`Reporting on ${sha.slice(0, 7)} as the \`preflight\` status (pending).\n`);
  }

  const totalStart = Date.now();
  for (let i = 0; i < steps.length; i++) {
    const { label, fn, after } = steps[i];
    process.stdout.write(`[${i + 1}/${steps.length}] ${label}...`);
    const start = Date.now();
    try {
      await fn();
      console.log(`  OK  (${seconds(start)}s)`);
      after?.(start);
    } catch {
      console.log(`  FAILED  (${seconds(start)}s)`);
      after?.(start);
      console.log(`\n=== Preflight FAILED at step ${i + 1}: ${label} ===\n`);
      await report("failure", `failed: ${label}`, exec);
      return 1;
    }
  }

  if (sha && !(await treeUnchanged(sha, exec))) {
    console.log("\n=== Preflight FAILED: the tree or HEAD changed during the run ===\n");
    await report("failure", "tree changed during the run", exec);
    return 1;
  }
  await report("success", `passed in ${seconds(totalStart)}s`, exec);
  console.log(`\n=== All checks passed (${seconds(totalStart)}s) ===\n`);
  return 0;
}

/** Posts the final status of a full run; a run that posts nothing skips it. */
async function report(state, description, exec) {
  const sha = reporting;
  reporting = null;
  if (sha) await postStatus(sha, state, description, exec);
}

async function checkClean(exec) {
  const out = await exec("git", ["status", "--porcelain"], { capture: true });
  if (out) {
    console.log(`\n\n${out}`);
    throw new Error("Working tree is not clean");
  }
}

function seconds(start) {
  return ((Date.now() - start) / 1000).toFixed(1);
}

/**
 * Prints the summary of the e2e run that started at `since`, from its JSON
 * report. Never throws: a missing, older or unreadable report is one line.
 */
function printE2eSummary(since) {
  const path = resolve(root, E2E_REPORT);
  try {
    if (statSync(path).mtimeMs < since) {
      console.log(`\nNo e2e report from this run (${E2E_REPORT} is older).`);
      return;
    }
    console.log(`\n${summarizeE2eReport(JSON.parse(readFileSync(path, "utf8"))).join("\n")}\n`);
  } catch (e) {
    console.log(`\nNo e2e summary: ${e.code === "ENOENT" ? `${E2E_REPORT} was not written` : e.message}.`);
  }
}

/**
 * Every test in a Playwright JSON report, with its file and describe titles.
 * The report's top-level suites are files (`describes` is null for those);
 * the suites below them are describes.
 */
function* reportTests(suites, describes) {
  for (const suite of suites ?? []) {
    const titles = describes === null ? [] : [...describes, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        yield { title: [...titles, spec.title].join(" › "), file: `${spec.file}:${spec.line}`, test };
      }
    }
    yield* reportTests(suite.suites, titles);
  }
}

/**
 * The gate's summary of a Playwright JSON report, as lines: wall time and
 * outcome counts, the `slowest` slowest tests (every attempt counted), the
 * tests that passed only on retry, how many tests logged console errors,
 * with the `consoleMessages` most frequent messages, the failed requests to
 * the test server by error with the first `failedRequests` paths and tests of
 * each, and how long the text shaper took to load where a test recorded it.
 */
export function summarizeE2eReport(report, { slowest = 10, consoleMessages = 10, failedRequests = 5 } = {}) {
  const { stats = {} } = report;
  const tests = [...reportTests(report.suites, null)].map((t) => ({
    ...t,
    attempts: t.test.results?.length ?? 0,
    duration: (t.test.results ?? []).reduce((sum, r) => sum + (r.duration ?? 0), 0),
  }));
  const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const lines = [
    "E2e summary",
    `  Wall time ${secs(stats.duration ?? 0)}: ${stats.expected ?? 0} passed, ${stats.flaky ?? 0} flaky, ` +
      `${stats.unexpected ?? 0} failed, ${stats.skipped ?? 0} skipped.`,
    `  Slowest ${Math.min(slowest, tests.length)} tests:`,
    ...tests
      .sort((a, b) => b.duration - a.duration)
      .slice(0, slowest)
      .map((t) => `    ${secs(t.duration).padStart(7)}  ${t.title}  (${t.file}${t.attempts > 1 ? `, ${t.attempts} attempts` : ""})`),
  ];
  const flaky = tests.filter((t) => t.test.status === "flaky");
  lines.push(flaky.length ? `  Passed only on retry (${flaky.length}):` : "  Passed only on retry: none.");
  lines.push(...flaky.map((t) => `    ${t.title}  (${t.file})`));

  // e2e/support/test.ts records each distinct console error of a test as a
  // `console-error` annotation of its attempt; they do not fail the test.
  const testsByMessage = new Map();
  let testsWithConsoleErrors = 0;
  for (const { test } of tests) {
    const annotations = [test.annotations ?? [], ...(test.results ?? []).map((r) => r.annotations ?? [])].flat();
    const messages = new Set(annotations.filter((a) => a.type === "console-error").map((a) => a.description));
    if (messages.size > 0) testsWithConsoleErrors++;
    for (const message of messages) testsByMessage.set(message, (testsByMessage.get(message) ?? 0) + 1);
  }
  if (testsByMessage.size === 0) {
    lines.push("  Console errors: none.");
  } else {
    const shown = Math.min(consoleMessages, testsByMessage.size);
    lines.push(`  Console errors in ${testsWithConsoleErrors} tests, ${testsByMessage.size} distinct; most frequent ${shown}:`);
    lines.push(
      ...[...testsByMessage]
        .sort((a, b) => b[1] - a[1])
        .slice(0, consoleMessages)
        .map(([message, count]) => `    ${String(count).padStart(4)} tests  ${message}`),
    );
  }

  // e2e/support/test.ts records each failed request to the test server as a
  // `request-failed` annotation of its attempt, "<UTC time> <error> <path>".
  // One error in several workers at one moment is an event on the machine,
  // not in one test (B30). test-results/e2e-server.log has the server's side.
  // A test that passed on retry is named nowhere else, and the next run clears
  // test-results/, so each error lists its first `failedRequests` paths and tests.
  // An attempt with more failed requests than it records has a
  // `request-failed-dropped` annotation: its errors are counted as "at least".
  const failures = new Map();
  for (const { test, title, file } of tests) {
    for (const result of test.results ?? []) {
      const annotations = result.annotations ?? [];
      const dropped = annotations.some((a) => a.type === "request-failed-dropped");
      for (const { description } of annotations.filter((a) => a.type === "request-failed")) {
        const [time, error, path = ""] = description.split(" ");
        const entry = failures.get(error) ?? { tests: new Set(), workers: new Set(), requests: [], atLeast: false };
        entry.tests.add(test);
        entry.workers.add(result.workerIndex);
        entry.requests.push({ time, where: `${path}  ${title}  (${file})` });
        entry.atLeast ||= dropped;
        failures.set(error, entry);
      }
    }
  }
  lines.push(`  Failed requests to the test server${failures.size ? " (UTC; see test-results/e2e-server.log):" : ": none."}`);
  for (const [error, { tests: inTests, workers, requests, atLeast }] of failures) {
    requests.sort((a, b) => a.time.localeCompare(b.time));
    const [first, last] = [requests[0].time.slice(11, 23), requests.at(-1).time.slice(11, 23)];
    const span = requests.length > 1 ? `${first} to ${last}` : first;
    const count = `${atLeast ? "at least " : ""}${requests.length}`;
    lines.push(
      `    ${error}: ${count} in ${inTests.size} tests, workers ${[...workers].sort((a, b) => a - b).join(", ")}, ${span}`,
    );
    const places = [...new Set(requests.map((r) => r.where))];
    lines.push(...places.slice(0, failedRequests).map((where) => `      ${where}`));
    if (places.length > failedRequests) lines.push(`      and ${places.length - failedRequests} more`);
  }

  // e2e/editor.export-svg.spec.ts records how long the text shaper (HarfBuzz)
  // took to load, fetch to ready, as a `shaper-load` annotation.
  for (const { test, title, file } of tests) {
    const annotations = [test.annotations ?? [], ...(test.results ?? []).map((r) => r.annotations ?? [])].flat();
    const load = annotations.filter((a) => a.type === "shaper-load").at(-1);
    if (load) lines.push(`  Text shaper load: ${load.description}, in ${title}  (${file})`);
  }
  return lines;
}

/** Ctrl+C, Ctrl+Break or a polite kill: post failure, best effort, then exit. */
async function interrupted() {
  currentChild?.kill();
  console.log("\n=== Preflight interrupted ===\n");
  try {
    await report("failure", "interrupted", run);
  } catch (e) {
    console.error(`Could not post the failure status: ${e.message}`);
  }
  process.exit(130);
}

// Run when executed, not when imported by the tests. (import.meta.main only
// exists from Node 24.2; engines allows any 24.x, and a gate that silently
// ran nothing would pass.)
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(signal, interrupted);
  runGate(process.argv.slice(2)).then(
    (code) => process.exit(code),
    async (e) => {
      // A gate that cannot report is not a pass.
      console.error(`\n=== Preflight FAILED: ${e.message} ===\n`);
      await report("failure", "gate error", run).catch(() => {});
      process.exit(1);
    },
  );
}
