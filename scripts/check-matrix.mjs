#!/usr/bin/env node
/**
 * Checks docs/canvas-interaction-matrix.md against the tests: which matrix
 * ids no test title names, and which test titles name an id the matrix does
 * not have.
 *
 * A test cites an id by naming it in its title (`test`, `it`, `describe` or
 * `test.step`, with any modifier such as `.skip`), as in
 * `test('GD-09 UI-02 drills into ...')`. Comments do not count. In e2e/ specs
 * any id-shaped word (two to four capitals, a dash, digits, an optional
 * lower-case letter, as in ST-13a) is read as an id; in Vitest titles under
 * src/ and scripts/ only the matrix's own prefixes are, so "UTF-16" is not.
 *
 * Without --strict it only reports and exits 0. `npm run check-matrix`, which
 * the gate runs first, gives --strict: any problem exits 1. A row whose
 * Current Coverage starts "Gap:" or "Not implemented:" needs no title.
 *
 * Usage:  node scripts/check-matrix.mjs [--strict] [--list]
 *
 * Flags:
 *   --strict   Exit 1 when an id is in no test or a test names an unknown id
 *   --list     Print every uncovered id, not only the counts per section
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");
export const MATRIX = "docs/canvas-interaction-matrix.md";

/** Any id-shaped word, as read in e2e titles. */
const ANY_ID = /\b[A-Z]{2,4}-\d+[a-z]?\b/g;

/**
 * The matrix rows: every table row whose first cell is an id, in order, with
 * the section heading it is under and its line number. A row is a `gap` when
 * its last cell (Current Coverage) starts "Gap:" or "Not implemented:": it
 * says no test proves it, so it needs no title.
 */
