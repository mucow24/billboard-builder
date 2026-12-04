// @vitest-environment node
/**
 * The matrix check (scripts/check-matrix.mjs) on small made-up matrices and
 * test sources. The ids here use prefixes the real matrix does not have
 * (XA, XB), so this file's own titles cite nothing when the script reads it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkMatrix, extractTitles, formatReport, hasProblems, main, parseMatrix, prefixPattern } from "./check-matrix.mjs";

const MATRIX = [
  "# Matrix",
  "",
  "## 1. First Flows",
  "",
  "| ID | Entry | Current Coverage |",
  "| --- | --- | --- |",
  "| XA-01 | Canvas | Covered in [a](../e2e/a.spec.ts) |",
  "| XA-02 | Canvas | missing |",
  "",
  "## 2. Second Flows",
  "",
  "| ID | Entry | Current Coverage |",
  "| --- | --- | --- |",
  "| XB-01 | Layers | missing |",
  "| XB-01a | Layers | missing |",
].join("\r\n");

describe("parseMatrix", () => {
  it("reads each row id with its section and line, skipping header and divider rows", () => {
    expect(parseMatrix(MATRIX)).toEqual([
      { id: "XA-01", section: "1. First Flows", line: 7, gap: false },
      { id: "XA-02", section: "1. First Flows", line: 8, gap: false },
      { id: "XB-01", section: "2. Second Flows", line: 14, gap: false },
      { id: "XB-01a", section: "2. Second Flows", line: 15, gap: false },
    ]);
  });
});

describe("extractTitles", () => {
  it("reads string titles of test, it, describe and test.step calls, with modifiers and line breaks", () => {
    const source = [
      "test.describe('suite one', () => {",
      "  test(",
      "    \"a title on the next line\",",
      "    async () => {",
      "      await test.step(`step ${n}`, async () => {});",
      "    });",
      "  test.skip('skipped \\'quoted\\'', () => {});",
      "  it('unit', () => {});",
      "  describe.only('focused', () => {});",
      "});",
    ].join("\n");
    expect(extractTitles(source)).toEqual([
      { title: "suite one", line: 1 },
      { title: "a title on the next line", line: 2 },
      { title: "step ${n}", line: 5 },
      { title: "skipped \\'quoted\\'", line: 7 },
      { title: "unit", line: 8 },
      { title: "focused", line: 9 },
    ]);
  });

  it("ignores calls that only end in test or it, and titles that are not literals", () => {
    const source = ["latest('x');", "page.test('y');", "submit('z');", "test(name, () => {});"].join("\n");
    expect(extractTitles(source)).toEqual([]);
  });
});

describe("prefixPattern", () => {
  it("matches whole ids with the given prefixes and an optional letter suffix", () => {
    const pattern = prefixPattern(["XA", "XAB"]);
    expect("XA-1 XAB-02 XA-03b YXA-04 XA-x".match(pattern)).toEqual(["XA-1", "XAB-02", "XA-03b"]);
  });
});

describe("checkMatrix", () => {
  const rows = parseMatrix(MATRIX);

  it("counts an id as covered only when a title names it, not a comment", () => {
    const files = [
      { path: "e2e/a.spec.ts", kind: "e2e", source: "// XA-02 is only mentioned here\ntest('XA-01 XB-01a selects', () => {});" },
    ];
    const result = checkMatrix(rows, files);
    expect(result.uncovered.map((r) => r.id)).toEqual(["XA-02", "XB-01"]);
    expect(result.untitled).toEqual([{ id: "XA-02", paths: ["e2e/a.spec.ts"] }]);
    expect(result.citedBy.get("XA-01")).toEqual(new Set(["e2e/a.spec.ts"]));
    expect(result.unknown).toEqual([]);
  });

  it("reports any id-shaped word in an e2e title that is not a row", () => {
    const files = [{ path: "e2e/b.spec.ts", kind: "e2e", source: "\ntest('XA-09 and DIM-01 resize', () => {});" }];
    expect(checkMatrix(rows, files).unknown).toEqual([
      { id: "XA-09", path: "e2e/b.spec.ts", line: 2 },
      { id: "DIM-01", path: "e2e/b.spec.ts", line: 2 },
    ]);
  });

  it("reads only the matrix's own prefixes in Vitest titles", () => {
    const files = [{ path: "src/c.test.ts", kind: "unit", source: "it('XA-07 counts UTF-16 units', () => {});" }];
    const result = checkMatrix(rows, files);
    expect(result.unknown).toEqual([{ id: "XA-07", path: "src/c.test.ts", line: 1 }]);
  });

  it("counts a row whose coverage cell starts Gap: or Not implemented: as settled, not uncovered", () => {
    const gapRows = parseMatrix(
      [
        "## 1. First Flows",
        "| ID | Entry | Current Coverage |",
        "| --- | --- | --- |",
        "| XA-01 | Canvas | Gap: no browser test. Unit only |",
        "| XA-02 | Canvas | Not implemented: the press clears nothing |",
        "| XA-03 | Canvas | Covered in a spec. Gap: one case has no test |",
      ].join("\n"),
    );
    const result = checkMatrix(gapRows, []);
    expect(result.gaps.map((r) => r.id)).toEqual(["XA-01", "XA-02"]);
    expect(result.uncovered.map((r) => r.id)).toEqual(["XA-03"]);
  });

  it("reports ids listed twice in the matrix", () => {
    const twice = [...rows, { id: "XA-01", section: "2. Second Flows", line: 16, gap: false }];
    expect(checkMatrix(twice, []).duplicates).toEqual([{ id: "XA-01", section: "2. Second Flows", line: 16, gap: false }]);
  });
});

describe("formatReport and hasProblems", () => {
  const rows = parseMatrix(MATRIX);

  it("prints the counts, the uncovered ids per section and each unknown citation", () => {
    const result = checkMatrix(rows, [
      { path: "e2e/a.spec.ts", kind: "e2e", source: "test('XA-01 XB-01 XB-01a', () => {});\ntest('ZZ-5', () => {});" },
    ]);
    expect(formatReport(result, { list: true })).toEqual([
      "Interaction matrix coverage",
      "  4 ids in docs/canvas-interaction-matrix.md; 3 named in a test title, 0 marked as gaps, 1 in none.",
      "  Of those 1, 0 are named in a test file outside any title (a comment).",
      "  1 test title citation(s) of ids the matrix does not have (1 distinct ids).",
      "  In no test title, by section:",
      "    1. First Flows: 1 of 2: XA-02",
      "  Ids in test titles that are not matrix rows:",
      "    ZZ-5  e2e/a.spec.ts:2",
    ]);
    expect(hasProblems(result)).toBe(true);
  });

  it("has no problems when every row is in a title and no title names an unknown id", () => {
    const result = checkMatrix(rows, [
      { path: "e2e/a.spec.ts", kind: "e2e", source: "test('XA-01 XA-02 XB-01 XB-01a', () => {});" },
    ]);
    expect(hasProblems(result)).toBe(false);
    expect(formatReport(result)).toHaveLength(4);
  });
});

describe("main", () => {
  let dir;
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    dir = mkdtempSync(join(tmpdir(), "check-matrix-test-"));
    write("docs/canvas-interaction-matrix.md", MATRIX);
    write("e2e/a.spec.ts", "test('XA-01 XA-02 selects', () => {});");
    write("e2e/support/helpers.ts", "test('XB-01 is not a spec file', () => {});");
    write("src/b.test.ts", "it('XB-01 lists layers', () => {});");
    write("src/b.ts", "it('XB-01a is not a test file', () => {});");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads e2e specs and Vitest files, and exits 0 with problems unless --strict is given", () => {
    expect(main([], dir)).toBe(0);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("3 named in a test title, 0 marked as gaps, 1 in none."));
    expect(main(["--strict"], dir)).toBe(1);
  });

  it("exits 0 under --strict when there is nothing to report", () => {
    write("scripts/c.test.mjs", "it('XB-01a orders layers', () => {});");
    expect(main(["--strict"], dir)).toBe(0);
  });
});
