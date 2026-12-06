import * as opentype from 'opentype.js';

import { shapeText, type ShapingFont } from './shape';
import type { GlyphPathStyle, OutlineFont, TextSubstitutions } from './types';

type OutlineCommand = opentype.PathCommand;
type DrawCommand = Exclude<OutlineCommand, { type: 'Z' }>;

/**
 * Parse font bytes into an {@link OutlineFont} via opentype.js. The font is used
 * purely as a SHAPE source — `glyphPath` returns a glyph contour placed at the
 * caller's pen position; advances/kerning come from canvas measurement upstream.
 * `substitutions` tells which glyphs the canvas draws in place of the characters'
 * own (ligatures and the like), from HarfBuzz (see `shape`; `shapingFont` is
 * asked for once the bytes have parsed). Without `shapingFont` there are none:
 * every character is outlined with its own glyph, for callers that need only
 * the contours.
 *
 * Returns null when the bytes cannot be parsed (corrupt, unsupported, or e.g. a
 * woff2 face opentype.js cannot decompress), so the caller can fall back to the
 * block+warn path instead of throwing.
 */
export function parseOutlineFont(bytes: ArrayBuffer, shapingFont?: () => ShapingFont): OutlineFont | null {
  let font: opentype.Font;
  try {
    font = opentype.parse(bytes);
  } catch {
    return null;
  }

  const slant = fontMatrixSlant(font);
  const bearingOf = font.outlinesFormat === 'truetype' ? leftSideBearings(font, bytes) : null;
  const shaping = shapingFont?.();

  return {
    unitsPerEm: font.unitsPerEm,
    substitutions: substitutionsOf(shaping),
    // In no language, as the canvas draws: see `shapeText`.
    chainsText: (text: string) => shaping?.chainsGlyphs === true && shapeText(shaping, text) !== null,
    hasGlyph: (ch: string) => font.hasChar(ch),
    // `ch` is a character, or the index of a glyph `substitutions` named.
    // `style.slant` is the lean of faked italic. Both leans are about the baseline,
    // so together they are their sum.
    glyphPath(ch: string | number, fontSizePx: number, penX: number, baselineY: number, style: GlyphPathStyle = {}) {
      const glyph = typeof ch === 'string' ? font.charToGlyph(ch) : ch < font.numGlyphs ? font.glyphs.get(ch) : null;
      if (!glyph) return null;
      // opentype places glyphs by baseline origin (x, y) = (penX, baselineY),
      // with a TrueType glyph where its coordinates put it.
      const shift = bearingOf ? (bearingShift(glyph, bearingOf) * fontSizePx) / font.unitsPerEm : 0;
      const outline = glyph.getPath(penX + shift, baselineY, fontSizePx).commands;
      const lean = slant + (style.slant ?? 0);
      return outlinePathData(lean === 0 ? outline : slantOutline(outline, lean, baselineY), style.closed);
    },
  };
}

/**
 * How far right of where opentype.js puts a glyph's outline the browser draws it,
 * in font units: the glyph's left side bearing (hmtx) less the left edge of its
 * coordinates (glyf xMin), for TrueType outlines. Browsers and HarfBuzz place a
 * TrueType glyph by its bearing, so that its outline starts that far right of
 * the pen; opentype.js keeps the coordinates as stored. In most fonts the two
 * are equal; in some they are not (Rahkshi Font's B by 1,275 units, Sarina's Y
 * by 75). CFF outlines have no such bearing (see `parseOutlineFont`). 0 where
 * the bearing is not known. (Reading `xMin` makes opentype.js read the glyph's
 * outline, which it keeps.)
 */
function bearingShift(glyph: opentype.Glyph, bearingOf: (glyph: opentype.Glyph) => number | undefined): number {
  const leftSideBearing = bearingOf(glyph);
  const { xMin } = glyph;
  if (leftSideBearing === undefined || xMin === undefined) return 0;
  const shift = leftSideBearing - xMin;
  return Number.isFinite(shift) ? shift : 0;
}

