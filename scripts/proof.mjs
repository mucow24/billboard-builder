#!/usr/bin/env node
/**
 * The proof kit (CLAUDE.md "Proof kit"): rendering before and after a change,
 * compared pixel by pixel on this machine.
 *
 *   npm run proof:capture -- <label> [--cells <regex>]
 *       Exports the reference documents in e2e/proof/documents/, and captures
 *       them on the screen in a few views, into tmp/proof/<label>/
 *       (git-ignored), with manifest.json: commit, Chrome, GPU, fonts loaded,
 *       and every capture with how long it took.
 *
 *   npm run proof:compare -- <before> <after>
 *       Compares two captures, each a label of this checkout or the path of a
 *       capture folder (another worktree's tmp/proof/<label>): for each document, cell and resolution, the
 *       pixels that differ and the largest difference in a premultiplied
 *       channel. Writes report.json and a difference image per differing
 *       capture to tmp/proof/compare-<before>-<after>/. Refuses captures from
 *       different Chrome builds or GPUs. Exits 1 on any difference.
 *
 *   npm run proof:text-cells [-- --ours <module>] [--cells <regex>]
 *       Draws each text-matrix cell with Pixi's text generator and with the
 *       rasteriser `<module>` exports as `rasteriseTextCell` (see
 *       src/editor/rendering/stage/textCellRaster.ts), and compares them.
 *       Without --ours both sides are Pixi's. Writes to tmp/proof/text-cells/.
 *       Exits 1 on any difference.
 *
 *   npm run proof:perf [-- --runs <n>]
 *       Runs the performance probe (e2e/proof/textPerf.perf.ts, under
 *       playwright.perf.config.ts: the integrated GPU) n times, 3 unless
 *       given, and reports each measure across the runs. Writes
 *       tmp/proof/perf/summary.json. Exits 1 when a measure spreads more than
 *       15% of its median.
 *
 * `--cells` keeps only the cells whose id matches, for a quick look; a
 * capture made with it compares only with another made with the same.
 *
 * Browser runs wait for their turn in the e2e queue (scripts/e2eQueue.mjs).
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PNG } from "pngjs";

import { E2eQueueParentGone, withE2eTurn } from "./e2eQueue.mjs";
import {
  captureKey,
  checkManifests,
  comparePictures,
  differenceImage,
  perfAgreement,
  regionsInCapture,
  sameBytes,
} from "./proofCompare.mjs";

const root = resolve(import.meta.dirname, "..");
const proofRoot = join(root, "tmp", "proof");
const cli = resolve(root, "node_modules", "@playwright", "test", "cli.js");
const LABEL = /^[\w.-]+$/;
const RESERVED = /^(?:text-cells|test-results|perf|perf-results|compare-.*)$/;

function fail(message, code = 2) {
  console.error(`proof: ${message}`);
  process.exit(code);
}

/** `--name value` taken out of `args`. */
function takeOption(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) fail(`${name} needs a value`);
  args.splice(index, 2);
  return value;
}

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

/**
 * Runs one proof spec under `config` (playwright.proof.config.ts unless
 * given), in one turn of the e2e queue: once for each environment in
 * `extraEnvs` (one object, or an array of them), stopping at the first run
 * that fails. Returns the exit code.
 */
async function runSpec(spec, label, extraEnvs, config = "playwright.proof.config.ts") {
  try {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here; run at the inherited priority.
  }
  const runOnce = (env, track, extraEnv) =>
    new Promise((resolveExit, reject) => {
      const child = spawn(process.execPath, [cli, "test", "--config", config, spec], {
        stdio: "inherit",
        cwd: root,
        env: { ...env, ...extraEnv },
      });
      track(child);
      child.on("error", reject);
      child.on("exit", (status) => resolveExit(status ?? 1));
    });
  try {
    return await withE2eTurn(
      label,
      async ({ env, track }) => {
        for (const extraEnv of [extraEnvs].flat()) {
          const code = await runOnce(env, track, extraEnv);
          if (code !== 0) return code;
        }
        return 0;
      },
      { checkout: root },
    );
  } catch (error) {
    fail(error instanceof E2eQueueParentGone ? error.message : String(error?.stack ?? error), 1);
  }
}

