// @vitest-environment node
import * as opentype from 'opentype.js';
import { beforeAll, describe, expect, it } from 'vitest';

import { loadBundledFontBytes } from '../../test/bundledFonts';
import { parsePathData } from '../../test/svgPathData';
import { fontMatrixSlant, outlinePathData, parseOutlineFont, type OutlineFontOptions } from './glyphOutline';
import { type HarfBuzz, loadShaper } from './shaper';

let hb: HarfBuzz;
beforeAll(async () => {
  hb = await loadShaper();
});

/** `bytes` read as SVG export reads them. */
const parse = (bytes: ArrayBuffer, options?: OutlineFontOptions) => parseOutlineFont(hb, bytes, options);

/** The table `tag` of the bare font file `bytes`, as HarfBuzz gives it. */
function tableOf(bytes: ArrayBuffer, tag: string): Uint8Array | undefined {
  return new hb.Face(new hb.Blob(bytes), 0).referenceTable(tag);
}

/** A CFF real number (operator 30), written out in nibbles. */
function cffReal(text: string): number[] {
  const nibbles = [...text.replace('E-', 'm')].map((ch) => '0123456789.Em?-'.indexOf(ch));
  if (nibbles.includes(-1)) throw new Error(`not a CFF real: ${text}`);
  nibbles.push(0xf);
  if (nibbles.length % 2 === 1) nibbles.push(0xf);
  const bytes = [30];
  for (let at = 0; at < nibbles.length; at += 2) bytes.push((nibbles[at] << 4) | nibbles[at + 1]);
  return bytes;
}

/**
 * No bundled font leans its outlines with its CFF font matrix, so the tests of
 * that give one a lean: dredd.otf, whose Top DICT writes its plain matrix
 * [1/2048 0 0 1/2048 0 0] out in 18 bytes, gets [a 0 skew a 0 0] in the same 18
 * bytes, with a = 4.883e-4 (the scale is the font's unitsPerEm's, whatever a says)
 * and skew = skewDigit e-4. Returns the new bytes and the lean, skew / a.
 */
function dreddLeaningBy(skewDigit: number): { bytes: ArrayBuffer; slant: number } {
  const bytes = new Uint8Array(loadBundledFontBytes('dredd.otf').slice(0));
  const plain = [...cffReal('.000488281'), 139, 139, ...cffReal('.000488281'), 139, 139, 12, 7];
  const at = bytes.findIndex((_, index) => plain.every((byte, offset) => bytes[index + offset] === byte));
  expect(at, 'the plain font matrix of dredd.otf').toBeGreaterThan(0);
  const a = cffReal('4.883E-4');
  // The skew is skewDigit e-4, with as many zeros after its point as fill the 18 bytes.
  const sign = skewDigit < 0 ? '-' : '';
  const leaning = [0, 1, 2, 3]
    .map((zeros) => cffReal(`${sign}${Math.abs(skewDigit)}${zeros > 0 ? '.' + '0'.repeat(zeros) : ''}E-4`))
    .map((skew) => [...a, 139, ...skew, ...a, 139, 139, 12, 7])
    .find((candidate) => candidate.length === plain.length)!;
  bytes.set(leaning, at);
  return { bytes: bytes.buffer, slant: (skewDigit * 1e-4) / 4.883e-4 };
}

type OutlineCommand = opentype.PathCommand;

/** The commands of a path drawn through opentype's own path API. */
function drawn(draw: (path: opentype.Path) => void): OutlineCommand[] {
  const path = new opentype.Path();
  draw(path);
  return path.commands;
}

/** A command's numbers, in the order SVG path data lists them. */
function coordinates(command: OutlineCommand): number[] {
  switch (command.type) {
    case 'M':
    case 'L':
      return [command.x, command.y];
    case 'Q':
      return [command.x1, command.y1, command.x, command.y];
    case 'C':
      return [command.x1, command.y1, command.x2, command.y2, command.x, command.y];
    default:
      return [];
  }
}

/** Every point of some path data as `[x, y]`, control points included. */
function points(d: string): Array<[number, number]> {
  const numbers = parsePathData(d).flatMap((command) => command.values);
  return Array.from({ length: numbers.length / 2 }, (_, index) => [
    numbers[index * 2],
    numbers[index * 2 + 1],
  ]);
}

