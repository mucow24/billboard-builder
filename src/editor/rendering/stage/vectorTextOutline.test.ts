import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../document/documentDefaults';
import type { TextCanvasItem, UploadedFont } from '../../document/documentTypes';
import { EMOJI_FALLBACK_FAMILY } from '../../document/emojiFallbackFamily';
import { addRegisteredFont } from '../../fonts/fontRegistry';
import type { FontOutlineProvider, OutlineFont, TextOutlineShape } from '../../text/types';
import { fakeOutlineFont } from '../../../test/svgExportFakes';

// Parsing: a file's bytes stand for the font they were made for.
const fontOfBytes = new Map<ArrayBuffer, OutlineFont>();
vi.mock(import('../../text/glyphOutline'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../text/glyphOutline')>()),
  parseOutlineFont: (bytes: ArrayBuffer) => fontOfBytes.get(bytes) ?? null,
}));

// The test canvas draws nothing, so it cannot tell faked bold from real. Bold
// is drawn as regular in the families named here, as Chromium draws a file
// that is itself heavy.
const drawnAsRegular = new Set<string>();
vi.mock(import('../../text/canvasTextMeasurer'), async () => {
  const { fakeMeasurer } = await import('../../../test/svgExportFakes');
  return {
    canvasTextMeasure: () => ({
      ...fakeMeasurer,
      drawsBoldAsRegular: (item: TextCanvasItem) => drawnAsRegular.has(item.fontFamily),
    }),
  };
});

import { _resetFontOutlines, fontOutlinesSettled } from '../../text/fontOutlines';
import {
  hasFakedBold,
  hasSeeThroughFill,
  outlineBox,
  peekFontOutlines,
  requestFontOutlines,
  textOutlineShapes,
  wantsVectorOutline,
} from './vectorTextOutline';

/** A file of `family`, registered with the font registry as the font loader does; its bytes parse as `outline`. */
function font(family: string, weight: '400' | '700', style: 'normal' | 'italic' = 'normal', outline = fakeOutlineFont) {
  const file: UploadedFont = { family, sourceName: `${family}-${weight}-${style}.ttf`, weight, style, kind: 'bundled' };
  const bytes = new ArrayBuffer(1);
  fontOfBytes.set(bytes, outline);
  return { file, bytes };
}
const register = (...fonts: ReturnType<typeof font>[]) => {
  for (const { file, bytes } of fonts) addRegisteredFont(file, { bytes });
};

const text = (overrides: Partial<TextCanvasItem>): TextCanvasItem =>
  createTextItem({ id: 'layer', text: 'AB', fontFamily: 'Thin', fontSize: 64, ...overrides });

/** A character only an emoji font draws. */
const EMOJI = String.fromCodePoint(0x1f600);

/** A font with glyphs for plain Latin only. */
const latinOnly: OutlineFont = { ...fakeOutlineFont, hasGlyph: (ch) => (ch.codePointAt(0) ?? 0) < 0x80 };

beforeEach(() => {
  drawnAsRegular.clear();
  fontOfBytes.clear();
  _resetFontOutlines();
});

describe('hasFakedBold', () => {
  it('is false where the family has a bold file', () => {
    register(font('Thin', '400'), font('Thin', '700'));
    expect(hasFakedBold(text({ fontWeight: 'bold' }))).toBe(false);
  });

  it('is true for bold text in a family with a regular file only', () => {
    register(font('Thin', '400'));
    expect(hasFakedBold(text({ fontWeight: 'bold' }))).toBe(true);
    expect(hasFakedBold(text({ fontWeight: 'normal' }))).toBe(false);
  });

  it('is false where a heavier weight of the typeface draws the bold', () => {
    register(font('Foo Light', '400'), font('Foo SemiBold', '400'));
    expect(hasFakedBold(text({ fontWeight: 'bold', fontFamily: 'Foo Light' }))).toBe(false);
    expect(hasFakedBold(text({ fontFamily: 'Foo Light', text: 'A<b>B</b>' }))).toBe(false);
    // The heaviest weight has nothing heavier: its bold is faked.
    expect(hasFakedBold(text({ fontWeight: 'bold', fontFamily: 'Foo SemiBold' }))).toBe(true);
  });

  it('is false for a family without a registered file: a system font brings its own bold', () => {
    expect(hasFakedBold(text({ fontWeight: 'bold', fontFamily: 'Arial' }))).toBe(false);
  });

  it('is true for a bold run tagged in regular text', () => {
    register(font('Thin', '400'));
    expect(hasFakedBold(text({ text: 'A<b>B</b>' }))).toBe(true);
    expect(hasFakedBold(text({ text: 'A<i>B</i>' }))).toBe(false);
  });

  it('is true where only the emoji fallback has no bold file, for text that may use it', () => {
    register(font('Thin', '400'), font('Thin', '700'), font(EMOJI_FALLBACK_FAMILY, '400'));
    expect(hasFakedBold(text({ fontWeight: 'bold', text: 'AB' }))).toBe(false);
    expect(hasFakedBold(text({ fontWeight: 'bold', text: `A${EMOJI}` }))).toBe(true);
  });
});

