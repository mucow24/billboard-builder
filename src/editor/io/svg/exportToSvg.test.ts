import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createTextItem,
} from '../../document/documentDefaults';
import type { ProjectDocument, TextCanvasItem, UploadedFont } from '../../document/documentTypes';
import { EMOJI_FALLBACK_FAMILY } from '../../document/emojiFallbackFamily';
import { loadBundledFontBytes } from '../../../test/bundledFonts';
import { registerTestFont } from '../../../test/registerTestFont';
import { fakeMeasurer, fakeRasterizer } from '../../../test/svgExportFakes';

// Every file parsed, counted.
vi.mock(import('../../text/glyphOutline'), async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../text/glyphOutline')>();
  return { ...actual, parseOutlineFont: vi.fn(actual.parseOutlineFont) };
});

import { _resetFontOutlines } from '../../text/fontOutlines';
import { parseOutlineFont } from '../../text/glyphOutline';
import { exportToSvg } from './exportToSvg';

function docWith(nodes: ProjectDocument['nodes']): ProjectDocument {
  return { ...createDefaultProjectDocument(), nodes };
}

/** Register the bundled file `file` as a file of `family`, its bytes in hand. */
function registerBundled(family: string, file: string, overrides: Partial<UploadedFont> = {}) {
  registerTestFont(family, { sourceName: file, ...overrides }, { bytes: loadBundledFontBytes(file) });
}

const deps = { measurer: fakeMeasurer, rasterizer: fakeRasterizer };
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
const smile = String.fromCodePoint(0x1f600);