/**
 * The left side bearing of a glyph of `font`, from its hmtx table.
 *
 * The table gives the first `numberOfHMetrics` glyphs an advance and a bearing
 * each, and every glyph after them a bearing alone. opentype.js 2.0.0 reads only
 * the first part, and gives each later glyph the last bearing of it
 * (`parseHmtxTableAll`): Linefont's glyphs from 260 on all get -50, where the
 * table says -55, -85, -99 and so on. This is opentype.js issue 546
 * (https://github.com/opentypejs/opentype.js/issues/546), which its pull
 * request 559 addresses: once the version used here reads the trailing
 * bearings, this can go. Those are read here from `bytes`, the font's file.
 * Where the file is not a bare TrueType file (WOFF, say), they are not known
 * (undefined): the font loader therefore parses a WOFF file as the file it
 * wraps (`parseFile` in `fontOutlines.ts`, B28).
 */
function leftSideBearings(font: opentype.Font, bytes: ArrayBuffer): (glyph: opentype.Glyph) => number | undefined {
  const numberOfHMetrics: unknown = font.tables.hhea?.numberOfHMetrics;
  const metrics = typeof numberOfHMetrics === 'number' ? numberOfHMetrics : 0;
  const trailing = trailingBearings(bytes, metrics);
  return (glyph) => (glyph.index < metrics ? glyph.leftSideBearing : trailing?.(glyph.index - metrics));
}

/** TrueType's version tags for a bare font file: 1.0, and Apple's 'true'. */
const TRUETYPE_VERSIONS = new Set([0x00010000, 0x74727565]);

/**
 * The bearings that follow the `metrics` full metrics in the hmtx table of the
 * TrueType file `bytes`, by their place after them; null where there is no such
 * table to read, and undefined past its end.
 */
function trailingBearings(bytes: ArrayBuffer, metrics: number): ((at: number) => number | undefined) | null {
  const view = new DataView(bytes);
  if (view.byteLength < 12 || !TRUETYPE_VERSIONS.has(view.getUint32(0))) return null;
  const tables = view.getUint16(4);
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (record + 16 > view.byteLength) return null;
    if (view.getUint32(record) !== 0x686d7478) continue; // 'hmtx'
    const offset = view.getUint32(record + 8);
    const end = Math.min(view.byteLength, offset + view.getUint32(record + 12));
    const start = offset + metrics * 4;
    return (at) => {
      const position = start + at * 2;
      return position + 2 <= end ? view.getInt16(position) : undefined;
    };
  }
  return null;
}

/**
 * `OutlineFont.substitutions`: see `parseOutlineFont`. A font that chains its
 * glyphs with cursive attachment (`ShapingFont.chainsGlyphs`, the bundled
 * Linefont) gets none: the exporter puts each character's glyphs where the
 * canvas measures it and has no such move. The export refuses the text such a
 * font would draw otherwise (`OutlineFont.chainsText`, B57).
 */
function substitutionsOf(shaping: ShapingFont | undefined): (text: string) => TextSubstitutions | null {
  if (!shaping || shaping.chainsGlyphs) return () => null;
  // In no language, as the canvas draws: see `shapeText`.
  return (text) => shapeText(shaping, text);
}

/**
 * How far a CFF font's font matrix leans its outlines: the distance a point moves to
 * the right for each unit of its height above the baseline. 0 for a plain matrix and
 * for fonts that have none (TrueType outlines).
 *
 * The matrix `[a b c d tx ty]` maps glyph units to the em: x' = a·x + c·y. A plain
 * font has `[0.001 0 0 0.001 0 0]`. Some obliques store upright outlines and lean
 * them with `c` instead of drawing them slanted.
 * Browsers apply the matrix when they render text; opentype.js parses it but returns
 * the outlines as stored, so the export has to apply it to come out as slanted as the
 * canvas. Only this lean is taken from the matrix: the scale is opentype.js's, from
 * the font's unitsPerEm.
 */
function fontMatrixSlant(font: opentype.Font): number {
  const matrix: unknown = font.tables.cff?.topDict?.fontMatrix;
  if (!Array.isArray(matrix)) return 0;
  const slant = matrix[2] / matrix[0];
  return Number.isFinite(slant) ? slant : 0;
}

/**
 * `outline` leaned to the right about its baseline: every point, control points
 * included, moves by `slant` times its height above `baselineY` (SVG y runs down).
 */
