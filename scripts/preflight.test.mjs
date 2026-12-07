// @vitest-environment node
/**
 * The gate's steps (scripts/preflight.mjs), driven through a fake command
 * runner: no step or git command is really run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runGate, summarizeE2eReport } from "./preflight.mjs";

/** A runner that answers git with a clean tree, and fails the command `failing`. */
function fakeRunner({ failing = null } = {}) {
  const calls = [];
  const exec = vi.fn(async (cmd, args = []) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === failing) throw new Error(`${cmd} failed`);
    return "";
  });
  return { exec, calls };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});
afterEach(() => vi.restoreAllMocks());

describe("runGate", () => {
  it("checks the tree, then runs every step and the e2e tests, on a full run", async () => {
    const { exec, calls } = fakeRunner();
    expect(await runGate([], exec)).toBe(0);
    expect(calls[0]).toBe("git status --porcelain");
    expect(calls).toContain("npm run e2e -- --forbid-only");
    expect(calls.some((c) => c.startsWith("gh"))).toBe(false);
  });

  it("checks the interaction matrix first after the tree, and fails the gate there when the check fails", async () => {
    const { exec, calls } = fakeRunner({ failing: "npm run check-matrix" });
    expect(await runGate([], exec)).toBe(1);
    expect(calls.filter((c) => c.startsWith("npm"))).toEqual(["npm run check-matrix"]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("FAILED at step 2: Interaction matrix"));
  });

  it("fails on a dirty tree before any step", async () => {
    const exec = vi.fn(async (cmd) => (cmd === "git" ? " M src/a.ts" : ""));
    expect(await runGate([], exec)).toBe(1);
    expect(exec.mock.calls.some(([cmd]) => cmd.startsWith("npm"))).toBe(false);
  });

  it("skips the tree check with --skip-clean-check", async () => {
    const { exec, calls } = fakeRunner();
    expect(await runGate(["--skip-clean-check"], exec)).toBe(0);
    expect(calls.some((c) => c.startsWith("git"))).toBe(false);
  });

  it("names the failed step and stops there", async () => {
    const { exec, calls } = fakeRunner({ failing: "npm run typecheck" });
    expect(await runGate([], exec)).toBe(1);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("FAILED at step 6: Typecheck"));
    expect(calls).not.toContain("npm test");
  });

  it("runs both dead-code checks between lint and the type-check, on CI's --skip-e2e run too", async () => {
    const { exec, calls } = fakeRunner();
    expect(await runGate(["--skip-e2e"], exec)).toBe(0);
    expect(calls).toEqual([
      "git status --porcelain",
      "npm run check-matrix",
      "npm run lint",
      "npx knip",
      "npx knip --production",
      "npm run typecheck",
      "npm test",
      "npm run build",
    ]);
  });

  it("names the production dead-code check when it fails", async () => {
    const { exec, calls } = fakeRunner({ failing: "npx knip --production" });
    expect(await runGate([], exec)).toBe(1);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Dead code (production)"));
    expect(calls).not.toContain("npm run typecheck");
  });
});

/**
 * One attempt of a test in a Playwright JSON report, cut down to the fields
 * the summary reads, with the console errors e2e/support/test.ts recorded.
 */
function result(status, duration, retry = 0, consoleErrors = []) {
  return { status, duration, retry, annotations: consoleErrors.map((description) => ({ type: "console-error", description })) };
}
const REPORT = {
  stats: { startTime: "2026-12-03T10:00:00.000Z", duration: 312_400, expected: 2, flaky: 1, unexpected: 1, skipped: 1 },
  suites: [
    {
      title: "editor.smoke.spec.ts",
      file: "editor.smoke.spec.ts",
      specs: [
        { title: "opens", file: "editor.smoke.spec.ts", line: 5, tests: [{ status: "expected", results: [result("passed", 4_000, 0, ["404 /a.png", "WebGL lost"])] }] },
        { title: "skipped one", file: "editor.smoke.spec.ts", line: 9, tests: [{ status: "skipped", results: [result("skipped", 0)] }] },
      ],
      suites: [
        {
          title: "groups",
          file: "editor.smoke.spec.ts",
          specs: [
            {
              title: "resizes",
              file: "editor.smoke.spec.ts",
              line: 20,
              tests: [{ status: "flaky", results: [result("failed", 30_000, 0, ["404 /a.png"]), result("passed", 12_500, 1, ["404 /a.png"])] }],
            },
          ],
        },
      ],
    },
    {
      title: "editor.groups.spec.ts",
      file: "editor.groups.spec.ts",
      specs: [
        { title: "fails", file: "editor.groups.spec.ts", line: 3, tests: [{ status: "unexpected", results: [result("failed", 60_000), result("failed", 61_000, 1)] }] },
        { title: "quick", file: "editor.groups.spec.ts", line: 40, tests: [{ status: "expected", annotations: [{ type: "issue", description: "#12" }], results: [result("passed", 900, 0, ["late font"])] }] },
      ],
    },
  ],
};

