import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem, UploadedFont } from '../document/documentTypes';
import { EMOJI_FALLBACK_FAMILY } from '../document/emojiFallbackFamily';
import { fakeOutlineFont } from '../../test/svgExportFakes';
import { registerTestFont } from '../../test/registerTestFont';
import type { OutlineFont, OutlineResult } from './types';

// Parsing: a file's bytes stand for the font they were made for; any other
// bytes do not parse.
const fontOfBytes = new Map<ArrayBuffer, OutlineFont>();
const parseOutlineFont = vi.fn((bytes: ArrayBuffer) => fontOfBytes.get(bytes) ?? null);
vi.mock(import('./glyphOutline'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('./glyphOutline')>()),
  parseOutlineFont: (_hb: unknown, bytes: ArrayBuffer) => parseOutlineFont(bytes),
}));

import {
  _resetFontOutlines,
  fontOutlineProvider,
  fontOutlinesSettled,
  fontOutlinesVersion,
  loadRunOutline,
  peekRunOutline,
  requestRunOutline,
} from './fontOutlines';

/** Bytes that parse as `outline`. */
function bytesOf(outline: OutlineFont): ArrayBuffer {
  const bytes = new ArrayBuffer(1);
  fontOfBytes.set(bytes, outline);
  return bytes;
}

/** Register a file of `family` whose bytes parse as `outline`. */
const register = (family: string, outline: OutlineFont, overrides: Partial<UploadedFont> = {}) =>
  registerTestFont(family, overrides, { bytes: bytesOf(outline) });

const text = (overrides: Partial<TextCanvasItem>): TextCanvasItem =>
  createTextItem({ id: 'layer', text: 'AB', fontFamily: 'Thin', fontSize: 64, ...overrides });

/** A character only an emoji font draws. */
const EMOJI = String.fromCodePoint(0x1f600);

/** A font with glyphs for plain Latin only. */
const latinOnly: OutlineFont = { ...fakeOutlineFont, hasGlyph: (ch) => (ch.codePointAt(0) ?? 0) < 0x80 };

/** Fetches a test answers by hand, by URL. */
const fetches = new Map<string, (bytes: ArrayBuffer | null) => void>();

