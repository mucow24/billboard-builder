import { createShapingFont, shapeChangesGlyphs, shapeText, type ShapingFont } from './shape';
import type { HarfBuzz } from './shaper';
import type { GlyphPathStyle, OutlineFont, TextSubstitutions } from './types';

/** An outline command, in the shape SVG path data writes it: absolute, with a Z for a close. */
export type OutlineCommand =
  | { type: 'M' | 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { type: 'Z' };
type DrawCommand = Exclude<OutlineCommand, { type: 'Z' }>;

/** HarfBuzz's outline of a glyph, in font units, y up (`Font.glyphToJson`). */
type FontUnitOutline = readonly { type: string; values: number[] }[];

/** What reading the glyphs from HarfBuzz gives the outline font. */
export interface OutlineFontOptions {
  /**
   * Whether `substitutions` gives the glyphs the canvas draws in place of the
   * characters' own (ligatures and the like). Default true. False for callers
   * that need only the contours: every character is outlined with its own glyph.
   */
  readonly substitutions?: boolean;
}

/**
 * Parse font bytes, a TrueType or OpenType file (not WOFF: see `woff`), into an
 * {@link OutlineFont}, with HarfBuzz: the one font parser at run time (plan step
 * A11, which opentype.js left). The font is used purely as a SHAPE source:
 * `glyphPath` returns a glyph contour placed at the caller's pen position;
 * advances and kerning come from canvas measurement upstream. `substitutions`
 * tells which glyphs the canvas draws in place of the characters' own, from the
 * same HarfBuzz font (see `shape`).
 *
 * HarfBuzz draws a TrueType glyph where its hmtx left side bearing puts it, as
 * the browsers do (B17), and reads every glyph's bearing (opentype.js 2.0.0 did
 * not: issue 546). Measured before the switch, over every glyph of the 209
 * bundled files, its contours were opentype.js's but for float rounding of at
 * most 6.1e-5 font units (docs/reviews/a11-contour-equality.md).
 *
 * HarfBuzz gets the file once, here, and keeps it for as long as the parsed font
 * is kept: its memory does not shrink, so callers must not parse a file per
 * export or per text (see `fontOutlines`).
 *
 * Returns null when the bytes are not a font HarfBuzz can read (corrupt, a WOFF2
 * file, not a font at all): such a face has no glyphs. The caller then falls back
 * to the block+warn path instead of throwing.
 */
export function parseOutlineFont(
  hb: HarfBuzz,
  bytes: ArrayBuffer,
  options: OutlineFontOptions = {},
): OutlineFont | null {
  const shaping = createShapingFont(hb, bytes);
  const numGlyphs = glyphCount(shaping.face.referenceTable('maxp'));
  if (numGlyphs === 0) return null;

  const { font, unitsPerEm } = shaping;
  const slant = fontMatrixSlant(shaping.face.referenceTable('CFF '));
  const openContours = shaping.face.referenceTable('glyf') !== undefined;
  // Each glyph is drawn once: a text writes the same few glyphs many times.
  const outlines = new Map<number, FontUnitOutline>();
  const outlineOf = (glyph: number) => {
    let outline = outlines.get(glyph);
    if (!outline) {
      outline = font.glyphToJson(glyph);
      outlines.set(glyph, outline);
    }
    return outline;
  };

  return {
    unitsPerEm,
    substitutions: options.substitutions === false ? () => null : substitutionsOf(shaping),
    // In no language, as the canvas draws: see `shapeText`.
    chainsText: (text: string) => shaping.chainsGlyphs && shapeChangesGlyphs(shaping, text),
    hasGlyph: (ch: string) => nominalGlyph(shaping, ch) !== undefined,
    // `ch` is a character, or the index of a glyph `substitutions` named. A
    // character the font has no glyph for is drawn with its .notdef glyph, 0.
    // `style.slant` is the lean of faked italic. Both leans are about the
    // baseline, so together they are their sum.
    glyphPath(ch: string | number, fontSizePx: number, penX: number, baselineY: number, style: GlyphPathStyle = {}) {
      const glyph = typeof ch === 'string' ? (nominalGlyph(shaping, ch) ?? 0) : ch < numGlyphs ? ch : null;
      if (glyph === null) return null;
      const outline = placeOutline(outlineOf(glyph), fontSizePx / unitsPerEm, penX, baselineY, openContours);
      const lean = slant + (style.slant ?? 0);
      return outlinePathData(lean === 0 ? outline : slantOutline(outline, lean, baselineY), style.closed);
    },
  };
}

/** The glyph the font's cmap maps the first character of `ch` to; undefined where it maps it to none. */
function nominalGlyph(shaping: ShapingFont, ch: string): number | undefined {
  const code = ch.codePointAt(0);
  return code === undefined ? undefined : shaping.font.nominalGlyph(code);
}

/**
 * `outline`, in font units with y up, scaled by `scale` and placed with its
 * origin at (penX, baselineY), y down as SVG has it. With `openContours` (a
 * TrueType font), without the Z that ends each contour: a TrueType glyph's
 * contours were written open, as opentype.js gave them, before HarfBuzz drew
 * them, and a fill closes them all the same; `GlyphPathStyle.closed` writes the
 * Z for an outline that is stroked (see `outlinePathData`).
 */
function placeOutline(
  outline: FontUnitOutline,
  scale: number,
  penX: number,
  baselineY: number,
  openContours: boolean,
): OutlineCommand[] {
  const x = (value: number) => penX + value * scale;
  const y = (value: number) => baselineY - value * scale;
  const commands: OutlineCommand[] = [];
  for (const { type, values: v } of outline) {
    switch (type) {
      case 'M':
      case 'L':
        commands.push({ type, x: x(v[0]), y: y(v[1]) });
        break;
      case 'Q':
        commands.push({ type, x1: x(v[0]), y1: y(v[1]), x: x(v[2]), y: y(v[3]) });
        break;
      case 'C':
        commands.push({ type, x1: x(v[0]), y1: y(v[1]), x2: x(v[2]), y2: y(v[3]), x: x(v[4]), y: y(v[5]) });
        break;
      case 'Z':
        if (!openContours) commands.push({ type });
        break;
    }
  }
  return commands;
}

/** The number of glyphs a maxp table gives; 0 where there is none, as in a file that is not a font. */
function glyphCount(maxp: Uint8Array | undefined): number {
  if (!maxp || maxp.byteLength < 6) return 0;
  return new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4);
}

