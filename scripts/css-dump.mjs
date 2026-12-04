#!/usr/bin/env node
/**
 * Computed-style dump: proof that a CSS or markup change moved nothing.
 *
 * `--out <file>` builds this checkout, opens a fixed list of UI states in the
 * browser (each inspector kind, each popover and toolbar menu, both dialogs,
 * the Layers and Favorites tabs: see e2e/css-dump.dump.ts) and writes, for
 * every element of each, its box and each computed property that differs
 * from the browser's default for its tag. It is a browser run, so it waits for
 * its turn in the e2e queue (scripts/e2eQueue.mjs) like `npm run e2e`.
 *
 * `--compare <before> <after>` lists every difference between two dumps and
 * exits 1 if there is one. Dump the base branch in its checkout and the change
 * in its own, then compare the two files.
 *
 * Usage:  node scripts/css-dump.mjs --out <file> [playwright args...]
 *         node scripts/css-dump.mjs --compare <before> <after>
 *   e.g.  npm run css-dump -- --out ../before.json
 *         npm run css-dump -- --out ../after.json -g "menu-"
 *         npm run css-dump -- --compare ../before.json ../after.json
 *
 * With Playwright's --repeat-each=2, one run writes two dumps of the same
 * build (`x.json` and `x.1.json`); comparing them shows the dump is stable.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, setPriority, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { E2eQueueParentGone, withE2eTurn } from "./e2eQueue.mjs";

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
const MAX_LISTED = 200;
// npm runs scripts in the package root; paths on the command line are the caller's.
const fromCaller = (path) => resolve(process.env.INIT_CWD ?? process.cwd(), path);

const sortKeys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * The dumps in the per-state files that e2e/css-dump.dump.ts writes: one, or
 * one per repeat when Playwright ran with --repeat-each.
 */
export function mergeStateFiles(dir, commit = null) {
  const dumps = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
    const part = JSON.parse(readFileSync(join(dir, file), "utf8"));
    dumps[part.repeat] ??= { commit, defaults: {}, states: {} };
    Object.assign(dumps[part.repeat].defaults, part.defaults);
    dumps[part.repeat].states[part.state] = part.elements;
  }
  return dumps.map((dump) => ({ ...dump, defaults: sortKeys(dump.defaults), states: sortKeys(dump.states) }));
}

/** Where repeat `index` of a dump to `outFile` goes: the file itself, then `name.1.json` and on. */
export function repeatFile(outFile, index) {
  return index === 0 ? outFile : outFile.replace(/(\.json)?$/i, (extension) => `.${index}${extension || ""}`);
}

function compareStyles(label, before = {}, after = {}) {
  const lines = [];
  for (const property of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (before[property] !== after[property]) {
      lines.push(`    ${label}${property}: ${before[property] ?? "(default)"} -> ${after[property] ?? "(default)"}`);
    }
  }
  return lines;
}

/** Every difference between two dumps, one or more lines each; empty when they are equal. */
export function compareDumps(before, after) {
  const differences = [];
  if (JSON.stringify(before.defaults) !== JSON.stringify(after.defaults)) {
    differences.push(["(browser)", ["    the browser's default styles differ: were both dumps made with the same Playwright?"]]);
  }
  for (const state of [...new Set([...Object.keys(before.states), ...Object.keys(after.states)])].sort()) {
    const a = before.states[state];
    const b = after.states[state];
    if (!a || !b) {
      differences.push([state, [`    state only in the ${a ? "first" : "second"} dump`]]);
      continue;
    }
    for (const path of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const x = a[path];
      const y = b[path];
      if (!x || !y) {
        differences.push([`${state}  ${path}`, [`    element only in the ${x ? "first" : "second"} dump`]]);
        continue;
      }
      const lines = [];
      if (x.rect.join() !== y.rect.join()) lines.push(`    box (x, y, width, height): ${x.rect.join(", ")} -> ${y.rect.join(", ")}`);
      lines.push(...compareStyles("", x.style, y.style));
      for (const pseudo of ["before", "after"]) {
        if (Boolean(x[pseudo]) !== Boolean(y[pseudo])) {
          lines.push(`    ::${pseudo} only in the ${x[pseudo] ? "first" : "second"} dump`);
        } else if (x[pseudo]) {
          lines.push(...compareStyles(`::${pseudo} `, x[pseudo], y[pseudo]));
        }
      }
      if (lines.length > 0) differences.push([`${state}  ${path}`, lines]);
    }
  }
  return differences;
}

function readCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

async function dump(outFile, playwrightArgs) {
  try {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here; run at the inherited priority.
  }
  const partsDir = mkdtempSync(join(tmpdir(), "css-dump-"));
  try {
    const code = await withE2eTurn(
      ["css-dump", ...playwrightArgs].join(" "),
      ({ env, track }) =>
        new Promise((resolveExit, reject) => {
          const args = [cli, "test", "--config", "playwright.css-dump.config.ts", ...playwrightArgs];
          const child = spawn(process.execPath, args, {
            stdio: "inherit",
            cwd: root,
            env: { ...env, BB_CSS_DUMP_DIR: partsDir },
          });
          track(child);
          child.on("error", reject);
          child.on("exit", (status) => resolveExit(status ?? 1));
        }),
      { checkout: root },
    );
    if (code !== 0) return code;
    for (const [index, result] of mergeStateFiles(partsDir, readCommit()).entries()) {
      const file = repeatFile(outFile, index);
      const elements = Object.values(result.states).reduce((sum, state) => sum + Object.keys(state).length, 0);
      writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
      console.log(`css-dump: ${Object.keys(result.states).length} states, ${elements} elements, written to ${file}`);
    }
    return 0;
  } finally {
    rmSync(partsDir, { recursive: true, force: true });
  }
}

function compare(beforeFile, afterFile) {
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const differences = compareDumps(read(beforeFile), read(afterFile));
  for (const [where, lines] of differences.slice(0, MAX_LISTED)) {
    console.log(where);
    for (const line of lines) console.log(line);
  }
  if (differences.length > MAX_LISTED) console.log(`... and ${differences.length - MAX_LISTED} more`);
  console.log(
    differences.length === 0
      ? "css-dump: the dumps are equal."
      : `css-dump: ${differences.length} element(s) or state(s) differ.`,
  );
  return differences.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  let code;
  try {
    if (mode === "--out" && rest[0]) {
      code = await dump(fromCaller(rest[0]), rest.slice(1));
    } else if (mode === "--compare" && rest.length === 2) {
      code = compare(fromCaller(rest[0]), fromCaller(rest[1]));
    } else {
      console.error("Usage: node scripts/css-dump.mjs --out <file> [playwright args...]");
      console.error("       node scripts/css-dump.mjs --compare <before> <after>");
      code = 2;
    }
  } catch (e) {
    console.error(e instanceof E2eQueueParentGone ? e.message : e);
    code = 1;
  }
  process.exit(code);
}
