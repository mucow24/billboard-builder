// @vitest-environment node
import * as opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../../document/documentDefaults';
import { loadBundledFontBytes } from '../../../test/bundledFonts';
import { registerTestFont } from '../../../test/registerTestFont';
import { fakeMeasurer, fakeRasterizer } from '../../../test/svgExportFakes';
import { parsePathData } from '../../../test/svgPathData';
import { exportToSvg } from './exportToSvg';

/** `!` to `~`: every printable ASCII character that draws something. */
const PRINTABLE_ASCII = Array.from({ length: 94 }, (_, index) =>
  String.fromCharCode(0x21 + index),
).join('');

describe('text layers exported as glyph outlines', () => {
  // All glyphs of a layer share one <path>, and a renderer stops at the first command it
  // cannot read, so one unreadable number costs the layer the rest of its text. The fake
  // measurer puts every glyph at a whole-number x on a whole-number baseline, which is
  // where opentype.js's own serializer used to write `NaN`.
  it.each([
    { file: 'Albertus MT Std Regular.otf', fontSize: 120 },
    { file: 'Barlow-Italic.ttf', fontSize: 144 },
    { file: 'Barlow-Regular.ttf', fontSize: 100 },
    { file: 'Modernia.otf', fontSize: 42 },
  ])('writes a path that reads to its end for $file at $fontSize px', async ({ file, fontSize }) => {
    registerTestFont('Bundled', {}, { bytes: loadBundledFontBytes(file) });
    // Only what the font has: a character it lacks is refused (decision 13).
    const font = opentype.parse(loadBundledFontBytes(file));
    const text = [...PRINTABLE_ASCII].filter((ch) => font.hasChar(ch)).join('');
    const layer = createTextItem({ text, fontFamily: 'Bundled', fontSize });

    const { svg, warnings } = await exportToSvg(
      { ...createDefaultProjectDocument(), nodes: [layer] },
      { measurer: fakeMeasurer, rasterizer: fakeRasterizer },
    );

    expect(warnings).toEqual([]);
    const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
    expect(paths).toHaveLength(1);
    expect(paths[0]).not.toContain('NaN');
    // Throws on anything that is not a number, or a command with the wrong count of them.
    const commands = parsePathData(paths[0]);
    // No character was dropped: every glyph's outline starts with a move.
    expect(commands.filter((command) => command.type === 'M').length).toBeGreaterThanOrEqual(
      text.length,
    );
  });
});

/** How many contours (moves) the text layers of `svg` draw. */
function contours(svg: string): number {
  return [...svg.matchAll(/<path d="([^"]+)"/g)].reduce(
    (total, match) => total + parsePathData(match[1]).filter((command) => command.type === 'M').length,
    0,
  );
}

/** The contours of `text` exported in `file` at 100 px, in a box `width` px wide. */
async function contoursOf(file: string, text: string, width = 2000): Promise<number> {
  registerTestFont('Bundled', {}, { bytes: loadBundledFontBytes(file) });
  const layer = createTextItem({ text, fontFamily: 'Bundled', fontSize: 100, width, height: 400 });
  const { svg } = await exportToSvg(
    { ...createDefaultProjectDocument(), nodes: [layer] },
    { measurer: fakeMeasurer, rasterizer: fakeRasterizer },
  );
  return contours(svg);
}

const ch = (code: number) => String.fromCodePoint(code);
const SOFT_HYPHEN = ch(0xad);
const ZWJ = ch(0x200d);