/**
 * `OutlineFont.substitutions`: see `parseOutlineFont`. A font that chains its
 * glyphs with cursive attachment (`ShapingFont.chainsGlyphs`, the bundled
 * Linefont) gets none: the exporter puts each character's glyphs where the
 * canvas measures it and has no such move. The export refuses the text such a
 * font would draw otherwise (`OutlineFont.chainsText`, B57).
 */
function substitutionsOf(shaping: ShapingFont): (text: string) => TextSubstitutions | null {
  if (shaping.chainsGlyphs) return () => null;
  // In no language, as the canvas draws: see `shapeText`.
  return (text) => shapeText(shaping, text);
}

/** The FontMatrix operator of a CFF DICT: escape (12), then 7. */
const FONT_MATRIX = 0x0c07;

/**
 * How far a CFF font's font matrix leans its outlines: the distance a point moves to
 * the right for each unit of its height above the baseline. 0 for a plain matrix, for
 * fonts that have none (TrueType outlines), and for a CFF table that cannot be read.
 *
 * The matrix `[a b c d tx ty]` maps glyph units to the em: x' = a·x + c·y. A plain
 * font has `[0.001 0 0 0.001 0 0]`. Some obliques store upright outlines and lean
 * them with `c` instead of drawing them slanted.
 * Browsers apply the matrix when they render text; HarfBuzz draws the outlines as
 * stored (measured: a matrix given a lean moves none of its points), so the export
 * has to apply it to come out as slanted as the canvas. Only this lean is taken
 * from the matrix: the scale is the font's unitsPerEm.
 */
export function fontMatrixSlant(cff: Uint8Array | undefined): number {
  const matrix = cff ? topDictOperands(cff, FONT_MATRIX) : null;
  if (!matrix || matrix.length < 3) return 0;
  const slant = matrix[2] / matrix[0];
  return Number.isFinite(slant) ? slant : 0;
}

/**
 * The operands of `operator` in the Top DICT of the CFF table `cff` (the first
 * font of its FontSet), or null where it is not there or the table ends early.
 * The table starts with a header, then the Name INDEX, then the Top DICT INDEX.
 */