beforeEach(() => {
  _resetFontOutlines();
  vi.mocked(parseOutlineFont).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('exportToSvg', () => {
  it('outlines the registered fonts and warns on system fonts', async () => {
    registerBundled('Audiowide', 'Audiowide-Regular.ttf');

    const { svg, warnings } = await exportToSvg(
      docWith([
        createTextItem({ id: 'ok', text: 'A', fontFamily: 'Audiowide' }),
        createTextItem({ id: 'sys', text: 'B', fontFamily: 'Arial' }),
      ]),
      deps,
    );

    expect(svg).toContain('<path');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ itemId: 'sys', fontFamily: 'Arial', reason: 'system-font' });
  });

  it('outlines a registered family whatever the document says of it: the registry decides, as on the canvas', async () => {
    registerBundled('Audiowide', 'Audiowide-Regular.ttf');
    const doc = docWith([createTextItem({ id: 'ok', text: 'A', fontFamily: 'Audiowide' })]);

    const { warnings } = await exportToSvg({ ...doc, fonts: [] }, deps);

    expect(warnings).toEqual([]);
  });

  it('parses each file once, however many layers and exports use it', async () => {
    registerBundled('Audiowide', 'Audiowide-Regular.ttf');
    const doc = docWith([
      createTextItem({ id: 'a', text: 'A', fontFamily: 'Audiowide' }),
      createTextItem({ id: 'b', text: 'B', fontFamily: 'Audiowide' }),
    ]);

    await exportToSvg(doc, deps);
    await exportToSvg(doc, deps);

    expect(parseOutlineFont).toHaveBeenCalledTimes(1);
  });

  it('outlines each weight and style of one family from its own file', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    registerBundled('Barlow', 'Barlow-Bold.ttf', { weight: '700' });
    registerBundled('Barlow', 'Barlow-Italic.ttf', { style: 'italic' });
    const variant = (id: string, overrides: Partial<TextCanvasItem>) =>
      createTextItem({ id, text: 'a', fontFamily: 'Barlow', x: 0, y: 0, ...overrides });

    const { svg, warnings } = await exportToSvg(
      docWith([
        variant('regular', {}),
        variant('bold', { fontWeight: 'bold' }),
        variant('italic', { fontStyle: 'italic' }),
        variant('regular-again', {}),
      ]),
      deps,
    );

    expect(warnings).toEqual([]);
    expect(parseOutlineFont).toHaveBeenCalledTimes(3);
    // Same glyph, same position: the outlines differ only when the files do.
    const [regularPath, boldPath, italicPath, regularAgainPath] = paths(svg);
    expect(new Set([regularPath, boldPath, italicPath]).size).toBe(3);
    expect(regularAgainPath).toBe(regularPath);
  });

  it('outlines emoji the font lacks from the emoji fallback, read once', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    registerBundled(EMOJI_FALLBACK_FAMILY, 'NotoEmoji-Regular.ttf');

    const { svg, warnings } = await exportToSvg(
      docWith([
        createTextItem({ id: 'letters', text: 'Hello', fontFamily: 'Barlow' }),
        createTextItem({ id: 'emoji', text: `Hi ${smile}`, fontFamily: 'Barlow' }),
        createTextItem({ id: 'emoji-again', text: smile, fontFamily: 'Barlow' }),
      ]),
      deps,
    );

    expect(warnings).toEqual([]);
    expect(parseOutlineFont).toHaveBeenCalledTimes(2);
    // "Hello" in one path; "Hi" and its emoji in two; the lone emoji in one.
    expect(paths(svg)).toHaveLength(4);
  });

  describe('reads the fallback only for text that needs it', () => {
    const fetched = vi.fn(async () => ({ ok: false }));
    beforeEach(() => {
      fetched.mockClear();
      vi.stubGlobal('fetch', fetched);
      registerTestFont(EMOJI_FALLBACK_FAMILY, { sourceName: 'NotoEmoji-Regular.ttf' });
    });

    it('not when the font has every character', async () => {
      registerBundled('Barlow', 'Barlow-Regular.ttf');
      await exportToSvg(docWith([createTextItem({ text: 'Hello 123 #*', fontFamily: 'Barlow' })]), deps);
      expect(fetched).not.toHaveBeenCalled();
    });

    it('not for line breaks, nor for ASCII the font lacks, which it never draws', async () => {
      registerBundled('Barlow', 'Barlow-Regular.ttf');
      registerBundled('DASH Early', 'DASH-Early.ttf');
      await exportToSvg(
        docWith([
          // Barlow has no glyph for a line break, as most fonts have none.
          createTextItem({ id: 'lines', text: 'Two\nlines\r\nhere', fontFamily: 'Barlow' }),
          // DASH Early has no digits.
          createTextItem({ id: 'digits', text: 'SALE 50', fontFamily: 'DASH Early' }),
        ]),
        deps,
      );
      expect(fetched).not.toHaveBeenCalled();
    });
  });

  it('outlines ASCII the font lacks from the font, never from the fallback', async () => {
    registerBundled('DASH Early', 'DASH-Early.ttf');
    registerBundled(EMOJI_FALLBACK_FAMILY, 'NotoEmoji-Regular.ttf');
    // The emoji's path, the last one, for text whose font lacks its first two characters or has them.
    const emojiPath = async (text: string) =>
      paths((await exportToSvg(docWith([createTextItem({ id: 'text', text, fontFamily: 'DASH Early' })]), deps)).svg).at(-1);

    const afterDigits = await emojiPath(`50 ${smile}`);
    expect(afterDigits).toBeDefined();
    expect(afterDigits).toBe(await emojiPath(`SA ${smile}`));
  });

  it('outlines a keycap as the keycap glyph of Noto Emoji', async () => {
    registerBundled('Barlow', 'Barlow-Regular.ttf');
    registerBundled(EMOJI_FALLBACK_FAMILY, 'NotoEmoji-Regular.ttf');
    const keycapPaths = async (fontFamily: string) => {
      const item = createTextItem({ id: 'keycap', text: String.fromCodePoint(0x31, 0xfe0f, 0x20e3), fontFamily });
      return paths((await exportToSvg(docWith([item]), deps)).svg);
    };

    // Barlow has the 1 but not the keycap mark: the keycap comes from the
    // fallback, as it does when Noto Emoji is the text's own font.
    const inBarlow = await keycapPaths('Barlow');
    expect(inBarlow).toHaveLength(1);
    expect(inBarlow).toEqual(await keycapPaths(EMOJI_FALLBACK_FAMILY));
  });
});