/**
 * Asserts that path data `d` draws `outline`: the outline's commands in the outline's
 * order, every number within the rounding to 2 decimals. Lines of the outline may be
 * missing from `d` (the ones that add nothing to the filled shape are left out); moves
 * and curves may not. Also fails, through `parsePathData`, when `d` holds something
 * that is not a number or a command with the wrong count of numbers.
 */
function expectPathToDraw(d: string, outline: OutlineCommand[]): void {
  const written = parsePathData(d);
  let next = 0;
  for (const command of outline) {
    const expected = coordinates(command);
    const candidate = written[next];
    const isNextWritten =
      candidate !== undefined &&
      candidate.type === command.type &&
      candidate.values.every((value, index) => Math.abs(value - expected[index]) <= 0.005 + 1e-9);
    if (isNextWritten) {
      next += 1;
    } else {
      expect(command.type, `${command.type} ${expected.join(' ')} is not in the path`).toBe('L');
    }
  }
  expect(next).toBe(written.length);
}

/** The TrueType file `ttf` as a WOFF 1.0 file, its tables stored uncompressed. */
function woffOf(ttf: ArrayBuffer): ArrayBuffer {
  const source = new DataView(ttf);
  const count = source.getUint16(4);
  const tables = Array.from({ length: count }, (_, index) => {
    const record = 12 + index * 16;
    return {
      tag: source.getUint32(record),
      checksum: source.getUint32(record + 4),
      offset: source.getUint32(record + 8),
      length: source.getUint32(record + 12),
    };
  });
  const padded = (length: number) => (length + 3) & ~3;
  let size = 44 + 20 * count;
  const placed = tables.map((table) => {
    const at = size;
    size += padded(table.length);
    return at;
  });
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x774f4646); // 'wOFF'
  view.setUint32(4, source.getUint32(0));
  view.setUint32(8, size);
  view.setUint16(12, count);
  view.setUint32(16, 12 + 16 * count + tables.reduce((sum, table) => sum + padded(table.length), 0));
  tables.forEach((table, index) => {
    const record = 44 + 20 * index;
    view.setUint32(record, table.tag);
    view.setUint32(record + 4, placed[index]);
    view.setUint32(record + 8, table.length);
    view.setUint32(record + 12, table.length);
    view.setUint32(record + 16, table.checksum);
    bytes.set(new Uint8Array(ttf, table.offset, table.length), placed[index]);
  });
  return bytes.buffer;
}

/**
 * The outline HarfBuzz draws for `glyph` of the bare font file `bytes`, placed as
 * `glyphPath` places it: scaled to `size`, its origin at (penX, baselineY), y down.
 * TrueType contours without their Z, as `glyphPath` writes them.
 */
function harfBuzzOutline(bytes: ArrayBuffer, glyph: number, size: number, penX: number, baselineY: number): OutlineCommand[] {
  const face = new hb.Face(new hb.Blob(bytes), 0);
  const scale = size / face.upem;
  const open = face.referenceTable('glyf') !== undefined;
  const x = (value: number) => penX + value * scale;
  const y = (value: number) => baselineY - value * scale;
  return new hb.Font(face).glyphToJson(glyph).flatMap(({ type, values: v }): OutlineCommand[] => {
    switch (type) {
      case 'M':
        return [{ type: 'M', x: x(v[0]), y: y(v[1]) }];
      case 'L':
        return [{ type: 'L', x: x(v[0]), y: y(v[1]) }];
      case 'Q':
        return [{ type: 'Q', x1: x(v[0]), y1: y(v[1]), x: x(v[2]), y: y(v[3]) }];
      case 'C':
        return [{ type: 'C', x1: x(v[0]), y1: y(v[1]), x2: x(v[2]), y2: y(v[3]), x: x(v[4]), y: y(v[5]) }];
      default:
        return open ? [] : [{ type: 'Z' }];
    }
  });
}

