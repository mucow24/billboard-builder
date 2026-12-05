// @vitest-environment node
/** The start-up times summary (scripts/e2eStartupTimes.mjs), on a hand-made report. */
import { describe, expect, it } from "vitest";
import { startupRows, summarizeStartups } from "./e2eStartupTimes.mjs";

const opening = (durations, extra = {}) => ({
  title: "open editor",
  duration: Object.values(durations).reduce((sum, ms) => sum + ms, 0),
  steps: Object.entries(durations).map(([title, duration]) => ({ title, duration })),
  ...extra,
});

const QUICK = { "page load": 300, "stage visible": 400, "harness chunk": 2000, "renderer ready": 100 };

const report = {
  suites: [
    {
      title: "editor.a.spec.ts",
      file: "editor.a.spec.ts",
      specs: [],
      suites: [
        {
          title: "a describe",
          specs: [
            {
              title: "CT-01 a test",
              file: "editor.a.spec.ts",
              line: 10,
              tests: [
                {
                  results: [
                    {
                      status: "failed",
                      retry: 0,
                      workerIndex: 3,
                      startTime: "2026-12-05T16:01:51.034Z",
                      annotations: [
                        { type: "console-error", description: "not listed" },
                        { type: "startup-timing", description: "page at 31000 ms; 2 scripts, latest: a.js 5/9/12" },
                      ],
                      // Ran out in the harness chunk: renderer ready never started.
                      steps: [opening({ "page load": 834, "stage visible": 1163, "harness chunk": 30071 })],
                    },
                    {
                      status: "passed",
                      retry: 1,
                      workerIndex: 9,
                      startTime: "2026-12-05T16:02:30.000Z",
                      steps: [{ title: "Before Hooks", duration: 5, steps: [opening(QUICK)] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      title: "editor.b.spec.ts",
      file: "editor.b.spec.ts",
      specs: [
        {
          title: "opens twice",
          file: "editor.b.spec.ts",
          line: 5,
          tests: [
            {
              results: [
                {
                  status: "passed",
                  retry: 0,
                  workerIndex: 1,
                  startTime: "2026-12-05T16:00:00.000Z",
                  steps: [opening(QUICK), { title: "a step", duration: 1, steps: [] }, opening({ ...QUICK, "renderer ready": 12_000 })],
                },
              ],
            },
          ],
        },
        {
          title: "never opens the editor",
          file: "editor.b.spec.ts",
          line: 20,
          tests: [{ results: [{ status: "passed", retry: 0, workerIndex: 2, startTime: "2026-12-05T16:00:01.000Z", steps: [] }] }],
        },
      ],
    },
  ],
};

describe("startupRows", () => {
  it("has a row for each opening of the editor, with the step it failed in", () => {
    const rows = startupRows(report);
    expect(rows.map((row) => [row.title, row.retry, row.failedIn])).toEqual([
      ["a describe › CT-01 a test", 0, "harness chunk"],
      ["a describe › CT-01 a test", 1, null],
      ["opens twice", 0, null],
      ["opens twice", 0, null],
    ]);
    expect(rows[0]).toMatchObject({ worker: 3, file: "editor.a.spec.ts:10", start: "2026-12-05T16:01:51.034Z" });
  });
});

describe("summarizeStartups", () => {
  it("gives each step's median, 90th percentile and largest, and lists the slow and failed openings by time", () => {
    expect(summarizeStartups(report)).toEqual([
      "E2e start-ups: 4 openings of the editor",
      "  step              median     p90     max",
      "  page load           0.3s    0.8s    0.8s",
      "  stage visible       0.4s    1.2s    1.2s",
      "  harness chunk       2.0s   30.1s   30.1s",
      "  renderer ready      0.1s   12.0s   12.0s",
      "  Over 10.0s or failed (2):",
      "    2026-12-05T16:00:00.000Z worker 1, attempt 1: page load 0.3s, stage visible 0.4s, harness chunk 2.0s, renderer ready 12.0s  opens twice  (editor.b.spec.ts:5)",
      "    2026-12-05T16:01:51.034Z worker 3, attempt 1: page load 0.8s, stage visible 1.2s, harness chunk 30.1s, failed in harness chunk  a describe › CT-01 a test  (editor.a.spec.ts:10)",
      "      page at 31000 ms; 2 scripts, latest: a.js 5/9/12",
    ]);
  });

  it("says so when none is slow or failed", () => {
    const passed = { suites: [report.suites[1]] };
    expect(summarizeStartups(passed, { slow: 60_000 }).at(-1)).toBe("  None over 60.0s or failed.");
  });
});