// The canvas draws nothing for these: the browser hides every default
// ignorable, and shows no hyphen for a soft hyphen, even where a line breaks
// after it. Each used to come out as the font's .notdef box (3 to 5 contours),
// or as the font's hyphen.
describe('characters that draw nothing on the canvas, exported', () => {
  const NOTHING = [
    ['ZWJ', 0x200d],
    ['ZWNJ', 0x200c],
    ['ZWSP', 0x200b],
    ['word joiner', 0x2060],
    ['combining grapheme joiner', 0x034f],
    ['LRM', 0x200e],
    ['BOM', 0xfeff],
    ['text presentation selector', 0xfe0e],
    ['soft hyphen', 0xad],
  ] as const;

  it.each(['Albertus MT Std Regular.otf', 'AROW.otf', 'Barlow-Regular.ttf'])(
    'outlines no more of "x", any of them, "y" than of "xy" in %s',
    async (file) => {
      const plain = await contoursOf(file, 'xy');
      for (const [name, code] of NOTHING) {
        expect(await contoursOf(file, `x${ch(code)}y`), name).toBe(plain);
      }
    },
  );

  it('outlines the fi ligature alone where a soft hyphen or a joiner sits inside it (Albertus MT Std)', async () => {
    const ALBERTUS = 'Albertus MT Std Regular.otf';
    const ligature = await contoursOf(ALBERTUS, 'fi');
    expect(await contoursOf(ALBERTUS, `f${SOFT_HYPHEN}i`)).toBe(ligature);
    expect(await contoursOf(ALBERTUS, `f${ZWJ}i`)).toBe(ligature);
  });

  it('shows no hyphen where a line breaks after a soft hyphen', async () => {
    const ALBERTUS = 'Albertus MT Std Regular.otf';
    // The fake measurer gives 10 px a character: "Hamburg" and the soft hyphen fit 100 px, the rest goes below.
    expect(await contoursOf(ALBERTUS, `Hamburg${SOFT_HYPHEN}efonts`, 100)).toBe(await contoursOf(ALBERTUS, 'Hamburgefonts'));
  });

  it('outlines nothing for a space or a tab the font has no glyph for', async () => {
    const ALBERTUS = 'Albertus MT Std Regular.otf';
    const plain = await contoursOf(ALBERTUS, 'xy');
    for (const code of [0x202f, 0x2009, 0x3000, 0x09]) {
      expect(await contoursOf(ALBERTUS, `x${ch(code)}y`), code.toString(16)).toBe(plain);
    }
    // AKONY has capitals only, and no no-break space.
    expect(await contoursOf('AKONY.ttf', `X${ch(0xa0)}Y`)).toBe(await contoursOf('AKONY.ttf', 'XY'));
  });

  it('outlines a space the font has a glyph for, ink and all', async () => {
    // Jersey 10 Charted draws its space as a cell of the chart.
    const FONT = 'Jersey-10-Charted-Regular.ttf';
    expect(await contoursOf(FONT, 'x y')).toBeGreaterThan(await contoursOf(FONT, 'xy'));
  });

  it("outlines a tab as the font's space, as the canvas draws it", async () => {
    // The canvas's fillText turns a tab into U+0020: Jersey 10 Charted, which
    // has no tab glyph, shows its inked space there.
    const FONT = 'Jersey-10-Charted-Regular.ttf';
    expect(await contoursOf(FONT, `x${ch(0x09)}y`)).toBe(await contoursOf(FONT, 'x y'));
  });

  it("outlines a line tabulation and a form feed as the font's space, as the canvas draws them", async () => {
    // Every browser draws both as U+0020 (e2e/shaper/probes.shaper.ts); the
    // export drew the missing-glyph box there.
    const FONT = 'Jersey-10-Charted-Regular.ttf';
    const space = await contoursOf(FONT, 'x y');
    expect(await contoursOf(FONT, `x${ch(0x0b)}y`)).toBe(space);
    expect(await contoursOf(FONT, `x${ch(0x0c)}y`)).toBe(space);
    // A font with no space: nothing is drawn there.
    const ALBERTUS = 'Albertus MT Std Regular.otf';
    const plain = await contoursOf(ALBERTUS, 'xy');
    expect(await contoursOf(ALBERTUS, `x${ch(0x0b)}y`)).toBe(plain);
    expect(await contoursOf(ALBERTUS, `x${ch(0x0c)}y`)).toBe(plain);
  });
});