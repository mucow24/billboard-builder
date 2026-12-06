// @vitest-environment node
/**
 * The summary of an e2e run made in shards (scripts/e2e-summary.mjs), from
 * reports written here.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { main, mergeReports, summarizeShards } from "./e2e-summary.mjs";
import { summarizeE2eReport } from "./preflight.mjs";

const drawn = (description) => ({ type: "drawn-canvas", description });
const result = (status, ...annotations) => ({ status, duration: 1_000, workerIndex: 0, annotations });
const spec = (title, line, status, ...results) => ({ title, file: "a.spec.ts", line, tests: [{ status, results }] });
const report = (shard, stats, specs, errors = []) => ({
  config: { shard },
  stats,
  suites: [{ title: "a.spec.ts", file: "a.spec.ts", specs }],
  errors,
});

const FIRST = report({ current: 1, total: 2 }, { duration: 60_000, expected: 2, flaky: 0, unexpected: 0, skipped: 0 }, [
  spec("opens", 5, "expected", result("passed", drawn("checked"))),
  spec("zooms", 9, "expected", result("passed", drawn("not at rest"))),
]);
const SECOND = report({ current: 2, total: 2 }, { duration: 90_000, expected: 1, flaky: 1, unexpected: 1, skipped: 0 }, [
  spec("exports", 20, "expected", result("passed", drawn("changed meanwhile"))),
  // The verdict is the last attempt's.
  spec("drags", 30, "flaky", result("failed"), result("passed", drawn("checked"))),
  spec("fails", 40, "unexpected", result("failed"), result("failed")),
]);

describe("mergeReports", () => {
  it("adds up the outcomes, keeps every suite, and takes the longest shard's wall time", () => {
    const merged = mergeReports([FIRST, SECOND]);
    expect(merged.stats).toEqual({ duration: 90_000, expected: 3, flaky: 1, unexpected: 1, skipped: 0 });
    expect(merged.suites).toEqual([...FIRST.suites, ...SECOND.suites]);
  });

  it("takes a report without counts as it is", () => {
    expect(mergeReports([{}, FIRST]).stats).toEqual(FIRST.stats);
  });
});

describe("summarizeShards", () => {
  it("is the gate's summary of the shards as one run, then the failed tests with their shard and the canvas check's verdicts", () => {
    const lines = summarizeShards([FIRST, SECOND], { shards: 2 });
    const gate = summarizeE2eReport(mergeReports([FIRST, SECOND]));
    expect(gate).toContain("  Wall time 90.0s: 3 passed, 1 flaky, 1 failed, 0 skipped.");
    expect(lines).toEqual([
      "2 of 2 shards reported, 5 tests. The wall time below is the longest shard's.",
      ...gate,
      "  Failed (1):",
      "    fails  (a.spec.ts:40, shard 2)",
      "  Canvas drawn after each test (e2e/support/drawnCanvas.ts): 2 checked, 1 not at rest, 1 changed meanwhile, 1 no verdict.",
    ]);
  });

  it("says so first when a shard has no report", () => {
    expect(summarizeShards([FIRST], { shards: 2 })[0]).toBe(
      "1 of 2 shards reported, 2 tests. THE TESTS OF A SHARD WITHOUT A REPORT ARE NOT COUNTED BELOW.",
    );
  });

  it("summarizes one report of a run without shards, as the gate's run is", () => {
    const whole = { ...SECOND, config: { shard: null } };
    expect(summarizeShards([whole])).toEqual([
      ...summarizeE2eReport(whole),
      "  Failed (1):",
      "    fails  (a.spec.ts:40)",
      "  Canvas drawn after each test (e2e/support/drawnCanvas.ts): 1 checked, 0 not at rest, 1 changed meanwhile, 1 no verdict.",
    ]);
  });

  it("lists the errors outside any test, with their shard", () => {
    const stopped = report({ current: 1, total: 2 }, FIRST.stats, FIRST.suites[0].specs, [
      { message: "Timed out waiting 300s for the global timeout\n    at somewhere" },
    ]);
    expect(summarizeShards([stopped]).slice(-4)).toEqual([
      "  Failed: none.",
      "  Errors outside the tests (1):",
      "    Timed out waiting 300s for the global timeout  (shard 1)",
      "  Canvas drawn after each test (e2e/support/drawnCanvas.ts): 1 checked, 1 not at rest, 0 changed meanwhile, 0 no verdict.",
    ]);
  });
});

describe("the command", () => {
  let dir;
  let printed;
  const log = (text) => printed.push(text);
  const write = (name, value) => {
    const path = join(dir, name);
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
    return path;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "e2e-summary-"));
    printed = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("prints the summary of the reports it is given, and exits 0 whatever the tests did", () => {
    const paths = [write("1.json", FIRST), write("2.json", SECOND)];
    expect(main(["--shards", "2", ...paths], { log, env: {} })).toBe(0);
    expect(printed).toEqual([summarizeShards([FIRST, SECOND], { shards: 2 }).join("\n")]);
  });

  it("writes the same to GitHub's summary page of the job", () => {
    const page = join(dir, "summary.md");
    writeFileSync(page, "before\n");
    expect(main([write("1.json", FIRST)], { log, env: { GITHUB_STEP_SUMMARY: page } })).toBe(0);
    expect(readFileSync(page, "utf8")).toBe(`before\n\`\`\`\n${summarizeShards([FIRST]).join("\n")}\n\`\`\`\n`);
  });

  it("exits 1 when it was given fewer reports than the run has shards", () => {
    expect(main([write("1.json", FIRST), "--shards", "2"], { log, env: {} })).toBe(1);
    expect(printed[0]).toContain("1 of 2 shards reported");
  });

  it("exits 1 for a report it cannot read, and summarizes the others", () => {
    const missing = join(dir, "none.json");
    expect(main([missing, write("broken.json", "{"), write("1.json", FIRST)], { log, env: {} })).toBe(1);
    const [first, second, ...rest] = printed[0].split("\n");
    expect(first).toBe(`Could not read ${missing}: no such file`);
    expect(second).toContain("Could not read");
    expect(rest).toEqual(summarizeShards([FIRST]));
  });

  it.each([[[]], [["--shards", "16"]], [["--shards", "many", "1.json"]]])("exits 1 with its usage for %j", (argv) => {
    expect(main(argv, { log, env: {} })).toBe(1);
    expect(printed).toEqual(["Usage: node scripts/e2e-summary.mjs [--shards <count>] <report.json> [...]"]);
  });
});