describe("summarizeE2eReport", () => {
  it("prints wall time, the slowest tests with every attempt counted, the flaky tests and console errors", () => {
    expect(summarizeE2eReport(REPORT, { slowest: 3, consoleMessages: 2 })).toEqual([
      "E2e summary",
      "  Wall time 312.4s: 2 passed, 1 flaky, 1 failed, 1 skipped.",
      "  Slowest 3 tests:",
      "     121.0s  fails  (editor.groups.spec.ts:3, 2 attempts)",
      "      42.5s  groups › resizes  (editor.smoke.spec.ts:20, 2 attempts)",
      "       4.0s  opens  (editor.smoke.spec.ts:5)",
      "  Passed only on retry (1):",
      "    groups › resizes  (editor.smoke.spec.ts:20)",
      // A message counts once per test, however many attempts logged it.
      "  Console errors in 3 tests, 3 distinct; most frequent 2:",
      "       2 tests  404 /a.png",
      "       1 tests  WebGL lost",
      "  Failed requests to the test server: none.",
    ]);
  });

  describe("failed requests to the test server", () => {
    const failed = (workerIndex, ...descriptions) => ({
      ...result("passed", 1_000),
      workerIndex,
      annotations: descriptions.map((description) => ({ type: "request-failed", description })),
    });
    const spec = (line, ...results) => ({ title: `t${line}`, file: "a.spec.ts", line, tests: [{ status: "expected", results }] });
    const report = {
      ...REPORT,
      suites: [
        {
          title: "a.spec.ts",
          file: "a.spec.ts",
          specs: [
            spec(1, failed(6, "2026-12-04T21:46:19.402Z net::ERR_NETWORK_CHANGED /assets/B.ttf", "2026-12-04T21:46:19.390Z net::ERR_NETWORK_CHANGED /assets/A.ttf")),
            spec(2, failed(0, "2026-12-04T21:46:19.395Z net::ERR_NETWORK_CHANGED /assets/C.ttf"), failed(3, "2026-12-04T21:50:01.000Z net::ERR_CONNECTION_FAILED /?bb-test=1")),
          ],
        },
      ],
    };

    it("are grouped by error, with their workers, times, paths and tests", () => {
      expect(summarizeE2eReport(report).slice(-7)).toEqual([
        "  Failed requests to the test server (UTC; see test-results/e2e-server.log):",
        "    net::ERR_NETWORK_CHANGED: 3 in 2 tests, workers 0, 6, 21:46:19.390 to 21:46:19.402",
        "      /assets/A.ttf  t1  (a.spec.ts:1)",
        "      /assets/C.ttf  t2  (a.spec.ts:2)",
        "      /assets/B.ttf  t1  (a.spec.ts:1)",
        "    net::ERR_CONNECTION_FAILED: 1 in 1 tests, workers 3, 21:50:01.000",
        "      /?bb-test=1  t2  (a.spec.ts:2)",
      ]);
    });

    it("list the first few paths and tests of each error, and how many more", () => {
      expect(summarizeE2eReport(report, { failedRequests: 2 }).slice(-6, -2)).toEqual([
        "    net::ERR_NETWORK_CHANGED: 3 in 2 tests, workers 0, 6, 21:46:19.390 to 21:46:19.402",
        "      /assets/A.ttf  t1  (a.spec.ts:1)",
        "      /assets/C.ttf  t2  (a.spec.ts:2)",
        "      and 1 more",
      ]);
    });

    it("count as at least where an attempt recorded only some of its failed requests", () => {
      const capped = structuredClone(report);
      capped.suites[0].specs[0].tests[0].results[0].annotations.push({ type: "request-failed-dropped", description: "7" });
      expect(summarizeE2eReport(capped)).toContain(
        "    net::ERR_NETWORK_CHANGED: at least 3 in 2 tests, workers 0, 6, 21:46:19.390 to 21:46:19.402",
      );
      expect(summarizeE2eReport(capped)).toContain("    net::ERR_CONNECTION_FAILED: 1 in 1 tests, workers 3, 21:50:01.000");
    });
  });

  it("reports the text shaper's load time where a test recorded it", () => {
    const exporting = {
      title: "exports the ligatures",
      file: "editor.export-svg.spec.ts",
      line: 204,
      tests: [{ status: "expected", results: [{ ...result("passed", 5_000), annotations: [{ type: "shaper-load", description: "142 ms" }] }] }],
    };
    const lines = summarizeE2eReport({ ...REPORT, suites: [{ title: "editor.export-svg.spec.ts", file: "editor.export-svg.spec.ts", specs: [exporting] }] });
    expect(lines.at(-1)).toBe("  Text shaper load: 142 ms, in exports the ligatures  (editor.export-svg.spec.ts:204)");
  });

  it("lists ten slowest by default and says when nothing was flaky or logged a console error", () => {
    const quiet = { title: "quiet", file: "a.spec.ts", line: 1, tests: [{ status: "expected", results: [result("passed", 1_000)] }] };
    const lines = summarizeE2eReport({ ...REPORT, suites: [{ title: "a.spec.ts", file: "a.spec.ts", specs: [quiet, quiet] }] });
    expect(lines).toContain("  Slowest 2 tests:");
    expect(lines.slice(-3)).toEqual([
      "  Passed only on retry: none.",
      "  Console errors: none.",
      "  Failed requests to the test server: none.",
    ]);
  });
});
