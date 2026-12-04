#!/usr/bin/env node
/**
 * The contour-equality measurement step A11 of the plan to A asks for
 * (docs/reviews/plan-to-a-2026-12-03.md, A11): for every glyph of every
 * bundled font file, the outline HarfBuzz draws (harfbuzzjs's draw functions)
 * against the one opentype.js gives (`glyph.path`, moved across as
 * glyphOutline.ts moves a TrueType glyph: by its hmtx left side bearing less
 * its glyf xMin, since B17), both in font units at the default instance, unhinted.
 * It changes nothing; it writes its record, a11-contour-equality.md beside
 * it, and every difference to tmp/a11-contour-equality.json. No browser.
 *
 * Usage, from the repository root:  node docs/reviews/a11-contour-equality.mjs
 *
 * A glyph is:
 * - equal: the same commands (move, line, quadratic, cubic, close) with
 *   exactly the same coordinates;
 * - equal after normalising: the same contours once each is written the
 *   same way, within 1e-6 font units: the close written out as a line back
 *   to the contour's start, zero-length lines dropped, a quadratic whose
 *   control point lies on its start or end written as a line, and the
 *   contour started at the same point (TrueType contours that start with an
 *   implied on-curve point, or at the last point, start elsewhere);
 * - different, by kind: drawn by one side only; another number of contours;
 *   the same contours with other segments; the same segments with every
 *   point moved by one offset (moved as a whole); points apart by at most
 *   0.05 units (float rounding: HarfBuzz computes outlines in 32-bit
 *   floats, opentype.js in 64-bit); or elsewhere. The largest coordinate
 *   difference is given for the last three.
 * Points within 0.05 units count as one when contours are rewritten (a close
 * that ends on the start, a line that goes nowhere), so float rounding does
 * not show up as other segments.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import * as hb from 'harfbuzzjs';
import opentype from 'opentype.js';

const root = resolve(import.meta.dirname, '..', '..');
const fontsDir = join(root, 'src', 'assets', 'fonts');
const recordPath = join(root, 'docs', 'reviews', 'a11-contour-equality.md');
const jsonPath = join(root, 'tmp', 'a11-contour-equality.json');
const EPSILON = 1e-6;
/** How close two points are to be one point when contours are rewritten: float32 noise of CFF outlines. */
const SAME_POINT = 0.05;
const EXAMPLES = 3;
/** harfbuzzjs's own version; `hb.versionString()` is the version of the HarfBuzz it wraps. */
const harfbuzzjsVersion = JSON.parse(readFileSync(join(root, 'node_modules', 'harfbuzzjs', 'package.json'), 'utf8')).version;

// One set of draw functions for the whole run: each set registers its
// callbacks with the WASM module, which never lets them go.
let drawn = [];
const drawFuncs = new hb.DrawFuncs();
drawFuncs.setMoveToFunc((x, y) => drawn.push({ type: 'M', values: [x, y] }));
drawFuncs.setLineToFunc((x, y) => drawn.push({ type: 'L', values: [x, y] }));
drawFuncs.setQuadraticToFunc((cx, cy, x, y) => drawn.push({ type: 'Q', values: [cx, cy, x, y] }));
drawFuncs.setCubicToFunc((c1x, c1y, c2x, c2y, x, y) => drawn.push({ type: 'C', values: [c1x, c1y, c2x, c2y, x, y] }));
drawFuncs.setClosePathFunc(() => drawn.push({ type: 'Z', values: [] }));

/** HarfBuzz's outline of `glyph` as commands {type, values}, in font units. */
function harfBuzzCommands(font, glyph) {
  drawn = [];
  font.drawGlyph(glyph, drawFuncs);
  return drawn;
}

/**
 * The hmtx left side bearing of `glyph`, as glyphOutline.ts reads it
 * (`leftSideBearings`): opentype.js's for the glyphs with a full metric, and
 * from the table in `bytes` for the rest, which opentype.js 2.0.0 gives the
 * last full metric's bearing.
 */