/** The glyph the font file `bytes` maps `ch` to. */
function glyphOf(bytes: ArrayBuffer, ch: string): number {
  return new hb.Font(new hb.Face(new hb.Blob(bytes), 0)).nominalGlyph(ch.codePointAt(0)!) ?? 0;
}

/**
 * Asserts that path data `d` has the points of `outline`, and no others, within the
 * rounding to 2 decimals: the same contours, wherever each starts and whether or
 * not it writes out its closing line (HarfBuzz and opentype.js differ in both).
 */
function expectSamePoints(d: string, outline: OutlineCommand[]): void {
  const key = ([x, y]: [number, number]) => `${Math.round(x * 50)},${Math.round(y * 50)}`;
  const near = (set: Set<string>, [x, y]: [number, number]) =>
    [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => set.has(`${Math.round(x * 50) + dx},${Math.round(y * 50) + dy}`)));
  const written = points(d);
  const expected = outline.flatMap((command) => {
    const numbers = coordinates(command);
    return Array.from({ length: numbers.length / 2 }, (_, at): [number, number] => [numbers[at * 2], numbers[at * 2 + 1]]);
  });
  const writtenKeys = new Set(written.map(key));
  const expectedKeys = new Set(expected.map(key));
  expect(written.filter((point) => !near(expectedKeys, point)), 'points the outline does not have').toEqual([]);
  expect(expected.filter((point) => !near(writtenKeys, point)), 'points of the outline not written').toEqual([]);
}