export function parseMatrix(markdown) {
  const rows = [];
  let section = "";
  markdown.split(/\r?\n/).forEach((text, index) => {
    const heading = text.match(/^##\s+(.*)$/);
    if (heading) section = heading[1].trim();
    const row = text.match(/^\|\s*([A-Z]{2,4}-\d+[a-z]?)\s*\|/);
    if (row) {
      const cells = text.split("|").map((cell) => cell.trim()).filter(Boolean);
      const gap = /^(?:Gap|Not implemented):/.test(cells.at(-1) ?? "");
      rows.push({ id: row[1], section, line: index + 1, gap });
    }
  });
  return rows;
}

/** A regex for ids with one of `prefixes`, longest first. */
export function prefixPattern(prefixes) {
  const sorted = [...new Set(prefixes)].sort((a, b) => b.length - a.length || a.localeCompare(b));
  return new RegExp(`\\b(?:${sorted.join("|")})-\\d+[a-z]?\\b`, "g");
}

// A string literal: single, double or template quotes (a template's ${...}
// is kept as text; one nested template literal inside it is not supported).
const STRING = String.raw`'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|` + "`(?:\\\\.|[^`\\\\])*`";
const TITLE_CALL = new RegExp(
  String.raw`(?<![\w.$])(?:test|it|describe)(?:\.(?:only|skip|fixme|fail|todo|concurrent|sequential|serial|parallel|describe|step))*\s*\(\s*(${STRING})`,
  "g",
);

/**
 * The titles of the test calls in a source file, with their line numbers.
 * The title is the first argument when it is a string literal; calls whose
 * title is built some other way (a variable, `it.each`) are not read.
 */
export function extractTitles(source) {
  const titles = [];
  for (const match of source.matchAll(TITLE_CALL)) {
    const line = source.slice(0, match.index).split("\n").length;
    titles.push({ title: match[1].slice(1, -1), line });
  }
  return titles;
}

/** The ids `pattern` finds in `text`, each once, in order. */
export function idsIn(text, pattern) {
  return [...new Set([...text.matchAll(pattern)].map((m) => m[0]))];
}

/**
 * Compares the matrix with the test files.
 * `files` are `{ path, source, kind }` with kind "e2e" or "unit".
 * Returns the rows no title names (`uncovered`), the titles that name an id
 * the matrix lacks (`unknown`, one entry per id per title), ids listed twice
 * in the matrix (`duplicates`), the uncovered ids a test file names outside
 * a title (`untitled`, which do not count), and for each covered id the
 * files whose titles name it (`citedBy`).
 */
export function checkMatrix(rows, files) {
  const known = new Set(rows.map((r) => r.id));
  const matrixIds = prefixPattern(rows.map((r) => r.id.split("-")[0]));
  const citedBy = new Map();
  const unknown = [];
  for (const file of files) {
    const pattern = file.kind === "e2e" ? ANY_ID : matrixIds;
    for (const { title, line } of extractTitles(file.source)) {
      for (const id of idsIn(title, pattern)) {
        if (known.has(id)) {
          if (!citedBy.has(id)) citedBy.set(id, new Set());
          citedBy.get(id).add(file.path);
        } else {
          unknown.push({ id, path: file.path, line });
        }
      }
    }
  }
  const seen = new Set();
  const duplicates = rows.filter((r) => (seen.has(r.id) ? true : (seen.add(r.id), false)));
  const uncovered = rows.filter((r) => !r.gap && !citedBy.has(r.id));
  const gaps = rows.filter((r) => r.gap && !citedBy.has(r.id));
  // Uncovered ids a test file still names, in a comment or other text.
  const untitled = uncovered.flatMap((row) => {
    const word = new RegExp(`\\b${row.id}\\b`);
    const paths = files.filter((f) => word.test(f.source)).map((f) => f.path);
    return paths.length ? [{ id: row.id, paths }] : [];
  });
  return { rows, uncovered, gaps, unknown, duplicates, untitled, citedBy };
}

/** The report as lines: counts, uncovered ids per section, unknown ids. */
export function formatReport({ rows, uncovered, gaps = [], unknown, duplicates, untitled = [] }, { list = false } = {}) {
  const lines = [
    "Interaction matrix coverage",
    `  ${rows.length} ids in ${MATRIX}; ${rows.length - uncovered.length - gaps.length} named in a test title, ${gaps.length} marked as gaps, ${uncovered.length} in none.`,
    `  Of those ${uncovered.length}, ${untitled.length} are named in a test file outside any title (a comment)` +
      (untitled.length ? `: ${untitled.map((u) => `${u.id} (${u.paths.join(", ")})`).join(", ")}.` : "."),
    `  ${unknown.length} test title citation(s) of ids the matrix does not have` +
      (unknown.length ? ` (${new Set(unknown.map((u) => u.id)).size} distinct ids).` : "."),
  ];
  if (duplicates.length) {
    lines.push(`  Listed twice in the matrix: ${duplicates.map((d) => `${d.id} (line ${d.line})`).join(", ")}.`);
  }
  if (uncovered.length) {
    lines.push("  In no test title, by section:");
    const bySection = new Map();
    for (const row of uncovered) bySection.set(row.section, [...(bySection.get(row.section) ?? []), row.id]);
    for (const [section, ids] of bySection) {
      const total = rows.filter((r) => r.section === section).length;
      lines.push(`    ${section}: ${ids.length} of ${total}${list ? `: ${ids.join(" ")}` : ""}`);
    }
  }
  if (unknown.length) {
    lines.push("  Ids in test titles that are not matrix rows:");
    for (const u of unknown) lines.push(`    ${u.id}  ${u.path}:${u.line}`);
  }
  return lines;
}

/** Whether the result has anything --strict fails on. */
export function hasProblems({ uncovered, unknown, duplicates }) {
  return uncovered.length + unknown.length + duplicates.length > 0;
}

function walk(dir, keep, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(path, keep, out);
    } else if (keep(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

/** The test files of the checkout at `dir`: e2e specs, and Vitest files in src/ and scripts/. */
export function readTestFiles(dir = root) {
  const read = (kind) => (path) => ({
    path: relative(dir, path).split(sep).join("/"),
    source: readFileSync(path, "utf8"),
    kind,
  });
  return [
    ...walk(join(dir, "e2e"), (name) => name.endsWith(".spec.ts")).map(read("e2e")),
    ...walk(join(dir, "src"), (name) => /\.test\.(?:ts|tsx|mjs|js)$/.test(name)).map(read("unit")),
    ...walk(join(dir, "scripts"), (name) => name.endsWith(".test.mjs")).map(read("unit")),
  ];
}

export function main(argv, dir = root) {
  const result = checkMatrix(parseMatrix(readFileSync(join(dir, MATRIX), "utf8")), readTestFiles(dir));
  console.log(formatReport(result, { list: argv.includes("--list") }).join("\n"));
  if (argv.includes("--strict")) return hasProblems(result) ? 1 : 0;
  return 0;
}

// Run when executed, not when imported by the tests.
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