function leftSideBearing(font, glyph, bytes) {
  const metrics = font.tables.hhea.numberOfHMetrics;
  if (glyph < metrics) return font.glyphs.get(glyph).leftSideBearing;
  const view = new DataView(bytes);
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const record = 12 + index * 16;
    if (view.getUint32(record) !== 0x686d7478) continue; // 'hmtx'
    return view.getInt16(view.getUint32(record + 8) + metrics * 4 + (glyph - metrics) * 2);
  }
  return Number.NaN;
}

/** opentype.js's outline of `glyph`, as glyphOutline.ts reads it (no hinting, no variation), in font units. */
function openTypeCommands(font, glyph, bytes) {
  const { path, xMin } = font.glyphs.get(glyph);
  // As glyphOutline.ts places it (`bearingShift`): a TrueType glyph moved
  // across by its hmtx left side bearing less its glyf xMin, where browsers
  // and HarfBuzz draw it (B17).
  const moved = font.outlinesFormat === 'truetype' ? leftSideBearing(font, glyph, bytes) - xMin : 0;
  const dx = Number.isFinite(moved) ? moved : 0;
  return path.commands.map((command) => {
    switch (command.type) {
      case 'M':
      case 'L':
        return { type: command.type, values: [command.x + dx, command.y] };
      case 'Q':
        return { type: 'Q', values: [command.x1 + dx, command.y1, command.x + dx, command.y] };
      case 'C':
        return { type: 'C', values: [command.x1 + dx, command.y1, command.x2 + dx, command.y2, command.x + dx, command.y] };
      default:
        return { type: 'Z', values: [] };
    }
  });
}

const sameExactly = (a, b) =>
  a.length === b.length &&
  a.every((command, index) => command.type === b[index].type && command.values.every((value, at) => value === b[index].values[at]));

/** Contours of `commands`, each a start point and segments {type, points: [..., end]}, written one way. */
function contoursOf(commands) {
  const contours = [];
  let current = null;
  let pen = null;
  const finish = () => {
    if (!current) return;
    // The close is a line back to the start: written out, as one side may
    // write it and the other leave it to the close.
    if (pen && !near(pen, current.start)) current.segments.push({ type: 'L', points: [current.start] });
    if (current.segments.length > 0) contours.push(current);
    current = null;
  };
  for (const { type, values } of commands) {
    if (type === 'M') {
      finish();
      current = { start: [values[0], values[1]], segments: [] };
      pen = current.start;
      continue;
    }
    if (type === 'Z') {
      finish();
      continue;
    }
    if (!current) current = { start: pen ?? [0, 0], segments: [] };
    const points = [];
    for (let index = 0; index < values.length; index += 2) points.push([values[index], values[index + 1]]);
    const end = points.at(-1);
    let segment = { type, points };
    // A quadratic whose control point is on an end is a line.
    if (type === 'Q' && (near(points[0], pen) || near(points[0], end))) segment = { type: 'L', points: [end] };
    // A line that goes nowhere draws nothing.
    if (!(segment.type === 'L' && near(end, pen))) current.segments.push(segment);
    pen = end;
  }
  finish();
  return contours;
}

function near(a, b) {
  return Math.abs(a[0] - b[0]) <= SAME_POINT && Math.abs(a[1] - b[1]) <= SAME_POINT;
}

/** The points a contour passes through, as segments that each start where the one before ends. */
function rotations(contour) {
  const starts = [contour.start, ...contour.segments.slice(0, -1).map((segment) => segment.points.at(-1))];
  return starts.map((_, index) => [...contour.segments.slice(index), ...contour.segments.slice(0, index)].map((segment, at) => ({
    ...segment,
    from: starts[(index + at) % starts.length],
  })));
}

/**
 * How far contour `b` (HarfBuzz's) is from `a` (opentype.js's), started at
 * the point that brings them closest: the largest coordinate difference and
 * every point's move; null where their segments differ.
 */
