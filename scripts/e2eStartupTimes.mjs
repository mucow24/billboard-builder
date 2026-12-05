#!/usr/bin/env node
/**
 * The editor's start-up times in an e2e run (B35 in
 * docs/reviews/bug-followups.md), read from Playwright's JSON report: for each
 * of the start-up steps that e2e/support/startup.ts names, the median, the
 * 90th percentile and the largest time over every attempt that opened the
 * editor, then each attempt with a step over the threshold or a failed
 * start-up, with its UTC start, worker and test, and what its page said of its
 * scripts and fonts (the `startup-timing` annotations of e2e/support/startup.ts).
 *
 * Usage:  node scripts/e2eStartupTimes.mjs [report] [--slow <ms>]
 *   report   default test-results/e2e-report.json
 *   --slow   the threshold for the list, default 10000
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The steps of `open editor`, in the order startup.ts takes them. */
export const STARTUP_STEPS = ["page load", "stage visible", "harness chunk", "renderer ready"];

/**
 * Every attempt of every test in a Playwright JSON report, with its title and
 * place. The report's top-level suites are files (`describes` is null for
 * those); the suites below them are describes, whose titles lead the test's.
 */
function* attempts(suites, describes = null) {
  for (const suite of suites ?? []) {
    const titles = describes === null ? [] : [...describes, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          yield { title: [...titles, spec.title].join(" › "), file: `${spec.file}:${spec.line}`, result };
        }
      }
    }
    yield* attempts(suite.suites, titles);
  }
}

/** The `open editor` steps of an attempt: a test may open the editor more than once. */
function* openings(steps) {
  for (const step of steps ?? []) {
    if (step.title === "open editor") yield step;
    else yield* openings(step.steps);
  }
}

/**
 * One row per opening of the editor: when its attempt started, its worker,
 * its test, each step's duration (missing when it never started), and whether
 * the opening failed (it has an error, or its attempt failed in it: the last
 * step that started is then the one that ran out).
 */
export function startupRows(report) {
  const rows = [];
  for (const { title, file, result } of attempts(report.suites)) {
    for (const opening of openings(result.steps)) {
      const durations = {};
      for (const step of opening.steps ?? []) {
        if (STARTUP_STEPS.includes(step.title)) durations[step.title] = step.duration;
      }
      const ran = STARTUP_STEPS.filter((name) => name in durations);
      const failed = Boolean(opening.error) || (result.status !== "passed" && ran.length < STARTUP_STEPS.length);
      rows.push({
        start: result.startTime,
        worker: result.workerIndex,
        retry: result.retry,
        title,
        file,
        durations,
        failedIn: failed ? (ran.at(-1) ?? STARTUP_STEPS[0]) : null,
        // What the page said of its scripts and fonts when a start-up of the attempt was slow.
        pageTimings: (result.annotations ?? []).filter((a) => a.type === "startup-timing").map((a) => a.description),
      });
    }
  }
  return rows;
}

/** The value at fraction `p` of the sorted `values` (nearest rank). */
function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

/** The summary as lines. */
export function summarizeStartups(report, { slow = 10_000 } = {}) {
  const rows = startupRows(report);
  const secs = (ms) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);
  const lines = [`E2e start-ups: ${rows.length} openings of the editor`, "  step              median     p90     max"];
  for (const name of STARTUP_STEPS) {
    const values = rows.map((row) => row.durations[name]).filter((value) => value !== undefined);
    lines.push(
      `  ${name.padEnd(16)}${secs(percentile(values, 0.5)).padStart(8)}${secs(percentile(values, 0.9)).padStart(8)}` +
        `${secs(percentile(values, 1)).padStart(8)}`,
    );
  }
  const listed = rows
    .filter((row) => row.failedIn !== null || Object.values(row.durations).some((ms) => ms > slow))
    .sort((a, b) => a.start.localeCompare(b.start));
  lines.push(listed.length ? `  Over ${secs(slow)} or failed (${listed.length}):` : `  None over ${secs(slow)} or failed.`);
  for (const row of listed) {
    const steps = STARTUP_STEPS.filter((name) => name in row.durations)
      .map((name) => `${name} ${secs(row.durations[name])}`)
      .join(", ");
    const failed = row.failedIn ? `, failed in ${row.failedIn}` : "";
    lines.push(`    ${row.start} worker ${row.worker}, attempt ${row.retry + 1}: ${steps}${failed}  ${row.title}  (${row.file})`);
    lines.push(...row.pageTimings.map((timings) => `      ${timings}`));
  }
  return lines;
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const slowAt = args.indexOf("--slow");
  const slow = slowAt >= 0 ? Number(args.splice(slowAt, 2)[1]) : 10_000;
  const path = resolve(args[0] ?? "test-results/e2e-report.json");
  console.log(summarizeStartups(JSON.parse(readFileSync(path, "utf8")), { slow }).join("\n"));
}