beforeEach(() => {
  fontOfBytes.clear();
  parseOutlineFont.mockClear();
  fetches.clear();
  _resetFontOutlines();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise((answer) => {
          fetches.set(url, (bytes) =>
            answer(bytes ? { ok: true, arrayBuffer: async () => bytes } : { ok: false, arrayBuffer: async () => null }),
          );
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answer the fetch of `url`, and let the reader carry on from it. */
async function answerFetch(url: string, bytes: ArrayBuffer | null) {
  for (let tries = 0; !fetches.has(url) && tries < 10; tries += 1) await Promise.resolve();
  const answer = fetches.get(url);
  if (!answer) throw new Error(`No fetch of ${url}`);
  answer(bytes);
  await new Promise((settle) => setTimeout(settle, 0));
}

describe('the outlines of a text', () => {
  const bold = { fontWeight: 'bold' as const };

  it('are undefined until read, then there, with what the browser fakes', async () => {
    register('Thin', fakeOutlineFont);
    const run = text(bold);
    expect(peekRunOutline(run)).toBeUndefined();

    const before = fontOutlinesVersion();
    requestRunOutline(run);
    expect(await fontOutlinesSettled()).toBe(true);
    expect(fontOutlinesVersion()).toBeGreaterThan(before);
    expect(peekRunOutline(run)).toEqual({
      outline: { ok: true, font: fakeOutlineFont, synthetic: { bold: true, italic: false } },
      fallbackUnavailable: false,
    });
    expect(await fontOutlinesSettled()).toBe(false);
  });

  it('are a system font where the family has no registered file', async () => {
    const run = text({ fontFamily: 'Arial' });
    expect(peekRunOutline(run)).toEqual({
      outline: { ok: false, reason: 'system-font', fontFamily: 'Arial' },
      fallbackUnavailable: false,
    });
    expect(await loadRunOutline(run)).toEqual(peekRunOutline(run));
    expect(parseOutlineFont).not.toHaveBeenCalled();
  });

  it('read a file once, however many texts are drawn with it', async () => {
    register('Thin', fakeOutlineFont);
    requestRunOutline(text({}));
    requestRunOutline(text({ text: 'other' }));
    await loadRunOutline(text({ text: 'more' }));
    await fontOutlinesSettled();
    requestRunOutline(text({ text: 'again' }));
    expect(parseOutlineFont).toHaveBeenCalledTimes(1);
  });

  it('read a file once for every entry it registers, as a Bold file registers two', async () => {
    const source = { bytes: bytesOf(fakeOutlineFont) };
    registerTestFont('Foo', { sourceName: 'Foo-Bold.ttf', weight: '700' }, source);
    registerTestFont('Foo Bold', { sourceName: 'Foo-Bold.ttf' }, source);

    await loadRunOutline(text({ ...bold, fontFamily: 'Foo' }));
    await loadRunOutline(text({ fontFamily: 'Foo Bold' }));
    expect(parseOutlineFont).toHaveBeenCalledTimes(1);
  });

  it('read each file of a family apart', async () => {
    const regular: OutlineFont = { ...fakeOutlineFont };
    const heavy: OutlineFont = { ...fakeOutlineFont };
    register('Thin', regular);
    register('Thin', heavy, { sourceName: 'Thin-Bold.ttf', weight: '700' });

    expect((await loadRunOutline(text({}))).outline).toMatchObject({ font: regular });
    expect((await loadRunOutline(text(bold))).outline).toMatchObject({ font: heavy });
    expect(parseOutlineFont).toHaveBeenCalledTimes(2);
  });

  it('take up the emoji fallback when the text comes to need it, without reading the font again', async () => {
    register('Thin', latinOnly);
    register(EMOJI_FALLBACK_FAMILY, { ...fakeOutlineFont });

    const latin = await loadRunOutline(text(bold));
    expect(latin.outline.ok && latin.outline.fallback).toBeUndefined();
    expect(parseOutlineFont).toHaveBeenCalledTimes(1);

    const withEmoji = text({ ...bold, text: `AB${EMOJI}` });
    expect(peekRunOutline(withEmoji)).toBeUndefined();
    expect((await loadRunOutline(withEmoji)).outline).toMatchObject({
      ok: true,
      fallback: { synthetic: { bold: true, italic: false } },
    });
    expect(parseOutlineFont).toHaveBeenCalledTimes(2);
    // The fallback is used for no character below U+80.
    const fallback = peekRunOutline(withEmoji)?.outline;
    expect(fallback?.ok && fallback.fallback?.font.hasGlyph('A')).toBe(false);
  });

  it('ask for the fallback in the weight the run is drawn in', async () => {
    // Bold "Foo Light" is drawn in "Foo SemiBold", regular; bold "Foo SemiBold" has its bold faked.
    register('Foo Light', latinOnly);
    register('Foo SemiBold', latinOnly);
    register(EMOJI_FALLBACK_FAMILY, { ...fakeOutlineFont });

    const real = await loadRunOutline(text({ ...bold, fontFamily: 'Foo Light', text: `A${EMOJI}` }));
    const faked = await loadRunOutline(text({ ...bold, fontFamily: 'Foo SemiBold', text: `A${EMOJI}` }));
    expect(real.outline.ok && real.outline.fallback).toEqual({ font: expect.anything() });
    expect(faked.outline.ok && faked.outline.fallback?.synthetic).toEqual({ bold: true, italic: false });
  });

  // An export must not catch a text between its own font and its fallback:
  // whether the fallback is needed is known only once its own font is read.
  it('are read in one step, own font then fallback, that fontOutlinesSettled waits for', async () => {
    registerTestFont('Thin', {}, { url: '/fonts/thin.ttf' });
    registerTestFont(EMOJI_FALLBACK_FAMILY, {}, { url: '/fonts/emoji.ttf' });
    const run = text({ text: `A${EMOJI}` });

    requestRunOutline(run);
    let settled = false;
    const settling = fontOutlinesSettled().then(() => {
      settled = true;
    });
    await answerFetch('/fonts/thin.ttf', bytesOf(latinOnly));
    expect(settled).toBe(false);
    expect(peekRunOutline(run)).toBeUndefined();

    await answerFetch('/fonts/emoji.ttf', bytesOf({ ...fakeOutlineFont }));
    await settling;
    expect(peekRunOutline(run)?.outline).toMatchObject({ ok: true, fallback: {} });
  });

  it('keep a file that could not be parsed as that, and never parse it again', async () => {
    registerTestFont('Broken', {}, { bytes: new ArrayBuffer(2) });

    expect((await loadRunOutline(text({ fontFamily: 'Broken' }))).outline).toEqual({
      ok: false,
      reason: 'parse-failed',
      fontFamily: 'Broken',
    });

    requestRunOutline(text({ fontFamily: 'Broken' }));
    await loadRunOutline(text({ fontFamily: 'Broken' }));
    await fontOutlinesSettled();
    expect(parseOutlineFont).toHaveBeenCalledTimes(1);
  });

  // A failed fetch may be a blip of the network: the next export fetches the
  // file again. The canvas, which asks on every redraw, does not, or it
  // would fetch in a loop while the network is down.
  it('fetch a file whose fetch failed again at the next export, and not for the canvas', async () => {
    registerTestFont('Thin', {}, { url: '/fonts/thin.ttf' });

    const failed = loadRunOutline(text({}));
    await answerFetch('/fonts/thin.ttf', null);
    expect(await failed).toEqual({
      outline: { ok: false, reason: 'no-bytes', fontFamily: 'Thin' },
      fallbackUnavailable: false,
    });

    requestRunOutline(text({}));
    await fontOutlinesSettled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(peekRunOutline(text({}))?.outline).toMatchObject({ ok: false, reason: 'no-bytes' });

    fetches.clear();
    const again = loadRunOutline(text({}));
    await answerFetch('/fonts/thin.ttf', bytesOf(fakeOutlineFont));
    expect((await again).outline).toEqual({ ok: true, font: fakeOutlineFont });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(peekRunOutline(text({}))?.outline).toEqual({ ok: true, font: fakeOutlineFont });
  });

  it('fetch a file again at the next export where the fetch threw', async () => {
    registerTestFont('Thin', {}, { url: '/fonts/thin.ttf' });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    expect((await loadRunOutline(text({}))).outline).toMatchObject({ ok: false, reason: 'no-bytes' });
    const again = loadRunOutline(text({}));
    await answerFetch('/fonts/thin.ttf', bytesOf(fakeOutlineFont));
    expect((await again).outline).toEqual({ ok: true, font: fakeOutlineFont });
  });

  it('come from a file registered later from then on, keeping what was read of the earlier one', async () => {
    const first: OutlineFont = { ...fakeOutlineFont };
    const later: OutlineFont = { ...fakeOutlineFont };
    register('Thin', first);
    expect((await loadRunOutline(text({}))).outline).toMatchObject({ font: first });

    // Another family's file changes nothing.
    register('Other', fakeOutlineFont);
    expect(peekRunOutline(text({}))?.outline).toMatchObject({ font: first });

    // A file of the same variant registered later is the one the browser draws with.
    register('Thin', later, { sourceName: 'Thin-Later.ttf' });
    expect(peekRunOutline(text({}))).toBeUndefined();
    expect((await loadRunOutline(text({}))).outline).toMatchObject({ font: later });
    expect(parseOutlineFont).toHaveBeenCalledTimes(2);
  });

  describe('whose fallback is unavailable', () => {
    it('says so where the text needs the fallback and no file of it is registered', async () => {
      register('Thin', latinOnly);
      const needing = await loadRunOutline(text({ text: `A${EMOJI}` }));
      expect(needing).toEqual({ outline: { ok: true, font: latinOnly }, fallbackUnavailable: true });
      expect((await loadRunOutline(text({ text: 'AB' }))).fallbackUnavailable).toBe(false);
    });

    it('says so where the fallback file could not be read', async () => {
      register('Thin', latinOnly);
      registerTestFont(EMOJI_FALLBACK_FAMILY, {}, { bytes: new ArrayBuffer(3) });
      expect((await loadRunOutline(text({ text: `A${EMOJI}` }))).fallbackUnavailable).toBe(true);
    });

    it('does not ask for it where the text needs it not', async () => {
      register('Thin', fakeOutlineFont);
      registerTestFont(EMOJI_FALLBACK_FAMILY, {}, { url: '/fonts/emoji.ttf' });
      expect(await loadRunOutline(text({ text: `A${EMOJI}` }))).toMatchObject({ fallbackUnavailable: false });
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});

describe('fontOutlineProvider', () => {
  const ok = (fallback = false): OutlineResult => ({
    ok: true,
    font: fakeOutlineFont,
    ...(fallback ? { fallback: { font: fakeOutlineFont } } : {}),
  });

  it('answers for a text by its family, weight and style', () => {
    const regular = text({});
    const provider = fontOutlineProvider([
      { run: regular, outline: ok() },
      { run: text({ fontWeight: 'bold' }), outline: { ok: false, reason: 'no-bytes' } },
    ]);
    expect(provider.getOutlineFont(text({ text: 'other' }))).toEqual(ok());
    expect(provider.getOutlineFont(text({ fontWeight: 'bold' }))).toEqual({ ok: false, reason: 'no-bytes' });
    expect(provider.getOutlineFont(text({ fontStyle: 'italic' }))).toEqual({ ok: false, reason: 'no-bytes' });
  });

  it('keeps, of runs in one variant, a font without outlines, and otherwise the one with the fallback', () => {
    const run = text({});
    expect(fontOutlineProvider([{ run, outline: ok() }, { run, outline: ok(true) }]).getOutlineFont(run)).toEqual(ok(true));
    expect(fontOutlineProvider([{ run, outline: ok(true) }, { run, outline: ok() }]).getOutlineFont(run)).toEqual(ok(true));
    const none: OutlineResult = { ok: false, reason: 'parse-failed' };
    expect(fontOutlineProvider([{ run, outline: ok(true) }, { run, outline: none }]).getOutlineFont(run)).toEqual(none);
    expect(fontOutlineProvider([{ run, outline: none }, { run, outline: ok(true) }]).getOutlineFont(run)).toEqual(none);
  });

  it('answers for each item apart: one item without outlines blocks no other in its variant', () => {
    const blocked = text({ id: 'blocked' });
    const fine = text({ id: 'fine' });
    const none: OutlineResult = { ok: false, reason: 'fallback-unavailable' };
    const provider = fontOutlineProvider([
      { run: blocked, outline: none },
      { run: fine, outline: ok() },
    ]);
    expect(provider.getOutlineFont(blocked)).toEqual(none);
    expect(provider.getOutlineFont(fine)).toEqual(ok());
  });
});