describe('wantsVectorOutline', () => {
  const fakedBold = { fontWeight: 'bold' as const, stroke: '#ff0000ff', strokeWidth: 4 };
  beforeEach(() => {
    register(font('Thin', '400'));
  });

  it('wants one for an outlined text with faked bold and a see-through fill', () => {
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff00' }))).toBe(true);
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff80' }))).toBe(true);
  });

  it('leaves the outline to the browser under opaque fills', () => {
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff', secondaryFill: '#000000' }))).toBe(false);
  });

  it('leaves it to the browser without an outline, or without faked bold', () => {
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff00', strokeWidth: 0 }))).toBe(false);
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff00', stroke: '#ff000000' }))).toBe(false);
    expect(wantsVectorOutline(text({ ...fakedBold, fill: '#ffffff00', fontWeight: 'normal' }))).toBe(false);
  });

  it('counts the colours of tagged runs as fills', () => {
    const opaque = { fill: '#ffffff', secondaryFill: '#000000' };
    expect(hasSeeThroughFill(text({ ...opaque, text: 'A<color=#ff000080>B</color>' }))).toBe(true);
    expect(hasSeeThroughFill(text({ ...opaque, text: 'A<color=#ff0000>B</color>' }))).toBe(false);
    expect(hasSeeThroughFill(text({ ...opaque, text: '<gradient start=#ff0000 end=#00ff0000>AB</gradient>' }))).toBe(true);
  });
});

// How a file is read and kept is `text/fontOutlines`' (see its tests): here,
// only how an item's runs are put together from it.
describe('the fonts read for an item', () => {
  const bold = { fontWeight: 'bold' as const };

  it('are null until read, then there', async () => {
    register(font('Thin', '400'));
    const item = text(bold);
    expect(peekFontOutlines(item)).toBeNull();

    requestFontOutlines(item);
    expect(await fontOutlinesSettled()).toBe(true);
    expect(peekFontOutlines(item)?.getOutlineFont(item)).toMatchObject({
      ok: true,
      synthetic: { bold: true, italic: false },
    });
  });

  it('are there at once for an item whose text or tags change, from what has been read', async () => {
    register(font('Thin', '400'));
    requestFontOutlines(text(bold));
    await fontOutlinesSettled();

    // Another text and other runs in the same font: nothing to wait for.
    expect(peekFontOutlines(text({ ...bold, text: 'A<color=#ff0000>B</color> more' }))).not.toBeNull();
  });

  it('are null while any run of a tagged item waits for its font', async () => {
    register(font('Thin', '400'), font('Thin', '700'));
    requestFontOutlines(text({}));
    await fontOutlinesSettled();
    const mixed = text({ text: 'A<b>B</b>' });
    expect(peekFontOutlines(mixed)).toBeNull();

    requestFontOutlines(mixed);
    await fontOutlinesSettled();
    expect(peekFontOutlines(mixed)?.getOutlineFont({ ...mixed, fontWeight: 'bold' })).toMatchObject({ ok: true });
  });

  it('give every run of a variant the emoji fallback that one of them needs', async () => {
    register(font('Thin', '400', 'normal', latinOnly), font(EMOJI_FALLBACK_FAMILY, '400'));
    const item = text({ text: `A<color=#ff0000>${EMOJI}</color>` });
    requestFontOutlines(item);
    await fontOutlinesSettled();
    expect(peekFontOutlines(item)?.getOutlineFont(item)).toMatchObject({ ok: true, fallback: {} });
  });

  // The canvas keeps drawing such characters from the item's own font, as it did before.
  it('leave the fallback out where it is needed and unavailable', async () => {
    register(font('Thin', '400', 'normal', latinOnly));
    const item = text({ text: `A${EMOJI}` });
    requestFontOutlines(item);
    await fontOutlinesSettled();
    expect(peekFontOutlines(item)?.getOutlineFont(item)).toEqual({ ok: true, font: latinOnly });
  });

  it("keep a font that could not be read as that, and the outline the browser's", async () => {
    addRegisteredFont(
      { family: 'Thin', sourceName: 'Thin.ttf', weight: '400', style: 'normal', kind: 'bundled' },
      { bytes: new ArrayBuffer(2) },
    );
    const item = text(bold);
    requestFontOutlines(item);
    await fontOutlinesSettled();
    const fontOutlines = peekFontOutlines(item);
    expect(fontOutlines?.getOutlineFont(item)).toEqual({ ok: false, reason: 'parse-failed', fontFamily: 'Thin' });
    expect(textOutlineShapes({ ...item, stroke: '#ff0000ff', strokeWidth: 8 }, fontOutlines as FontOutlineProvider)).toBeNull();
  });
});

