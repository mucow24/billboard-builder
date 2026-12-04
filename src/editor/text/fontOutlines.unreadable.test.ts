import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import { loadBundledFontBytes } from '../../test/bundledFonts';
import { registerTestFont } from '../../test/registerTestFont';

// A real font file whose GSUB walk throws: parsing it goes past opentype.js's
// own parse, which `parseOutlineFont` catches, into the substitutions, which
// run on whatever file was uploaded.
const createTextSubstitutions = vi.fn((): never => {
  throw new Error('A GSUB lookup the walk cannot follow');
});
vi.mock(import('./glyphSubstitution'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('./glyphSubstitution')>()),
  createTextSubstitutions: () => createTextSubstitutions(),
}));

import { _resetFontOutlines, fontOutlinesSettled, loadRunOutline, peekRunOutline, requestRunOutline } from './fontOutlines';

beforeEach(() => {
  _resetFontOutlines();
  createTextSubstitutions.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the outlines of a text whose font file throws while it is read', () => {
  it('are an unreadable font, and the read settles, for the export and the canvas alike', async () => {
    registerTestFont('Barlow', { sourceName: 'Barlow-Regular.ttf' }, { bytes: loadBundledFontBytes('Barlow-Regular.ttf') });
    const run = createTextItem({ id: 'layer', text: 'AB', fontFamily: 'Barlow' });
    const unreadable = { outline: { ok: false, reason: 'parse-failed', fontFamily: 'Barlow' }, fallbackUnavailable: false };

    await expect(loadRunOutline(run)).resolves.toEqual(unreadable);
    // What a PNG export waits on before it draws.
    await expect(fontOutlinesSettled()).resolves.toBe(false);
    expect(peekRunOutline(run)).toEqual(unreadable);

    // Kept as unreadable: the canvas does not read it again.
    requestRunOutline(run);
    await expect(loadRunOutline(run)).resolves.toEqual(unreadable);
    expect(createTextSubstitutions).toHaveBeenCalledTimes(1);
  });
});
