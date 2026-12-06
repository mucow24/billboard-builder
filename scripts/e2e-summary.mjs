#!/usr/bin/env node
/**
 * The summary of an e2e run made in shards, as GitHub's workflow makes it
 * (.github/workflows/e2e.yml): one Playwright JSON report per shard.
 *
 * Usage:  node scripts/e2e-summary.mjs [--shards <count>] <report.json> [...]
 *
 * Prints the reports as one run: the gate's own summary of it
 * (summarizeE2eReport in scripts/preflight.mjs), the tests that failed, each
 * with the shard whose job has its log, and what the check after each test
 * found (the `drawn-canvas` annotations of e2e/support/drawnCanvas.ts). On
 * GitHub it writes the same to the job's summary page.
 *
 * It reports; it does not judge the tests: a shard's job fails by Playwright's
 * exit code. It exits 1 only when a report cannot be read, or, with --shards,
 * when it was given another number of reports than that: the tests of a shard
 * without a report are counted nowhere.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { summarizeE2eReport } from "./preflight.mjs";

/** What the check after a test found, as e2e/support/drawnCanvas.ts writes it. */
const VERDICTS = ["checked", "not at rest", "changed meanwhile"];
/** This file's word for a test the check wrote nothing about: no editor open at its end, a failed test, a GPU. */
const NO_VERDICT = "no verdict";

/** Every test of a Playwright JSON report, with its describe titles and its file and line. */
function* testsOf(suites, describes = null) {
  for (const suite of suites ?? []) {
    // The top-level suites are files; those below them are describes.
    const titles = describes === null ? [] : [...describes, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        yield { title: [...titles, spec.title].join(" › "), file: `${spec.file}:${spec.line}`, test };
      }
    }
    yield* testsOf(suite.suites, titles);
  }
}

/** A report's shard as "shard 3"; "" for a run that was not made in shards. */
const shardOf = (report) => (report.config?.shard ? `shard ${report.config.shard.current}` : "");

/**
 * The reports as one: every suite, the outcome counts added up, and the wall
 * time of the longest, since the shards run side by side.
 */
export function mergeReports(reports) {
  const stats = { duration: 0, expected: 0, flaky: 0, unexpected: 0, skipped: 0 };
  for (const { stats: own = {} } of reports) {
    stats.duration = Math.max(stats.duration, own.duration ?? 0);
    for (const count of ["expected", "flaky", "unexpected", "skipped"]) stats[count] += own[count] ?? 0;
  }
  return { stats, suites: reports.flatMap((report) => report.suites ?? []) };
}

/**
 * The summary of `reports` as lines. `shards` is how many reports the run
 * should have: with fewer or more, the first line says so.
 */
export function summarizeShards(reports, { shards = null } = {}) {
  const tests = reports.flatMap((report) => [...testsOf(report.suites)].map((entry) => ({ ...entry, shard: shardOf(report) })));
  const lines = [];
  if (reports.length > 1 || shards !== null) {
    const missing = shards !== null && reports.length !== shards;
    lines.push(
      `${reports.length}${shards === null ? "" : ` of ${shards}`} shards reported, ${tests.length} tests. ` +
        (missing ? "THE TESTS OF A SHARD WITHOUT A REPORT ARE NOT COUNTED BELOW." : "The wall time below is the longest shard's."),
    );
  }
  lines.push(...summarizeE2eReport(mergeReports(reports)));

  const failed = tests.filter(({ test }) => test.status === "unexpected");
  lines.push(failed.length ? `  Failed (${failed.length}):` : "  Failed: none.");
  lines.push(...failed.map(({ title, file, shard }) => `    ${title}  (${[file, shard].filter(Boolean).join(", ")})`));

  // Errors outside any test: a global timeout, a server that did not start.
  const errors = reports.flatMap((report) => (report.errors ?? []).map((error) => ({ error, shard: shardOf(report) })));
  if (errors.length) lines.push(`  Errors outside the tests (${errors.length}):`);
  lines.push(
    ...errors.map(({ error, shard }) => `    ${String(error.message ?? error).split("\n")[0].slice(0, 200)}${shard ? `  (${shard})` : ""}`),
  );

  // The verdict of a test's last attempt. Only a software renderer gives one.
  const verdicts = new Map([...VERDICTS, NO_VERDICT].map((verdict) => [verdict, 0]));
  for (const { test } of tests) {
    const notes = (test.results?.at(-1)?.annotations ?? []).filter((note) => note.type === "drawn-canvas");
    const said = notes.at(-1)?.description;
    const verdict = VERDICTS.includes(said) ? said : NO_VERDICT;
    verdicts.set(verdict, verdicts.get(verdict) + 1);
  }
  lines.push(
    `  Canvas drawn after each test (e2e/support/drawnCanvas.ts): ${[...verdicts].map(([verdict, count]) => `${count} ${verdict}`).join(", ")}.`,
  );
  return lines;
}

/** Runs the command; resolves to the exit code. */
export function main(argv, { log = console.log, env = process.env } = {}) {
  const at = argv.indexOf("--shards");
  const shards = at < 0 ? null : Number(argv[at + 1]);
  const paths = at < 0 ? argv : [...argv.slice(0, at), ...argv.slice(at + 2)];
  if (paths.length === 0 || (shards !== null && !(Number.isInteger(shards) && shards > 0))) {
    log("Usage: node scripts/e2e-summary.mjs [--shards <count>] <report.json> [...]");
    return 1;
  }
  const reports = [];
  const unread = [];
  for (const path of paths) {
    try {
      reports.push(JSON.parse(readFileSync(resolve(path), "utf8")));
    } catch (e) {
      unread.push(`Could not read ${path}: ${e.code === "ENOENT" ? "no such file" : e.message}`);
    }
  }
  const lines = [...unread, ...summarizeShards(reports, { shards })];
  log(lines.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
  return unread.length > 0 || (shards !== null && reports.length !== shards) ? 1 : 0;
}

// Run when executed, not when imported by the tests.
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
