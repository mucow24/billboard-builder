#!/usr/bin/env node
/**
 * Writes the generated part of docs/spikes/a10-harfbuzz-diff.md, the report of
 * step A10's differential test (the GSUB port against HarfBuzz, see
 * src/test/harfbuzzDiff.ts), between its two marker lines; the text around
 * them is written by hand and kept.
 *
 * It runs the differential test over every bundled font, and measures:
 *
 * - the harfbuzzjs package's files, raw, gzipped and brotli-compressed;
 * - its load in fresh Node processes: the import (which compiles the WASM),
 *   then a face, a font and one shaped string;
 * - what a lazy `import('harfbuzzjs')` adds to a Vite build, against today's
 *   production build of the app.
 *
 * Every disagreement goes to tmp/a10-harfbuzz-diff.json; the builds go to
 * tmp/a10-harfbuzz/. Both are git-ignored. No browser is started.
 *
 * Usage:  npm run harfbuzz:diff
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { build, createServer } from "vite";

const root = resolve(import.meta.dirname, "..");
const reportPath = join(root, "docs", "spikes", "a10-harfbuzz-diff.md");
const outDir = join(root, "tmp", "a10-harfbuzz");
const START = "<!-- written by npm run harfbuzz:diff; do not edit below -->";
const END = "<!-- end of the generated part -->";
const NODE_RUNS = 7;

/** Sizes of one file: raw, gzip at level 9 and brotli at its default (11). */
function fileSize(name, path) {
  const bytes = readFileSync(path);
  return {
    name,
    bytes: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes).length,
  };
}

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

// --- The differential test -------------------------------------------------------

async function runDifferentialTest() {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    // Node's own loader gives opentype.js's CommonJS build no named exports; Vite's gives them.
    ssr: { noExternal: ["opentype.js"] },
  });
  try {
    const diff = await server.ssrLoadModule("/src/test/harfbuzzDiff.ts");
    const { renderReport } = await server.ssrLoadModule("/src/test/harfbuzzDiffReport.ts");
    const started = performance.now();
    const result = diff.runDifferentialTest();
    if (result.fonts.every((font) => !font.readable)) throw new Error("opentype.js read none of the fonts");
    return { result, renderReport, differentialRunMs: performance.now() - started };
  } finally {
    await server.close();
  }
}

// --- Load time in Node ------------------------------------------------------------

const LOAD_PROBE = `
const started = performance.now();
const hb = await import("harfbuzzjs");
const imported = performance.now();
const { readFileSync } = await import("node:fs");
const bytes = readFileSync("src/assets/fonts/Barlow-Regular.ttf");
const read = performance.now();
const font = new hb.Font(new hb.Face(new hb.Blob(bytes)));
const buffer = new hb.Buffer();
buffer.addText("office floor");
buffer.guessSegmentProperties();
hb.shape(font, buffer);
buffer.getGlyphInfos();
console.log(JSON.stringify({ importMs: imported - started, firstShapeMs: performance.now() - read }));
`;

function measureNodeLoad() {
  const importMs = [];
  const firstShapeMs = [];
  for (let run = 0; run < NODE_RUNS; run += 1) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", LOAD_PROBE], {
      cwd: root,
      encoding: "utf8",
    });
    if (child.status !== 0) throw new Error(`The load probe failed:\n${child.stderr}`);
    const times = JSON.parse(child.stdout.trim().split("\n").pop());
    importMs.push(times.importMs);
    firstShapeMs.push(times.firstShapeMs);
  }
  return { importMs, firstShapeMs };
}

// --- Bundle sizes ---------------------------------------------------------------------

/** A Vite build of an entry that only loads harfbuzzjs lazily: every file but the entry's own chunk. */
async function measureLazyChunk() {
  const entryDir = join(outDir, "lazy-entry");
  const buildDir = join(outDir, "lazy-build");
  mkdirSync(entryDir, { recursive: true });
  const entry = join(entryDir, "lazy.js");
  writeFileSync(entry, 'export const loadHarfBuzz = () => import("harfbuzzjs");\n');
  await build({
    root: entryDir,
    configFile: false,
    logLevel: "error",
    build: {
      outDir: buildDir,
      emptyOutDir: true,
      modulePreload: false,
      rollupOptions: { input: entry, preserveEntrySignatures: "exports-only" },
    },
  });
  return filesUnder(buildDir)
    .filter((path) => !/[\\/]lazy-[^\\/]*\.js$/.test(path))
    .map((path) => fileSize(relative(buildDir, path).replaceAll("\\", "/"), path));
}

const KIND_BY_EXTENSION = { ".js": "js", ".css": "css", ".ttf": "fonts", ".otf": "fonts", ".woff": "fonts", ".woff2": "fonts" };

/** Today's production build of the app, summed by kind of file. */
async function measureApp() {
  const buildDir = join(outDir, "app-build");
  await build({ root, mode: "production", logLevel: "error", build: { outDir: buildDir, emptyOutDir: true } });
  const app = Object.fromEntries(
    ["js", "css", "fonts", "other"].map((kind) => [kind, { name: kind, files: 0, bytes: 0, gzip: 0, brotli: 0 }]),
  );
  for (const path of filesUnder(buildDir)) {
    const kind = KIND_BY_EXTENSION[extname(path).toLowerCase()] ?? "other";
    const size = fileSize(path, path);
    app[kind].files += 1;
    app[kind].bytes += size.bytes;
    app[kind].gzip += size.gzip;
    app[kind].brotli += size.brotli;
  }
  return app;
}

// --- The report ----------------------------------------------------------------------

function writeReport(generated) {
  let report;
  try {
    report = readFileSync(reportPath, "utf8");
  } catch {
    report = `# A10: the GSUB port against HarfBuzz\n\n${START}\n${END}\n`;
  }
  const start = report.indexOf(START);
  const end = report.indexOf(END);
  if (start < 0 || end < start) throw new Error(`${reportPath} has lost its markers:\n${START}\n${END}`);
  const newline = report.includes("\r\n") ? "\r\n" : "\n";
  const body = generated.replace(/\r?\n/g, newline);
  writeFileSync(reportPath, `${report.slice(0, start + START.length)}${newline}${newline}${body}${newline}${newline}${report.slice(end)}`);
}

mkdirSync(outDir, { recursive: true });
const { result, renderReport, differentialRunMs } = await runDifferentialTest();
writeFileSync(join(root, "tmp", "a10-harfbuzz-diff.json"), JSON.stringify(result, null, 1));

const packageDir = join(root, "node_modules", "harfbuzzjs");
const harfbuzzjsVersion = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version;
const packageFiles = ["index.mjs", "harfbuzz.js", "harfbuzz.wasm"].map((file) =>
  fileSize(`dist/${file}`, join(packageDir, "dist", file)),
);
const { importMs, firstShapeMs } = measureNodeLoad();
const lazyChunk = await measureLazyChunk();
const app = await measureApp();

writeReport(
  renderReport(result, {
    harfbuzzjsVersion,
    packageFiles,
    nodeImportMs: importMs,
    nodeFirstShapeMs: firstShapeMs,
    lazyChunk,
    app,
    differentialRunMs,
  }),
);
const reportBytes = statSync(reportPath).size;
console.log(
  `${result.disagreements.length} disagreements over ${result.fonts.length} fonts; wrote ${relative(root, reportPath)} (${(reportBytes / 1024).toFixed(0)} KB) and tmp/a10-harfbuzz-diff.json`,
);