describe('textOutlineShapes', () => {
  const outlined = { stroke: '#ff0000ff', strokeWidth: 8, fontWeight: 'bold' as const };
  const provider = (synthetic?: { bold: boolean; italic: boolean }): FontOutlineProvider => ({
    getOutlineFont: () => ({ ok: true, font: fakeOutlineFont, ...(synthetic ? { synthetic } : {}) }),
  });

  it('gives the pieces of the outline where bold is faked', () => {
    const shapes = textOutlineShapes(text(outlined), provider({ bold: true, italic: false }));
    expect(shapes).toHaveLength(1);
    expect(shapes?.[0].bold).toEqual({ kind: 'stroke', width: 2 });
  });

  it('gives every fragment of tagged text, faked or not', () => {
    const fontOutlines: FontOutlineProvider = {
      getOutlineFont: (run) => ({
        ok: true,
        font: fakeOutlineFont,
        ...(run.fontWeight === 'bold' ? { synthetic: { bold: true, italic: false } } : {}),
      }),
    };
    const shapes = textOutlineShapes(text({ ...outlined, fontWeight: 'normal', text: 'A<b>B</b>' }), fontOutlines);
    expect(shapes?.map((shape) => shape.bold?.kind ?? null)).toEqual([null, 'stroke']);
  });

  it('is null where no bold is faked after all', () => {
    expect(textOutlineShapes(text(outlined), provider())).toBeNull();
  });

  // The family has no bold file, so `hasFakedBold` sends the item here, and the
  // browser turns out to draw its bold as its regular: the outline is its own.
  it('is null where the browser draws the bold of a heavy file as it is', () => {
    drawnAsRegular.add('Heavy');
    const item = text({ ...outlined, fontFamily: 'Heavy' });
    expect(textOutlineShapes(item, provider({ bold: true, italic: false }))).toBeNull();
  });

  it('is null where part of the text has no contours', () => {
    const none: FontOutlineProvider = { getOutlineFont: () => ({ ok: false, reason: 'system-font' }) };
    expect(textOutlineShapes(text(outlined), none)).toBeNull();
  });
});

describe('outlineBox', () => {
  const area = { x: -100, y: -100, width: 400, height: 300 };
  const shape = (overrides: Partial<TextOutlineShape>): TextOutlineShape => ({
    d: 'M10 20L50 20L50 80Z',
    unsmearedD: 'M10 20L50 20L50 80Z',
    bold: null,
    area,
    ...overrides,
  });

  it('is the box of the contours\' points, grown by half the outline and a px', () => {
    expect(outlineBox(shape({}), 6)).toEqual({ left: 6, top: 16, right: 54, bottom: 84 });
  });

  it('counts control points, and numbers written without a space before a minus', () => {
    const curved = shape({ d: 'M0 0Q30-10 60 0C70 5 70 15 60 20Z' });
    expect(outlineBox(curved, 0)).toEqual({ left: -1, top: -11, right: 71, bottom: 21 });
  });

  it('leaves room for the growth of faked bold, miters included', () => {
    const grown = shape({ bold: { kind: 'stroke', width: 2 } });
    // Half the outline (3), twice the growth (4) and a px.
    expect(outlineBox(grown, 6)).toEqual({ left: 2, top: 12, right: 58, bottom: 88 });
  });

  it('never leaves the area', () => {
    const tight = { x: 8, y: 18, width: 44, height: 64 };
    expect(outlineBox(shape({ area: tight }), 20)).toEqual({ left: 8, top: 18, right: 52, bottom: 82 });
  });

  it('is the whole area for path data it cannot read', () => {
    const whole = { left: -100, top: -100, right: 300, bottom: 200 };
    expect(outlineBox(shape({ d: 'M10 20h40v60z' }), 6)).toEqual(whole);
    expect(outlineBox(shape({ d: '' }), 6)).toEqual(whole);
    expect(outlineBox(shape({ d: 'M10 20L50' }), 6)).toEqual(whole);
  });
});
