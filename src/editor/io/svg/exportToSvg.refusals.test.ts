import * as opentype from 'opentype.js';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../../document/documentDefaults';
import { EMOJI_FALLBACK_FAMILY } from '../../document/emojiFallbackFamily';
import { loadBundledFontBytes } from '../../../test/bundledFonts';
import { registerTestFont } from '../../../test/registerTestFont';
import { fakeMeasurer, fakeRasterizer } from '../../../test/svgExportFakes';
import { _resetFontOutlines } from '../../text/fontOutlines';
import { exportToSvg } from './exportToSvg';

const cp = (...codes: number[]) => String.fromCodePoint(...codes);
const deps = { measurer: fakeMeasurer, rasterizer: fakeRasterizer };
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);

function registerBundled(family: string, file: string) {
  registerTestFont(family, { sourceName: file }, { bytes: loadBundledFontBytes(file) });
}

async function exportText(family: string, text: string) {
  const layer = createTextItem({ id: 'layer', name: 'Layer', text, fontFamily: family, fontSize: 80 });
  return exportToSvg({ ...createDefaultProjectDocument(), nodes: [layer] }, deps);
}

beforeEach(() => {
  _resetFontOutlines();
  registerBundled(EMOJI_FALLBACK_FAMILY, 'NotoEmoji-Regular.ttf');
});

// Decision 13 of the plan: what the export would draw wrongly, it refuses.
describe('SVG export refuses', () => {
  it('right-to-left text, which it would lay out mirrored', async () => {
    registerBundled('Rubik Vinyl', 'RubikVinyl-Regular.ttf');
    const { svg, warnings } = await exportText('Rubik Vinyl', `abc ${cp(0x5e9, 0x5dc, 0x5d5, 0x5dd)} 123`);
    expect(warnings).toEqual([
      expect.objectContaining({ itemId: 'layer', fontFamily: 'Rubik Vinyl', reason: 'right-to-left' }),
    ]);
    expect(paths(svg)).toEqual([]);
  });

  // B59: every script written right to left, not a list of eight.
  it.each([
    ['Hanifi Rohingya', cp(0x10d00, 0x10d01, 0x10d02)],
    ['Mende Kikakui', cp(0x1e800, 0x1e801, 0x1e802)],
    ['Yezidi', cp(0x10e80, 0x10e81, 0x10e82)],
    ['Old South Arabian', cp(0x10a60, 0x10a61)],
  ])('right-to-left text in %s', async (_script, text) => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    const { warnings } = await exportText('Barlow', `ab ${text}`);
    expect(warnings).toEqual([expect.objectContaining({ reason: 'right-to-left' })]);
  });

  it('text that a right-to-left mark turns around', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    const { warnings } = await exportText('Barlow', `ab${cp(0x200f)}c`);
    expect(warnings).toEqual([expect.objectContaining({ reason: 'right-to-left' })]);
  });

  // B57: Linefont chains its glyphs with cursive attachment, which the export
  // cannot place, so it draws the characters' own glyphs where the canvas does not.
  it("text that a font chaining its glyphs draws with other glyphs than the characters' own", async () => {
    registerBundled('Linefont', 'Linefont-Regular.ttf');
    const { svg, warnings } = await exportText('Linefont', '1234');
    expect(warnings).toEqual([
      expect.objectContaining({ itemId: 'layer', fontFamily: 'Linefont', reason: 'cursive-attachment' }),
    ]);
    expect(paths(svg)).toEqual([]);
  });

  it('a character neither the font nor the emoji fallback has a glyph for', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    const { svg, warnings } = await exportText('Barlow', `a${cp(0xe01)}b`);
    expect(warnings).toEqual([
      expect.objectContaining({ itemId: 'layer', fontFamily: 'Barlow', reason: 'missing-glyphs' }),
    ]);
    expect(paths(svg)).toEqual([]);
  });
});

describe('SVG export does not refuse', () => {
  it('characters that leave no ink, and spaces, that the font lacks', async () => {
    registerBundled('AROW', 'AROW.otf');
    const { warnings } = await exportText('AROW', `a${cp(0x2009)}b f${cp(0x200d)}i`);
    expect(warnings).toEqual([]);
  });

  // B64: a soft hyphen or a zero-width joiner draws nothing, and leaves the
  // glyph beside it as it is, also in a font that chains its glyphs. (Linefont
  // chains every two letters, so only one letter stays as it is.)
  it('a soft hyphen or a zero-width joiner beside a glyph that a font chaining its glyphs leaves as it is', async () => {
    registerBundled('Linefont', 'Linefont-Regular.ttf');
    for (const text of [`a${cp(0xad)}`, `${cp(0x200d)}a`]) {
      const { svg, warnings } = await exportText('Linefont', text);
      expect(warnings, JSON.stringify(warnings)).toEqual([]);
      expect(paths(svg).length).toBeGreaterThan(0);
    }
    // With two letters, the second is moved: refused as before (B57).
    const { warnings } = await exportText('Linefont', `a${cp(0xad)}b`);
    expect(warnings).toEqual([expect.objectContaining({ reason: 'cursive-attachment' })]);
  });

  it('emoji the fallback draws', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    const { svg, warnings } = await exportText('Barlow', `ok ${cp(0x1f600)}`);
    expect(warnings).toEqual([]);
    expect(paths(svg).length).toBeGreaterThan(0);
  });

  // What the font lacks is judged on what HarfBuzz draws, not on the typed
  // character's cmap entry: AROW has no combining acute, but has e-acute.
  it('a mark the font lacks that HarfBuzz composes with its base', async () => {
    registerBundled('AROW', 'AROW.otf');
    const { warnings } = await exportText('AROW', `cafe${cp(0x301)}`);
    expect(warnings).toEqual([]);
  });

  // B59 refuses the right-to-left scripts it adds, and nothing else main
  // exported: characters of no script that lie among the Arabic block's
  // letters stay left to right in left-to-right text. No bundled font has
  // them, so the test makes one with a, b, the Arabic comma and the tatweel.
  it.each([
    ['an Arabic comma', cp(0x60c)],
    ['a tatweel', cp(0x640)],
  ])('%s alone in left-to-right text', async (_name, character) => {
    const path = new opentype.Path();
    path.moveTo(0, 0);
    path.lineTo(500, 0);
    path.lineTo(500, 500);
    path.close();
    const glyph = (name: string, unicode?: number) => new opentype.Glyph({ name, unicode, advanceWidth: 600, path });
    const font = new opentype.Font({
      familyName: 'Commas',
      styleName: 'Regular',
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      glyphs: [glyph('.notdef'), glyph('a', 0x61), glyph('b', 0x62), glyph('comma', 0x60c), glyph('tatweel', 0x640)],
    });
    registerTestFont('Commas', { sourceName: 'Commas.ttf' }, { bytes: font.toArrayBuffer() });
    const { svg, warnings } = await exportText('Commas', `a${character}b`);
    expect(warnings).toEqual([]);
    expect(paths(svg).length).toBeGreaterThan(0);
  });

  it('a letter the font lacks but draws from a base and a mark it has', async () => {
    registerBundled('Instrument Serif', 'InstrumentSerif-Regular.ttf');
    const { warnings } = await exportText('Instrument Serif', `${cp(0x163)}ara`);
    expect(warnings).toEqual([]);
  });
});