function contourDistance(a, b) {
  if (a.segments.length !== b.segments.length) return null;
  let best = null;
  const target = rotations(a)[0];
  for (const candidate of rotations(b)) {
    if (!candidate.every((segment, index) => segment.type === target[index].type)) continue;
    let largest = 0;
    const moves = [];
    candidate.forEach((segment, index) => {
      const other = target[index];
      for (const [p, q] of [[segment.from, other.from], ...segment.points.map((point, at) => [point, other.points[at]])]) {
        moves.push([p[0] - q[0], p[1] - q[1]]);
        largest = Math.max(largest, Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
      }
    });
    if (best === null || largest < best.largest) best = { largest, moves };
  }
  return best;
}

/** How `hbCommands` compares with `otCommands`: see the file comment. */
function compare(otCommands, hbCommands) {
  if (sameExactly(otCommands, hbCommands)) return { kind: 'equal' };
  const ot = contoursOf(otCommands);
  const harf = contoursOf(hbCommands);
  if (ot.length === 0 || harf.length === 0) {
    if (ot.length === harf.length) return { kind: 'normalised', largest: 0 };
    return { kind: ot.length === 0 ? 'drawn by HarfBuzz only' : 'drawn by opentype.js only' };
  }
  if (ot.length !== harf.length) return { kind: 'another number of contours', detail: `${ot.length} against ${harf.length}` };
  // Contours in the same order: both read the contours in the font's order.
  let largest = 0;
  const moves = [];
  for (let index = 0; index < ot.length; index += 1) {
    const distance = contourDistance(ot[index], harf[index]);
    if (distance === null) {
      return {
        kind: 'other segments',
        detail: `contour ${index}: ${ot[index].segments.map((s) => s.type).join('')} against ${harf[index].segments.map((s) => s.type).join('')}`,
      };
    }
    largest = Math.max(largest, distance.largest);
    moves.push(...distance.moves);
  }
  if (largest <= EPSILON) return { kind: 'normalised', largest };
  const [dx, dy] = moves[0];
  if (moves.every(([x, y]) => Math.abs(x - dx) <= EPSILON && Math.abs(y - dy) <= EPSILON)) {
    return { kind: 'moved as a whole', largest, moves: [dx, dy], detail: `by (${dx}, ${dy})` };
  }
  if (largest <= SAME_POINT) return { kind: 'float rounding (at most 0.05)', largest };
  return { kind: 'elsewhere', largest };
}

const files = readdirSync(fontsDir)
  .filter((file) => /\.(ttf|otf)$/i.test(file))
  .sort((a, b) => a.localeCompare(b));
const rows = [];
const examples = new Map();
let movedByBearing = 0;
const started = performance.now();
for (const file of files) {
  const bytes = readFileSync(join(fontsDir, file));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let otFont;
  try {
    otFont = opentype.parse(buffer);
  } catch (error) {
    rows.push({ file, error: `opentype.js: ${String(error).slice(0, 80)}` });
    continue;
  }
  const face = new hb.Face(new hb.Blob(buffer), 0);
  const hbFont = new hb.Font(face);
  const outlines = otFont.outlinesFormat;
  const row = { file, outlines, glyphs: otFont.numGlyphs, equal: 0, normalised: 0, different: 0, largest: 0, kinds: {} };
  for (let glyph = 0; glyph < otFont.numGlyphs; glyph += 1) {
    let result;
    try {
      result = compare(openTypeCommands(otFont, glyph, buffer), harfBuzzCommands(hbFont, glyph));
    } catch (error) {
      result = { kind: 'opentype.js threw', detail: String(error).slice(0, 80) };
    }
    if (result.kind === 'moved as a whole') {
      // HarfBuzz puts a TrueType glyph's left edge at its hmtx left side
      // bearing; opentype.js keeps the glyf coordinates as they are.
      const { xMin } = otFont.glyphs.get(glyph);
      const byBearing = result.moves[0] === leftSideBearing(otFont, glyph, buffer) - xMin && result.moves[1] === 0;
      if (byBearing) movedByBearing += 1;
      result.detail += byBearing ? ', the hmtx left side bearing less the glyf xMin' : '';
    }
    delete result.moves;
    if (result.kind === 'equal') row.equal += 1;
    else if (result.kind === 'normalised') row.normalised += 1;
    else {
      row.different += 1;
      row.kinds[result.kind] = (row.kinds[result.kind] ?? 0) + 1;
      if (result.largest !== undefined) row.largest = Math.max(row.largest, result.largest);
      const list = examples.get(result.kind) ?? [];
      if (list.length < EXAMPLES) list.push({ file, glyph, name: otFont.glyphs.get(glyph)?.name ?? '', ...result });
      examples.set(result.kind, list);
    }
  }
  rows.push(row);
}
const seconds = (performance.now() - started) / 1000;

const total = (key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
const kindTotals = {};
for (const row of rows) for (const [kind, count] of Object.entries(row.kinds ?? {})) kindTotals[kind] = (kindTotals[kind] ?? 0) + count;
const format = (value) => (value === 0 ? '0' : value < 0.001 ? value.toExponential(1) : String(Math.round(value * 1000) / 1000));

const lines = [
  '# A11: contour equality, HarfBuzz against opentype.js',
  '',
  'Written by `node docs/reviews/a11-contour-equality.mjs` (the method is its comment), with harfbuzzjs ' +
    `${harfbuzzjsVersion} (HarfBuzz ${hb.versionString?.() ?? 'unknown'}) and opentype.js 2.0.0, over ${rows.length} bundled font files, in ${seconds.toFixed(1)} s in Node.`,
  "A measurement only. opentype.js's outlines are taken as glyphOutline.ts takes them. Coordinates are in font units.",
  '',
  '## Totals',
  '',
  '| Glyphs compared | Equal | Equal after normalising | Different |',
  '| ---: | ---: | ---: | ---: |',
  `| ${total('glyphs')} | ${total('equal')} | ${total('normalised')} | ${total('different')} |`,
  '',
  '| Kind of difference | Glyphs |',
  '| --- | ---: |',
  ...Object.entries(kindTotals).map(([kind, count]) => `| ${kind} | ${count} |`),
  '',
  'opentype.js keeps a TrueType glyph where its glyf coordinates put it; HarfBuzz and the browsers put it where its ' +
    'hmtx left side bearing says. Since B17, glyphOutline.ts moves the outline across by the bearing less the glyf xMin, ' +
    'and so does this comparison. ' +
    `Of the glyphs still moved as a whole, ${movedByBearing} are moved by exactly that amount again.`,
  '',
  '## Examples, three of each kind',
  '',
  ...[...examples.entries()].flatMap(([kind, list]) => [
    `- **${kind}**`,
    ...list.map(
      (example) =>
        `  - ${example.file}, glyph ${example.glyph}${example.name ? ` (${example.name})` : ''}` +
        `${example.largest !== undefined ? `: largest difference ${format(example.largest)}` : ''}${example.detail ? `: ${example.detail}` : ''}`,
    ),
  ]),
  '',
  '## Per font',
  '',
  '| Font | Outlines | Glyphs | Equal | Normalised | Different | Largest difference | Kinds |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ...rows.map((row) =>
    row.error
      ? `| ${row.file} | | | | | | | ${row.error} |`
      : `| ${row.file} | ${row.outlines} | ${row.glyphs} | ${row.equal} | ${row.normalised} | ${row.different} | ${format(row.largest)} | ${Object.entries(row.kinds)
          .map(([kind, count]) => `${kind} ${count}`)
          .join(', ')} |`,
  ),
  '',
];
writeFileSync(recordPath, lines.join('\n'));
mkdirSync(join(root, 'tmp'), { recursive: true });
writeFileSync(jsonPath, JSON.stringify({ rows, examples: Object.fromEntries(examples) }, null, 2));
console.log(
  `${total('glyphs')} glyphs: ${total('equal')} equal, ${total('normalised')} equal after normalising, ${total('different')} different (${seconds.toFixed(1)} s)`,
);