function topDictOperands(cff: Uint8Array, operator: number): number[] | null {
  if (cff.byteLength < 4 || cff[0] !== 1) return null;
  const names = indexEnd(cff, cff[2]);
  if (names === null || names + 2 > cff.byteLength) return null;
  const count = (cff[names] << 8) | cff[names + 1];
  const offSize = cff[names + 2];
  if (count === 0 || offSize < 1 || offSize > 4) return null;
  const offset = (at: number) => readOffset(cff, names + 3 + at * offSize, offSize);
  const base = names + 3 + (count + 1) * offSize - 1;
  const first = offset(0);
  const next = offset(1);
  if (first === null || next === null) return null;
  return dictOperands(cff.subarray(base + first, Math.min(cff.byteLength, base + next)), operator);
}

/** Where the INDEX at `at` in `data` ends; null where it runs past the data. */
function indexEnd(data: Uint8Array, at: number): number | null {
  if (at + 2 > data.byteLength) return null;
  const count = (data[at] << 8) | data[at + 1];
  if (count === 0) return at + 2;
  const offSize = data[at + 2];
  if (offSize < 1 || offSize > 4) return null;
  const last = readOffset(data, at + 3 + count * offSize, offSize);
  return last === null ? null : at + 3 + (count + 1) * offSize - 1 + last;
}

function readOffset(data: Uint8Array, at: number, size: number): number | null {
  if (at + size > data.byteLength) return null;
  let value = 0;
  for (let index = 0; index < size; index += 1) value = value * 256 + data[at + index];
  return value;
}

/** The operands of `operator` (12 n written as 0x0c00 + n) in the CFF DICT `dict`; null where it has none. */
function dictOperands(dict: Uint8Array, operator: number): number[] | null {
  let operands: number[] = [];
  for (let at = 0; at < dict.byteLength; ) {
    const b0 = dict[at];
    if (b0 <= 21) {
      const op = b0 === 12 ? 0x0c00 + (dict[at + 1] ?? 0) : b0;
      at += b0 === 12 ? 2 : 1;
      if (op === operator) return operands;
      operands = [];
    } else if (b0 === 28) {
      operands.push(((dict[at + 1] << 24) >> 16) | dict[at + 2]);
      at += 3;
    } else if (b0 === 29) {
      operands.push((dict[at + 1] << 24) | (dict[at + 2] << 16) | (dict[at + 3] << 8) | dict[at + 4]);
      at += 5;
    } else if (b0 === 30) {
      const [value, end] = realOperand(dict, at + 1);
      operands.push(value);
      at = end;
    } else if (b0 >= 32 && b0 <= 246) {
      operands.push(b0 - 139);
      at += 1;
    } else if (b0 >= 247 && b0 <= 250) {
      operands.push((b0 - 247) * 256 + dict[at + 1] + 108);
      at += 2;
    } else if (b0 >= 251 && b0 <= 254) {
      operands.push(-(b0 - 251) * 256 - dict[at + 1] - 108);
      at += 2;
    } else {
      return null;
    }
  }
  return null;
}

const REAL_NIBBLES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', 'e', 'e-', '', '-'];

/** A CFF real number, written in nibbles from `at` to the nibble 0xf: its value, and where the next operand starts. */
function realOperand(dict: Uint8Array, at: number): [number, number] {
  let text = '';
  for (let position = at; position < dict.byteLength; position += 1) {
    for (const nibble of [dict[position] >> 4, dict[position] & 0x0f]) {
      if (nibble === 0x0f) return [Number(text), position + 1];
      text += REAL_NIBBLES[nibble] ?? '';
    }
  }
  return [Number.NaN, dict.byteLength];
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
 * This replaced opentype.js's `path.toPathData(2)`, which (in 2.0.0) writes two kinds
 * of coordinate wrongly: one less than 1e-6 above a whole number becomes the text
 * `NaN`, and one in (-0.005, 0) becomes a `0` with nothing between it and the number
 * before it (`L74.200`). Floating-point noise makes both common, and a renderer stops
 * drawing a <path> at the first command it cannot read, which costs a text layer every
 * glyph after the bad one. Apart from that the output is what `toPathData(2)` gave:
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