describe('parseOutlineFont', () => {
  it('extracts a non-empty glyph contour from a TrueType font', () => {
    const font = parse(loadBundledFontBytes('Audiowide-Regular.ttf'));
    expect(font).not.toBeNull();
    const d = font!.glyphPath('A', 100, 0, 100);
    expect(d).toBeTruthy();
    expect(d!.startsWith('M')).toBe(true);
  });

  it('parses an OTF/CFF font and outlines a glyph', () => {
    const font = parse(loadBundledFontBytes('Azonix.otf'));
    expect(font).not.toBeNull();
    expect(font!.glyphPath('A', 100, 0, 100)).toBeTruthy();
  });

  it('returns a stable golden contour for a known glyph (catches shape regressions)', () => {
    const font = parse(loadBundledFontBytes('Audiowide-Regular.ttf'));
    expect(font!.glyphPath('A', 100, 0, 100)).toMatchSnapshot();
  });

  it('returns null for unparseable bytes instead of throwing', () => {
    expect(parse(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull();
  });

  // HarfBuzz reads no WOFF file: the font loader gives it the file a WOFF wraps (B28).
  it('returns null for a WOFF file given as it is', () => {
    expect(parse(woffOf(loadBundledFontBytes('Linefont-Regular.ttf')))).toBeNull();
  });

  it('reports the unitsPerEm of the font', () => {
    expect(parse(loadBundledFontBytes('Audiowide-Regular.ttf'))!.unitsPerEm).toBe(
      opentype.parse(loadBundledFontBytes('Audiowide-Regular.ttf')).unitsPerEm,
    );
    expect(parse(loadBundledFontBytes('dredd.otf'))!.unitsPerEm).toBe(2048);
  });

  it('knows the characters the font maps to glyphs', () => {
    const font = parse(loadBundledFontBytes('Barlow-Regular.ttf'))!;
    expect(font.hasGlyph('A')).toBe(true);
    expect(font.hasGlyph('\u{1F600}')).toBe(false);
  });

  it('draws a character the font has no glyph for with its .notdef glyph, and an index past its glyphs not at all', () => {
    const bytes = loadBundledFontBytes('Barlow-Regular.ttf');
    const font = parse(bytes)!;
    expect(font.glyphPath('\u{1F600}', 100, 0, 100)).toBe(font.glyphPath(0, 100, 0, 100));
    const numGlyphs = opentype.parse(bytes).numGlyphs;
    expect(font.glyphPath(glyphOf(bytes, 'A'), 100, 0, 100)).toBe(font.glyphPath('A', 100, 0, 100));
    expect(font.glyphPath(numGlyphs, 100, 0, 100)).toBeNull();
  });

  // Regression: opentype.js 2.0.0's own serializer (`toPathData`) wrote `NaN` into
  // outlines placed at x = 0 on a whole-number baseline. All glyphs of a text layer
  // share one <path>, and a renderer stops at the first command it cannot read. The
  // `outlinePathData` tests below pin the numbers it got wrong; these check whole
  // glyphs of CFF and TrueType fonts.
  it.each([
    { file: 'Albertus MT Std Regular.otf', chars: 'a', fontSize: 120 },
    { file: 'Barlow-Italic.ttf', chars: 'a', fontSize: 144 },
    { file: 'Barlow-Regular.ttf', chars: '$OQmn', fontSize: 100 },
  ])('writes every number of $file "$chars" at $fontSize px', ({ file, chars, fontSize }) => {
    const bytes = loadBundledFontBytes(file);
    const font = parse(bytes)!;

    for (const ch of chars) {
      const d = font.glyphPath(ch, fontSize, 0, 0);
      expect(d).not.toBeNull();
      expect(d).not.toContain('NaN');
      // Each command has the numbers it takes, and they are the glyph's own.
      expectPathToDraw(d!, harfBuzzOutline(bytes, glyphOf(bytes, ch), fontSize, 0, 0));
    }
  });

  // The switch from opentype.js (plan step A11): the contours are the ones it drew,
  // where the browsers draw them (B17), in a TrueType and a CFF font.
  it.each([
    { file: 'Barlow-Regular.ttf', chars: 'AHgo$8' },
    { file: 'Albertus MT Std Regular.otf', chars: 'AHgo$8' },
  ])('draws the contours opentype.js drew for $file', ({ file, chars }) => {
    const bytes = loadBundledFontBytes(file);
    const reference = opentype.parse(bytes);
    const font = parse(bytes)!;
    for (const ch of chars) {
      expectSamePoints(font.glyphPath(ch, 200, 12, 300)!, reference.charToGlyph(ch).getPath(12, 300, 200).commands);
    }
  });

  it('gives no outline, rather than unreadable path data, for a glyph it cannot place', () => {
    const font = parse(loadBundledFontBytes('Audiowide-Regular.ttf'))!;
    expect(font.glyphPath('A', Number.NaN, 0, 100)).toBeNull();
    expect(font.glyphPath('A', 100, Number.POSITIVE_INFINITY, 100)).toBeNull();
  });

  // Some obliques hold upright outlines, identical to their upright sibling's, and get
  // their slant from the CFF font matrix: x' = a·x + c·y, so every point moves right by
  // c / a of its height above the baseline. Browsers apply the matrix when they render;
  // HarfBuzz draws the outlines as stored.
  it.each([
    { skewDigit: 2, leans: 'right' },
    { skewDigit: -2, leans: 'left' },
  ])('slants a CFF font to the $leans by the skew in its font matrix', ({ skewDigit }) => {
    const { bytes: obliqueBytes, slant } = dreddLeaningBy(skewDigit);
    expect(fontMatrixSlant(tableOf(obliqueBytes, 'CFF '))).toBeCloseTo(slant, 6);

    const uprightFont = parse(loadBundledFontBytes('dredd.otf'))!;
    const obliqueFont = parse(obliqueBytes)!;
    const baselineY = 80;

    // Straight and curved glyphs, with points above and below the baseline.
    for (const ch of 'Hgo') {
      const uprightPath = uprightFont.glyphPath(ch, 100, 12, baselineY)!;
      const obliquePath = obliqueFont.glyphPath(ch, 100, 12, baselineY)!;
      // The same commands: only x changes.
      expect(obliquePath.replace(/[^A-Z]/g, '')).toBe(uprightPath.replace(/[^A-Z]/g, ''));

      const uprightPoints = points(uprightPath);
      points(obliquePath).forEach(([x, y], index) => {
        const [uprightX, uprightY] = uprightPoints[index];
        expect(y).toBe(uprightY);
        // About 30 px at the top of the H. Both paths are rounded to 2 decimals.
        expect(Math.abs(x - (uprightX + slant * (baselineY - uprightY)))).toBeLessThan(0.02);
      });
    }
  });

  // Faked italic: the caller asks for a lean the font does not have.
  it.each([
    { file: 'Barlow-Regular.ttf', outlines: 'TrueType' },
    { file: 'Albertus MT Std Regular.otf', outlines: 'CFF' },
  ])('leans $outlines outlines by the slant it is asked for', ({ file }) => {
    const font = parse(loadBundledFontBytes(file))!;
    const baselineY = 80;

    for (const ch of 'Hgo') {
      const uprightPath = font.glyphPath(ch, 100, 12, baselineY)!;
      const leaningPath = font.glyphPath(ch, 100, 12, baselineY, { slant: 0.25 })!;
      expect(leaningPath.replace(/[^A-Z]/g, '')).toBe(uprightPath.replace(/[^A-Z]/g, ''));

      const uprightPoints = points(uprightPath);
      points(leaningPath).forEach(([x, y], index) => {
        const [uprightX, uprightY] = uprightPoints[index];
        expect(y).toBe(uprightY);
        expect(Math.abs(x - (uprightX + 0.25 * (baselineY - uprightY)))).toBeLessThan(0.02);
      });
    }
  });

  it('adds the slant it is asked for to the one in the font matrix', () => {
    const { bytes, slant } = dreddLeaningBy(2);
    const font = parse(bytes)!;
    const upright = parse(loadBundledFontBytes('dredd.otf'))!;

    const uprightPoints = points(upright.glyphPath('H', 100, 12, 80)!);
    points(font.glyphPath('H', 100, 12, 80, { slant: 0.25 })!).forEach(([x, y], index) => {
      const [uprightX, uprightY] = uprightPoints[index];
      expect(y).toBe(uprightY);
      expect(Math.abs(x - (uprightX + (slant + 0.25) * (80 - uprightY)))).toBeLessThan(0.02);
    });
  });

  // A TrueType glyph is drawn where its left side bearing (hmtx) says, as browsers
  // and HarfBuzz draw it, not where its glyf coordinates put it. The two differ
  // in some fonts: by 1,275 units for Rahkshi Font's B, 75 for Sarina's Y (B17).
  describe('places a TrueType glyph by its left side bearing', () => {
    const PEN_X = 12;
    const SIZE = 200;
    /** The leftmost point of `d`, control points included. */
    const leftmost = (d: string) => Math.min(...points(d).map(([x]) => x));

    it.each([
      { file: 'Rahkshi Font.ttf', ch: 'B', moved: 1275 },
      { file: 'Sarina-Regular.ttf', ch: 'Y', moved: 75 },
      { file: 'Sarina-Regular.ttf', ch: 'A', moved: 0 },
    ])('$file "$ch", whose bearing is $moved units right of its xMin', ({ file, ch, moved }) => {
      const bytes = loadBundledFontBytes(file);
      const reference = opentype.parse(bytes);
      const glyph = reference.charToGlyph(ch);
      glyph.getPath();
      expect(glyph.leftSideBearing! - glyph.xMin!).toBe(moved);
      const scale = SIZE / reference.unitsPerEm;

      const font = parse(bytes)!;
      const d = font.glyphPath(ch, SIZE, PEN_X, 300)!;
      expect(Math.abs(leftmost(d) - (PEN_X + glyph.leftSideBearing! * scale))).toBeLessThan(0.01);
      // Moved as a whole, across only.
      expectSamePoints(d, glyph.getPath(PEN_X + moved * scale, 300, SIZE).commands);
    });

    // opentype.js 2.0.0 gave every glyph past the hmtx table's full metrics the
    // last bearing of those (Linefont: -50 from glyph 260 on; its issue 546).
    // HarfBuzz reads their own, which equal their xMin here: they stay where
    // their coordinates put them.
    it.each([
      { file: 'Linefont-Regular.ttf', glyphIndex: 261, opentypeBearing: -50 },
      { file: 'Kodchasan-Regular.ttf', glyphIndex: 732, opentypeBearing: -402 },
    ])('reads the bearing of $file glyph $glyphIndex from the table', ({ file, glyphIndex, opentypeBearing }) => {
      const bytes = loadBundledFontBytes(file);
      const reference = opentype.parse(bytes);
      expect(glyphIndex).toBeGreaterThanOrEqual(reference.tables.hhea.numberOfHMetrics);
      const glyph = reference.glyphs.get(glyphIndex);
      expect(glyph.leftSideBearing).toBe(opentypeBearing);
      expect(glyph.xMin).not.toBe(opentypeBearing);

      const font = parse(bytes)!;
      expectSamePoints(font.glyphPath(glyphIndex, SIZE, PEN_X, 300)!, glyph.getPath(PEN_X, 300, SIZE).commands);
    });

    it('leaves a CFF glyph where its coordinates put it', () => {
      const bytes = loadBundledFontBytes('Albertus MT Std Regular.otf');
      const reference = opentype.parse(bytes);
      const font = parse(bytes)!;
      for (const ch of 'AHgo') {
        expectSamePoints(font.glyphPath(ch, SIZE, PEN_X, 300)!, reference.charToGlyph(ch).getPath(PEN_X, 300, SIZE).commands);
      }
    });

    it('leans the glyph about the baseline after moving it', () => {
      const font = parse(loadBundledFontBytes('Rahkshi Font.ttf'))!;
      const uprightPoints = points(font.glyphPath('B', SIZE, PEN_X, 300)!);
      points(font.glyphPath('B', SIZE, PEN_X, 300, { slant: 0.25 })!).forEach(([x, y], index) => {
        const [uprightX, uprightY] = uprightPoints[index];
        expect(y).toBe(uprightY);
        expect(Math.abs(x - (uprightX + 0.25 * (300 - uprightY)))).toBeLessThan(0.02);
      });
    });
  });

  it('leaves the outlines of a font with a plain font matrix as they are', () => {
    const bytes = loadBundledFontBytes('dredd.otf');
    expect(fontMatrixSlant(tableOf(bytes, 'CFF '))).toBe(0);
    const font = parse(bytes)!;
    for (const ch of 'Hgo') {
      expectPathToDraw(font.glyphPath(ch, 100, 12, 80)!, harfBuzzOutline(bytes, glyphOf(bytes, ch), 100, 12, 80));
    }
  });
});

describe('hasGlyph', () => {
  it('has no glyph for no character', () => {
    expect(parse(loadBundledFontBytes('Azonix.otf'))!.hasGlyph('')).toBe(false);
  });
});

describe('fontMatrixSlant', () => {
  it('is 0 for a font with no CFF table, and for a CFF table it cannot read', () => {
    expect(fontMatrixSlant(undefined)).toBe(0);
    expect(fontMatrixSlant(tableOf(loadBundledFontBytes('Barlow-Regular.ttf'), 'CFF '))).toBe(0);
    expect(fontMatrixSlant(new Uint8Array([1, 0, 4, 1, 0, 9]))).toBe(0);
  });

  it('is 0 for a CFF font whose Top DICT has no font matrix', () => {
    expect(fontMatrixSlant(tableOf(loadBundledFontBytes('Albertus MT Std Regular.otf'), 'CFF '))).toBe(0);
  });

  // A CFF table of one font named "A", whose Top DICT is `dict`.
  const cffWithTopDict = (dict: number[]) =>
    new Uint8Array([1, 0, 4, 1, 0, 1, 1, 1, 2, 65, 0, 1, 1, 1, 1 + dict.length, ...dict]);

  it.each([
    // a = 1000 (28: 2 bytes), c = -250 (251-254: 1 byte more, negative).
    { operands: [28, 0x03, 0xe8, 139, 251, 142], slant: -0.25, encodings: 'shorts and negative bytes' },
    // a = 4000 (29: 4 bytes), c = 1000 (247-250: 1 byte more, positive).
    { operands: [29, 0, 0, 0x0f, 0xa0, 139, 250, 124], slant: 0.25, encodings: 'longs and positive bytes' },
  ])('reads a font matrix written in $encodings', ({ operands, slant }) => {
    expect(fontMatrixSlant(cffWithTopDict([...operands, 139, 139, 139, 12, 7]))).toBe(slant);
  });

  it('reads a font matrix after an empty Name INDEX, and a real number with a reserved nibble', () => {
    // a = 10, written 1, 0xd (reserved: no digit), 0, end; c = 10.
    const dict = [30, 0x1d, 0x0f, 139, 149, 139, 139, 139, 12, 7];
    expect(fontMatrixSlant(new Uint8Array([1, 0, 4, 1, 0, 0, 0, 1, 1, 1, 1 + dict.length, ...dict]))).toBe(1);
  });

  const header = [1, 0, 4, 1];
  const names = [0, 1, 1, 1, 2, 65];
  it.each([
    { cff: [2, 0, 4, 1, ...names], broken: 'a header of another major version' },
    { cff: [1, 0], broken: 'a header cut short' },
    { cff: [...header, 0], broken: 'a Name INDEX cut short' },
    { cff: [...header, 0, 1, 5, 1, 2, 65], broken: 'a Name INDEX with offsets of 5 bytes' },
    { cff: [...header, 0, 1, 1, 1], broken: 'a Name INDEX whose offsets are cut short' },
    { cff: [...header, ...names, 0], broken: 'no Top DICT INDEX' },
    { cff: [...header, ...names, 0, 0], broken: 'an empty Top DICT INDEX' },
    { cff: [...header, ...names, 0, 1, 0, 1, 2], broken: 'a Top DICT INDEX with offsets of 0 bytes' },
    { cff: [...header, ...names, 0, 1, 1, 1], broken: 'a Top DICT INDEX whose offsets are cut short' },
    { cff: [...header, ...names, 0, 1, 1, 1, 5, 139, 139, 139, 12], broken: 'a Top DICT that ends in an escape' },
    { cff: [...header, ...names, 0, 1, 1, 1, 6, 139, 139, 139, 12, 7], broken: 'a font matrix that scales by 0' },
  ])('is 0 for $broken', ({ cff }) => {
    expect(fontMatrixSlant(new Uint8Array(cff))).toBe(0);
  });

  it('is 0 for a Top DICT that ends inside a number or holds a byte no DICT has', () => {
    expect(fontMatrixSlant(cffWithTopDict([...cffReal('0.001'), 139, 30, 0x12]))).toBe(0);
    expect(fontMatrixSlant(cffWithTopDict([255, 139, 139, 139, 139, 139, 12, 7]))).toBe(0);
  });
});

describe('outlinePathData', () => {
  it('writes a coordinate a hair off a whole number as that number', () => {
    // opentype's toPathData(2) gives "M10 10LNaN 5".
    const commands = drawn((path) => {
      path.moveTo(10, 10);
      path.lineTo(3.0000000000000004, 5);
    });
    expect(outlinePathData(commands)).toBe('M10 10L3 5');
  });

  it('keeps a coordinate just below zero apart from the number before it', () => {
    // opentype's toPathData(2) gives "M10 10L74.200": one number where the line needs
    // two, and every coordinate after it in the path shifted by one place.
    const commands = drawn((path) => {
      path.moveTo(10, 10);
      path.lineTo(74.2, -0.003);
    });
    expect(outlinePathData(commands)).toBe('M10 10L74.20 0');
  });

  it('rounds to 2 decimals, whole numbers bare, with a space between all numbers', () => {
    const commands = drawn((path) => {
      path.moveTo(-1.5, -2.25);
      path.quadraticCurveTo(-3, -4.126, 5, -6.75);
      path.curveTo(7.004, -8, -9.996, 10, -11.2, -12.3);
    });
    expect(outlinePathData(commands)).toBe('M-1.50 -2.25Q-3 -4.13 5 -6.75C7 -8 -10 10 -11.20 -12.30');
  });

  it('leaves out a line that does not move the pen', () => {
    const commands = drawn((path) => {
      path.moveTo(0, 0);
      path.quadraticCurveTo(10, 0, 10, 10);
      path.lineTo(10, 10);
      path.lineTo(0, 10);
      path.curveTo(0, 20, 10, 20, 20, 20);
    });
    expect(outlinePathData(commands)).toBe('M0 0Q10 0 10 10L0 10C0 20 10 20 20 20');
  });

  it('leaves out the last line when it ends where its contour started, or within a pixel of it', () => {
    const triangle = (endX: number, endY: number) =>
      drawn((path) => {
        path.moveTo(0, 0);
        path.lineTo(10, 0);
        path.lineTo(10, 10);
        path.lineTo(endX, endY);
      });

    // Filling the path closes the contour anyway.
    expect(outlinePathData(triangle(0, 0))).toBe('M0 0L10 0L10 10');
    expect(outlinePathData(triangle(0.6, -0.8))).toBe('M0 0L10 0L10 10');
    expect(outlinePathData(triangle(0, 1.5))).toBe('M0 0L10 0L10 10L0 1.50');
  });

  it('keeps the closing line of every contour but the last', () => {
    const commands = drawn((path) => {
      path.moveTo(0, 0);
      path.lineTo(10, 0);
      path.lineTo(10, 10);
      path.lineTo(0, 0);
      path.moveTo(20, 0);
      path.lineTo(30, 0);
      path.lineTo(30, 10);
      path.lineTo(20, 0);
    });
    expect(outlinePathData(commands)).toBe('M0 0L10 0L10 10L0 0M20 0L30 0L30 10');
  });

  it('writes a closed contour with Z, without the line Z draws', () => {
    const commands = drawn((path) => {
      path.moveTo(0, 0);
      path.lineTo(10, 0);
      path.lineTo(10, 10);
      path.lineTo(0, 0);
      path.closePath();
      path.moveTo(20, 0);
      path.lineTo(30, 0);
      path.lineTo(30, 10);
      path.closePath();
    });
    expect(outlinePathData(commands)).toBe('M0 0L10 0L10 10ZM20 0L30 0L30 10Z');
  });

  it('gives null rather than write a coordinate that is not a finite number', () => {
    for (const coordinate of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const commands = drawn((path) => {
        path.moveTo(0, 0);
        path.lineTo(coordinate, 5);
        path.lineTo(20, 20);
      });
      expect(outlinePathData(commands)).toBeNull();
    }
  });

  describe('with closed contours, for outlines that are stroked', () => {
    it('ends every contour with a Z in place of the line that closes it', () => {
      // Two squares as opentype.js gives them: no Z, and a closing line on all but the last.
      const d = outlinePathData(
        [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: 10, y: 0 },
          { type: 'L', x: 10, y: 10 },
          { type: 'L', x: 0, y: 10 },
          { type: 'L', x: 0, y: 0 },
          { type: 'M', x: 20, y: 0 },
          { type: 'L', x: 30, y: 0 },
          { type: 'L', x: 30, y: 10 },
          { type: 'L', x: 20, y: 10 },
        ],
        true,
      );
      expect(d).toBe('M0 0L10 0L10 10L0 10ZM20 0L30 0L30 10L20 10Z');
    });

    it('closes a contour that ends in a curve, and adds no second Z to a closed one', () => {
      const d = outlinePathData(
        [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: 10, y: 0 },
          { type: 'Q', x1: 10, y1: 10, x: 0, y: 0 },
          { type: 'M', x: 20, y: 0 },
          { type: 'L', x: 30, y: 0 },
          { type: 'L', x: 30, y: 10 },
          { type: 'Z' },
        ],
        true,
      );
      expect(d).toBe('M0 0L10 0Q10 10 0 0ZM20 0L30 0L30 10Z');
    });

    it('closes every contour of a real glyph without moving a point', () => {
      const font = parse(loadBundledFontBytes('Barlow-Regular.ttf'))!;
      const count = (d: string, letter: string) => d.split(letter).length - 1;

      for (const ch of 'DBi8') {
        const open = font.glyphPath(ch, 100, 12, 80)!;
        const closed = font.glyphPath(ch, 100, 12, 80, { closed: true })!;

        expect(count(open, 'Z')).toBe(0);
        expect(count(closed, 'M')).toBe(count(open, 'M'));
        expect(count(closed, 'Z')).toBe(count(closed, 'M'));
        // Every point is one the open outline has: only closing lines went.
        const openPoints = new Set(points(open).map((point) => point.join(',')));
        expect(points(closed).filter((point) => !openPoints.has(point.join(',')))).toEqual([]);
      }
    });
  });

  it('gives null for an outline with nothing to draw', () => {
    expect(outlinePathData([])).toBeNull();
  });
});