/** The parts the spec's tests wrote, joined; their environments must agree. */
function joinParts(dir) {
  const parts = readdirSync(dir)
    .filter((name) => /^part-.*\.json$/.test(name))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
  if (parts.length === 0) fail(`no results in ${dir}`, 1);
  const [first] = parts;
  for (const part of parts) {
    for (const key of ["chrome", "gpu"]) {
      if (part.environment[key] !== first.environment[key]) fail(`the run's tests disagree on ${key}`, 1);
    }
  }
  return {
    chrome: first.environment.chrome,
    gpu: first.environment.gpu,
    maxTextureSize: first.environment.maxTextureSize,
    fonts: first.environment.fonts,
    documents: Object.assign({}, ...parts.map((part) => part.documents)),
    regions: Object.assign({}, ...parts.map((part) => part.regions ?? {})),
    settleMs: parts.map((part) => part.settleMs).filter(Boolean),
    captures: parts.flatMap((part) => part.captures ?? []),
    cells: parts.flatMap((part) => part.cells ?? []),
  };
}

function freshDir(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function sourceInfo() {
  return { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain") !== "" };
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const resolutionOf = ({ dpr, zoom }) => Math.max(1, zoom) * dpr;

// ---------------------------------------------------------------------------
// capture
// ---------------------------------------------------------------------------

async function capture(args) {
  const cells = takeOption(args, "--cells");
  const [label, ...rest] = args;
  if (!label || rest.length > 0 || !LABEL.test(label) || RESERVED.test(label)) {
    fail("usage: npm run proof:capture -- <label> [--cells <regex>] (letters, digits, '.', '_' and '-')");
  }
  const dir = join(proofRoot, label);
  freshDir(dir);
  const source = sourceInfo();
  const started = Date.now();
  const code = await runSpec("e2e/proof/capture.proof.ts", `proof:capture ${label}`, {
    BB_PROOF_OUT: dir,
    ...(cells ? { BB_PROOF_CELLS: cells } : {}),
  });
  if (code !== 0) fail(`the capture failed (exit ${code})`, code);
  const joined = joinParts(dir);
  delete joined.cells;
  const manifest = { label, kind: "capture", cellFilter: cells, ...source, createdAt: new Date().toISOString(), ...joined };
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const taken = manifest.captures.filter((entry) => entry.file);
  const captureMs = taken.reduce((sum, entry) => sum + (entry.ms ?? 0), 0);
  console.log(`\nproof: ${taken.length} captures of commit ${source.commit.slice(0, 10)}${source.dirty ? " (uncommitted changes)" : ""}`);
  console.log(`proof: ${manifest.chrome}, ${manifest.gpu}`);
  console.log(`proof: ${seconds(Date.now() - started)} in all, ${seconds(captureMs)} of it exporting; written to ${dir}`);
  const skipped = manifest.captures.filter((entry) => entry.skipped);
  if (skipped.length > 0) console.log(`proof: ${skipped.length} captures skipped: ${skipped[0].skipped}`);
}

// ---------------------------------------------------------------------------
// compare
// ---------------------------------------------------------------------------

/**
 * A capture's folder: a label of this checkout (tmp/proof/<label>), or the
 * path of a capture folder, such as another worktree's.
 */
function captureDir(labelOrPath) {
  return LABEL.test(labelOrPath) ? join(proofRoot, labelOrPath) : resolve(labelOrPath);
}

function readManifest(dir) {
  const path = join(dir, "manifest.json");
  if (!existsSync(path)) fail(`no capture in ${dir}: run npm run proof:capture -- <label> first`);
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Compares one capture with its pair: in whole, and region by region where
 * the capture is of a whole document. Writes a difference image when any
 * pixel differs.
 */
function comparePair(before, after, beforeDir, afterDir, regions, diffDir) {
  const where = before.view ? `on the screen (${before.view})` : before.cell ?? "(whole)";
  const name = `${before.document} ${where} at dpr ${before.dpr}, zoom ${before.zoom}, pixel ratio ${before.pixelRatio}`;
  const base = { document: before.document, cell: before.cell, class: before.class, view: before.view, dpr: before.dpr, zoom: before.zoom, pixelRatio: before.pixelRatio };
  const regionName = (id) => `${before.document} ${id}${before.view ? ` on the screen (${before.view})` : ""}`;
  if (before.skipped || after.skipped) return [{ ...base, name, skipped: before.skipped ?? after.skipped }];
  const bytesA = readFileSync(join(beforeDir, before.file));
  const bytesB = readFileSync(join(afterDir, after.file));
  const parts = regionsInCapture(before, regions);
  if (sameBytes(bytesA, bytesB)) {
    return [{ ...base, name, differing: 0, maxDelta: 0 }, ...parts.map((region) => ({ ...base, cell: region.id, name: regionName(region.id), differing: 0, maxDelta: 0 }))];
  }
  const a = PNG.sync.read(bytesA);
  const b = PNG.sync.read(bytesB);
  const whole = comparePictures(a, b);
  const rows = [{ ...base, name, ...whole }];
  for (const region of parts) {
    rows.push({ ...base, cell: region.id, name: regionName(region.id), ...comparePictures(a, b, region.rect) });
  }
  if (whole.differing) {
    const file = join(diffDir, before.file.replace(/\.png$/, ".diff.png"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PNG.sync.write(differenceImage(a, b)));
    rows[0].diffFile = file;
  }
  return rows;
}

function printDifferences(rows) {
  const differing = rows.filter((row) => row.differing || row.sizeMismatch || row.missing);
  for (const row of differing) {
    const what = row.missing ?? row.sizeMismatch ?? `${row.differing} px differ, largest difference ${row.maxDelta}`;
    console.log(`  DIFFERS  ${row.name}${row.class ? ` [${row.class}]` : ""}: ${what}${row.diffFile ? `\n           ${row.diffFile}` : ""}`);
  }
  return differing.length;
}

function compare(args) {
  const [beforeLabel, afterLabel, ...rest] = args;
  if (!beforeLabel || !afterLabel || rest.length > 0) fail("usage: npm run proof:compare -- <before> <after>");
  const beforeDir = captureDir(beforeLabel);
  const afterDir = captureDir(afterLabel);
  const before = readManifest(beforeDir);
  const after = readManifest(afterDir);
  const { refusals, notes } = checkManifests(before, after);
  if ((before.cellFilter ?? null) !== (after.cellFilter ?? null)) refusals.push(`the captures were made with different --cells: ${before.cellFilter} vs ${after.cellFilter}`);
  if (refusals.length > 0) fail(`cannot compare ${beforeLabel} with ${afterLabel}:\n  ${refusals.join("\n  ")}`);
  for (const note of notes) console.log(`proof: note: ${note}`);
  console.log(`proof: ${before.label} (${before.commit.slice(0, 10)}) against ${after.label} (${after.commit.slice(0, 10)}), ${after.chrome}, ${after.gpu}`);

  const diffDir = join(proofRoot, `compare-${before.label}-${after.label}`);
  freshDir(diffDir);
  const afterByKey = new Map(after.captures.map((entry) => [captureKey(entry), entry]));
  const beforeKeys = new Set(before.captures.map(captureKey));
  const rows = [];
  for (const entry of before.captures) {
    const pair = afterByKey.get(captureKey(entry));
    if (!pair) {
      rows.push({ ...entry, name: captureKey(entry), missing: `not in ${afterLabel}` });
      continue;
    }
    rows.push(...comparePair(entry, pair, beforeDir, afterDir, before.regions?.[entry.document] ?? [], diffDir));
  }
  for (const entry of after.captures) {
    if (!beforeKeys.has(captureKey(entry))) rows.push({ ...entry, name: captureKey(entry), missing: `not in ${beforeLabel}` });
  }

  // One line per document, device pixel ratio, zoom and pixel ratio.
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.document}${row.view ? `  screen ${row.view}` : ""}  dpr ${row.dpr}  zoom ${row.zoom}  pixel ratio ${row.pixelRatio}`;
    const group = groups.get(key) ?? { compared: 0, differing: 0, skipped: 0, maxDelta: 0 };
    if (row.skipped) group.skipped += 1;
    else group.compared += 1;
    if (row.differing || row.sizeMismatch || row.missing) group.differing += 1;
    group.maxDelta = Math.max(group.maxDelta, row.maxDelta ?? 0);
    groups.set(key, group);
  }
  console.log("");
  for (const [key, group] of groups) {
    console.log(`  ${key}: ${group.compared} compared, ${group.differing} differ${group.differing ? ` (largest difference ${group.maxDelta})` : ""}${group.skipped ? `, ${group.skipped} skipped` : ""}`);
  }
  const differing = printDifferences(rows);
  writeFileSync(join(diffDir, "report.json"), `${JSON.stringify({ before: beforeLabel, after: afterLabel, notes, rows }, null, 2)}\n`);
  const compared = rows.filter((row) => !row.skipped && !row.missing).length;
  console.log(`\nproof: ${compared} compared (whole captures and their regions), ${differing} differ. Report: ${join(diffDir, "report.json")}`);
  process.exit(differing > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
// text-cells
// ---------------------------------------------------------------------------

/** Bundles the plug-in for the page: its Pixi is the page's (`window.__BB_PROOF_PIXI__`). */
async function bundlePlugIn(modulePath, dir) {
  const absolute = resolve(root, modulePath);
  if (!existsSync(absolute)) fail(`no plug-in module ${absolute}`);
  const entry = join(dir, "ours-entry.ts");
  writeFileSync(entry, `import { rasteriseTextCell } from ${JSON.stringify(absolute.replace(/\\/g, "/"))};\nwindow.__BB_PROOF_OURS__ = rasteriseTextCell;\n`);
  const { build } = await import("vite");
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    build: {
      outDir: join(dir, "ours"),
      emptyOutDir: true,
      minify: false,
      lib: { entry, formats: ["iife"], name: "bbProofOurs", fileName: () => "ours.js" },
      rollupOptions: { external: ["pixi.js"], output: { globals: { "pixi.js": "__BB_PROOF_PIXI__" } } },
    },
  });
  return join(dir, "ours", "ours.js");
}

async function textCells(args) {
  const ours = takeOption(args, "--ours");
  const cells = takeOption(args, "--cells");
  if (args.length > 0) fail("usage: npm run proof:text-cells [-- --ours <module>] [--cells <regex>]");
  const dir = join(proofRoot, "text-cells");
  freshDir(dir);
  const script = ours ? await bundlePlugIn(ours, dir) : null;
  const started = Date.now();
  const code = await runSpec("e2e/proof/textCells.proof.ts", "proof:text-cells", {
    BB_PROOF_OUT: dir,
    ...(script ? { BB_PROOF_OURS_SCRIPT: script } : {}),
    ...(cells ? { BB_PROOF_CELLS: cells } : {}),
  });
  if (code !== 0) fail(`the run failed (exit ${code})`, code);
  const joined = joinParts(dir);

  const rows = joined.cells.map((cell) => {
    const name = `${cell.cell} at resolution ${resolutionOf(cell)} (dpr ${cell.dpr}, zoom ${cell.zoom})`;
    if (cell.problems.length > 0) return { ...cell, name, missing: cell.problems.join("; ") };
    if (!cell.pixiFile) return { ...cell, name, differing: 0, maxDelta: 0 };
    const pixiBytes = readFileSync(join(dir, cell.pixiFile));
    const oursBytes = readFileSync(join(dir, cell.oursFile));
    if (sameBytes(pixiBytes, oursBytes)) return { ...cell, name, differing: 0, maxDelta: 0 };
    const pixi = PNG.sync.read(pixiBytes);
    const theirs = PNG.sync.read(oursBytes);
    const result = comparePictures(pixi, theirs);
    const row = { ...cell, name, ...result };
    if (result.differing) {
      row.diffFile = join(dir, cell.pixiFile.replace(/\.pixi\.png$/, ".diff.png"));
      writeFileSync(row.diffFile, PNG.sync.write(differenceImage(pixi, theirs)));
    }
    return row;
  });

  const oursNames = [...new Set(rows.map((row) => row.oursName))];
  console.log(`\nproof: Pixi's generator against ${oursNames.join(", ")}, ${joined.chrome}, ${joined.gpu}`);
  const byResolution = new Map();
  for (const row of rows) {
    const key = resolutionOf(row);
    const group = byResolution.get(key) ?? { cells: 0, differing: 0, clamped: 0 };
    group.cells += 1;
    if (row.differing || row.missing) group.differing += 1;
    if (row.textResolutions.some((value) => value < row.requestedResolution)) group.clamped += 1;
    byResolution.set(key, group);
  }
  for (const [resolution, group] of [...byResolution].sort(([a], [b]) => a - b)) {
    console.log(`  resolution ${resolution}: ${group.cells} cells, ${group.differing} differ${group.clamped ? ` (${group.clamped} at the clamp)` : ""}`);
  }
  const differing = printDifferences(rows);
  writeFileSync(join(dir, "report.json"), `${JSON.stringify({ ours: oursNames, rows }, null, 2)}\n`);
  console.log(`\nproof: ${rows.length} cells drawn in ${seconds(Date.now() - started)}, ${differing} differ. Report: ${join(dir, "report.json")}`);
  process.exit(differing > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
// perf
// ---------------------------------------------------------------------------

/** Runs of the performance probe agree when each measure's spread is at most this share of its median. */
const PERF_TOLERANCE = 0.15;

function formatMeasure(value) {
  if (value === null) return "-";
  const magnitude = Math.abs(value);
  if (magnitude >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (magnitude >= 1e4) return `${(value / 1e3).toFixed(1)}k`;
  return String(Math.round(value * 100) / 100);
}

async function perf(args) {
  const runsOption = takeOption(args, "--runs");
  const runs = runsOption === null ? 3 : Number(runsOption);
  if (args.length > 0 || !Number.isInteger(runs) || runs < 1) fail("usage: npm run proof:perf [-- --runs <n>]");
  const dir = join(proofRoot, "perf");
  freshDir(dir);
  const runDirs = Array.from({ length: runs }, (_, index) => join(dir, `run-${index + 1}`));
  for (const runDir of runDirs) mkdirSync(runDir, { recursive: true });
  const source = sourceInfo();
  const started = Date.now();
  const code = await runSpec(
    "e2e/proof/textPerf.perf.ts",
    "proof:perf",
    runDirs.map((runDir) => ({ BB_PROOF_OUT: runDir })),
    "playwright.perf.config.ts",
  );
  if (code !== 0) fail(`the probe failed (exit ${code})`, code);
  const results = runDirs.map((runDir) => JSON.parse(readFileSync(join(runDir, "part-perf.json"), "utf8")));
  const [{ environment }] = results;
  const rows = perfAgreement(
    results.map((result) => result.measures),
    PERF_TOLERANCE,
  );

  console.log(`\nproof: ${runs} runs of the performance probe on commit ${source.commit.slice(0, 10)}${source.dirty ? " (uncommitted changes)" : ""} in ${seconds(Date.now() - started)}`);
  console.log(`proof: ${environment.chrome}, ${environment.gpu}, device pixel ratio ${environment.devicePixelRatio}, ${environment.viewport?.width}x${environment.viewport?.height}`);
  const width = Math.max(...rows.map((row) => row.path.length));
  for (const row of rows) {
    const spread = row.spread === null ? "missing in a run" : `${(row.spread * 100).toFixed(1)}%`;
    console.log(`  ${row.agrees ? "  " : "!!"} ${row.path.padEnd(width)}  ${row.values.map(formatMeasure).join("  ")}  (spread ${spread})`);
  }
  const disagreeing = rows.filter((row) => !row.agrees);
  const summary = { ...source, createdAt: new Date().toISOString(), environment, tolerance: PERF_TOLERANCE, rows, runs: results };
  writeFileSync(join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`\nproof: ${rows.length} measures, ${disagreeing.length} spread more than ${PERF_TOLERANCE * 100}% across the runs. Summary: ${join(dir, "summary.json")}`);
  process.exit(disagreeing.length > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------

const [command, ...args] = process.argv.slice(2);
if (command === "capture") await capture(args);
else if (command === "compare") compare(args);
else if (command === "text-cells") await textCells(args);
else if (command === "perf") await perf(args);
else fail("usage: node scripts/proof.mjs capture <label> | compare <before> <after> | text-cells [--ours <module>] | perf [--runs <n>]");