function slantOutline(
  outline: readonly OutlineCommand[],
  slant: number,
  baselineY: number,
): OutlineCommand[] {
  const lean = (x: number, y: number) => x + slant * (baselineY - y);
  return outline.map((command) => {
    switch (command.type) {
      case 'M':
      case 'L':
        return { ...command, x: lean(command.x, command.y) };
      case 'Q':
        return { ...command, x1: lean(command.x1, command.y1), x: lean(command.x, command.y) };
      case 'C':
        return {
          ...command,
          x1: lean(command.x1, command.y1),
          x2: lean(command.x2, command.y2),
          x: lean(command.x, command.y),
        };
      default:
        return command;
    }
  });
}

/**
 * Serialize outline commands as SVG path data: absolute commands, coordinates rounded
 * to 2 decimals, a space between the numbers of a command. Returns null when there is
 * nothing to draw, and when a coordinate is not a finite number: a glyph that cannot
 * be placed is left out rather than written as path data no renderer can read.
 *
 * This replaces opentype.js's `path.toPathData(2)`, which (in 2.0.0) writes two kinds
 * of coordinate wrongly: one less than 1e-6 above a whole number becomes the text
 * `NaN`, and one in (-0.005, 0) becomes a `0` with nothing between it and the number
 * before it (`L74.200`). Floating-point noise makes both common, and a renderer stops
 * drawing a <path> at the first command it cannot read, which costs a text layer every
 * glyph after the bad one. Apart from that the output is what `toPathData(2)` gives:
 * the same commands and the same number format.
 *
 * `closed` ends every contour with a Z, for outlines that are stroked (see
 * `GlyphPathStyle.closed`). opentype.js leaves contours open: it ends each with a
 * line back to its start, or with nothing where the last point is the start. A
 * closing line is then left out for every contour, since its Z draws it.
 */
export function outlinePathData(outline: readonly OutlineCommand[], closed = false): string | null {
  let d = '';
  // Where the current contour started, and where the last command written left the pen.
  let startX = 0;
  let startY = 0;
  let penX = Number.NaN;
  let penY = Number.NaN;
  // Whether a contour has been started and not ended with a Z yet.
  let open = false;

  for (let index = 0; index < outline.length; index += 1) {
    const command = outline[index];
    if (command.type === 'Z') {
      d += 'Z';
      penX = Number.NaN;
      penY = Number.NaN;
      open = false;
      continue;
    }

    if (command.type === 'M') {
      if (closed && open) d += 'Z';
      open = true;
      startX = command.x;
      startY = command.y;
    } else if (command.type === 'L') {
      // Leave out the lines `toPathData` leaves out, so that outlines keep the commands
      // they have always been exported with: a line that does not move the pen, and a
      // last line (of the outline, or before a Z) that ends within a pixel of where its
      // contour started, since filling or closing the contour draws that line anyway.
      const next = outline[index + 1];
      const endsContour = next === undefined || next.type === 'Z' || (closed && next.type === 'M');
      const redundant = endsContour
        ? Math.abs(command.x - startX) <= 1 && Math.abs(command.y - startY) <= 1
        : command.x === penX && command.y === penY;
      if (redundant) continue;
    }

    const numbers: string[] = [];
    for (const coordinate of coordinates(command)) {
      const text = formatCoordinate(coordinate);
      if (text === null) return null;
      numbers.push(text);
    }
    d += command.type + numbers.join(' ');
    penX = command.x;
    penY = command.y;
  }

  if (closed && open) d += 'Z';
  return d.length > 0 ? d : null;
}

/** A command's numbers in the order SVG path data lists them. */
function coordinates(command: DrawCommand): number[] {
  switch (command.type) {
    case 'M':
    case 'L':
      return [command.x, command.y];
    case 'Q':
      return [command.x1, command.y1, command.x, command.y];
    case 'C':
      return [command.x1, command.y1, command.x2, command.y2, command.x, command.y];
  }
}

/**
 * A coordinate rounded to 2 decimals, written as `toPathData(2)` writes it: whole
 * numbers bare (`100`), anything else with both decimals (`20.70`). Null when the
 * value is not finite.
 */
function formatCoordinate(value: number): string | null {
  const rounded = Math.round(value * 100) / 100;
  if (!Number.isFinite(rounded)) return null;
  // `String` writes the -0 that a value just below zero rounds to as "0".
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}
